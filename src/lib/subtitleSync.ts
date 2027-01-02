import type { SubtitleSegment } from "../types/aiEdit";

export interface SmartSyncOptions {
  /** Total video duration in seconds */
  videoDurationSeconds: number;
  /** Minimum time any subtitle stays on screen (seconds) */
  minDurationSeconds?: number;
  /** Maximum time a single line should linger (seconds) */
  maxDurationSeconds?: number;
  /** Crisp micro-gap between consecutive lines (seconds) */
  gapSeconds?: number;
  /** Optional detected speech windows from browser audio VAD */
  speechRanges?: Array<{ start: number; end: number }>;
}

/**
 * Estimates relative spoken duration using syllable count + character weight
 * (more accurate than naive word count because "architecture" takes longer than "is").
 */
export function estimateSpeakingWeight(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 1;

  const words = cleaned.split(/\s+/).filter(Boolean);
  let total = 0;

  for (const raw of words) {
    const w = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!w) continue;
    // Rough English vowel-group syllable estimator
    const vowelGroups = w.match(/[aeiouy]+/g);
    let syllables = vowelGroups ? vowelGroups.length : 1;
    if (w.endsWith("e") && syllables > 1) syllables -= 1;
    if (syllables < 1) syllables = 1;
    // Combine syllable timing with light character length weight
    total += syllables * 1.15 + Math.min(w.length, 14) * 0.18;
    // Punctuation adds a tiny natural speaking pause
    if (/[,;:]$/.test(raw)) total += 0.45;
    if (/[.!?]$/.test(raw)) total += 0.75;
  }

  return Math.max(1, total);
}

/**
 * Intelligent Netflix/BBC-inspired subtitle timing aligner:
 * - Syllable & character weighted durations (never flashes fast or drags slowly)
 * - Enforces min/max duration bounds and crisp gaps (zero overlap)
 * - If real audio VAD speech ranges are provided, anchors start/end to real speech
 */
export function smartSyncSubtitles(
  subtitles: SubtitleSegment[],
  options: SmartSyncOptions
): SubtitleSegment[] {
  if (!subtitles || subtitles.length === 0) return [];

  const minDur = options.minDurationSeconds ?? 0.85;
  const maxDur = options.maxDurationSeconds ?? 6.5;
  const gap = options.gapSeconds ?? 0.06;

  // Determine active speech window (from audio VAD if available, else existing span/video duration)
  const ranges = (options.speechRanges || []).filter((r) => r.end > r.start + 0.15);
  const windowStart =
    ranges.length > 0
      ? ranges[0].start
      : Math.max(0, Math.min(subtitles[0].startSeconds, options.videoDurationSeconds * 0.15));
  const windowEnd =
    ranges.length > 0
      ? Math.min(options.videoDurationSeconds, ranges[ranges.length - 1].end)
      : Math.max(windowStart + subtitles.length * minDur, options.videoDurationSeconds);

  const totalSpan = Math.max(subtitles.length * 0.6, windowEnd - windowStart);
  const weights = subtitles.map((s) => estimateSpeakingWeight(s.text));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  // Target total speaking time minus inter-line gaps
  const totalGapBudget = gap * Math.max(0, subtitles.length - 1);
  const usableSpan = Math.max(subtitles.length * 0.4, totalSpan - totalGapBudget);

  // Compute raw proportional durations and clamp to reading-speed bounds
  const rawDurs = weights.map((w) => (w / Math.max(1, totalWeight)) * usableSpan);
  const clampedDurs = rawDurs.map((d) => Math.min(maxDur, Math.max(minDur, d)));
  const clampedSum = clampedDurs.reduce((a, b) => a + b, 0);
  const scaleFactor = clampedSum > usableSpan ? usableSpan / clampedSum : 1;

  let cursor = windowStart;
  const result: SubtitleSegment[] = [];

  for (let i = 0; i < subtitles.length; i++) {
    const seg = subtitles[i];
    const dur = Math.max(0.4, clampedDurs[i] * scaleFactor);
    let start = cursor;

    // Snap gently toward nearest speech onset if VAD ranges are available
    if (ranges.length > 0) {
      const inside = ranges.find((r) => start >= r.start - 0.15 && start <= r.end);
      if (!inside) {
        const nextSpeech = ranges.find((r) => r.start > start && r.start - start < 0.75);
        if (nextSpeech) start = nextSpeech.start;
      }
    }

    const end = Math.min(options.videoDurationSeconds, start + dur);
    result.push({
      ...seg,
      startSeconds: Number(start.toFixed(2)),
      endSeconds: Number(Math.max(start + 0.4, end).toFixed(2)),
    });

    cursor = Math.max(end + gap, cursor + dur + gap);
  }

  // Final pass: guarantee strict non-overlap
  for (let i = 0; i < result.length - 1; i++) {
    const maxAllowedEnd = result[i + 1].startSeconds - gap;
    if (result[i].endSeconds > maxAllowedEnd && maxAllowedEnd > result[i].startSeconds + 0.35) {
      result[i].endSeconds = Number(maxAllowedEnd.toFixed(2));
    }
  }

  return result;
}

/**
 * Lightweight browser-only RMS Voice Activity Detection (VAD).
 * Decodes audio from the loaded video URL and finds active speech bursts
 * so Smart Sync snaps subtitles to real voice instead of silent gaps.
 * Returns [] gracefully if CORS or decoding fails.
 */
export async function detectSpeechRangesFromMediaUrl(
  mediaUrl: string
): Promise<Array<{ start: number; end: number }>> {
  if (typeof window === "undefined" || !mediaUrl) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    // Skip downloading huge remote MP4s into RAM — fall back to instant syllable sync
    if (!mediaUrl.startsWith("blob:")) {
      try {
        const head = await fetch(mediaUrl, { method: "HEAD", signal: controller.signal });
        const len = Number(head.headers.get("content-length") || 0);
        if (len > 25 * 1024 * 1024) {
          clearTimeout(timer);
          return [];
        }
      } catch {
        clearTimeout(timer);
        return [];
      }
    }

    const res = await fetch(mediaUrl, { signal: controller.signal });
    if (!res.ok) return [];
    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > 25 * 1024 * 1024) return [];

    const buf = await res.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return [];
    const ctx = new AudioCtx();
    const decoded = await Promise.race([
      ctx.decodeAudioData(buf.slice(0)),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("decode timeout")), 3000)
      ),
    ]);
    await ctx.close().catch(() => {});

    const data = decoded.getChannelData(0);
    const sampleRate = decoded.sampleRate;
    const windowSize = Math.floor(sampleRate * 0.08); // 80ms windows
    const rmsValues: number[] = [];

    for (let i = 0; i < data.length; i += windowSize) {
      const end = Math.min(data.length, i + windowSize);
      let sum = 0;
      for (let j = i; j < end; j++) {
        sum += data[j] * data[j];
      }
      rmsValues.push(Math.sqrt(sum / Math.max(1, end - i)));
    }

    if (rmsValues.length === 0) return [];
    const sorted = [...rmsValues].sort((a, b) => a - b);
    const noiseFloor = sorted[Math.floor(sorted.length * 0.15)] || 0.005;
    const peak = sorted[Math.floor(sorted.length * 0.95)] || 0.1;
    const threshold = Math.max(0.012, noiseFloor * 2.4, peak * 0.14);

    const ranges: Array<{ start: number; end: number }> = [];
    let activeStart: number | null = null;
    let silenceCount = 0;
    const maxSilentWindows = 4; // ~320ms bridge across tiny pauses

    for (let i = 0; i < rmsValues.length; i++) {
      const t = (i * windowSize) / sampleRate;
      if (rmsValues[i] >= threshold) {
        if (activeStart === null) activeStart = t;
        silenceCount = 0;
      } else if (activeStart !== null) {
        silenceCount += 1;
        if (silenceCount >= maxSilentWindows) {
          const endT = ((i - silenceCount + 1) * windowSize) / sampleRate;
          if (endT - activeStart >= 0.25) {
            ranges.push({ start: activeStart, end: endT });
          }
          activeStart = null;
          silenceCount = 0;
        }
      }
    }

    if (activeStart !== null) {
      ranges.push({ start: activeStart, end: decoded.duration });
    }

    return ranges;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const FILLER_REGEX = /\b(?:um+|uh+|er+|ah+|hmm+|you know|i mean|sort of|kind of)\b[,\s]*/gi;

/**
 * Strips common spoken filler words ("um", "uh", "er", "you know", etc.)
 * inspired by browser-use/video-use's transcript-first cleanup pass.
 */
export function stripFillerWords(subtitles: SubtitleSegment[]): {
  subtitles: SubtitleSegment[];
  removedCount: number;
} {
  let removedCount = 0;
  const cleaned = subtitles
    .map((seg) => {
      const matches = seg.text.match(FILLER_REGEX);
      if (matches) removedCount += matches.length;
      const nextText = seg.text
        .replace(FILLER_REGEX, " ")
        .replace(/\s{2,}/g, " ")
        .replace(/^\s*[,.;:-]+\s*/, "")
        .trim();
      return { ...seg, text: nextText };
    })
    .filter((seg) => seg.text.length > 0);
  return { subtitles: cleaned, removedCount };
}
