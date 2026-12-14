import type { SubtitleSegment } from "../types/aiEdit";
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

    if (cleaned.length >= 300) break;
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
 * Formats timestamped subtitle segments cleanly for injection into the AI edit planner prompt.
 */
export function formatTranscriptForPrompt(
  segments: SubtitleSegment[] | undefined,
  maxLines = 120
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

/**
 * Calls Google Gemini multimodal audio API over IPv4 to produce timestamped subtitle segments.
 */
export async function transcribeAudioWithGemini(
  request: TranscribeAudioRequest,
  apiKey: string
): Promise<{ segments: SubtitleSegment[]; modelUsed: string }> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is not configured in .env.");
  }

  const durationSec = clamp(Number(request.videoDurationSeconds) || 60, 1, 1800);
  const topicHint = request.videoTopic?.trim()
    ? `Topic context (to spell technical terms/acronyms accurately): "${request.videoTopic.trim()}".\n`
    : "";

  const prompt = `Transcribe the spoken speech in this ${durationSec.toFixed(1)}-second audio track into natural, short, broadcast-style subtitle segments.
${topicHint}Rules:
- Return strict JSON ONLY with shape: { "segments": [{ "startSeconds": number, "endSeconds": number, "text": string }] }.
- Keep each segment concise (around 4 to 10 words, roughly 1.5 to 4.5 seconds long) so it reads cleanly as on-screen captions.
- Use accurate technical spelling (e.g. AWS, IAM, S3, Glacier, Lambda, Docker, Kubernetes, CI/CD, API).
- Omit filler noise or long silent gaps cleanly; only include actual speech.
- All startSeconds and endSeconds must be between 0 and ${durationSec.toFixed(1)}, strictly increasing, with startSeconds < endSeconds.
- If there is no intelligible speech in the audio, return { "segments": [] }.`;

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
        45000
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
      return { segments, modelUsed: model };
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
