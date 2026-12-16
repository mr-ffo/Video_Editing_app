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
  reason?: string;
}

export function sanitizeSuggestedKeywords(
  raw: unknown,
  maxDurationSeconds: number,
  maxCount = 10
): SuggestedKeywordHint[] {
  const durationSec = clamp(Number(maxDurationSeconds) || 60, 1, 1800);
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();
  const results: SuggestedKeywordHint[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const k = item as Record<string, unknown>;
    if (typeof k.keyword !== "string") continue;
    const keyword = k.keyword.replace(/\s+/g, " ").trim();
    if (!keyword) continue;

    const atSeconds = Number(
      clamp(Number(k.atSeconds) || 0, 0, Math.max(0, durationSec - 1)).toFixed(1)
    );
    // Avoid picking near-duplicate keywords right next to each other
    const dedupKey = `${keyword.toLowerCase()}@${Math.round(atSeconds / 8)}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const pref: SuggestedKeywordHint["mediaPreference"] =
      k.mediaPreference === "video" || k.mediaPreference === "image"
        ? k.mediaPreference
        : "image";

    const reason =
      typeof k.reason === "string" && k.reason.trim()
        ? k.reason.trim().slice(0, 140)
        : undefined;

    results.push({
      keyword,
      atSeconds,
      mediaPreference: pref,
      reason,
    });

    if (results.length >= maxCount) break;
  }

  return results.sort((a, b) => a.atSeconds - b.atSeconds);
}

/**
 * Calls Google Gemini multimodal audio API over IPv4 to produce timestamped subtitle segments,
 * detected filler/silence cut regions, an inferred topic summary, and visual keyword suggestions.
 */
export async function transcribeAudioWithGemini(
  request: TranscribeAudioRequest,
  apiKey: string
): Promise<{
  segments: SubtitleSegment[];
  cuts: CutRegion[];
  suggestedKeywords: SuggestedKeywordHint[];
  inferredTopic: string;
  modelUsed: string;
}> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is not configured in .env.");
  }

  const durationSec = clamp(Number(request.videoDurationSeconds) || 60, 1, 1800);
  const topicHint = request.videoTopic?.trim()
    ? `Topic context (to spell technical terms/acronyms accurately): "${request.videoTopic.trim()}".\n`
    : "";
  const targetKwCount = durationSec > 180 ? "6 to 10" : "4 to 6";

  const prompt = `Analyze this ${durationSec.toFixed(1)}-second audio track, understand what the speaker is explaining, and return FOUR things in strict JSON:
1. "inferredTopic": 1 concise sentence describing what this video is about based on the speech.
2. "segments": spoken speech transcribed into short, broadcast-style subtitle segments (4 to 10 words each, 1.5s to 4.5s). Cleanly omit standalone filler sounds from subtitle text.
3. "cuts": timestamps of obvious dead-air silences (> 0.65 seconds long) or standalone hesitation fillers ("um", "uh", "em", "er") that can be trimmed cleanly without cutting real words. Only include clear pauses/fillers.
4. "suggestedKeywords": ${targetKwCount} specific spoken words or short technical concepts spread across the timeline that would visually confuse or bore a viewer without an on-screen image pop-up (tools, AWS services, architecture terms, metrics, concrete nouns), each with its spoken "atSeconds", "mediaPreference": "image", and short "reason".

${topicHint}Rules:
- Return strict JSON ONLY matching:
{
  "inferredTopic": string,
  "segments": [{ "startSeconds": number, "endSeconds": number, "text": string }],
  "cuts": [{ "startSeconds": number, "endSeconds": number, "reason": "silence" | "filler_um" | "filler_uh" | "filler_em" | "filler_like" }],
  "suggestedKeywords": [{ "keyword": string, "atSeconds": number, "mediaPreference": "image" | "video" | "auto", "reason": string }]
}
- Use accurate technical spelling (e.g. AWS, IAM, S3, Glacier, Lambda, Docker, Kubernetes, CI/CD, API).
- All timestamps must be strictly within 0..${durationSec.toFixed(1)}.
- If there is no intelligible speech, return { "inferredTopic": "", "segments": [], "cuts": [], "suggestedKeywords": [] }.`;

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
      const suggestedKeywords = sanitizeSuggestedKeywords(
        rawJson.suggestedKeywords,
        durationSec,
        10
      );
      const inferredTopic =
        typeof rawJson.inferredTopic === "string"
          ? rawJson.inferredTopic.trim().slice(0, 300)
          : "";

      return {
        segments,
        cuts,
        suggestedKeywords,
        inferredTopic,
        modelUsed: model,
      };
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

/**
 * Reads an edited subtitle transcript so Gemini understands the full video context
 * and automatically selects the best words/phrases that need on-screen image pop-ups.
 */
export async function analyzeCaptionsForKeywords(
  request: {
    segments: SubtitleSegment[];
    videoDurationSeconds: number;
    videoTopic?: string;
  },
  apiKey: string
): Promise<{
  inferredTopic: string;
  suggestedTitle: string;
  suggestedKeywords: SuggestedKeywordHint[];
  modelUsed: string;
}> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is not configured in .env.");
  }

  const durationSec = clamp(Number(request.videoDurationSeconds) || 60, 1, 1800);
  const formattedTranscript = formatTranscriptForPrompt(request.segments, 350);
  const targetCount = durationSec > 240 ? "6 to 10" : durationSec > 90 ? "4 to 7" : "3 to 5";

  const prompt = `Read this timestamped video transcript carefully, understand the core message and every technical/visual concept being taught, and return strict JSON:

DURATION: ${durationSec.toFixed(1)} seconds
${request.videoTopic?.trim() ? `CREATOR TOPIC NOTE: "${request.videoTopic.trim()}"\n` : ""}
TRANSCRIPT:
${formattedTranscript}

Return strict JSON ONLY:
{
  "inferredTopic": "1-2 clear sentences summarizing what this video teaches based on the captions",
  "suggestedTitle": "Short punchy video title (3 to 7 words)",
  "suggestedKeywords": [
    {
      "keyword": "Exact spoken word or short phrase from transcript (e.g. 'S3 Glacier', 'Load Balancer', 'IAM Policy')",
      "atSeconds": number,
      "mediaPreference": "image",
      "reason": "Short explanation of why a visual pop-up helps viewers understand this moment"
    }
  ]
}

Rules:
- Select ${targetCount} high-value visual keywords spread across different timestamps in the transcript (0..${durationSec.toFixed(1)}).
- Choose concrete tools, systems, cost comparisons, architectures, metrics, or visual objects mentioned in the captions — never filler words like "really" or "today".
- Set "atSeconds" to the exact spoken startSeconds from the matching transcript line.`;

  let lastError = "Gemini caption analysis failed.";

  for (const model of TRANSCRIPTION_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    try {
      const res = await postJsonIPv4(
        endpoint,
        { "x-goog-api-key": apiKey.trim() },
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        },
        60000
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
        lastError = `Gemini (${model}) returned empty caption analysis.`;
        continue;
      }

      const rawJson = extractJsonObject(text);
      const inferredTopic =
        typeof rawJson.inferredTopic === "string"
          ? rawJson.inferredTopic.trim().slice(0, 300)
          : "";
      const suggestedTitle =
        typeof rawJson.suggestedTitle === "string"
          ? rawJson.suggestedTitle.trim().slice(0, 120)
          : "";
      const suggestedKeywords = sanitizeSuggestedKeywords(
        rawJson.suggestedKeywords,
        durationSec,
        10
      );

      return {
        inferredTopic,
        suggestedTitle,
        suggestedKeywords,
        modelUsed: model,
      };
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
