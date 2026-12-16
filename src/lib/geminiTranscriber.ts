import type { SubtitleSegment } from "../types/aiEdit";
import type { CutRegion } from "../types/video";
import { extractJsonObject, postJsonIPv4 } from "./geminiHttp";

const TRANSCRIPTION_MODELS = [
  "gemini-3-flash-preview",
  "gemini-flash-latest",
  "gemini-3.1-flash-lite",
];

const clamp = (val: number, min: number, max: number) =>
  Math.min(max, Math.max(min, val));

/**
 * Validates, clamps, sorts, and normalizes raw subtitle segments returned by Gemini or client edits.
 */
export function sanitizeSubtitles(
  raw: unknown,
  maxDurationSeconds: number
): SubtitleSegment[] {
  const totalSec = clamp(Number(maxDurationSeconds) || 60, 1, 1800);
  const rawList: unknown[] = Array.isArray(raw)
    ? raw
    : raw &&
        typeof raw === "object" &&
        Array.isArray((raw as { segments?: unknown }).segments)
      ? ((raw as { segments: unknown[] }).segments)
      : [];

  const cleaned: Array<{ startSeconds: number; endSeconds: number; text: string }> =
    [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const textRaw = typeof obj.text === "string" ? obj.text : "";
    const text = textRaw.replace(/\s+/g, " ").trim();
    if (!text) continue;

    const rawStart = Number(obj.startSeconds);
    const rawEnd = Number(obj.endSeconds);
    if (!Number.isFinite(rawStart)) continue;

    const startSeconds = clamp(rawStart, 0, Math.max(0, totalSec - 0.1));
    const fallbackEnd = Math.min(totalSec, startSeconds + 2.5);
    const candidateEnd = Number.isFinite(rawEnd) ? rawEnd : fallbackEnd;
    const endSeconds = clamp(
      Math.max(startSeconds + 0.15, candidateEnd),
      startSeconds + 0.15,
      totalSec
    );

    cleaned.push({
      startSeconds: Number(startSeconds.toFixed(2)),
      endSeconds: Number(endSeconds.toFixed(2)),
      text: text.slice(0, 200),
    });

    if (cleaned.length >= 800) break;
  }

  cleaned.sort((a, b) => a.startSeconds - b.startSeconds);

  // Prevent adjacent subtitle overlap so only one clean caption block renders at a time
  for (let i = 0; i < cleaned.length - 1; i += 1) {
    const curr = cleaned[i];
    const next = cleaned[i + 1];
    if (curr.endSeconds > next.startSeconds) {
      const adjustedEnd = Math.max(curr.startSeconds + 0.15, next.startSeconds);
      curr.endSeconds = Number(adjustedEnd.toFixed(2));
    }
  }

  return cleaned.map((seg, idx) => ({
    id: `sub-${idx + 1}`,
    startSeconds: seg.startSeconds,
    endSeconds: seg.endSeconds,
    text: seg.text,
  }));
}

/**
 * Validates and normalizes detected filler-word & silence cut regions from Gemini audio analysis.
 */
export function sanitizeCuts(
  raw: unknown,
  maxDurationSeconds: number,
  fps = 30
): CutRegion[] {
  const totalSec = clamp(Number(maxDurationSeconds) || 60, 1, 1800);
  const rawList: unknown[] = Array.isArray(raw) ? raw : [];
  const valid: CutRegion[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const startSec = Number(obj.startSeconds);
    const endSec = Number(obj.endSeconds);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) continue;

    const clampedStart = clamp(startSec, 0, Math.max(0, totalSec - 0.3));
    const clampedEnd = clamp(endSec, clampedStart + 0.25, Math.min(totalSec, clampedStart + 6));
    if (clampedEnd - clampedStart < 0.25) continue;

    const reasonRaw = typeof obj.reason === "string" ? obj.reason.trim() : "silence";
    valid.push({
      startSeconds: Number(clampedStart.toFixed(2)),
      endSeconds: Number(clampedEnd.toFixed(2)),
      startFrame: Math.round(clampedStart * fps),
      endFrame: Math.round(clampedEnd * fps),
      reason: reasonRaw || "silence",
    });

    if (valid.length >= 40) break;
  }

  valid.sort((a, b) => (a.startSeconds ?? 0) - (b.startSeconds ?? 0));
  return valid;
}

/**
 * Formats timestamped subtitle segments cleanly for injection into the AI edit planner prompt.
 */
export function formatTranscriptForPrompt(
  segments: SubtitleSegment[] | undefined,
  maxLines = 260
): string {
  if (!segments || segments.length === 0) {
    return "(No speech transcript available — base graphics purely on creator prompt and notes.)";
  }

  const lines = segments
    .slice(0, maxLines)
    .map(
      (s) =>
        `[${s.startSeconds.toFixed(1)}s - ${s.endSeconds.toFixed(1)}s] ${s.text}`
    );

  if (segments.length > maxLines) {
    lines.push(
      `... (${segments.length - maxLines} additional segments omitted for prompt brevity)`
    );
  }

  return lines.join("\n");
}

export interface TranscribeAudioRequest {
  audioBase64: string;
  mimeType: string;
  videoDurationSeconds: number;
  videoTopic?: string;
}

export interface SuggestedKeywordHint {
  keyword: string;
  atSeconds: number;
  mediaPreference: "image" | "video" | "auto";
}

/**
 * Calls Google Gemini multimodal audio API over IPv4 to produce timestamped subtitle segments,
 * detected filler/silence cut regions, and initial visual keyword suggestions.
 */
export async function transcribeAudioWithGemini(
  request: TranscribeAudioRequest,
  apiKey: string
): Promise<{
  segments: SubtitleSegment[];
  cuts: CutRegion[];
  suggestedKeywords: SuggestedKeywordHint[];
  modelUsed: string;
}> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is not configured in .env.");
  }

  const durationSec = clamp(Number(request.videoDurationSeconds) || 60, 1, 1800);
  const topicHint = request.videoTopic?.trim()
    ? `Topic context (to spell technical terms/acronyms accurately): "${request.videoTopic.trim()}".\n`
    : "";

  const prompt = `Analyze this ${durationSec.toFixed(1)}-second audio track and return THREE things in strict JSON:
1. "segments": spoken speech transcribed into short, broadcast-style subtitle segments (4 to 10 words each, 1.5s to 4.5s). Cleanly omit standalone filler sounds from subtitle text.
2. "cuts": timestamps of obvious dead-air silences (> 0.65 seconds long) or standalone hesitation fillers ("um", "uh", "em", "er") that can be trimmed cleanly without cutting real words. Only include clear pauses/fillers.
3. "suggestedKeywords": 3 to 6 punchy visual words/concepts mentioned in speech that would make great on-screen image or B-roll pop-ups, each with its spoken "atSeconds".

${topicHint}Rules:
- Return strict JSON ONLY matching:
{
  "segments": [{ "startSeconds": number, "endSeconds": number, "text": string }],
  "cuts": [{ "startSeconds": number, "endSeconds": number, "reason": "silence" | "filler_um" | "filler_uh" | "filler_em" | "filler_like" }],
  "suggestedKeywords": [{ "keyword": string, "atSeconds": number, "mediaPreference": "image" | "video" | "auto" }]
}
- Use accurate technical spelling (e.g. AWS, IAM, S3, Glacier, Lambda, Docker, Kubernetes, CI/CD, API).
- All timestamps must be strictly within 0..${durationSec.toFixed(1)}.
- If there is no intelligible speech, return { "segments": [], "cuts": [], "suggestedKeywords": [] }.`;

  let lastError = "Gemini audio transcription failed.";

  for (const model of TRANSCRIPTION_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    try {
      const res = await postJsonIPv4(
        endpoint,
        { "x-goog-api-key": apiKey.trim() },
        {
          contents: [
            {
              parts: [
                {
                  inline_data: {
                    mime_type: request.mimeType || "audio/wav",
                    data: request.audioBase64,
                  },
                },
                { text: prompt },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        },
        90000
      );

      if (res.status < 200 || res.status >= 300) {
        lastError = `Gemini (${model}) returned ${res.status}: ${res.bodyText.slice(0, 300)}`;
        if ([404, 429, 500, 502, 503, 504].includes(res.status)) {
          continue;
        }
        throw new Error(lastError);
      }

      const data = JSON.parse(res.bodyText) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        lastError = `Gemini (${model}) returned an empty transcription.`;
        continue;
      }

      const rawJson = extractJsonObject(text);
      const segments = sanitizeSubtitles(rawJson, durationSec);
      const cuts = sanitizeCuts(rawJson.cuts, durationSec);
      const suggestedKeywords: SuggestedKeywordHint[] = Array.isArray(
        rawJson.suggestedKeywords
      )
        ? rawJson.suggestedKeywords
            .filter(
              (k): k is Record<string, unknown> =>
                Boolean(k) &&
                typeof k === "object" &&
                typeof (k as Record<string, unknown>).keyword === "string"
            )
            .slice(0, 8)
            .map((k): SuggestedKeywordHint => {
              const pref: SuggestedKeywordHint["mediaPreference"] =
                k.mediaPreference === "video" || k.mediaPreference === "image"
                  ? k.mediaPreference
                  : "auto";
              return {
                keyword: String(k.keyword).trim(),
                atSeconds: Number(
                  clamp(Number(k.atSeconds) || 0, 0, Math.max(0, durationSec - 1)).toFixed(1)
                ),
                mediaPreference: pref,
              };
            })
            .filter((k) => k.keyword.length > 0)
        : [];

      return { segments, cuts, suggestedKeywords, modelUsed: model };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      if (
        msg.includes("timed out") ||
        msg.includes("404") ||
        msg.includes("503")
      ) {
        continue;
      }
      throw err;
    }
  }

  throw new Error(lastError);
}
