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
};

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
  const [enableSfx, setEnableSfx] = useState<boolean>(initialPlan?.styleSheet?.enableSfx !== false);
  const [enableMusic, setEnableMusic] = useState<boolean>(initialPlan?.enableMusic !== false);
  const [enableVoiceover, setEnableVoiceover] = useState<boolean>(initialPlan?.enableVoiceover !== false);
  const [voiceName, setVoiceName] = useState<string>(initialPlan?.voiceName || "en-US-AndrewNeural");
  const [showAvatar, setShowAvatar] = useState<boolean>(initialPlan?.showAvatar ?? true);
  const [strictScript, setStrictScript] = useState<boolean>(true);
  const [approvedSceneIds, setApprovedSceneIds] = useState<string[]>([]);

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [modelUsed, setModelUsed] = useState<string>(initialPlan ? "Cloud Loaded" : "");
  const [plan, setPlan] = useState<FacelessVideoPlan | null>(initialPlan);

  React.useEffect(() => {
    if (!initialPlan) return;
    setPlan(initialPlan);
    setAspectRatio(initialPlan.aspectRatio || "9:16");
    setStyleSheetId(initialPlan.styleSheet?.id || DEFAULT_STYLE_SHEET.id);
    setCustomStyleNotes(initialPlan.styleSheet?.customNotes || "");
    setEnableSfx(initialPlan.styleSheet?.enableSfx !== false);
    setEnableMusic(initialPlan.enableMusic !== false);
    setEnableVoiceover(initialPlan.enableVoiceover !== false);
    if (initialPlan.voiceName) setVoiceName(initialPlan.voiceName);
    setShowAvatar(Boolean(initialPlan.showAvatar));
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
      setPlan(data.plan as FacelessVideoPlan);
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
    setPlan({ ...plan, scenes: nextScenes, totalDurationSeconds });
  };

  const applyStyleLive = (nextStyleId: string, nextEnableSfx?: boolean) => {
    setStyleSheetId(nextStyleId);
    const sfxFlag = nextEnableSfx ?? enableSfx;
    if (plan) {
      const base = getStyleSheetById(nextStyleId);
      setPlan({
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
    setPlan({
      ...plan,
      scenes: nextScenes,
      totalDurationSeconds: Number(nextScenes.reduce((a, s) => a + s.durationSeconds, 0).toFixed(1)),
    });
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
      {/* Prompt & Style Sheet Builder */}
      <div className="rounded-3xl border border-slate-800/80 bg-slate-900/65 p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-white">
              ✨ Create a Faceless Motion Video (No Camera Needed)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Pick a viral Style Sheet, describe your idea, and Gemini builds animated scenes with kinetic text, flow cards, stats, code blocks, and synced sound effects.
            </p>
          </div>
          {plan && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[10px] font-bold text-emerald-300">
              {plan.scenes.length} scenes • {plan.totalDurationSeconds}s • {modelUsed}
            </span>
          )}
        </div>

        {/* Reusable Style Sheet Presets */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              1. Pick a Viral Style Sheet
            </label>
            <button
              type="button"
              onClick={() => setShowCustomStyle((v) => !v)}
              className="text-[11px] font-semibold text-indigo-300 hover:underline cursor-pointer"
            >
              {showCustomStyle ? "Hide Custom Style Notes" : "+ Paste Custom Style Sheet"}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {STYLE_SHEET_PRESETS.map((preset) => {
              const active = styleSheetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyStyleLive(preset.id)}
                  className={`rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                    active
                      ? "border-yellow-400/70 bg-slate-800/90 shadow-lg"
                      : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">
                      {preset.emoji} {preset.name}
                    </span>
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-white/20"
                      style={{ backgroundColor: preset.accentHex }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">
                    {preset.description}
                  </p>
                </button>
              );
            })}
          </div>
          {showCustomStyle && (
            <textarea
              value={customStyleNotes}
              onChange={(e) => setCustomStyleNotes(e.target.value)}
              rows={3}
              placeholder="Paste any style sheet from Gemini / Hewly here (pacing, opening, transitions, colors, 5 rules)..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950/80 px-3.5 py-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-indigo-400"
            />
          )}
        </div>

        {/* Describe Topic + Options */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                2. {strictScript ? "Paste Your Exact Script (Word-for-Word)" : "Describe Your Video Topic"}
              </label>
              <div className="flex items-center rounded-lg border border-slate-700 bg-slate-950/80 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setStrictScript(true)}
                  className={`rounded-md px-2.5 py-1 font-bold transition-colors cursor-pointer ${
                    strictScript ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                  }`}
                >
                  📜 Exact Script
                </button>
                <button
                  type="button"
                  onClick={() => setStrictScript(false)}
                  className={`rounded-md px-2.5 py-1 font-bold transition-colors cursor-pointer ${
                    !strictScript ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                  }`}
                >
                  ✨ AI Write Script
                </button>
              </div>
            </div>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={5}
              placeholder={
                strictScript
                  ? "Paste your exact script here — Gemini will split it into animated scenes and keep every single word verbatim for the voiceover!"
                  : 'Example: "Explain how AWS Lambda saves startups money compared to EC2 — include 3 steps and a strong hook."'
              }
              className="w-full rounded-2xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-yellow-400"
            />
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Audience
              </label>
              <input
                type="text"
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white outline-none focus:border-yellow-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Format
                </label>
                <select
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none"
                >
                  <option value="9:16">9:16 Vertical (Reels)</option>
                  <option value="16:9">16:9 Landscape (YouTube)</option>
                  <option value="1:1">1:1 Square</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Length
                </label>
                <select
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none"
                >
                  <option value={15}>15 seconds</option>
                  <option value={30}>30 seconds</option>
                  <option value={45}>45 seconds</option>
                  <option value={60}>1 minute (60s)</option>
                  <option value={120}>2 minutes</option>
                  <option value={180}>3 minutes</option>
                  <option value={240}>4 minutes</option>
                  <option value={300}>5 minutes</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pt-1">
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
              <span>🔊 Sync Sound Effects (impact, whoosh, pop)</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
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
              <span>🎵 Background Music Loop (royalty-free)</span>
            </label>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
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
                <span>🎙️ Free AI Voiceover (added on MP4 export)</span>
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
                  <option value="en-US-AndrewNeural">Andrew (US Male — Crisp)</option>
                  <option value="en-US-AvaNeural">Ava (US Female — Warm)</option>
                  <option value="en-NG-AbeoNeural">Abeo (Nigerian Male)</option>
                  <option value="en-NG-EzinneNeural">Ezinne (Nigerian Female)</option>
                  <option value="en-GB-RyanNeural">Ryan (UK Male)</option>
                  <option value="en-GB-SoniaNeural">Sonia (UK Female)</option>
                </select>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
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
              <span>🧑 2D Presenter Avatar (bottom-right)</span>
            </label>

            <button
              type="button"
              disabled={!prompt.trim() || isGenerating}
              onClick={handleGenerate}
              className="w-full rounded-xl bg-gradient-to-r from-yellow-400 to-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 shadow-lg shadow-amber-500/20 hover:from-yellow-300 hover:to-amber-400 disabled:opacity-50 transition-all cursor-pointer"
            >
              {isGenerating
                ? "Building Motion Storyboard..."
                : `✨ Generate ${selectedStyle.name} Video`}
            </button>
          </div>
        </div>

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
              <div className="flex items-center gap-2">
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
                        disabled={idx === 0}
                        onClick={() => {
                          const copy = [...plan.scenes];
                          [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                          setPlan({ ...plan, scenes: copy });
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
                          setPlan({ ...plan, scenes: copy });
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
                            setPlan({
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
    </div>
  );
};
