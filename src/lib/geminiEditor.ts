import type {
  AiEditPlan,
  AiEditRequest,
  MediaPopupAnimation,
  MediaPopupCue,
  MediaPopupLayout,
} from "../types/aiEdit";
import type { KeywordCue } from "../types/callout";
import type { DiagramConfig } from "../types/diagram";
import { resolveKeyword } from "../components/callouts/keywordDictionary";
import { extractJsonObject, postJsonIPv4 } from "./geminiHttp";
import {
  formatTranscriptForPrompt,
  sanitizeSubtitles,
} from "./geminiTranscriber";

export { extractJsonObject };

const GEMINI_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-flash-latest",
  "gemini-3.1-pro-preview",
];

const VALID_LAYOUTS: MediaPopupLayout[] = [
  "card-top-right",
  "card-bottom-right",
  "card-left",
  "center-spotlight",
  "fullscreen-broll",
];

const VALID_ANIMATIONS: MediaPopupAnimation[] = [
  "pop",
  "slide-left",
  "slide-up",
  "zoom",
];

const clamp = (val: number, min: number, max: number) =>
  Math.min(max, Math.max(min, val));

/**
 * Validates and normalizes Gemini's raw JSON plan against the actual uploaded media assets
 * and actual video duration so Remotion never receives invalid timings or missing assets.
 */
export function sanitizeAiEditPlan(
  raw: Record<string, unknown>,
  request: AiEditRequest,
  assetSrcMap: Record<string, string> = {}
): AiEditPlan {
  const totalSec = clamp(Number(request.videoDurationSeconds) || 60, 5, 1800);
  const speakerName = request.speakerName.trim() || "Presenter";
  const speakerRole = request.speakerRole.trim() || "Creator";

  const episodeTitle =
    typeof raw.episodeTitle === "string" && raw.episodeTitle.trim()
      ? raw.episodeTitle.trim()
      : request.videoTitle?.trim() || "Featured Episode";

  const summary =
    typeof raw.summary === "string" && raw.summary.trim()
      ? raw.summary.trim()
      : `Added intro title, speaker lower-third for ${speakerName}, keyword pop-ups, and timed media overlays for "${episodeTitle}".`;

  // 1. Intro Title Card
  const rawIntro = (raw.intro || {}) as Record<string, unknown>;
  const introAt = clamp(Number(rawIntro.atSeconds ?? 0), 0, Math.max(0, totalSec - 2));
  const introDur = clamp(Number(rawIntro.durationSeconds ?? 3.5), 1.5, Math.min(8, totalSec));

  // 2. Speaker Lower Third
  const rawSpeaker = (raw.lowerThird || {}) as Record<string, unknown>;
  const lowerAt = clamp(
    Number(rawSpeaker.atSeconds ?? Math.min(3.5, totalSec * 0.1)),
    0,
    Math.max(0, totalSec - 2)
  );
  const lowerDur = clamp(Number(rawSpeaker.durationSeconds ?? 5), 2, Math.min(10, totalSec));

  // 3. Media Popups (strictly grounded in the user's real uploaded assets!)
  const rawPopups = Array.isArray(raw.mediaPopups) ? raw.mediaPopups : [];
  const usedAssetIds = new Set<string>();
  const mediaPopups: MediaPopupCue[] = [];

  for (let i = 0; i < rawPopups.length; i++) {
    const item = rawPopups[i] as Record<string, unknown>;
    const assetId = typeof item.assetId === "string" ? item.assetId : "";
    const matchedAsset =
      request.mediaAssets.find((a) => a.id === assetId) ||
      request.mediaAssets[i];

    if (!matchedAsset || usedAssetIds.has(matchedAsset.id)) continue;
    usedAssetIds.add(matchedAsset.id);

    const layout = VALID_LAYOUTS.includes(item.layout as MediaPopupLayout)
      ? (item.layout as MediaPopupLayout)
      : i % 2 === 0
      ? "card-top-right"
      : "center-spotlight";

    const animation = VALID_ANIMATIONS.includes(item.animation as MediaPopupAnimation)
      ? (item.animation as MediaPopupAnimation)
      : "pop";

    const atSeconds = clamp(
      Number(item.atSeconds ?? Math.min(totalSec - 4, 8 + i * 10)),
      0,
      Math.max(0, totalSec - 1.5)
    );
    const durationSeconds = clamp(
      Number(item.durationSeconds ?? 4.5),
      1.5,
      Math.max(1.5, totalSec - atSeconds)
    );

    mediaPopups.push({
      id: `popup-${matchedAsset.id}`,
      assetId: matchedAsset.id,
      kind: matchedAsset.kind,
      src: assetSrcMap[matchedAsset.id] || "",
      fileName: matchedAsset.fileName,
      caption:
        typeof item.caption === "string" && item.caption.trim()
          ? item.caption.trim()
          : matchedAsset.userNote?.trim() || undefined,
      atSeconds: Number(atSeconds.toFixed(1)),
      durationSeconds: Number(durationSeconds.toFixed(1)),
      layout,
      animation,
      muted: matchedAsset.kind === "video",
      enabled: item.enabled !== false,
    });
  }

  // Ensure any uploaded asset Gemini didn't include still gets scheduled cleanly
  const unplacedAssets = request.mediaAssets.filter((a) => !usedAssetIds.has(a.id));
  unplacedAssets.forEach((asset, idx) => {
    const spreadStart = clamp(
      (totalSec / (request.mediaAssets.length + 1)) * (mediaPopups.length + idx + 1),
      2,
      Math.max(2, totalSec - 4)
    );
    mediaPopups.push({
      id: `popup-${asset.id}`,
      assetId: asset.id,
      kind: asset.kind,
      src: assetSrcMap[asset.id] || "",
      fileName: asset.fileName,
      caption: asset.userNote?.trim() || undefined,
      atSeconds: Number(spreadStart.toFixed(1)),
      durationSeconds: Math.min(4.5, Math.max(2, totalSec - spreadStart)),
      layout: (mediaPopups.length + idx) % 2 === 0 ? "card-top-right" : "card-bottom-right",
      animation: "pop",
      muted: asset.kind === "video",
      enabled: true,
    });
  });

  // Sort popups chronologically
  mediaPopups.sort((a, b) => a.atSeconds - b.atSeconds);

  // 4. Keyword / Text Pop-Up Callouts
  const rawCues = Array.isArray(raw.keywordCues) ? raw.keywordCues : [];
  const keywordCues: KeywordCue[] = rawCues
    .slice(0, 8)
    .map((c, idx) => {
      const cueObj = c as Record<string, unknown>;
      const kw =
        typeof cueObj.keyword === "string" && cueObj.keyword.trim()
          ? cueObj.keyword.trim()
          : "highlight";
      const resolved = resolveKeyword(kw);
      const atSeconds = clamp(
        Number(cueObj.atSeconds ?? 6 + idx * 7),
        1,
        Math.max(1, totalSec - 2)
      );
      const durSec = clamp(Number(cueObj.durationSeconds ?? 3), 1.5, 6);

      return {
        id: `ai-cue-${idx}-${kw.replace(/[^a-zA-Z0-9]/g, "")}`,
        keyword: kw,
        customLabel:
          typeof cueObj.customLabel === "string" && cueObj.customLabel.trim()
            ? cueObj.customLabel.trim()
            : resolved.label,
        badge:
          typeof cueObj.badge === "string" && cueObj.badge.trim()
            ? cueObj.badge.trim()
            : resolved.badge,
        customIcon:
          typeof cueObj.customIcon === "string" && cueObj.customIcon.trim()
            ? cueObj.customIcon.trim()
            : resolved.icon,
        color:
          typeof cueObj.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(cueObj.color.trim())
            ? cueObj.color.trim()
            : resolved.color,
        atSeconds: Number(atSeconds.toFixed(1)),
        durationFrames: Math.round(durSec * 30),
        position: {
          x: request.aspectRatio === "9:16" ? "10%" : idx % 2 === 0 ? "64%" : "8%",
          y: request.aspectRatio === "9:16" ? "16%" : "18%",
        },
      };
    });

  // 5. Optional Architecture Diagram (only if Gemini enabled it cleanly)
  const rawDiagram = raw.diagram as Record<string, unknown> | undefined;
  let diagram: AiEditPlan["diagram"] = undefined;
  if (rawDiagram && rawDiagram.enabled === true) {
    const diagAt = clamp(
      Number(rawDiagram.atSeconds ?? Math.max(6, totalSec * 0.4)),
      2,
      Math.max(2, totalSec - 4)
    );
    const diagDur = clamp(
      Number(rawDiagram.durationSeconds ?? 6),
      3,
      Math.max(3, totalSec - diagAt)
    );

    let config: DiagramConfig | undefined = undefined;
    if (
      rawDiagram.config &&
      typeof rawDiagram.config === "object" &&
      Array.isArray((rawDiagram.config as Record<string, unknown>).nodes)
    ) {
      const rc = rawDiagram.config as Record<string, unknown>;
      const rawNodes = (rc.nodes as Array<Record<string, unknown>>).slice(0, 5);
      const nodes = rawNodes.map((n, idx) => ({
        id: typeof n.id === "string" && n.id ? n.id : `node-${idx + 1}`,
        label: typeof n.label === "string" && n.label ? n.label : `Step ${idx + 1}`,
        subtitle: typeof n.subtitle === "string" ? n.subtitle : undefined,
        variant: (["primary", "accent", "highlight", "neutral"].includes(String(n.variant))
          ? n.variant
          : idx === 0
          ? "primary"
          : "accent") as "primary" | "accent" | "highlight" | "neutral",
        delayFrames: idx * 20 + 10,
      }));
      const rawConns = Array.isArray(rc.connections)
        ? (rc.connections as Array<Record<string, unknown>>)
        : [];
      const nodeIds = new Set(nodes.map((n) => n.id));
      const connections = rawConns
        .filter(
          (conn) =>
            typeof conn.sourceId === "string" &&
            typeof conn.targetId === "string" &&
            nodeIds.has(conn.sourceId) &&
            nodeIds.has(conn.targetId)
        )
        .map((conn, idx) => ({
          id: `conn-${idx + 1}`,
          sourceId: String(conn.sourceId),
          targetId: String(conn.targetId),
          label: typeof conn.label === "string" ? conn.label : undefined,
          showArrow: true,
          animatedDataFlow: true,
          startDelayFrames: idx * 20 + 20,
          drawDurationFrames: 18,
        }));

      if (nodes.length >= 2) {
        config = {
          title:
            typeof rawDiagram.title === "string" && rawDiagram.title.trim()
              ? rawDiagram.title.trim()
              : "System Overview",
          nodes,
          connections,
        };
      }
    }

    diagram = {
      enabled: true,
      title:
        typeof rawDiagram.title === "string" && rawDiagram.title.trim()
          ? rawDiagram.title.trim()
          : "Workflow Architecture",
      atSeconds: Number(diagAt.toFixed(1)),
      durationSeconds: Number(diagDur.toFixed(1)),
      config,
    };
  }

  // 6. Optional Metrics Card
  const rawMetrics = raw.metrics as Record<string, unknown> | undefined;
  let metrics: AiEditPlan["metrics"] = undefined;
  if (rawMetrics && rawMetrics.enabled === true) {
    const mAt = clamp(
      Number(rawMetrics.atSeconds ?? Math.max(8, totalSec * 0.65)),
      2,
      Math.max(2, totalSec - 4)
    );
    const mDur = clamp(
      Number(rawMetrics.durationSeconds ?? 5),
      3,
      Math.max(3, totalSec - mAt)
    );
    metrics = {
      enabled: true,
      title:
        typeof rawMetrics.title === "string" && rawMetrics.title.trim()
          ? rawMetrics.title.trim()
          : "Key Results",
      subtitle:
        typeof rawMetrics.subtitle === "string"
          ? rawMetrics.subtitle.trim()
          : undefined,
      atSeconds: Number(mAt.toFixed(1)),
      durationSeconds: Number(mDur.toFixed(1)),
    };
  }

  // 6b. Optional Animated Terminal Scene
  const rawTerminal = raw.terminal as Record<string, unknown> | undefined;
  let terminal: AiEditPlan["terminal"] = undefined;
  if (rawTerminal && rawTerminal.enabled === true) {
    const tAt = clamp(
      Number(rawTerminal.atSeconds ?? Math.max(8, totalSec * 0.5)),
      2,
      Math.max(2, totalSec - 4)
    );
    const tDur = clamp(
      Number(rawTerminal.durationSeconds ?? 6),
      3,
      Math.max(3, totalSec - tAt)
    );
    const rawCmds = Array.isArray(rawTerminal.commands) ? rawTerminal.commands : [];
    const commands = rawCmds
      .slice(0, 3)
      .map((c) => {
        const obj = c as Record<string, unknown>;
        return {
          command:
            typeof obj.command === "string" && obj.command.trim()
              ? obj.command.trim()
              : "echo \"Hello World\"",
          output: Array.isArray(obj.output)
            ? obj.output.map((o) => String(o)).slice(0, 4)
            : [],
        };
      });

    if (commands.length > 0) {
      terminal = {
        enabled: true,
        title:
          typeof rawTerminal.title === "string" && rawTerminal.title.trim()
            ? rawTerminal.title.trim()
            : "bash",
        heading:
          typeof rawTerminal.heading === "string" && rawTerminal.heading.trim()
            ? rawTerminal.heading.trim()
            : "Terminal Demo",
        commands,
        atSeconds: Number(tAt.toFixed(1)),
        durationSeconds: Number(tDur.toFixed(1)),
      };
    }
  }

  // 7. Optional Outro Card
  const rawOutro = raw.outro as Record<string, unknown> | undefined;
  const outroEnabled = rawOutro ? rawOutro.enabled !== false : totalSec >= 20;
  const outroDur = clamp(Number(rawOutro?.durationSeconds ?? 3), 2, Math.min(6, totalSec));
  const outroAt = clamp(
    Number(rawOutro?.atSeconds ?? Math.max(0, totalSec - outroDur)),
    0,
    Math.max(0, totalSec - 1.5)
  );

  const outro: AiEditPlan["outro"] = {
    enabled: outroEnabled,
    title:
      typeof rawOutro?.title === "string" && rawOutro.title.trim()
        ? rawOutro.title.trim()
        : `${speakerName} • Thanks for Watching`,
    atSeconds: Number(outroAt.toFixed(1)),
    durationSeconds: Number(outroDur.toFixed(1)),
  };

  // Split-screen intervals only when a diagram, metrics, or terminal scene is active
  const splitScreenIntervals = [];
  if (diagram?.enabled) {
    splitScreenIntervals.push({
      startFrame: Math.round(diagram.atSeconds * 30),
      restoreFrame: Math.round((diagram.atSeconds + diagram.durationSeconds) * 30),
      mode: "bottom" as const,
    });
  }
  if (metrics?.enabled) {
    splitScreenIntervals.push({
      startFrame: Math.round(metrics.atSeconds * 30),
      restoreFrame: Math.round((metrics.atSeconds + metrics.durationSeconds) * 30),
      mode: "bottom" as const,
    });
  }
  if (terminal?.enabled) {
    splitScreenIntervals.push({
      startFrame: Math.round(terminal.atSeconds * 30),
      restoreFrame: Math.round((terminal.atSeconds + terminal.durationSeconds) * 30),
      mode: "bottom" as const,
    });
  }

  const rawRate = Number(raw.playbackRate ?? 1.0);
  const playbackRate = clamp(Number.isFinite(rawRate) ? rawRate : 1.0, 0.9, 1.3);

  const rawTranscriptSource =
    Array.isArray(request.transcript) && request.transcript.length > 0
      ? request.transcript
      : Array.isArray(request.previousPlan?.subtitles) &&
          request.previousPlan.subtitles.length > 0
        ? request.previousPlan.subtitles
        : raw.subtitles;
  const subtitles = sanitizeSubtitles(rawTranscriptSource, totalSec);
  const subtitlesEnabled =
    subtitles.length > 0 ? raw.subtitlesEnabled !== false : false;

  return {
    summary,
    episodeTitle,
    videoDurationSeconds: totalSec,
    aspectRatio: request.aspectRatio || "16:9",
    intro: {
      enabled: rawIntro.enabled !== false,
      title:
        typeof rawIntro.title === "string" && rawIntro.title.trim()
          ? rawIntro.title.trim()
          : episodeTitle,
      subtitle:
        typeof rawIntro.subtitle === "string" ? rawIntro.subtitle.trim() : undefined,
      atSeconds: Number(introAt.toFixed(1)),
      durationSeconds: Number(introDur.toFixed(1)),
    },
    lowerThird: {
      enabled: rawSpeaker.enabled !== false,
      name:
        typeof rawSpeaker.name === "string" && rawSpeaker.name.trim()
          ? rawSpeaker.name.trim()
          : speakerName,
      role:
        typeof rawSpeaker.role === "string" && rawSpeaker.role.trim()
          ? rawSpeaker.role.trim()
          : speakerRole,
      atSeconds: Number(lowerAt.toFixed(1)),
      durationSeconds: Number(lowerDur.toFixed(1)),
    },
    mediaPopups,
    keywordCues,
    subtitlesEnabled,
    subtitles,
    diagram,
    metrics,
    terminal,
    outro,
    splitScreenIntervals,
    playbackRate,
  };
}

function buildGeminiPrompt(req: AiEditRequest): string {
  const assetsDescription =
    req.mediaAssets.length > 0
      ? req.mediaAssets
          .map(
            (a, i) =>
              `  ${i + 1}. id="${a.id}", kind="${a.kind}", fileName="${a.fileName}", userNote="${a.userNote || "none"}"`
          )
          .join("\n")
      : "  (none uploaded)";

  const transcriptBlock = formatTranscriptForPrompt(req.transcript);
  const hasTranscript = Array.isArray(req.transcript) && req.transcript.length > 0;

  const revisionSection =
    req.revisionInstruction && req.previousPlan
      ? `
REVISION MODE:
The creator reviewed your previous edit plan and requested this change:
"${req.revisionInstruction}"

Previous JSON plan:
${JSON.stringify({ ...req.previousPlan, subtitles: undefined }, null, 2)}

Apply the user's requested adjustment while preserving any uploaded mediaAssets and staying inside 0..${req.videoDurationSeconds} seconds.`
      : "";

  return `You are a professional AI video editor for SyntaxOps Studio.
Create a clean, well-paced video edit timeline in JSON format for a ${req.videoDurationSeconds}-second (${req.aspectRatio}) video.

CREATOR DETAILS:
- Name: ${req.speakerName}
- What they do (Role): ${req.speakerRole}
- Video Title (optional): ${req.videoTitle || "(generate a crisp, engaging title)"}
- What the video is about:
"${req.videoTopic}"

SPOKEN VIDEO TRANSCRIPT (with timestamps — use this as ground truth for WHAT is actually said and WHEN):
${transcriptBlock}

UPLOADED PICTURES / VIDEO POP-UPS TO INCLUDE:
${assetsDescription}

EXTRA POP-UP / GRAPHIC NOTES FROM CREATOR:
"${req.additionalPopupNotes || "none"}"
${revisionSection}

RULES:
1. All timestamps ("atSeconds") + "durationSeconds" MUST fit strictly between 0 and ${req.videoDurationSeconds} seconds.
2. Place the intro title at 0s (duration ~3-3.5s) and the speaker lower-third right when they introduce themselves or right after the intro (~3s, duration ~4.5-5s) featuring the creator's exact name and role.
3. MUST place EVERY uploaded asset from UPLOADED PICTURES / VIDEO POP-UPS above into "mediaPopups" using its EXACT "assetId".${hasTranscript ? " Look at the SPOKEN VIDEO TRANSCRIPT above and place each popup at the EXACT \"atSeconds\" timestamp where the speaker discusses its matching subject or note." : ""} Write a clear, concise "caption" for each popup. Avoid overlapping two mediaPopups at the exact same time unless necessary.
   - Allowed "layout": "card-top-right", "card-bottom-right", "card-left", "center-spotlight", "fullscreen-broll"
   - Allowed "animation": "pop", "slide-left", "slide-up", "zoom"
4. Add 2 to 5 relevant "keywordCues" (short 1-4 word text pop-up callouts highlighting key technical terms or concepts ACTUALLY SPOKEN in the transcript, triggered at the exact "atSeconds" when the speaker says them). Never invent unrelated keywords that aren't spoken or requested.
5. Set "diagram.enabled" to true ONLY if the spoken transcript or creator prompt actually explains a technical architecture, multi-step workflow, or pipeline (or if explicitly requested), and place "atSeconds" right when they explain it using ONLY the exact services/concepts mentioned (NOT generic unrelated services). Otherwise set "diagram": { "enabled": false, "title": "", "atSeconds": 0, "durationSeconds": 4 }.
6. Set "metrics.enabled" to true ONLY if the spoken transcript or creator prompt discusses numbers, savings, percentages, or benchmarks, timed right when mentioned. Otherwise set "metrics": { "enabled": false, "title": "", "atSeconds": 0, "durationSeconds": 4 }.
7. Set "terminal.enabled" to true ONLY if the spoken transcript or creator prompt discusses CLI commands, deployments, or code steps (or explicitly requested), timed right when mentioned. Otherwise set "terminal": { "enabled": false, "title": "", "commands": [], "atSeconds": 0, "durationSeconds": 4 }.
8. Include an "outro" in the final 3 seconds unless videoDurationSeconds < 12.
9. Set "subtitlesEnabled": ${hasTranscript ? "true" : "false"}.

Return STRICT JSON matching this schema (no markdown commentary):
{
  "summary": "1-2 friendly sentences summarizing the edits made",
  "episodeTitle": "Short punchy title",
  "subtitlesEnabled": ${hasTranscript ? "true" : "false"},
  "intro": { "enabled": true, "title": "...", "subtitle": "...", "atSeconds": 0, "durationSeconds": 3.5 },
  "lowerThird": { "enabled": true, "name": "${req.speakerName}", "role": "${req.speakerRole}", "atSeconds": 3.2, "durationSeconds": 5 },
  "mediaPopups": [
    {
      "assetId": "exact asset id",
      "caption": "Short overlay caption",
      "atSeconds": 10,
      "durationSeconds": 4.5,
      "layout": "card-top-right",
      "animation": "pop"
    }
  ],
  "keywordCues": [
    {
      "keyword": "key concept",
      "customLabel": "Display Title",
      "badge": "KEY POINT",
      "customIcon": "✨",
      "color": "#3b82f6",
      "atSeconds": 14,
      "durationSeconds": 3
    }
  ],
  "diagram": {
    "enabled": false,
    "title": "...",
    "atSeconds": 20,
    "durationSeconds": 6,
    "config": {
      "title": "...",
      "nodes": [{ "id": "n1", "label": "Step 1", "subtitle": "...", "variant": "primary" }],
      "connections": [{ "sourceId": "n1", "targetId": "n2", "label": "sends" }]
    }
  },
  "metrics": { "enabled": false, "title": "...", "subtitle": "...", "atSeconds": 28, "durationSeconds": 5 },
  "terminal": {
    "enabled": false,
    "title": "bash",
    "heading": "...",
    "atSeconds": 32,
    "durationSeconds": 6,
    "commands": [{ "command": "npm run deploy", "output": ["Deployed cleanly"] }]
  },
  "outro": { "enabled": true, "title": "...", "atSeconds": ${Math.max(0, req.videoDurationSeconds - 3)}, "durationSeconds": 3 },
  "playbackRate": 1.0
}`;
}

/**
 * Calls the Google Gemini API on the server to generate a structured Remotion edit plan.
 */
export async function generateAiEditWithGemini(
  request: AiEditRequest,
  apiKey: string,
  assetSrcMap: Record<string, string> = {}
): Promise<{ plan: AiEditPlan; modelUsed: string }> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is not configured in .env.");
  }

  const prompt = buildGeminiPrompt(request);
  let lastError = "Gemini API request failed.";

  for (const model of GEMINI_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    try {
      const res = await postJsonIPv4(
        endpoint,
        { "x-goog-api-key": apiKey.trim() },
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.35,
          },
        },
        25000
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
        lastError = `Gemini (${model}) returned an empty response.`;
        continue;
      }

      const rawJson = extractJsonObject(text);
      const plan = sanitizeAiEditPlan(rawJson, request, assetSrcMap);
      return { plan, modelUsed: model };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      // Retry next model on timeout or transient network error
      if (msg.includes("timed out") || msg.includes("404") || msg.includes("503")) {
        continue;
      }
      throw err;
    }
  }

  throw new Error(lastError);
}
