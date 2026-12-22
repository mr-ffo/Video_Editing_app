import type {
  AiEditPlan,
  AiEditRequest,
  AttentionAccent,
  AttentionWordCue,
  KeywordPopupRequest,
  MediaPopupAnimation,
  MediaPopupCue,
  MediaPopupLayout,
  RetentionHookCue,
  SubtitleSegment,
  SubtitleStyle,
  ZoomCue,
} from "../types/aiEdit";
import type { KeywordCue } from "../types/callout";
import type { DiagramConfig } from "../types/diagram";
import { resolveKeyword } from "../components/callouts/keywordDictionary";
import {
  calculateRemovedSeconds,
  remapSecondsForCuts,
} from "../components/video/cutOptimizer";
import { extractJsonObject, postJsonIPv4 } from "./geminiHttp";
import {
  formatTranscriptForPrompt,
  sanitizeCuts,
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

const VALID_ACCENTS: AttentionAccent[] = ["yellow", "cyan", "green", "rose"];

const ACCENT_HEX: Record<AttentionAccent, string> = {
  yellow: "#facc15",
  cyan: "#22d3ee",
  green: "#4ade80",
  rose: "#fb7185",
};

const STOP_WORDS = new Set([
  "this", "that", "with", "from", "have", "will", "your", "they", "them",
  "what", "when", "where", "which", "about", "there", "their", "would",
  "could", "should", "into", "just", "like", "know", "really", "very",
  "some", "more", "also", "then", "than", "been", "being", "here", "going",
]);

/**
 * Deterministically picks high-impact 1-3 word attention popups from selected keywords
 * and subtitles with 0 extra AI tokens spent.
 */
export function buildAttentionWordsFromSubtitles(
  subtitles: SubtitleSegment[] = [],
  selectedKeywords: KeywordPopupRequest[] = [],
  totalSec: number = 60,
  accent: AttentionAccent = "yellow",
  maxCount: number = 12
): AttentionWordCue[] {
  const results: AttentionWordCue[] = [];
  const usedTimes: number[] = [];
  const usedTexts = new Set<string>();
  const accentColor = ACCENT_HEX[accent] || ACCENT_HEX.yellow;

  const canPlace = (t: number, label: string) => {
    const key = label.toLowerCase().trim();
    if (!key || usedTexts.has(key)) return false;
    if (t < 0.8 || t > Math.max(1, totalSec - 1.2)) return false;
    return usedTimes.every((prev) => Math.abs(prev - t) >= 4.5);
  };

  // 1. Prioritize user/AI selected keywords first (shortened to 1-3 punchy words)
  for (const kw of selectedKeywords) {
    if (results.length >= maxCount) break;
    const words = kw.keyword
      .replace(/[^\w\s%$!+-]/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const label = words.slice(0, 3).join(" ").toUpperCase();
    const t = clamp(Number(kw.atSeconds) || 0, 0, Math.max(0, totalSec - 1.2));
    if (label && canPlace(t, label)) {
      usedTimes.push(t);
      usedTexts.add(label.toLowerCase());
      results.push({
        id: `attn-kw-${results.length + 1}`,
        text: label,
        atSeconds: Number(t.toFixed(1)),
        durationSeconds: 1.2,
        color: results.length % 3 === 1 ? "#22d3ee" : accentColor,
        position: "center",
      });
    }
  }

  // 2. Pull standout numbers, percentages, or punchy phrases from subtitles
  const emphasisRegex = /(\$?\d+[%kKmMxX+]?|\b(?:zero|never|always|secret|critical|fast|free|instant|mistake|stop|warning|huge|massive|production|security|scalable)\b)/i;
  for (const seg of subtitles) {
    if (results.length >= maxCount) break;
    const rawText = seg.text.trim();
    if (!rawText) continue;

    let chosen = "";
    const match = rawText.match(emphasisRegex);
    if (match && match[0]) {
      const idx = rawText.toLowerCase().indexOf(match[0].toLowerCase());
      const wordsBefore = rawText.slice(0, idx).trim().split(/\s+/).filter(Boolean);
      const wordsAfter = rawText.slice(idx + match[0].length).trim().split(/\s+/).filter(Boolean);
      const snippet = [
        match[0],
        ...(wordsAfter.length > 0 && wordsAfter[0].length <= 8 ? [wordsAfter[0]] : []),
      ]
        .join(" ")
        .replace(/[^\w\s%$!+-]/g, "")
        .trim();
      chosen = snippet || wordsBefore[wordsBefore.length - 1] || "";
    } else {
      const candidates = rawText
        .replace(/[^\w\s]/g, "")
        .split(/\s+/)
        .filter((w) => w.length >= 6 && !STOP_WORDS.has(w.toLowerCase()));
      if (candidates.length > 0) {
        chosen = candidates.sort((a, b) => b.length - a.length)[0];
      }
    }

    const label = chosen.split(/\s+/).slice(0, 2).join(" ").toUpperCase();
    const mid = (seg.startSeconds + Math.min(seg.endSeconds, seg.startSeconds + 2)) / 2;
    if (label && label.length >= 2 && canPlace(mid, label)) {
      usedTimes.push(mid);
      usedTexts.add(label.toLowerCase());
      results.push({
        id: `attn-sub-${results.length + 1}`,
        text: label,
        atSeconds: Number(mid.toFixed(1)),
        durationSeconds: 1.1,
        color: results.length % 3 === 1 ? "#22d3ee" : accentColor,
        position: "center",
      });
    }
  }

  return results.sort((a, b) => a.atSeconds - b.atSeconds);
}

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

  // 3. Media Popups (grounded in uploaded/cached assets, allowing reuse at distinct timestamps)
  const rawPopups = Array.isArray(raw.mediaPopups) ? raw.mediaPopups : [];
  const placedAssetIds = new Set<string>();
  const placedMoments: Array<{ assetId: string; atSeconds: number }> = [];
  const mediaPopups: MediaPopupCue[] = [];

  for (let i = 0; i < rawPopups.length; i++) {
    const item = rawPopups[i] as Record<string, unknown>;
    const assetId = typeof item.assetId === "string" ? item.assetId : "";
    const matchedAsset =
      request.mediaAssets.find((a) => a.id === assetId) ||
      (!placedAssetIds.has(request.mediaAssets[i]?.id || "")
        ? request.mediaAssets[i]
        : undefined);

    if (!matchedAsset) continue;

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

    const tooCloseDuplicate = placedMoments.some(
      (m) => m.assetId === matchedAsset.id && Math.abs(m.atSeconds - atSeconds) < 8
    );
    if (tooCloseDuplicate) continue;

    placedAssetIds.add(matchedAsset.id);
    placedMoments.push({ assetId: matchedAsset.id, atSeconds });

    const occurrenceCount = placedMoments.filter(
      (m) => m.assetId === matchedAsset.id
    ).length;

    mediaPopups.push({
      id:
        occurrenceCount > 1
          ? `popup-${matchedAsset.id}-${occurrenceCount}`
          : `popup-${matchedAsset.id}`,
      assetId: matchedAsset.id,
      kind: matchedAsset.kind,
      src: assetSrcMap[matchedAsset.id] || "",
      s3Key: matchedAsset.s3Key,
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
  const unplacedAssets = request.mediaAssets.filter((a) => !placedAssetIds.has(a.id));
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
      s3Key: asset.s3Key,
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
    .slice(0, 16)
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
  let subtitles = sanitizeSubtitles(rawTranscriptSource, totalSec);

  // Sanitize Smart Auto-Zoom Cues
  const zoomEnabled = request.enableAutoZoom !== false;
  let zoomCues: ZoomCue[] =
    zoomEnabled && Array.isArray(raw.zoomCues)
      ? raw.zoomCues
          .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === "object"))
          .slice(0, 8)
          .map((z, idx) => {
            const at = clamp(Number(z.atSeconds) || 0, 0, Math.max(0, totalSec - 1.5));
            const dur = clamp(Number(z.durationSeconds) || 3, 1.5, Math.min(8, totalSec - at));
            return {
              id: typeof z.id === "string" && z.id ? z.id : `zoom-${idx + 1}`,
              atSeconds: Number(at.toFixed(1)),
              durationSeconds: Number(dur.toFixed(1)),
              scale: Number(clamp(Number(z.scale) || 1.15, 1.06, 1.3).toFixed(2)),
              focusX: clamp(Number(z.focusX ?? 50), 20, 80),
              focusY: clamp(Number(z.focusY ?? 42), 20, 75),
              reason: typeof z.reason === "string" ? z.reason.trim() : undefined,
            };
          })
      : [];

  // Sanitize Retention Hooks & Re-Hooks
  const hooksEnabled = request.enableRetentionHooks !== false;
  let retentionHooks: RetentionHookCue[] =
    hooksEnabled && Array.isArray(raw.retentionHooks)
      ? raw.retentionHooks
          .filter(
            (h): h is Record<string, unknown> =>
              Boolean(
                h &&
                  typeof h === "object" &&
                  typeof (h as Record<string, unknown>).headline === "string"
              )
          )
          .slice(0, 6)
          .map((h, idx) => {
            const at = clamp(Number(h.atSeconds) || 0, 0, Math.max(0, totalSec - 1.5));
            const dur = clamp(Number(h.durationSeconds) || 3.5, 2, Math.min(6, totalSec - at));
            const style =
              h.style === "question" || h.style === "alert" ? h.style : "banner";
            return {
              id: typeof h.id === "string" && h.id ? h.id : `hook-${idx + 1}`,
              kind: h.kind === "opening-hook" ? "opening-hook" : "re-hook",
              headline: String(h.headline).trim().slice(0, 90),
              subtext:
                typeof h.subtext === "string" && h.subtext.trim()
                  ? h.subtext.trim().slice(0, 120)
                  : undefined,
              atSeconds: Number(at.toFixed(1)),
              durationSeconds: Number(dur.toFixed(1)),
              style,
            };
          })
      : [];

  if (hooksEnabled && request.openingHookText?.trim()) {
    const chosenHook = request.openingHookText.trim().slice(0, 90);
    const hasOpening = retentionHooks.some((h) => h.kind === "opening-hook");
    if (hasOpening) {
      retentionHooks = retentionHooks.map((h) =>
        h.kind === "opening-hook" ? { ...h, headline: chosenHook, atSeconds: 0.4 } : h
      );
    } else {
      retentionHooks = [
        {
          id: "hook-opening-user",
          kind: "opening-hook",
          headline: chosenHook,
          atSeconds: 0.4,
          durationSeconds: Math.min(4, Math.max(2, totalSec - 1)),
          style: "banner",
        },
        ...retentionHooks,
      ];
    }
  }

  // Remap timestamps if Silence/Filler Removal is enabled with detected cuts
  const rawCutsInput =
    Array.isArray(request.detectedCuts) && request.detectedCuts.length > 0
      ? request.detectedCuts
      : Array.isArray(request.previousPlan?.cuts)
        ? request.previousPlan.cuts
        : [];
  const cuts = sanitizeCuts(
    rawCutsInput.map((c) => ({
      startSeconds: c.startSeconds ?? (c.startFrame ?? 0) / 30,
      endSeconds: c.endSeconds ?? (c.endFrame ?? 0) / 30,
      reason: c.reason,
    })),
    totalSec
  );
  const trimSilenceAndFillers = Boolean(
    request.trimSilenceAndFillers && cuts.length > 0
  );

  let effectiveDuration = totalSec;
  let introOut: AiEditPlan["intro"] = {
    enabled: rawIntro.enabled !== false,
    title:
      typeof rawIntro.title === "string" && rawIntro.title.trim()
        ? rawIntro.title.trim()
        : episodeTitle,
    subtitle:
      typeof rawIntro.subtitle === "string" ? rawIntro.subtitle.trim() : undefined,
    atSeconds: Number(introAt.toFixed(1)),
    durationSeconds: Number(introDur.toFixed(1)),
  };
  let lowerOut: AiEditPlan["lowerThird"] = {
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
  };
  let remappedPopups = mediaPopups;
  let remappedKeywords = keywordCues;
  let remappedDiagram = diagram;
  let remappedMetrics = metrics;
  let remappedTerminal = terminal;
  let remappedOutro = outro;

  if (trimSilenceAndFillers) {
    const removedSec = calculateRemovedSeconds(cuts, totalSec, 30);
    effectiveDuration = Math.max(5, Number((totalSec - removedSec).toFixed(2)));
    const mapT = (t: number) =>
      Math.min(
        Math.max(0, effectiveDuration - 0.5),
        remapSecondsForCuts(t, cuts, totalSec, 30)
      );

    subtitles = subtitles
      .map((s) => {
        const ms = remapSecondsForCuts(s.startSeconds, cuts, totalSec, 30);
        const me = remapSecondsForCuts(s.endSeconds, cuts, totalSec, 30);
        return { ...s, startSeconds: ms, endSeconds: Math.max(ms + 0.15, me) };
      })
      .filter((s) => s.startSeconds < effectiveDuration);

    remappedPopups = mediaPopups.map((p) => ({ ...p, atSeconds: mapT(p.atSeconds) }));
    remappedKeywords = keywordCues.map((k) => ({
      ...k,
      atSeconds: mapT(k.atSeconds ?? 0),
    }));
    zoomCues = zoomCues.map((z) => ({ ...z, atSeconds: mapT(z.atSeconds) }));
    retentionHooks = retentionHooks.map((h) => ({
      ...h,
      atSeconds: mapT(h.atSeconds),
    }));
    introOut = { ...introOut, atSeconds: mapT(introOut.atSeconds) };
    lowerOut = { ...lowerOut, atSeconds: mapT(lowerOut.atSeconds) };
    if (diagram) remappedDiagram = { ...diagram, atSeconds: mapT(diagram.atSeconds) };
    if (metrics) remappedMetrics = { ...metrics, atSeconds: mapT(metrics.atSeconds) };
    if (terminal) remappedTerminal = { ...terminal, atSeconds: mapT(terminal.atSeconds) };
    remappedOutro = {
      ...outro,
      atSeconds: Math.max(0, Number((effectiveDuration - outro.durationSeconds).toFixed(1))),
    };
  }

  // Recompute splitScreenIntervals from final mapped scene timings
  const finalSplitIntervals = [];
  if (remappedDiagram?.enabled) {
    finalSplitIntervals.push({
      startFrame: Math.round(remappedDiagram.atSeconds * 30),
      restoreFrame: Math.round(
        (remappedDiagram.atSeconds + remappedDiagram.durationSeconds) * 30
      ),
      mode: "bottom" as const,
    });
  }
  if (remappedMetrics?.enabled) {
    finalSplitIntervals.push({
      startFrame: Math.round(remappedMetrics.atSeconds * 30),
      restoreFrame: Math.round(
        (remappedMetrics.atSeconds + remappedMetrics.durationSeconds) * 30
      ),
      mode: "bottom" as const,
    });
  }
  if (remappedTerminal?.enabled) {
    finalSplitIntervals.push({
      startFrame: Math.round(remappedTerminal.atSeconds * 30),
      restoreFrame: Math.round(
        (remappedTerminal.atSeconds + remappedTerminal.durationSeconds) * 30
      ),
      mode: "bottom" as const,
    });
  }

  const subtitlesEnabled =
    subtitles.length > 0 ? raw.subtitlesEnabled !== false : false;

  const subtitleStyle: SubtitleStyle =
    request.subtitleStyle === "attention" || raw.subtitleStyle === "attention"
      ? "attention"
      : "standard";

  const requestedAccent = request.attentionAccent || (raw.attentionAccent as AttentionAccent);
  const attentionAccent: AttentionAccent = VALID_ACCENTS.includes(requestedAccent)
    ? requestedAccent
    : "yellow";

  const attentionWordsEnabled =
    request.attentionWordsEnabled !== undefined
      ? request.attentionWordsEnabled
      : raw.attentionWordsEnabled !== false;

  const rawAttentionWords = Array.isArray(raw.attentionWords) ? raw.attentionWords : [];
  let attentionWords: AttentionWordCue[] = rawAttentionWords
    .slice(0, 18)
    .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === "object" && typeof (w as Record<string, unknown>).text === "string"))
    .map((w, idx) => {
      const cleanText = String(w.text).trim().replace(/\s+/g, " ").slice(0, 28).toUpperCase();
      const at = clamp(Number(w.atSeconds ?? 4 + idx * 5), 0.5, Math.max(0.5, totalSec - 1));
      const dur = clamp(Number(w.durationSeconds ?? 1.2), 0.6, 2.6);
      const pos: AttentionWordCue["position"] =
        w.position === "upper" || w.position === "lower" ? w.position : "center";
      const color =
        typeof w.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(w.color.trim())
          ? w.color.trim()
          : ACCENT_HEX[attentionAccent];
      return {
        id: typeof w.id === "string" && w.id ? w.id : `attn-${idx + 1}`,
        text: cleanText,
        atSeconds: Number(at.toFixed(1)),
        durationSeconds: Number(dur.toFixed(1)),
        color,
        position: pos,
      };
    })
    .filter((w) => w.text.length > 0);

  if (attentionWordsEnabled && attentionWords.length === 0 && (subtitles.length > 0 || (request.selectedKeywords?.length || 0) > 0)) {
    attentionWords = buildAttentionWordsFromSubtitles(
      subtitles,
      request.selectedKeywords || [],
      effectiveDuration,
      attentionAccent
    );
  } else if (trimSilenceAndFillers && attentionWords.length > 0) {
    attentionWords = attentionWords
      .map((w) => ({
        ...w,
        atSeconds: Math.min(
          Math.max(0, effectiveDuration - 0.8),
          remapSecondsForCuts(w.atSeconds, cuts, totalSec, 30)
        ),
      }))
      .filter((w) => w.atSeconds < effectiveDuration);
  }

  return {
    summary,
    episodeTitle,
    videoDurationSeconds: effectiveDuration,
    aspectRatio: request.aspectRatio || "16:9",
    intro: introOut,
    lowerThird: lowerOut,
    mediaPopups: remappedPopups,
    keywordCues: remappedKeywords,
    subtitlesEnabled,
    subtitles,
    subtitleStyle,
    attentionAccent,
    attentionWordsEnabled,
    attentionWords,
    zoomCues,
    retentionHooks,
    cuts: trimSilenceAndFillers ? cuts : undefined,
    trimSilenceAndFillers,
    diagram: remappedDiagram,
    metrics: remappedMetrics,
    terminal: remappedTerminal,
    outro: remappedOutro,
    splitScreenIntervals: finalSplitIntervals,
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

  const selectedKeywordsBlock =
    req.selectedKeywords && req.selectedKeywords.length > 0
      ? req.selectedKeywords
          .map(
            (kw, i) =>
              `  ${i + 1}. keyword="${kw.keyword}", atSeconds=${kw.atSeconds}, preference="${kw.mediaPreference}", assetId="${kw.assetId || "none"}"`
          )
          .join("\n")
      : "  (none explicitly selected — choose 2-5 best moments from captions)";

  const transcriptBlock = formatTranscriptForPrompt(req.transcript, 600);
  const hasTranscript = Array.isArray(req.transcript) && req.transcript.length > 0;

  const revisionSection =
    req.revisionInstruction && req.previousPlan
      ? `
REVISION MODE:
The creator reviewed your previous edit plan and requested this change:
"${req.revisionInstruction}"

Previous JSON plan:
${JSON.stringify({ ...req.previousPlan, subtitles: undefined, cuts: undefined }, null, 2)}

Apply the user's requested adjustment while preserving any uploaded mediaAssets and staying inside 0..${req.videoDurationSeconds} seconds.`
      : "";

  return `You are a professional AI video editor for SyntaxOps Studio.
Create a clean, high-retention video edit timeline in JSON format for a ${req.videoDurationSeconds}-second (${req.aspectRatio}) video.

CREATOR DETAILS:
- Name: ${req.speakerName}
- What they do (Role): ${req.speakerRole}
- Video Title (optional): ${req.videoTitle || "(generate a crisp, engaging title)"}
- Chosen Opening Hook Text (optional): ${req.openingHookText || "(generate an attention-grabbing opening hook)"}
- What the video is about:
"${req.videoTopic}"

FINAL EDITED CAPTIONS (ground truth for WHAT is spoken and WHEN):
${transcriptBlock}

CREATOR-SELECTED CAPTION KEYWORDS FOR POP-UPS / VISUALS:
${selectedKeywordsBlock}

UPLOADED / AI-GENERATED PICTURES & VIDEO POP-UPS TO INCLUDE:
${assetsDescription}

EXTRA POP-UP / GRAPHIC NOTES FROM CREATOR:
"${req.additionalPopupNotes || "none"}"
${revisionSection}

RULES:
1. All timestamps ("atSeconds") + "durationSeconds" MUST fit strictly between 0 and ${req.videoDurationSeconds} seconds.
2. Place the intro title at 0s (duration ~3-3.5s) and the speaker lower-third right when they introduce themselves or right after (~3s, duration ~4.5-5s) featuring exact name and role.
3. MUST place EVERY uploaded/generated asset from UPLOADED / AI-GENERATED PICTURES & VIDEO POP-UPS above into "mediaPopups" using its EXACT "assetId", timed right at the caption timestamp where that keyword/subject is spoken!
   - Allowed "layout": "card-top-right", "card-bottom-right", "card-left", "center-spotlight", "fullscreen-broll"
   - Allowed "animation": "pop", "slide-left", "slide-up", "zoom"
4. For every item in CREATOR-SELECTED CAPTION KEYWORDS (whether a single keyword OR a full sentence):
   - If preference="animated": animate its matched asset in "mediaPopups" with "animation": "zoom" or "slide-up" AND add a dynamic "keywordCues" overlay (or enable "diagram"/"metrics" when illustrating a workflow or numbers).
   - If preference="image": pair it with its matched image asset in "mediaPopups" using "pop" or "slide-left".
   - If preference="video": pair it with its matched video clip in "fullscreen-broll" or "card-top-right" (or use a kinetic visual callout if no clip is uploaded yet).
5. ${req.enableAutoZoom !== false ? 'Add 2 to 5 smooth "zoomCues" (scale 1.12 to 1.22, duration 2.5 to 4.5s, focusX: 50, focusY: 42) on key emphasis moments or hooks — avoid overlapping active split-screen diagram timestamps.' : 'Set "zoomCues": [].'}
6. ${req.enableRetentionHooks !== false ? 'Add "retentionHooks": include 1 "opening-hook" around 0.4s (using Chosen Opening Hook Text if provided) and 1 to 3 mid-video "re-hook" pattern interrupts at natural topic transitions to keep viewer attention high.' : 'Set "retentionHooks": [].'}
7. Set "diagram.enabled" to true ONLY if the edited captions explain a technical architecture, multi-step workflow, or pipeline, timed right when explained using ONLY mentioned services. Otherwise set "diagram": { "enabled": false, "title": "", "atSeconds": 0, "durationSeconds": 4 }.
8. Set "metrics.enabled" to true ONLY if captions mention numbers, cost savings, percentages, or benchmarks. Otherwise set "metrics": { "enabled": false, "title": "", "atSeconds": 0, "durationSeconds": 4 }.
9. Set "terminal.enabled" to true ONLY if captions discuss CLI commands, deployments, or code steps. Otherwise set "terminal": { "enabled": false, "title": "", "commands": [], "atSeconds": 0, "durationSeconds": 4 }.
10. Include an "outro" in the final 3 seconds unless videoDurationSeconds < 12.
11. Set "subtitlesEnabled": ${hasTranscript ? "true" : "false"}.
12. ${req.attentionWordsEnabled !== false ? 'Add 4 to 12 giant slam-in "attentionWords" (1 to 3 punchy uppercase words like "ZERO DOWNTIME", "99.9%", "STOP DOING THIS", "FREE TIER") timed right on dramatic emphasis words, numbers, warnings, or key takeaways. Space them at least 4 seconds apart.' : 'Set "attentionWords": [].'}

Return STRICT JSON matching this schema (no markdown commentary):
{
  "summary": "1-2 friendly sentences summarizing the edits made",
  "episodeTitle": "Short punchy title",
  "subtitlesEnabled": ${hasTranscript ? "true" : "false"},
  "attentionWords": [
    { "text": "ZERO DOWNTIME", "atSeconds": 5.2, "durationSeconds": 1.2, "position": "center" }
  ],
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
  "zoomCues": [
    { "atSeconds": 8, "durationSeconds": 3.5, "scale": 1.15, "focusX": 50, "focusY": 42, "reason": "Emphasis on main insight" }
  ],
  "retentionHooks": [
    { "kind": "opening-hook", "headline": "Short punchy opening hook", "atSeconds": 0.4, "durationSeconds": 3.5, "style": "banner" },
    { "kind": "re-hook", "headline": "Wait until you see this cost drop", "atSeconds": 24, "durationSeconds": 3.5, "style": "alert" }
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
