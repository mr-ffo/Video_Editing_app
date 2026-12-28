import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { extractJsonObject, postJsonIPv4 } from "../../../src/lib/geminiHttp";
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
  "bullets",
  "flow",
  "code",
  "quote",
  "cta",
];

const VALID_SFX: FacelessSfxKind[] = ["impact", "whoosh", "pop", "none"];

function sanitizeFacelessPlan(
  raw: Record<string, unknown>,
  aspectRatio: AspectRatio,
  styleSheetId: string,
  customStyleNotes?: string,
  enableSfx: boolean = true,
  showAvatar: boolean = false
): FacelessVideoPlan {
  const baseStyle = getStyleSheetById(styleSheetId);
  const styleSheet = {
    ...baseStyle,
    enableSfx,
    customNotes: customStyleNotes?.trim() || undefined,
  };

  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const scenes: FacelessScene[] = rawScenes
    .slice(0, 12)
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .map((s, idx) => {
      const sceneType = VALID_SCENE_TYPES.includes(s.sceneType as FacelessSceneType)
        ? (s.sceneType as FacelessSceneType)
        : idx === 0
          ? "hook"
          : "bullets";
      const sfx = VALID_SFX.includes(s.sfx as FacelessSfxKind)
        ? (s.sfx as FacelessSfxKind)
        : sceneType === "hook" || sceneType === "cta"
          ? "impact"
          : sceneType === "stat" || sceneType === "flow" || sceneType === "gauge"
            ? "whoosh"
            : "pop";
      const dur = Number(s.durationSeconds);
      const durationSeconds = Number.isFinite(dur) ? Math.min(10, Math.max(2, dur)) : 3.5;

      return {
        id: `fm-${idx + 1}`,
        sceneType,
        eyebrow: typeof s.eyebrow === "string" && s.eyebrow.trim() ? s.eyebrow.trim().slice(0, 40) : undefined,
        headline:
          typeof s.headline === "string" && s.headline.trim()
            ? s.headline.trim().slice(0, 90)
            : `Scene ${idx + 1}`,
        subtext: typeof s.subtext === "string" && s.subtext.trim() ? s.subtext.trim().slice(0, 160) : undefined,
        highlightWord:
          typeof s.highlightWord === "string" && s.highlightWord.trim()
            ? s.highlightWord.trim().slice(0, 28)
            : undefined,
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
    const targetDuration = Math.min(90, Math.max(12, Number(body.durationSeconds) || 30));
    const aspectRatio: AspectRatio =
      body.aspectRatio === "16:9" || body.aspectRatio === "1:1" ? body.aspectRatio : "9:16";
    const styleSheetId =
      typeof body.styleSheetId === "string" ? body.styleSheetId : "keynote-blue";
    const customStyleNotes =
      typeof body.customStyleNotes === "string" ? body.customStyleNotes.trim() : undefined;
    const enableSfx = body.enableSfx !== false;
    const showAvatar = Boolean(body.showAvatar);

    const styleSheet = getStyleSheetById(styleSheetId);
    const styleGuideText = formatStyleSheetForPrompt(styleSheet, customStyleNotes);
    const sceneCount = Math.min(10, Math.max(4, Math.round(targetDuration / 4)));

    const geminiPrompt = `You are a world-class motion graphics director creating a high-retention FACELESS animated video (no camera/presenter footage — pure kinetic typography, stats, step cards, flow diagrams, and code snippets).

VIDEO BRIEF:
- Topic / Script: "${prompt}"
- Target Audience: ${audience}
- Format: ${aspectRatio}
- Target Total Duration: ~${targetDuration} seconds (${sceneCount} scenes)

${styleGuideText}

RULES:
1. Return STRICT JSON only (no markdown fences, no commentary).
2. Create ${sceneCount} visually varied scenes whose "durationSeconds" sum to roughly ${targetDuration} seconds (each scene 2.5 to 5.5s).
3. First scene MUST be sceneType "hook" with a scroll-stopping headline (max 6 words).
4. Last scene MUST be sceneType "cta" with a punchy call to action.
5. Mix scene types for visual variety: "hook", "stat" (only real/general numbers or leave unverified numbers out), "bullets", "flow", "code" (when technical), "quote".
6. Pick 1 strong "highlightWord" that appears verbatim inside "headline".
7. Keep every line short and easily readable on a phone screen.
8. Assign fitting "sfx": "impact" (hook/cta/dramatic), "whoosh" (stat/flow), or "pop" (bullets/code).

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
      "durationSeconds": 3.5,
      "sfx": "impact"
    },
    {
      "sceneType": "bullets",
      "eyebrow": "3 STEPS",
      "headline": "How It Works",
      "items": ["Step one", "Step two", "Step three"],
      "durationSeconds": 4.5,
      "sfx": "pop"
    },
    {
      "sceneType": "flow",
      "eyebrow": "WORKFLOW",
      "headline": "From Idea To Export",
      "items": ["Prompt", "Animate", "Export MP4"],
      "durationSeconds": 4.0,
      "sfx": "whoosh"
    },
    {
      "sceneType": "stat",
      "eyebrow": "IMPACT",
      "headline": "Save Hours Weekly",
      "metricValue": "10x",
      "metricLabel": "Faster content creation",
      "durationSeconds": 3.5,
      "sfx": "whoosh"
    },
    {
      "sceneType": "code",
      "eyebrow": "COMMAND",
      "headline": "Run It In One Line",
      "codeLines": ["# deploy safely", "npm run build", "git push origin main"],
      "durationSeconds": 4.0,
      "sfx": "pop"
    },
    {
      "sceneType": "cta",
      "eyebrow": "FOLLOW FOR MORE",
      "headline": "Try It Today",
      "highlightWord": "Today",
      "subtext": "Save this for your next project.",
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
              temperature: 0.7,
              responseMimeType: "application/json",
            },
          },
          45000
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
          showAvatar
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
