"use client";

import React, { useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { FacelessMotionVideo } from "../../src/compositions/FacelessMotionVideo";
import {
  DEFAULT_STYLE_SHEET,
  STYLE_SHEET_PRESETS,
  getStyleSheetById,
} from "../../src/data/styleSheetPresets";
import { parseSafeJson } from "../../src/lib/browserUpload";
import {
  auditFacelessStoryboard,
  autoPolishFacelessStoryboard,
} from "../../src/lib/storyboardAudit";
import type { AspectRatio } from "../../src/types/scene";
import type {
  FacelessScene,
  FacelessSceneType,
  FacelessSfxKind,
  FacelessVideoPlan,
} from "../../src/types/styleSheet";

const SCENE_TYPE_LABELS: Record<FacelessSceneType, string> = {
  hook: "🪝 Hook",
  stat: "🔢 Flip Counter Stat",
  gauge: "🎯 Score Gauge",
  chart: "📈 Growth Chart",
  bullets: "📝 Steps / Bullets",
  flow: "🔀 Flow Diagram",
  code: "💻 Code Block",
  quote: "💬 Quote",
  cta: "🚀 Call To Action",
  kinetic: "⚡ Kinetic Word Stack",
  scramble: "🔐 Cyber Decrypt Text",
};

interface StockMediaResult {
  id: string;
  provider: "pexels" | "pixabay" | "openverse" | "wikimedia" | "nasa" | "pollinations" | "illos" | "undraw";
  kind: "image" | "video";
  title: string;
  thumbUrl: string;
  mediaUrl: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

interface FacelessMotionStudioProps {
  initialPlan?: FacelessVideoPlan | null;
}

export const FacelessMotionStudio: React.FC<FacelessMotionStudioProps> = ({
  initialPlan = null,
}) => {
  const [prompt, setPrompt] = useState<string>("");
  const [audience, setAudience] = useState<string>("cloud & software engineers");
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(initialPlan?.aspectRatio || "9:16");
  const [durationSeconds, setDurationSeconds] = useState<number>(
    initialPlan?.totalDurationSeconds ? Math.round(initialPlan.totalDurationSeconds) : 30
  );
  const [styleSheetId, setStyleSheetId] = useState<string>(
    initialPlan?.styleSheet?.id || DEFAULT_STYLE_SHEET.id
  );
  const [customStyleNotes, setCustomStyleNotes] = useState<string>(
    initialPlan?.styleSheet?.customNotes || ""
  );
  const [showCustomStyle, setShowCustomStyle] = useState<boolean>(false);
  const [showMoreOptions, setShowMoreOptions] = useState<boolean>(false);
  const [enableSfx, setEnableSfx] = useState<boolean>(initialPlan?.styleSheet?.enableSfx !== false);
  const [enableMusic, setEnableMusic] = useState<boolean>(initialPlan?.enableMusic !== false);
  const [enableVoiceover, setEnableVoiceover] = useState<boolean>(initialPlan?.enableVoiceover !== false);
  const [voiceName, setVoiceName] = useState<string>(initialPlan?.voiceName || "en-US-AndrewNeural");
  const [showAvatar, setShowAvatar] = useState<boolean>(initialPlan?.showAvatar ?? true);
  const [enableCaptions, setEnableCaptions] = useState<boolean>(initialPlan?.enableCaptions !== false);
  const [captionMode, setCaptionMode] = useState<"sentence" | "punchy">(
    initialPlan?.captionMode || "sentence"
  );
  const [enableSentenceVisuals, setEnableSentenceVisuals] = useState<boolean>(
    initialPlan?.enableSentenceVisuals !== false
  );
  const [polishNotice, setPolishNotice] = useState<string | null>(null);
  const [strictScript, setStrictScript] = useState<boolean>(true);
  const [approvedSceneIds, setApprovedSceneIds] = useState<string[]>([]);

  // Stock B-Roll & Bundled SVG Library picker state
  const [isStockOpen, setIsStockOpen] = useState<boolean>(false);
  const [stockTargetSceneId, setStockTargetSceneId] = useState<string | null>(null);
  const [stockQuery, setStockQuery] = useState<string>("");
  const [stockKind, setStockKind] = useState<"bundled" | "image" | "video">("bundled");
  const [stockResults, setStockResults] = useState<StockMediaResult[]>([]);
  const [isSearchingStock, setIsSearchingStock] = useState<boolean>(false);
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const [savingStockId, setSavingStockId] = useState<string | null>(null);

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [modelUsed, setModelUsed] = useState<string>(initialPlan ? "Cloud Loaded" : "");
  const [plan, setPlan] = useState<FacelessVideoPlan | null>(initialPlan);
  const [historyPast, setHistoryPast] = useState<FacelessVideoPlan[]>([]);
  const [historyFuture, setHistoryFuture] = useState<FacelessVideoPlan[]>([]);

  const commitPlan = React.useCallback(
    (nextPlan: FacelessVideoPlan) => {
      setPlan((prev) => {
        if (prev) {
          setHistoryPast((past) => [...past.slice(-39), prev]);
          setHistoryFuture([]);
        }
        return nextPlan;
      });
    },
    []
  );

  const handleUndo = React.useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setPlan((current) => {
        if (current) {
          setHistoryFuture((future) => [current, ...future.slice(0, 39)]);
        }
        if (previous?.styleSheet?.id) {
          setStyleSheetId(previous.styleSheet.id);
        }
        return previous;
      });
      return past.slice(0, -1);
    });
  }, []);

  const handleRedo = React.useCallback(() => {
    setHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setPlan((current) => {
        if (current) {
          setHistoryPast((past) => [...past.slice(-39), current]);
        }
        if (next?.styleSheet?.id) {
          setStyleSheetId(next.styleSheet.id);
        }
        return next;
      });
      return future.slice(1);
    });
  }, []);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      // Let native undo/redo work inside text fields
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  React.useEffect(() => {
    if (!initialPlan) return;
    setPlan(initialPlan);
    setHistoryPast([]);
    setHistoryFuture([]);
    setAspectRatio(initialPlan.aspectRatio || "9:16");
    setStyleSheetId(initialPlan.styleSheet?.id || DEFAULT_STYLE_SHEET.id);
    setCustomStyleNotes(initialPlan.styleSheet?.customNotes || "");
    setEnableSfx(initialPlan.styleSheet?.enableSfx !== false);
    setEnableMusic(initialPlan.enableMusic !== false);
    setEnableVoiceover(initialPlan.enableVoiceover !== false);
    if (initialPlan.voiceName) setVoiceName(initialPlan.voiceName);
    setShowAvatar(Boolean(initialPlan.showAvatar));
    setEnableCaptions(initialPlan.enableCaptions !== false);
    setCaptionMode(initialPlan.captionMode || "sentence");
    setEnableSentenceVisuals(initialPlan.enableSentenceVisuals !== false);
    setModelUsed("Cloud Loaded");
    setExportState("idle");
    setExportDownloadUrl(null);
  }, [initialPlan]);

  // Cloud export state (GitHub Actions)
  const [exportState, setExportState] = useState<"idle" | "rendering" | "done" | "error">("idle");
  const [exportMessage, setExportMessage] = useState<string>("");
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [exportDownloadUrl, setExportDownloadUrl] = useState<string | null>(null);
  const [exportActionsUrl, setExportActionsUrl] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const playerRef = useRef<PlayerRef>(null);
  const [isPreviewingVoice, setIsPreviewingVoice] = useState<boolean>(false);

  React.useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleToggleVoicePreview = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (isPreviewingVoice) {
      window.speechSynthesis.cancel();
      setIsPreviewingVoice(false);
      return;
    }
    const script = (plan?.scenes || [])
      .map((s) => (s.narration || s.headline || "").trim())
      .filter(Boolean)
      .map((t) => (/[.!?]$/.test(t) ? t : `${t}.`))
      .join(" ");
    if (!script) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(script);
    utter.rate = 1.0;
    utter.pitch = 1.0;
    utter.onend = () => setIsPreviewingVoice(false);
    utter.onerror = () => setIsPreviewingVoice(false);
    setIsPreviewingVoice(true);
    try {
      playerRef.current?.seekTo(0);
      playerRef.current?.play();
    } catch {
      // ignore if player isn't ready
    }
    window.speechSynthesis.speak(utter);
  };

  const selectedStyle = useMemo(() => getStyleSheetById(styleSheetId), [styleSheetId]);

  const totalFrames = useMemo(() => {
    if (!plan?.scenes?.length) return 450;
    const totalSec = plan.scenes.reduce(
      (sum, s) => sum + Math.max(1.5, Number(s.durationSeconds) || 3.5),
      0
    );
    return Math.max(90, Math.round(totalSec * 30));
  }, [plan]);

  const compWidth = (plan?.aspectRatio || aspectRatio) === "16:9" ? 1920 : 1080;
  const compHeight = (plan?.aspectRatio || aspectRatio) === "9:16" ? 1920 : 1080;

  const handleGenerate = async () => {
    if (!prompt.trim()) return;
    setIsGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/ai-faceless-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          audience: audience.trim() || "tech creators",
          durationSeconds,
          aspectRatio,
          styleSheetId,
          customStyleNotes: customStyleNotes.trim() || undefined,
          enableSfx,
          enableMusic,
          enableVoiceover,
          voiceName,
          showAvatar,
          strictScript,
        }),
      });
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to generate motion video.");
      setPlan({
        ...(data.plan as FacelessVideoPlan),
        enableCaptions,
        captionMode,
        enableSentenceVisuals,
      });
      setHistoryPast([]);
      setHistoryFuture([]);
      setModelUsed(data.modelUsed || "Gemini AI");
      setExportState("idle");
      setExportDownloadUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate video.");
    } finally {
      setIsGenerating(false);
    }
  };

  const updateScene = (sceneId: string, patch: Partial<FacelessScene>) => {
    if (!plan) return;
    const nextScenes = plan.scenes.map((s) =>
      s.id === sceneId ? { ...s, ...patch } : s
    );
    const totalDurationSeconds = Number(
      nextScenes.reduce((acc, s) => acc + Math.max(1.5, Number(s.durationSeconds) || 3.5), 0).toFixed(1)
    );
    commitPlan({ ...plan, scenes: nextScenes, totalDurationSeconds });
  };

  const applyStyleLive = (nextStyleId: string, nextEnableSfx?: boolean) => {
    setStyleSheetId(nextStyleId);
    const sfxFlag = nextEnableSfx ?? enableSfx;
    if (plan) {
      const base = getStyleSheetById(nextStyleId);
      commitPlan({
        ...plan,
        styleSheet: {
          ...base,
          enableSfx: sfxFlag,
          customNotes: customStyleNotes.trim() || undefined,
        },
      });
    }
  };

  const addScene = () => {
    if (!plan) return;
    const newScene: FacelessScene = {
      id: `fm-user-${Date.now()}`,
      sceneType: "bullets",
      eyebrow: "NEW POINT",
      headline: "Add Your Headline",
      items: ["First key takeaway", "Second key takeaway"],
      durationSeconds: 3.5,
      sfx: "pop",
    };
    const nextScenes = [...plan.scenes, newScene];
    commitPlan({
      ...plan,
      scenes: nextScenes,
      totalDurationSeconds: Number(nextScenes.reduce((a, s) => a + s.durationSeconds, 0).toFixed(1)),
    });
  };

  const handleSearchStock = async (queryOverride?: string, kindOverride?: "bundled" | "image" | "video") => {
    const q = (queryOverride ?? stockQuery).trim();
    const kind = kindOverride ?? stockKind;
    const effectiveQ = kind === "bundled" ? q : q || "technology";
    const ratio = plan?.aspectRatio || aspectRatio;
    const orientation = ratio === "16:9" ? "landscape" : ratio === "1:1" ? "square" : "portrait";

    setIsSearchingStock(true);
    setStockNotice(null);
    try {
      const res = await fetch(
        `/api/stock-media?q=${encodeURIComponent(effectiveQ)}&kind=${encodeURIComponent(kind)}&orientation=${encodeURIComponent(orientation)}`
      );
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to search stock media.");
      if (data.needsApiKey) {
        setStockResults([]);
        setStockNotice(
          String(
            data.message ||
              "Add PEXELS_API_KEY (free at pexels.com/api) or PIXABAY_API_KEY (free at pixabay.com/api/docs) in Vercel/.env to search HD stock videos & photos."
          )
        );
      } else {
        const items = Array.isArray(data.results) ? (data.results as StockMediaResult[]) : [];
        setStockResults(items);
        if (items.length === 0) {
          setStockNotice(`No ${kind} results found for "${effectiveQ}". Try a broader keyword.`);
        }
      }
    } catch (err) {
      setStockNotice(err instanceof Error ? err.message : "Stock search failed.");
      setStockResults([]);
    } finally {
      setIsSearchingStock(false);
    }
  };

  const handleOpenStockModal = (sceneId: string | null, initialQuery?: string) => {
    const nextQ = stockKind === "bundled" ? (initialQuery || "").trim().slice(0, 60) : (initialQuery || stockQuery || "technology").trim().slice(0, 60);
    setStockTargetSceneId(sceneId);
    setStockQuery(nextQ);
    setIsStockOpen(true);
    void handleSearchStock(nextQ, stockKind);
  };

  const handleUseStockItem = async (item: StockMediaResult) => {
    // Local bundled Illos / unDraw SVG — apply instantly with 0 API calls & 0 S3 wait
    if (item.mediaUrl.startsWith("/library/")) {
      if (stockTargetSceneId) {
        updateScene(stockTargetSceneId, { imageSrc: item.mediaUrl });
        setIsStockOpen(false);
      } else {
        setStockNotice(`"${item.title}" is already bundled locally at ${item.mediaUrl}. Open a scene's 🔎 Stock button to apply it directly.`);
      }
      return;
    }

    setSavingStockId(item.id);
    setStockNotice(null);
    try {
      const res = await fetch("/api/stock-media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaUrl: item.mediaUrl,
          title: item.title,
          kind: item.kind,
          provider: item.provider,
        }),
      });
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to save stock asset to S3.");

      if (stockTargetSceneId && item.kind === "image" && data.readUrl) {
        updateScene(stockTargetSceneId, { imageSrc: String(data.readUrl) });
        setIsStockOpen(false);
      } else if (stockTargetSceneId && item.kind === "video") {
        setStockNotice(
          `Saved HD video "${item.title}" to your S3 AI Library for reuse! (Scene backgrounds currently use images — switch to Images or Bundled tab to apply directly to a scene.)`
        );
      } else {
        setStockNotice(`Saved "${item.title}" to your S3 AI Media Library.`);
      }
    } catch (err) {
      setStockNotice(err instanceof Error ? err.message : "Failed to save asset to S3.");
    } finally {
      setSavingStockId(null);
    }
  };

  const handleExportCloudMp4 = async () => {
    if (!plan) return;
    if (pollRef.current) clearInterval(pollRef.current);
    setExportState("rendering");
    setExportError(null);
    setExportDownloadUrl(null);
    setExportProgress(10);
    setExportMessage("Sending motion storyboard to GitHub Actions...");

    try {
      const res = await fetch("/api/render-github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          compositionId: "FacelessMotionVideo",
          durationMinutes: Math.max(0.25, plan.totalDurationSeconds / 60),
          inputProps: { plan },
        }),
      });
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to start cloud render.");

      const jobId = String(data.jobId);
      if (data.actionsUrl) setExportActionsUrl(String(data.actionsUrl));
      setExportProgress(25);
      setExportMessage("Rendering 1080p MP4 on free GitHub runner...");

      pollRef.current = setInterval(async () => {
        try {
          const stRes = await fetch(`/api/render-github/status?jobId=${encodeURIComponent(jobId)}`);
          const stData = await parseSafeJson(stRes);
          if (!stRes.ok) return;
          if (stData.actionsUrl) setExportActionsUrl(String(stData.actionsUrl));
          if (typeof stData.progress === "number") {
            setExportProgress(Math.max(25, Math.min(98, stData.progress)));
          }
          if (stData.message) setExportMessage(String(stData.message));

          if (stData.status === "error") {
            if (pollRef.current) clearInterval(pollRef.current);
            setExportState("error");
            setExportError(stData.error || "Cloud render failed.");
          } else if (stData.status === "done") {
            if (pollRef.current) clearInterval(pollRef.current);
            setExportProgress(100);
            setExportDownloadUrl(stData.downloadUrl || stData.outputUrl || null);
            setExportState("done");
            setExportMessage("Your faceless motion MP4 is ready to download!");
          }
        } catch {
          // ignore transient poll hiccup
        }
      }, 4500);
    } catch (err) {
      setExportState("error");
      setExportError(err instanceof Error ? err.message : "Export failed to start.");
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      {/* Matte Minimal Creator Card */}
      <div className="rounded-2xl border border-white/10 bg-[#141519] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-base font-bold tracking-tight text-white">
              New Video
            </h2>
            {plan && (
              <span
                title={modelUsed ? `Generated with ${modelUsed}` : undefined}
                className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-300"
              >
                {plan.scenes.length} scenes · {plan.totalDurationSeconds}s
              </span>
            )}
          </div>

          <div className="flex items-center rounded-lg border border-white/10 bg-[#0b0b0d] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setStrictScript(true)}
              className={`rounded-md px-3 py-1 font-semibold transition-colors cursor-pointer ${
                strictScript ? "bg-white text-zinc-950" : "text-zinc-400 hover:text-white"
              }`}
            >
              My Script
            </button>
            <button
              type="button"
              onClick={() => setStrictScript(false)}
              className={`rounded-md px-3 py-1 font-semibold transition-colors cursor-pointer ${
                !strictScript ? "bg-white text-zinc-950" : "text-zinc-400 hover:text-white"
              }`}
            >
              AI Write
            </button>
          </div>
        </div>

        {/* Main Script / Topic Input */}
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={plan ? 3 : 4}
          placeholder={
            strictScript
              ? "Paste your exact script here to split it into animated scenes word-for-word."
              : 'Describe your video topic (e.g. "3 ways AI saves startups money").'
          }
          className="w-full rounded-xl border border-white/10 bg-[#0b0b0d] px-3.5 py-3 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-white/30 transition-colors"
        />

        {/* Swipeable Style Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {STYLE_SHEET_PRESETS.map((preset) => {
            const active = styleSheetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyStyleLive(preset.id)}
                className={`shrink-0 flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "border-white bg-white text-zinc-950"
                    : "border-white/10 bg-[#0b0b0d] text-zinc-300 hover:border-white/25 hover:text-white"
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: preset.accentHex }}
                />
                <span>{preset.name}</span>
              </button>
            );
          })}
        </div>

        {/* Clean Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Aspect Ratio Pills */}
            <div className="flex items-center rounded-lg border border-white/10 bg-[#0b0b0d] p-0.5 text-[11px]">
              {(["9:16", "16:9", "1:1"] as AspectRatio[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => setAspectRatio(ratio)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                    aspectRatio === ratio
                      ? "bg-zinc-800 text-white"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {ratio}
                </button>
              ))}
            </div>

            {/* Length Dropdown */}
            <select
              value={durationSeconds}
              onChange={(e) => setDurationSeconds(Number(e.target.value))}
              className="rounded-lg border border-white/10 bg-[#0b0b0d] px-2.5 py-1.5 text-xs font-medium text-zinc-200 outline-none cursor-pointer"
            >
              <option value={15}>15s</option>
              <option value={30}>30s</option>
              <option value={45}>45s</option>
              <option value={60}>1 min</option>
              <option value={120}>2 min</option>
              <option value={180}>3 min</option>
              <option value={240}>4 min</option>
              <option value={300}>5 min</option>
            </select>

            {/* Collapsible Options Button */}
            <button
              type="button"
              onClick={() => setShowMoreOptions((v) => !v)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                showMoreOptions
                  ? "border-white/30 bg-white/10 text-white"
                  : "border-white/10 bg-[#0b0b0d] text-zinc-300 hover:border-white/25"
              }`}
            >
              Options {showMoreOptions ? "−" : "+"}
            </button>
          </div>

          <button
            type="button"
            disabled={!prompt.trim() || isGenerating}
            onClick={handleGenerate}
            className="w-full sm:w-auto rounded-lg bg-white px-5 py-2 text-sm font-bold text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 transition-colors cursor-pointer"
          >
            {isGenerating ? "Generating..." : `Generate (${selectedStyle.name})`}
          </button>
        </div>

        {/* Collapsible Advanced Options Drawer */}
        {showMoreOptions && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="space-y-2">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Audience
              </label>
              <input
                type="text"
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none focus:border-yellow-400"
              />
              <button
                type="button"
                onClick={() => setShowCustomStyle((v) => !v)}
                className="text-[11px] font-semibold text-indigo-300 hover:underline cursor-pointer"
              >
                {showCustomStyle ? "Hide Custom Style Notes" : "+ Paste Custom Style Notes"}
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Audio & Voiceover
              </label>
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableVoiceover}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setEnableVoiceover(next);
                    if (plan) setPlan({ ...plan, enableVoiceover: next });
                  }}
                  className="accent-emerald-400"
                />
                <span>🎙️ Free AI Voiceover (on export)</span>
              </label>
              {enableVoiceover && (
                <select
                  value={voiceName}
                  onChange={(e) => {
                    const next = e.target.value;
                    setVoiceName(next);
                    if (plan) setPlan({ ...plan, voiceName: next });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-white outline-none"
                >
                  <option value="en-US-AndrewNeural">Andrew (US Male)</option>
                  <option value="en-US-AvaNeural">Ava (US Female)</option>
                  <option value="en-NG-AbeoNeural">Abeo (Nigerian Male)</option>
                  <option value="en-NG-EzinneNeural">Ezinne (Nigerian Female)</option>
                  <option value="en-GB-RyanNeural">Ryan (UK Male)</option>
                  <option value="en-GB-SoniaNeural">Sonia (UK Female)</option>
                </select>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Effects & Presenter
              </label>
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableSfx}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setEnableSfx(next);
                    applyStyleLive(styleSheetId, next);
                  }}
                  className="accent-yellow-400"
                />
                <span>🔊 Sound Effects (whoosh, pop, impact)</span>
              </label>
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableMusic}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setEnableMusic(next);
                    if (plan) setPlan({ ...plan, enableMusic: next });
                  }}
                  className="accent-cyan-400"
                />
                <span>🎵 Background Music Loop</span>
              </label>
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAvatar}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowAvatar(next);
                    if (plan) setPlan({ ...plan, showAvatar: next });
                  }}
                  className="accent-lime-400"
                />
                <span>🧑 2D Presenter Avatar</span>
              </label>
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableCaptions}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setEnableCaptions(next);
                    if (plan) setPlan({ ...plan, enableCaptions: next });
                  }}
                  className="accent-amber-400"
                />
                <span>💬 Engaging Captions (word-by-word)</span>
              </label>
              {enableCaptions && (
                <select
                  value={captionMode}
                  onChange={(e) => {
                    const next = e.target.value as "sentence" | "punchy";
                    setCaptionMode(next);
                    if (plan) setPlan({ ...plan, captionMode: next });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-white outline-none"
                >
                  <option value="sentence">Sentence Mode (clean & readable)</option>
                  <option value="punchy">Punchy 2-Word UPPERCASE (video-use)</option>
                </select>
              )}
              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableSentenceVisuals}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setEnableSentenceVisuals(next);
                    if (plan) setPlan({ ...plan, enableSentenceVisuals: next });
                  }}
                  className="accent-violet-400"
                />
                <span>✨ Auto Visuals per Sentence (SVG + Icons)</span>
              </label>
            </div>

            {showCustomStyle && (
              <div className="sm:col-span-2 lg:col-span-3">
                <textarea
                  value={customStyleNotes}
                  onChange={(e) => setCustomStyleNotes(e.target.value)}
                  rows={2}
                  placeholder="Optional: paste custom style instructions (pacing, colors, transitions)..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-indigo-400"
                />
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>

      {/* Live Preview + Inline Scene Editor */}
      {plan && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Player Column */}
          <div className="lg:col-span-5 rounded-3xl border border-slate-800/80 bg-slate-900/65 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Live Motion Preview
              </h3>
              <span className="text-[11px] text-slate-400">
                {plan.aspectRatio} • {plan.totalDurationSeconds}s
              </span>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-800 bg-black flex items-center justify-center">
              <Player
                ref={playerRef}
                component={FacelessMotionVideo}
                inputProps={{ plan }}
                durationInFrames={totalFrames}
                fps={30}
                compositionWidth={compWidth}
                compositionHeight={compHeight}
                controls
                loop
                style={{
                  width: "100%",
                  maxHeight: plan.aspectRatio === "9:16" ? 560 : 380,
                }}
              />
            </div>

            {/* Live Browser Voiceover Preview (instant, $0) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleToggleVoicePreview}
                className={`w-full rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  isPreviewingVoice
                    ? "border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                    : "border-white/10 bg-[#0b0b0d] text-zinc-200 hover:bg-white/10"
                }`}
                title="Hear your script spoken live alongside the preview (final MP4 uses higher-quality neural edge-tts)"
              >
                {isPreviewingVoice ? "Stop Voice" : "Preview Voice"}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!plan) return;
                  const issuesBefore = auditFacelessStoryboard(plan);
                  const { plan: polished, fixedCount } = autoPolishFacelessStoryboard(plan);
                  if (fixedCount > 0) {
                    commitPlan(polished);
                    setPolishNotice(`Polished ${fixedCount} design issue${fixedCount === 1 ? "" : "s"} (undoable).`);
                  } else if (issuesBefore.length === 0) {
                    setPolishNotice("Storyboard already passes Impeccable QA ✓");
                  }
                }}
                className="w-full rounded-lg border border-white/10 bg-[#0b0b0d] px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer"
                title="Taste-Skill + Impeccable QA: fixes repeated scene types, tightens overlong headlines, adds highlight words, and balances pacing"
              >
                ✨ Polish QA
              </button>
            </div>
            {polishNotice && (
              <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] text-zinc-300 flex items-center justify-between">
                <span>{polishNotice}</span>
                <button
                  type="button"
                  onClick={() => setPolishNotice(null)}
                  className="text-zinc-500 hover:text-zinc-200 ml-2 cursor-pointer"
                >
                  ×
                </button>
              </div>
            )}

            {/* Export Actions */}
            <div className="space-y-2.5">
              {exportState === "idle" && (
                <button
                  type="button"
                  onClick={handleExportCloudMp4}
                  className="w-full rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-3 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 hover:from-emerald-500 hover:to-teal-500 cursor-pointer"
                >
                  ☁️ Export 1080p MP4 Free (GitHub Actions)
                </button>
              )}

              {exportState === "rendering" && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-emerald-200 font-semibold">{exportMessage}</span>
                    <span className="font-bold text-emerald-400">{exportProgress}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${exportProgress}%` }}
                    />
                  </div>
                  {exportActionsUrl && (
                    <a
                      href={exportActionsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block text-[11px] text-emerald-300 hover:underline"
                    >
                      Open GitHub Run ↗
                    </a>
                  )}
                </div>
              )}

              {exportState === "done" && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3 text-center space-y-2.5">
                  <p className="text-xs font-bold text-emerald-300">🎉 {exportMessage}</p>
                  {exportDownloadUrl && (
                    <div className="overflow-hidden rounded-xl border border-slate-700 bg-black">
                      <video
                        src={exportDownloadUrl}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[300px] object-contain"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap justify-center gap-2">
                    {exportDownloadUrl && (
                      <a
                        href={exportDownloadUrl}
                        download
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                      >
                        ⬇️ Download MP4
                      </a>
                    )}
                    {exportActionsUrl && (
                      <a
                        href={exportActionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-slate-700"
                      >
                        📦 GitHub Artifact
                      </a>
                    )}
                  </div>
                </div>
              )}

              {exportState === "error" && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-2">
                  <p>{exportError}</p>
                  <button
                    type="button"
                    onClick={handleExportCloudMp4}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-rose-500 cursor-pointer"
                  >
                    Retry Export
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Inline Scene Editor & Storyboard Review Column */}
          <div className="lg:col-span-7 rounded-3xl border border-slate-800/80 bg-slate-900/65 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Storyboard Scenes ({plan.scenes.length})
                </h3>
                <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  {approvedSceneIds.length}/{plan.scenes.length} Approved
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center rounded-lg border border-white/10 bg-[#0b0b0d] p-0.5">
                  <button
                    type="button"
                    disabled={historyPast.length === 0}
                    onClick={handleUndo}
                    title="Undo (Ctrl+Z)"
                    className="rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                  >
                    ↩ Undo
                  </button>
                  <button
                    type="button"
                    disabled={historyFuture.length === 0}
                    onClick={handleRedo}
                    title="Redo (Ctrl+Shift+Z)"
                    className="rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                  >
                    ↪ Redo
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleOpenStockModal(null, plan.title || "technology")}
                  className="rounded-lg border border-cyan-500/40 bg-cyan-600/20 px-2.5 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-600/35 cursor-pointer"
                >
                  🎬 Stock B-Roll
                </button>
                <button
                  type="button"
                  onClick={() => setApprovedSceneIds(plan.scenes.map((s) => s.id))}
                  className="rounded-lg border border-emerald-500/40 bg-emerald-600/20 px-2.5 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-600/35 cursor-pointer"
                >
                  ✓ Approve All
                </button>
                <button
                  type="button"
                  onClick={addScene}
                  className="rounded-lg border border-indigo-500/40 bg-indigo-600/20 px-3 py-1 text-[11px] font-bold text-indigo-200 hover:bg-indigo-600/35 cursor-pointer"
                >
                  + Add Scene
                </button>
              </div>
            </div>

            <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
              {plan.scenes.map((scene, idx) => {
                const isApproved = approvedSceneIds.includes(scene.id);
                return (
                <div
                  key={scene.id}
                  className={`rounded-2xl border p-3.5 space-y-2.5 transition-colors ${
                    isApproved
                      ? "border-emerald-500/40 bg-emerald-950/15"
                      : "border-slate-800 bg-slate-950/70"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-yellow-300">
                        #{idx + 1}
                      </span>
                      <select
                        value={scene.sceneType}
                        onChange={(e) =>
                          updateScene(scene.id, { sceneType: e.target.value as FacelessSceneType })
                        }
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-semibold text-white outline-none"
                      >
                        {(Object.keys(SCENE_TYPE_LABELS) as FacelessSceneType[]).map((t) => (
                          <option key={t} value={t}>
                            {SCENE_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                      <select
                        value={scene.sfx}
                        onChange={(e) =>
                          updateScene(scene.id, { sfx: e.target.value as FacelessSfxKind })
                        }
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300 outline-none"
                      >
                        <option value="impact">🔊 Impact</option>
                        <option value="whoosh">🔊 Whoosh</option>
                        <option value="pop">🔊 Pop</option>
                        <option value="none">🔇 Mute</option>
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setApprovedSceneIds((prev) =>
                            prev.includes(scene.id)
                              ? prev.filter((id) => id !== scene.id)
                              : [...prev, scene.id]
                          )
                        }
                        className={`rounded-md px-2 py-0.5 text-[10px] font-bold cursor-pointer transition-colors ${
                          isApproved
                            ? "bg-emerald-600 text-white"
                            : "border border-slate-700 bg-slate-900 text-slate-300 hover:border-emerald-500/50"
                        }`}
                      >
                        {isApproved ? "✓ Approved" : "Approve"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const w = plan.aspectRatio === "16:9" ? 1280 : plan.aspectRatio === "1:1" ? 1024 : 768;
                          const h = plan.aspectRatio === "9:16" ? 1024 : plan.aspectRatio === "1:1" ? 1024 : 720;
                          const seed = Math.floor(Date.now() % 100000);
                          const q = encodeURIComponent(
                            `${scene.visualPrompt || scene.headline}, dark moody cinematic lighting, sharp focus, no text, no watermark`
                          );
                          updateScene(scene.id, {
                            imageSrc: `https://image.pollinations.ai/prompt/${q}?width=${w}&height=${h}&seed=${seed}&nologo=true`,
                          });
                        }}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 hover:border-cyan-400 cursor-pointer"
                        title="Swap/regenerate scene background image (0 AI tokens)"
                      >
                        🖼️ New Visual
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenStockModal(
                            scene.id,
                            scene.highlightWord || scene.eyebrow || scene.headline
                          )
                        }
                        className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-amber-300 hover:border-amber-400 cursor-pointer"
                        title="Search free Pexels/Pixabay stock B-roll & save to S3 library"
                      >
                        🔎 Stock
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => {
                          const copy = [...plan.scenes];
                          [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                          commitPlan({ ...plan, scenes: copy });
                        }}
                        className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 disabled:opacity-30 cursor-pointer"
                        title="Move earlier"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={idx === plan.scenes.length - 1}
                        onClick={() => {
                          const copy = [...plan.scenes];
                          [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                          commitPlan({ ...plan, scenes: copy });
                        }}
                        className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 disabled:opacity-30 cursor-pointer"
                        title="Move later"
                      >
                        ↓
                      </button>
                      <label className="text-[10px] text-slate-400 flex items-center gap-1">
                        <span>Sec</span>
                        <input
                          type="number"
                          min={1.5}
                          max={18}
                          step={0.5}
                          value={scene.durationSeconds}
                          onChange={(e) =>
                            updateScene(scene.id, {
                              durationSeconds: Math.max(1.5, Number(e.target.value) || 3.5),
                            })
                          }
                          className="w-12 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[11px] text-white text-center"
                        />
                      </label>
                      {plan.scenes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextScenes = plan.scenes.filter((s) => s.id !== scene.id);
                            commitPlan({
                              ...plan,
                              scenes: nextScenes,
                              totalDurationSeconds: Number(
                                nextScenes.reduce((a, s) => a + s.durationSeconds, 0).toFixed(1)
                              ),
                            });
                          }}
                          className="text-[11px] text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Delete scene"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={scene.headline}
                      onChange={(e) => updateScene(scene.id, { headline: e.target.value })}
                      placeholder="Headline"
                      className="rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-yellow-400"
                    />
                    <input
                      type="text"
                      value={scene.highlightWord || ""}
                      onChange={(e) => updateScene(scene.id, { highlightWord: e.target.value })}
                      placeholder="Highlight word (accent color)"
                      className="rounded-lg border border-slate-700 bg-slate-900/80 px-2.5 py-1.5 text-xs text-yellow-200 outline-none focus:border-yellow-400"
                    />
                  </div>

                  <input
                    type="text"
                    value={scene.subtext || ""}
                    onChange={(e) => updateScene(scene.id, { subtext: e.target.value })}
                    placeholder="Supporting subtext (optional)"
                    className="w-full rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1 text-[11px] text-slate-300 outline-none focus:border-indigo-400"
                  />

                  <textarea
                    rows={2}
                    value={scene.narration || ""}
                    onChange={(e) => updateScene(scene.id, { narration: e.target.value })}
                    placeholder="🎙️ Spoken AI voiceover script for this scene..."
                    className="w-full rounded-lg border border-emerald-500/25 bg-emerald-950/15 px-2.5 py-1 text-[11px] text-emerald-100 placeholder:text-slate-500 outline-none focus:border-emerald-400"
                  />

                  {(scene.sceneType === "bullets" || scene.sceneType === "flow") && (
                    <textarea
                      rows={2}
                      value={(scene.items || []).join("\n")}
                      onChange={(e) =>
                        updateScene(scene.id, {
                          items: e.target.value
                            .split("\n")
                            .map((line) => line.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="One step / node per line..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-[11px] text-slate-200 outline-none focus:border-indigo-400"
                    />
                  )}
                </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Free Stock B-Roll Picker Modal (Pexels / Pixabay -> S3 Library) */}
      {isStockOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setIsStockOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-3xl border border-slate-700/80 bg-slate-950 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-white">
                  🎬 Free Stock B-Roll (No API Key Needed → S3 Library)
                </h3>
                <p className="text-[11px] text-slate-400">
                  {stockTargetSceneId
                    ? "Searches Openverse, Wikimedia Commons, NASA & AI (plus Pexels/Pixabay if keys exist). Pick an image to apply & save to S3."
                    : "Searches free keyless sources (Openverse, Wikimedia Commons, NASA & AI) and caches assets in your S3 library."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsStockOpen(false)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-bold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="border-b border-slate-800 px-5 py-3 flex flex-wrap items-center gap-2">
              <div className="flex rounded-xl border border-slate-700 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setStockKind("bundled");
                    void handleSearchStock(stockQuery, "bundled");
                  }}
                  className={`rounded-lg px-3 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                    stockKind === "bundled"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  ✨ Bundled (136)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockKind("image");
                    void handleSearchStock(stockQuery, "image");
                  }}
                  className={`rounded-lg px-3 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                    stockKind === "image"
                      ? "bg-cyan-600 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Images
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStockKind("video");
                    void handleSearchStock(stockQuery, "video");
                  }}
                  className={`rounded-lg px-3 py-1 text-[11px] font-bold cursor-pointer transition-colors ${
                    stockKind === "video"
                      ? "bg-cyan-600 text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Videos
                </button>
              </div>

              <input
                type="text"
                value={stockQuery}
                onChange={(e) => setStockQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSearchStock(stockQuery, stockKind);
                  }
                }}
                placeholder="Search e.g. server rack, coding, neon city..."
                className="flex-1 min-w-[180px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                disabled={isSearchingStock}
                onClick={() => void handleSearchStock(stockQuery, stockKind)}
                className="rounded-xl bg-cyan-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-cyan-500 disabled:opacity-50 cursor-pointer"
              >
                {isSearchingStock ? "Searching..." : "Search"}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {stockNotice && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
                  {stockNotice}
                </div>
              )}

              {isSearchingStock ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  Searching free no-key stock {stockKind}s (Openverse, Wikimedia, NASA)...
                </div>
              ) : stockResults.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {stockResults.map((item) => {
                    const isSaving = savingStockId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="group rounded-2xl border border-slate-800 bg-slate-900/70 overflow-hidden flex flex-col"
                      >
                        <div className="relative aspect-video bg-black overflow-hidden">
                          {item.thumbUrl ? (
                            <img
                              src={item.thumbUrl}
                              alt={item.title}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full items-center justify-center text-[10px] text-slate-500">
                              No preview
                            </div>
                          )}
                          <span className="absolute top-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-300">
                            {item.provider}
                          </span>
                          {item.kind === "video" && item.durationSeconds ? (
                            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                              {Math.round(item.durationSeconds)}s
                            </span>
                          ) : null}
                        </div>
                        <div className="p-2 flex flex-col gap-1.5 flex-1 justify-between">
                          <p className="text-[10px] text-slate-300 line-clamp-2" title={item.title}>
                            {item.title}
                          </p>
                          <button
                            type="button"
                            disabled={isSaving || savingStockId !== null}
                            onClick={() => void handleUseStockItem(item)}
                            className="w-full rounded-lg bg-emerald-600/90 hover:bg-emerald-500 px-2 py-1.5 text-[10px] font-bold text-white disabled:opacity-50 cursor-pointer"
                          >
                            {isSaving
                              ? "Saving to S3..."
                              : item.mediaUrl.startsWith("/library/")
                                ? stockTargetSceneId
                                  ? "Use in Scene"
                                  : "Copy Path / Info"
                                : stockTargetSceneId && item.kind === "image"
                                  ? "Use & Save to S3"
                                  : "Save to S3"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
