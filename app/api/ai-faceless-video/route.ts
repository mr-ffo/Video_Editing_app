import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { extractJsonObject, postJsonIPv4 } from "../../../src/lib/geminiHttp";
import bundledAssets from "../../../src/data/bundledAssets.json";
import {
  formatStyleSheetForPrompt,
  getStyleSheetById,
} from "../../../src/data/styleSheetPresets";
import type { AspectRatio } from "../../../src/types/scene";
import type {
  FacelessScene,
  FacelessSceneType,
  FacelessSfxKind,
  FacelessVideoPlan,
} from "../../../src/types/styleSheet";

export const maxDuration = 60;

const GEMINI_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-flash-latest",
  "gemini-3.1-pro-preview",
];

const VALID_SCENE_TYPES: FacelessSceneType[] = [
  "hook",
  "stat",
  "gauge",
  "chart",
  "bullets",
  "flow",
  "code",
  "quote",
  "cta",
  "kinetic",
  "scramble",
];

const VALID_SFX: FacelessSfxKind[] = ["impact", "whoosh", "pop", "none"];

interface BundledAssetEntry {
  id: string;
  title: string;
  summary: string;
  provider: string;
  theme: string;
  src: string;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "into", "over",
  "more", "than", "when", "what", "will", "make", "just", "like", "have", "they",
  "about", "been", "most", "some", "also", "very", "only", "here", "does",
]);

function pickBundledAssetForScene(text: string, usedIds: Set<string>): string | null {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  if (tokens.length === 0) return null;

  let best: BundledAssetEntry | null = null;
  let bestScore = 0;

  for (const entry of bundledAssets as BundledAssetEntry[]) {
    if (usedIds.has(entry.id)) continue;
    const hay = `${entry.title} ${entry.summary} ${entry.theme}`.toLowerCase();
    let score = 0;
    for (const t of tokens) {
      if (entry.title.toLowerCase().includes(t)) score += 3;
      else if (hay.includes(t)) score += 1;
    }
    if (entry.provider === "illos") score += 0.5; // prefer animated Illos SVGs slightly
    if (score > bestScore && score >= 3) {
      bestScore = score;
      best = entry;
    }
  }

  if (!best) return null;
  usedIds.add(best.id);
  return best.src;
}

function buildFreeVisualUrl(prompt: string, aspectRatio: AspectRatio, seed: number): string {
  const w = aspectRatio === "16:9" ? 1280 : aspectRatio === "1:1" ? 1024 : 768;
  const h = aspectRatio === "9:16" ? 1024 : aspectRatio === "1:1" ? 1024 : 720;
  const clean = encodeURIComponent(
    `${prompt.trim()}, dark moody cinematic lighting, ultra clean modern editorial photography, sharp focus, no text, no watermark`
  );
  return `https://image.pollinations.ai/prompt/${clean}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
}

function sanitizeFacelessPlan(
  raw: Record<string, unknown>,
  aspectRatio: AspectRatio,
  styleSheetId: string,
  customStyleNotes?: string,
  enableSfx: boolean = true,
  showAvatar: boolean = false,
  enableMusic: boolean = true,
  enableVoiceover: boolean = true,
  voiceName: string = "en-US-AndrewNeural"
): FacelessVideoPlan {
  const baseStyle = getStyleSheetById(styleSheetId);
  const styleSheet = {
    ...baseStyle,
    enableSfx,
    customNotes: customStyleNotes?.trim() || undefined,
  };

  const usedBundledIds = new Set<string>();
  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const scenes: FacelessScene[] = rawScenes
    .slice(0, 50)
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .map((s, idx) => {
      const sceneType = VALID_SCENE_TYPES.includes(s.sceneType as FacelessSceneType)
        ? (s.sceneType as FacelessSceneType)
        : idx === 0
          ? "hook"
          : "bullets";
      const sfx = VALID_SFX.includes(s.sfx as FacelessSfxKind)
        ? (s.sfx as FacelessSfxKind)
        : sceneType === "hook" || sceneType === "cta" || sceneType === "kinetic"
          ? "impact"
          : sceneType === "stat" || sceneType === "flow" || sceneType === "gauge" || sceneType === "scramble"
            ? "whoosh"
            : "pop";
      const dur = Number(s.durationSeconds);
      const durationSeconds = Number.isFinite(dur) ? Math.min(18, Math.max(2.5, dur)) : 5.0;
      const headline =
        typeof s.headline === "string" && s.headline.trim()
          ? s.headline.trim().slice(0, 90)
          : `Scene ${idx + 1}`;
      const subtext =
        typeof s.subtext === "string" && s.subtext.trim()
          ? s.subtext.trim().slice(0, 160)
          : undefined;
      const narration =
        typeof s.narration === "string" && s.narration.trim()
          ? s.narration.trim().slice(0, 260)
          : [headline, subtext].filter(Boolean).join(". ");
      const visualPrompt =
        typeof s.visualPrompt === "string" && s.visualPrompt.trim()
          ? s.visualPrompt.trim().slice(0, 200)
          : headline;
      const eyebrow = typeof s.eyebrow === "string" && s.eyebrow.trim() ? s.eyebrow.trim().slice(0, 40) : undefined;
      const bundledMatch = pickBundledAssetForScene(
        `${eyebrow || ""} ${headline} ${visualPrompt} ${narration}`,
        usedBundledIds
      );

      return {
        id: `fm-${idx + 1}`,
        sceneType,
        eyebrow,
        headline,
        subtext,
        highlightWord:
          typeof s.highlightWord === "string" && s.highlightWord.trim()
            ? s.highlightWord.trim().slice(0, 28)
            : undefined,
        narration,
        visualPrompt,
        imageSrc: bundledMatch || buildFreeVisualUrl(visualPrompt, aspectRatio, 100 + idx * 17),
        items: Array.isArray(s.items)
          ? s.items.map((x) => String(x).trim()).filter(Boolean).slice(0, 5)
          : undefined,
        metricValue:
          typeof s.metricValue === "string" && s.metricValue.trim()
            ? s.metricValue.trim().slice(0, 18)
            : undefined,
        metricLabel:
          typeof s.metricLabel === "string" && s.metricLabel.trim()
            ? s.metricLabel.trim().slice(0, 120)
            : undefined,
        scoreMax:
          typeof s.scoreMax === "number" && Number.isFinite(s.scoreMax) && s.scoreMax > 0
            ? s.scoreMax
            : undefined,
        codeLines: Array.isArray(s.codeLines)
          ? s.codeLines.map((x) => String(x)).slice(0, 7)
          : undefined,
        durationSeconds: Number(durationSeconds.toFixed(1)),
        sfx,
      };
    });

  const safeScenes = scenes.length > 0 ? scenes : [
    {
      id: "fm-1",
      sceneType: "hook" as const,
      eyebrow: "KEY INSIGHT",
      headline: String(raw.title || "Watch This"),
      subtext: String(raw.summary || "Created with Syntax Ops Studio"),
      narration: String(raw.title || "Watch this quick breakdown."),
      visualPrompt: String(raw.title || "modern technology abstract dark lighting"),
      imageSrc: buildFreeVisualUrl(String(raw.title || "modern technology dark"), aspectRatio, 101),
      durationSeconds: 4,
      sfx: "impact" as const,
    },
  ];

  const totalDurationSeconds = Number(
    safeScenes.reduce((acc, s) => acc + s.durationSeconds, 0).toFixed(1)
  );

  return {
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 60) : "Motion Video",
    summary: typeof raw.summary === "string" && raw.summary.trim() ? raw.summary.trim() : "AI-generated faceless motion graphics video.",
    aspectRatio,
    totalDurationSeconds,
    styleSheet,
    showAvatar,
    enableMusic,
    musicVolume: 0.12,
    enableVoiceover,
    voiceName,
    scenes: safeScenes,
  };
}

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing from server environment variables." },
        { status: 500 }
      );
    }

    let body: {
      prompt?: unknown;
      audience?: unknown;
      durationSeconds?: unknown;
      aspectRatio?: unknown;
      styleSheetId?: unknown;
      customStyleNotes?: unknown;
      enableSfx?: unknown;
      showAvatar?: unknown;
      enableMusic?: unknown;
      enableVoiceover?: unknown;
      voiceName?: unknown;
      strictScript?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      return NextResponse.json(
        { error: "Please describe what your motion video should be about." },
        { status: 400 }
      );
    }

    const audience = typeof body.audience === "string" ? body.audience.trim() : "tech & cloud learners";
    const targetDuration = Math.min(300, Math.max(12, Number(body.durationSeconds) || 30));
    const aspectRatio: AspectRatio =
      body.aspectRatio === "16:9" || body.aspectRatio === "1:1" ? body.aspectRatio : "9:16";
    const styleSheetId =
      typeof body.styleSheetId === "string" ? body.styleSheetId : "keynote-blue";
    const customStyleNotes =
      typeof body.customStyleNotes === "string" ? body.customStyleNotes.trim() : undefined;
    const enableSfx = body.enableSfx !== false;
    const showAvatar = Boolean(body.showAvatar);
    const enableMusic = body.enableMusic !== false;
    const enableVoiceover = body.enableVoiceover !== false;
    const voiceName =
      typeof body.voiceName === "string" && body.voiceName.trim()
        ? body.voiceName.trim()
        : "en-US-AndrewNeural";

    const wordCount = prompt.split(/\s+/).filter(Boolean).length;
    const strictScript =
      typeof body.strictScript === "boolean"
        ? body.strictScript
        : wordCount >= 35 || prompt.includes("\n");

    const styleSheet = getStyleSheetById(styleSheetId);
    const styleGuideText = formatStyleSheetForPrompt(styleSheet, customStyleNotes);
    const sceneCount = strictScript
      ? Math.min(45, Math.max(3, Math.ceil(wordCount / 16)))
      : targetDuration <= 60
        ? Math.min(14, Math.max(4, Math.round(targetDuration / 4)))
        : Math.min(40, Math.max(12, Math.round(targetDuration / 7.5)));

    const strictRules = strictScript
      ? `
STRICT VERBATIM SCRIPT MODE (CRITICAL):
- The user pasted their EXACT script. You MUST follow it word-for-word in order!
- Split the user's exact script into logical beats/sentences across the scenes.
- Each scene's "narration" field MUST contain the EXACT verbatim wording from that part of the user's script — DO NOT rewrite, DO NOT paraphrase, DO NOT invent new claims, DO NOT skip sentences, and DO NOT add extra intro/outro lines not in the script.
- Each scene's "headline" must summarize ONLY the words from that exact beat (short punchy phrase taken from their words).
- Set "durationSeconds" realistically for speaking that exact sentence aloud (~2.5 words per second, min 2.5s).`
      : `
CREATIVE TOPIC MODE:
- Write a crisp, engaging spoken "narration" sentence for EACH scene matching durationSeconds (~2.5 words/sec).`;

    const geminiPrompt = `You are a world-class motion graphics director creating a high-retention FACELESS animated video (kinetic typography, realistic cinematic imagery, stats, gauges, charts, step cards, flow diagrams, and code snippets).

${strictScript ? "EXACT USER SCRIPT (DO NOT ALTER WORDING):" : "VIDEO TOPIC BRIEF:"}
"""
${prompt}
"""
- Target Audience: ${audience}
- Format: ${aspectRatio}
- Target Scene Count: ~${sceneCount} scenes (target total ~${targetDuration}s)
${strictRules}

${styleGuideText}

RULES (TASTE-SKILL + IMPECCABLE ART DIRECTION):
1. Return STRICT JSON only (no markdown fences, no commentary).
2. Mix scene types for high-energy visual variety: "hook", "kinetic" (stacked beat-drop words — great for punchy statements!), "scramble" (cyber decrypt reveal — great for secrets/tech terms!), "stat", "gauge", "chart", "bullets", "flow", "code", "quote", "cta". NEVER use the same "sceneType" twice in a row (anti-slop pacing). Include at least one "kinetic" or "scramble" scene for energy.
3. Anti-AI-slop headline rule: Keep EVERY "headline" crisp (3–7 words max, high visual contrast, zero filler clichés like "unlock the power", "game-changer", or "dive deep"). Put extra context into "subtext" or "narration".
4. Pick 1 strong "highlightWord" that appears verbatim inside "headline" (never a stop word like "the", "and", "is").
5. Vary "durationSeconds" intentionally for human rhythm (e.g., 2.8s fast hook/kinetic, 4.5s–6.5s explanatory body, 3.5s punchy CTA) — never make 3 scenes in a row identical length.
6. Write a vivid photorealistic "visualPrompt" for EACH scene describing a dark, modern, cinematic photo/illustration matching that exact scene (no text inside the image).
7. Assign fitting "sfx": "impact" (hook/cta/kinetic), "whoosh" (stat/flow/gauge/chart/scramble), or "pop" (bullets/code).

JSON SCHEMA:
{
  "title": "Short crisp title (max 4 words)",
  "summary": "1 sentence describing the motion video",
  "scenes": [
    {
      "sceneType": "hook",
      "eyebrow": "SHORT BADGE",
      "headline": "Stop Doing This Mistake",
      "highlightWord": "Mistake",
      "subtext": "One punchy supporting line",
      "narration": "Most engineers make this exact mistake and waste hours every week.",
      "visualPrompt": "software engineer working late at dark sleek desk with glowing blue monitors",
      "durationSeconds": 4.0,
      "sfx": "impact"
    },
    {
      "sceneType": "gauge",
      "eyebrow": "RETENTION SCORE",
      "headline": "Boost Your Reach",
      "highlightWord": "Reach",
      "metricValue": "92",
      "scoreMax": 100,
      "metricLabel": "Average retention with visual storytelling",
      "narration": "Switching to visual motion scenes pushes viewer retention way higher.",
      "visualPrompt": "abstract glowing neon data dashboard floating in dark minimalist room",
      "durationSeconds": 4.0,
      "sfx": "whoosh"
    },
    {
      "sceneType": "stat",
      "eyebrow": "COST PER VIDEO",
      "headline": "Cut Cloud Waste",
      "metricValue": "$0",
      "metricLabel": "Free cloud rendering",
      "narration": "Best part? You can render everything in the cloud for zero dollars.",
      "visualPrompt": "modern minimalist cloud server rack illuminated with soft blue LED lights",
      "durationSeconds": 4.0,
      "sfx": "whoosh"
    },
    {
      "sceneType": "cta",
      "eyebrow": "FOLLOW FOR MORE",
      "headline": "Try It Today",
      "highlightWord": "Today",
      "subtext": "Save this for your next project.",
      "narration": "Save this video and build your first automated clip today.",
      "visualPrompt": "futuristic sleek creator studio desk with microphone and soft rim lighting",
      "durationSeconds": 3.5,
      "sfx": "impact"
    }
  ]
}`;

    let lastError = "";
    for (const model of GEMINI_MODELS) {
      try {
        const res = await postJsonIPv4(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {},
          {
            contents: [{ parts: [{ text: geminiPrompt }] }],
            generationConfig: {
              temperature: strictScript ? 0.2 : 0.7,
              responseMimeType: "application/json",
            },
          },
          58000
        );

        if (res.status < 200 || res.status >= 300) {
          lastError = `${model}: HTTP ${res.status}`;
          continue;
        }

        const data = JSON.parse(res.bodyText) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const parsed = extractJsonObject(rawText);
        if (!parsed) {
          lastError = `${model}: could not parse JSON`;
          continue;
        }

        const plan = sanitizeFacelessPlan(
          parsed,
          aspectRatio,
          styleSheetId,
          customStyleNotes,
          enableSfx,
          showAvatar,
          enableMusic,
          enableVoiceover,
          voiceName
        );

        return NextResponse.json({ success: true, plan, modelUsed: model });
      } catch (err) {
        lastError = `${model}: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    return NextResponse.json(
      { error: `Failed to generate motion video storyboard (${lastError}).` },
      { status: 500 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
