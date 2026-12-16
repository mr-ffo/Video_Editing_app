import type {
  HookAnalysisResult,
  OpeningHookOption,
  SubtitleSegment,
} from "../types/aiEdit";
import { extractJsonObject, postJsonIPv4 } from "./geminiHttp";
import { formatTranscriptForPrompt } from "./geminiTranscriber";

const HOOK_MODELS = [
  "gemini-3-flash-preview",
  "gemini-flash-latest",
  "gemini-3.1-flash-lite",
];

export interface AnalyzeHooksRequest {
  speakerName?: string;
  speakerRole?: string;
  videoTopic: string;
  videoDurationSeconds: number;
  transcript?: SubtitleSegment[];
}

/**
 * Analyzes edited spoken captions and topic to generate:
 * 1) Multiple high-retention opening hook lines (Curiosity, Bold Outcome, Contrarian, Pain Point).
 * 2) Mid-video re-hook pattern-interrupt suggestions where viewer attention tends to dip.
 * 3) Creative "crazy edit" visual ideas synced to specific spoken moments.
 */
export async function analyzeHooksAndEditsWithGemini(
  req: AnalyzeHooksRequest,
  apiKey: string
): Promise<HookAnalysisResult> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is missing from .env.");
  }

  const maxSec = Math.max(5, Math.min(1800, Number(req.videoDurationSeconds) || 60));
  const transcriptBlock = formatTranscriptForPrompt(req.transcript, 100);

  const prompt = `You are a viral YouTube/Reels retention strategist & motion-graphics editor for ${req.speakerName || "a creator"} (${req.speakerRole || "Educator"}).
Analyze this ${maxSec.toFixed(0)}-second video's topic and FINAL EDITED CAPTIONS to boost viewer retention:

VIDEO TOPIC:
"${req.videoTopic}"

FINAL EDITED CAPTIONS:
${transcriptBlock}

Return strict JSON ONLY matching this exact schema:
{
  "openingLines": [
    { "style": "Curiosity Gap", "line": "Short punchy < 12 word opening hook" },
    { "style": "Bold Outcome", "line": "..." },
    { "style": "Contrarian", "line": "..." },
    { "style": "Mistake Warning", "line": "..." }
  ],
  "reHooks": [
    {
      "atSeconds": 18,
      "headline": "Short 3-6 word pattern-interrupt banner",
      "subtext": "Optional short curiosity teaser",
      "reason": "Why viewer retention dips here and how this re-hook keeps watching"
    }
  ],
  "crazyEditIdeas": [
    {
      "title": "Short edit idea name (e.g. 'Split-Screen Cost Graph + Punch Zoom')",
      "description": "Concrete visual/animation instruction the AI editor can execute right here",
      "atSeconds": 25
    }
  ]
}

Rules:
- Generate 4 distinct "openingLines".
- Generate 2 to 4 "reHooks" timed between 5s and ${Math.max(6, maxSec - 4)}s where topics transition or attention drops.
- Generate 3 specific "crazyEditIdeas" referencing real words/concepts from the captions above.`;

  let lastError = "Failed to analyze retention hooks.";

  for (const model of HOOK_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const res = await postJsonIPv4(
        endpoint,
        { "x-goog-api-key": apiKey.trim() },
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.5,
          },
        },
        25000
      );

      if (res.status < 200 || res.status >= 300) {
        lastError = `Gemini (${model}) returned ${res.status}`;
        if ([404, 429, 500, 502, 503, 504].includes(res.status)) continue;
        throw new Error(lastError);
      }

      const data = JSON.parse(res.bodyText) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) continue;

      const raw = extractJsonObject(text);

      const openingLines: OpeningHookOption[] = Array.isArray(raw.openingLines)
        ? raw.openingLines
            .filter(
              (o): o is Record<string, unknown> =>
                Boolean(o) && typeof o === "object" && typeof (o as Record<string, unknown>).line === "string"
            )
            .slice(0, 5)
            .map((o) => ({
              style: typeof o.style === "string" ? o.style.trim() : "Hook",
              line: String(o.line).trim(),
            }))
            .filter((o) => o.line.length > 0)
        : [];

      const reHooks = Array.isArray(raw.reHooks)
        ? raw.reHooks
            .filter(
              (r): r is Record<string, unknown> =>
                Boolean(r) && typeof r === "object" && typeof (r as Record<string, unknown>).headline === "string"
            )
            .slice(0, 5)
            .map((r) => ({
              atSeconds: Number(
                Math.min(Math.max(1, Number(r.atSeconds) || 12), Math.max(2, maxSec - 2)).toFixed(1)
              ),
              headline: String(r.headline).trim(),
              subtext: typeof r.subtext === "string" ? r.subtext.trim() : undefined,
              reason:
                typeof r.reason === "string" && r.reason.trim()
                  ? r.reason.trim()
                  : "Re-engages viewer attention during transition.",
            }))
        : [];

      const crazyEditIdeas = Array.isArray(raw.crazyEditIdeas)
        ? raw.crazyEditIdeas
            .filter(
              (c): c is Record<string, unknown> =>
                Boolean(c) && typeof c === "object" && typeof (c as Record<string, unknown>).title === "string"
            )
            .slice(0, 5)
            .map((c) => ({
              title: String(c.title).trim(),
              description:
                typeof c.description === "string" ? c.description.trim() : "",
              atSeconds: Number(
                Math.min(Math.max(0, Number(c.atSeconds) || 10), Math.max(1, maxSec - 2)).toFixed(1)
              ),
            }))
        : [];

      return {
        openingLines,
        reHooks,
        crazyEditIdeas,
        modelUsed: model,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      if (msg.includes("timed out") || msg.includes("404") || msg.includes("503")) {
        continue;
      }
      throw err;
    }
  }

  throw new Error(lastError);
}
