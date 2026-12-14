"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { AdaptiveVideoOverlay } from "../../src/compositions/AdaptiveVideoOverlay";
import type {
  AiEditPlan,
  MediaPopupAsset,
  MediaPopupKind,
  SubtitleSegment,
} from "../../src/types/aiEdit";
import {
  extractAudioWavForAi,
  uint8ArrayToBase64,
} from "../../src/lib/audioExtractor";
import type { AspectRatio } from "../../src/types/scene";
import { ASPECT_RATIOS } from "../../src/types/scene";
import type { StudioConfig } from "./SidebarControls";

const CREATOR_PROFILE_KEY = "syntax_ops_creator_profile_v1";

interface SimpleStudioFlowProps {
  onRequestExport: (exportData: {
    config: Partial<StudioConfig>;
    aiEditPlan: AiEditPlan;
    aspectRatio: AspectRatio;
  }) => void;
  onSwitchToPro?: () => void;
}

type SetupStep = 1 | 2 | 3 | 4;
type FlowStage = "setup" | "review";

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

async function detectVideoMetadata(
  url: string
): Promise<{ durationSeconds: number; aspectRatio: AspectRatio }> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const timeout = setTimeout(() => {
      resolve({ durationSeconds: 60, aspectRatio: "16:9" });
    }, 4000);

    video.onloadedmetadata = () => {
      clearTimeout(timeout);
      const dur = Number.isFinite(video.duration) && video.duration > 1
        ? Math.round(video.duration)
        : 60;
      const w = video.videoWidth || 1920;
      const h = video.videoHeight || 1080;
      let ratio: AspectRatio = "16:9";
      if (h > w * 1.15) ratio = "9:16";
      else if (Math.abs(w - h) < Math.max(w, h) * 0.15) ratio = "1:1";
      resolve({ durationSeconds: dur, aspectRatio: ratio });
    };

    video.onerror = () => {
      clearTimeout(timeout);
      resolve({ durationSeconds: 60, aspectRatio: "16:9" });
    };

    video.src = url;
  });
}

export const SimpleStudioFlow: React.FC<SimpleStudioFlowProps> = ({
  onRequestExport,
}) => {
  const [stage, setStage] = useState<FlowStage>("setup");
  const [step, setStep] = useState<SetupStep>(1);

  // Step 1: Main Video
  const [videoUrl, setVideoUrl] = useState<string>("test-video.mp4");
  const [videoFileName, setVideoFileName] = useState<string>("test-video.mp4");
  const [hasCustomVideo, setHasCustomVideo] = useState<boolean>(false);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number>(68);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");
  const [isDraggingVideo, setIsDraggingVideo] = useState<boolean>(false);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Step 2: Name & What You Do
  const [speakerName, setSpeakerName] = useState<string>("");
  const [speakerRole, setSpeakerRole] = useState<string>("");

  // Step 3: What the Video Is About
  const [videoTopic, setVideoTopic] = useState<string>("");
  const [videoTitle, setVideoTitle] = useState<string>("");

  // Step 4: Pictures & Video Pop-Ups
  const [mediaAssets, setMediaAssets] = useState<MediaPopupAsset[]>([]);
  const [additionalPopupNotes, setAdditionalPopupNotes] = useState<string>("");
  const [aiVisualPrompt, setAiVisualPrompt] = useState<string>("");
  const [isGeneratingVisual, setIsGeneratingVisual] = useState<boolean>(false);
  const [aiVisualNotice, setAiVisualNotice] = useState<string | null>(null);
  const [isDraggingMedia, setIsDraggingMedia] = useState<boolean>(false);
  const mediaInputRef = useRef<HTMLInputElement>(null);

  // AI Processing & Review State
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [processingPhase, setProcessingPhase] = useState<string | null>(null);
  const [transcriptNotice, setTranscriptNotice] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<SubtitleSegment[]>([]);
  const [transcriptVideoUrl, setTranscriptVideoUrl] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPlan, setAiPlan] = useState<AiEditPlan | null>(null);
  const [modelUsed, setModelUsed] = useState<string>("");
  const [revisionPrompt, setRevisionPrompt] = useState<string>("");
  const [isRevising, setIsRevising] = useState<boolean>(false);

  const playerRef = useRef<PlayerRef>(null);

  // Load saved creator name/role if available
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CREATOR_PROFILE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { name?: string; role?: string };
        if (parsed.name) setSpeakerName(parsed.name);
        if (parsed.role) setSpeakerRole(parsed.role);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const saveCreatorProfile = (name: string, role: string) => {
    try {
      localStorage.setItem(
        CREATOR_PROFILE_KEY,
        JSON.stringify({ name: name.trim(), role: role.trim() })
      );
    } catch {
      // ignore
    }
  };

  const handleMainVideoFile = async (file: File) => {
    if (!file.type.startsWith("video/")) {
      setAiError("Please select an MP4, WebM, or MOV video file.");
      return;
    }
    setAiError(null);
    setTranscriptNotice(null);
    setTranscript([]);
    setTranscriptVideoUrl(null);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setVideoFileName(file.name);
    setHasCustomVideo(true);

    const meta = await detectVideoMetadata(url);
    setVideoDurationSeconds(meta.durationSeconds);
    setAspectRatio(meta.aspectRatio);
  };

  const handleUseSampleVideo = () => {
    setAiError(null);
    setTranscriptNotice(null);
    setTranscript([]);
    setTranscriptVideoUrl(null);
    setVideoUrl("test-video.mp4");
    setVideoFileName("test-video.mp4");
    setHasCustomVideo(true);
    setVideoDurationSeconds(68);
    setAspectRatio("16:9");
    setStep(2);
  };

  const handlePopupMediaFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: MediaPopupAsset[] = [];

    Array.from(files).forEach((file, idx) => {
      const isImage = file.type.startsWith("image/");
      const isVideo = file.type.startsWith("video/");
      if (!isImage && !isVideo) return;

      const kind: MediaPopupKind = isVideo ? "video" : "image";
      added.push({
        id: `asset-${Date.now()}-${idx}`,
        kind,
        src: URL.createObjectURL(file),
        fileName: file.name,
        userNote: "",
      });
    });

    if (added.length > 0) {
      setMediaAssets((prev) => [...prev, ...added]);
    }
  };

  const handleRemoveMediaAsset = (id: string) => {
    setMediaAssets((prev) => prev.filter((a) => a.id !== id));
  };

  const handleUpdateAssetNote = (id: string, note: string) => {
    setMediaAssets((prev) =>
      prev.map((a) => (a.id === id ? { ...a, userNote: note } : a))
    );
  };

  const handleGenerateAiVisual = async () => {
    if (!aiVisualPrompt.trim()) return;
    setIsGeneratingVisual(true);
    setAiError(null);
    setAiVisualNotice(null);

    try {
      const res = await fetch("/api/ai-generate-visual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: aiVisualPrompt.trim(),
          aspectRatio,
          videoTopic: videoTopic.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create AI visual.");
      }

      setMediaAssets((prev) => [...prev, data.asset]);
      setAiVisualPrompt("");
      if (data.notice) {
        setAiVisualNotice(data.notice);
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : "Failed to create AI visual.");
    } finally {
      setIsGeneratingVisual(false);
    }
  };

  const buildAssetSrcMap = () => {
    const map: Record<string, string> = {};
    mediaAssets.forEach((a) => {
      map[a.id] = a.src;
    });
    return map;
  };

  const handleRunAiEdit = async (revision?: string) => {
    if (!speakerName.trim() || !speakerRole.trim() || !videoTopic.trim()) {
      setAiError("Please fill in your name, what you do, and what the video is about.");
      return;
    }

    saveCreatorProfile(speakerName, speakerRole);
    setAiError(null);
    if (!revision) {
      setTranscriptNotice(null);
    }
    if (revision) {
      setIsRevising(true);
    } else {
      setIsGenerating(true);
    }

    try {
      let activeTranscript: SubtitleSegment[] =
        revision && aiPlan?.subtitles && aiPlan.subtitles.length > 0
          ? aiPlan.subtitles
          : transcriptVideoUrl === videoUrl
            ? transcript
            : [];

      if (!revision && transcriptVideoUrl !== videoUrl) {
        setProcessingPhase("1/2 Listening & transcribing speech into subtitles...");
        try {
          const extracted = await extractAudioWavForAi(videoUrl);
          if (extracted && extracted.wavBytes.byteLength > 0) {
            let transcribeBody: Record<string, unknown>;

            if (extracted.wavBytes.byteLength > 2_500_000) {
              const urlRes = await fetch("/api/upload-url", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  fileName: "audio-track.wav",
                  contentType: "audio/wav",
                }),
              });
              const urlData = await urlRes.json();
              if (!urlRes.ok || !urlData.uploadUrl || (!urlData.readUrl && !urlData.publicUrl)) {
                throw new Error(urlData.error || "Could not prepare audio upload.");
              }

              const putRes = await fetch(urlData.uploadUrl, {
                method: "PUT",
                headers: { "Content-Type": "audio/wav" },
                body: new Blob([extracted.wavBytes.slice().buffer], {
                  type: "audio/wav",
                }),
              });
              if (!putRes.ok) {
                throw new Error(`Audio upload returned ${putRes.status}`);
              }

              transcribeBody = {
                audioUrl: urlData.readUrl || urlData.publicUrl,
                mimeType: "audio/wav",
                videoDurationSeconds,
                videoTopic: videoTopic.trim(),
              };
            } else {
              transcribeBody = {
                audioBase64: uint8ArrayToBase64(extracted.wavBytes),
                mimeType: "audio/wav",
                videoDurationSeconds,
                videoTopic: videoTopic.trim(),
              };
            }

            const transRes = await fetch("/api/ai-transcribe", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(transcribeBody),
            });
            const transData = await transRes.json();
            if (transRes.ok && Array.isArray(transData.segments)) {
              activeTranscript = transData.segments;
              setTranscript(activeTranscript);
              setTranscriptVideoUrl(videoUrl);
              if (activeTranscript.length === 0) {
                setTranscriptNotice(
                  "No clear speech detected — AI planned edits from your topic notes."
                );
              }
            } else {
              setTranscriptNotice(
                `Speech transcription skipped (${transData.error || "unavailable"}) — AI planned edits from your topic notes.`
              );
            }
          } else {
            setTranscriptNotice(
              "Silent or unsupported audio track — AI planned edits from your topic notes."
            );
          }
        } catch (transErr: unknown) {
          const msg =
            transErr instanceof Error ? transErr.message : "transcription error";
          setTranscriptNotice(
            `Speech transcription skipped (${msg}) — AI planned edits from your topic notes.`
          );
        }
      }

      setProcessingPhase(
        revision
          ? "Updating edits with Gemini AI..."
          : "2/2 AI editing pop-ups & diagrams from subtitles..."
      );

      const res = await fetch("/api/ai-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          speakerName: speakerName.trim(),
          speakerRole: speakerRole.trim(),
          videoTopic: videoTopic.trim(),
          videoTitle: videoTitle.trim() || undefined,
          videoDurationSeconds,
          aspectRatio,
          mediaAssets: mediaAssets.map((a) => ({
            id: a.id,
            kind: a.kind,
            fileName: a.fileName,
            userNote: a.userNote,
          })),
          additionalPopupNotes: additionalPopupNotes.trim() || undefined,
          assetSrcMap: buildAssetSrcMap(),
          revisionInstruction: revision,
          previousPlan: revision ? aiPlan : undefined,
          transcript: activeTranscript.length > 0 ? activeTranscript : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "AI editing failed.");
      }

      setAiPlan(data.plan);
      setModelUsed(data.modelUsed || "Gemini AI");
      setRevisionPrompt("");
      setStage("review");
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : "Failed to generate AI edit.");
    } finally {
      setIsGenerating(false);
      setIsRevising(false);
      setProcessingPhase(null);
    }
  };

  const handleSeekSeconds = (seconds: number) => {
    const player = playerRef.current;
    if (!player) return;
    player.seekTo(Math.max(0, Math.round(seconds * 30)));
  };

  const handleTogglePopupEnabled = (popupId: string) => {
    if (!aiPlan) return;
    setAiPlan({
      ...aiPlan,
      mediaPopups: aiPlan.mediaPopups.map((p) =>
        p.id === popupId ? { ...p, enabled: p.enabled === false } : p
      ),
    });
  };

  const handleUpdatePopupTime = (popupId: string, newSeconds: number) => {
    if (!aiPlan) return;
    const clamped = Math.max(0, Math.min(aiPlan.videoDurationSeconds - 1, newSeconds));
    setAiPlan({
      ...aiPlan,
      mediaPopups: aiPlan.mediaPopups.map((p) =>
        p.id === popupId ? { ...p, atSeconds: clamped } : p
      ),
    });
  };

  const playerDimensions = useMemo(() => {
    const ratio = aiPlan?.aspectRatio || aspectRatio;
    return ASPECT_RATIOS[ratio] || ASPECT_RATIOS["16:9"];
  }, [aiPlan?.aspectRatio, aspectRatio]);

  const playerDurationFrames = useMemo(() => {
    const secs = aiPlan?.videoDurationSeconds || videoDurationSeconds || 60;
    return Math.max(90, Math.round(secs * 30));
  }, [aiPlan?.videoDurationSeconds, videoDurationSeconds]);

  const playerInputProps = useMemo(() => {
    if (!aiPlan) return {};
    return {
      videoSrc: videoUrl,
      episodeTitle: aiPlan.episodeTitle,
      speakerName: aiPlan.lowerThird.name,
      speakerTitle: aiPlan.lowerThird.role,
      customKeywordCues: aiPlan.keywordCues,
      playbackRate: aiPlan.playbackRate ?? 1.0,
      aiEditPlan: aiPlan,
      aspectRatio: aiPlan.aspectRatio,
    };
  }, [aiPlan, videoUrl]);

  const triggerExport = () => {
    if (!aiPlan) return;
    onRequestExport({
      config: {
        compositionId: "VideoOverlay",
        videoUrl,
        videoFileName,
        speakerName: aiPlan.lowerThird.name,
        speakerTitle: aiPlan.lowerThird.role,
        episodeTitle: aiPlan.episodeTitle,
        durationMinutes: Math.min(5, Math.max(1, Math.round(aiPlan.videoDurationSeconds / 60))) as 1 | 2 | 3 | 4 | 5,
        playbackRate: aiPlan.playbackRate ?? 1.0,
        trimSilenceAndFillers: false,
        keywordCues: aiPlan.keywordCues,
      },
      aiEditPlan: aiPlan,
      aspectRatio: aiPlan.aspectRatio,
    });
  };

  // ============================================================================
  // STAGE 2: REVIEW & EXPORT VIEW
  // ============================================================================
  if (stage === "review" && aiPlan) {
    const containerClass =
      aiPlan.aspectRatio === "9:16"
        ? "w-[320px] aspect-[9/16] max-h-[580px]"
        : aiPlan.aspectRatio === "1:1"
        ? "w-[460px] aspect-square max-h-[500px]"
        : "w-full aspect-video";

    return (
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* Top Review Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 px-5 py-3.5 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStage("setup")}
              className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer"
            >
              ← Edit Answers
            </button>
            <div>
              <h2 className="text-sm font-bold text-white">{aiPlan.episodeTitle}</h2>
              <p className="text-[11px] text-slate-400">
                Edited by Gemini ({modelUsed}) • {formatClock(aiPlan.videoDurationSeconds)} • {aiPlan.aspectRatio}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={triggerExport}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-blue-600/30 hover:from-blue-500 hover:to-indigo-500 transition-all cursor-pointer"
          >
            🚀 Export Final Video (MP4)
          </button>
        </div>

        {aiError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {aiError}
          </div>
        )}

        {transcriptNotice && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            ℹ️ {transcriptNotice}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Center-Left: Video Player Preview */}
          <div className="lg:col-span-7 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-5 flex flex-col items-center">
            <div
              className={`relative ${containerClass} rounded-2xl overflow-hidden border border-slate-700/70 bg-black shadow-2xl`}
            >
              <Player
                ref={playerRef}
                component={AdaptiveVideoOverlay}
                durationInFrames={playerDurationFrames}
                compositionWidth={playerDimensions.width}
                compositionHeight={playerDimensions.height}
                fps={30}
                controls
                loop
                autoPlay={false}
                acknowledgeRemotionLicense
                inputProps={playerInputProps}
                style={{ width: "100%", height: "100%" }}
              />
            </div>

            <p className="mt-3 text-xs text-slate-400 text-center">
              Press play to review your AI-edited video. Click any edit moment on the right to jump right to it.
            </p>
          </div>

          {/* Right: Clean AI Summary & Quick Tweaks */}
          <div className="lg:col-span-5 space-y-4">
            {/* AI Summary Card */}
            <div className="rounded-2xl border border-blue-500/20 bg-blue-950/20 p-4">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="text-base">✨</span>
                <h3 className="text-xs font-bold uppercase tracking-wider text-blue-300">
                  What AI Did
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-slate-200">{aiPlan.summary}</p>
            </div>

            {/* Editable Timeline Moments */}
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Edits & Pop-Ups Included
              </h3>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {/* Intro */}
                <div
                  onClick={() => handleSeekSeconds(aiPlan.intro.atSeconds)}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={aiPlan.intro.enabled}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() =>
                        setAiPlan({
                          ...aiPlan,
                          intro: { ...aiPlan.intro, enabled: !aiPlan.intro.enabled },
                        })
                      }
                      className="accent-blue-500"
                    />
                    <div>
                      <p className="font-semibold text-white">🎬 Intro Title: {aiPlan.intro.title}</p>
                      <p className="text-[10px] text-slate-400">
                        At {formatClock(aiPlan.intro.atSeconds)} ({aiPlan.intro.durationSeconds}s)
                      </p>
                    </div>
                  </div>
                </div>

                {/* Speaker Tag */}
                <div
                  onClick={() => handleSeekSeconds(aiPlan.lowerThird.atSeconds)}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={aiPlan.lowerThird.enabled}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() =>
                        setAiPlan({
                          ...aiPlan,
                          lowerThird: {
                            ...aiPlan.lowerThird,
                            enabled: !aiPlan.lowerThird.enabled,
                          },
                        })
                      }
                      className="accent-blue-500"
                    />
                    <div>
                      <p className="font-semibold text-white">
                        👤 Name Tag: {aiPlan.lowerThird.name} ({aiPlan.lowerThird.role})
                      </p>
                      <p className="text-[10px] text-slate-400">
                        At {formatClock(aiPlan.lowerThird.atSeconds)} ({aiPlan.lowerThird.durationSeconds}s)
                      </p>
                    </div>
                  </div>
                </div>

                {/* Uploaded Pictures & Video Popups */}
                {aiPlan.mediaPopups.map((popup) => (
                  <div
                    key={popup.id}
                    onClick={() => handleSeekSeconds(popup.atSeconds)}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={popup.enabled !== false}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => handleTogglePopupEnabled(popup.id)}
                        className="accent-blue-500 shrink-0"
                      />
                      <div className="h-9 w-12 rounded-md overflow-hidden bg-slate-800 shrink-0 border border-slate-700">
                        {popup.kind === "video" ? (
                          <video src={popup.src} muted className="h-full w-full object-cover" />
                        ) : (
                        <img src={popup.src} alt={popup.fileName} className="h-full w-full object-cover" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">
                          {popup.kind === "video" ? "🎞️" : "🖼️"} {popup.caption || popup.fileName}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {popup.layout} • {popup.durationSeconds}s
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[10px] text-slate-500">At</span>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(1, aiPlan.videoDurationSeconds - 1)}
                        value={popup.atSeconds}
                        onChange={(e) =>
                          handleUpdatePopupTime(popup.id, parseFloat(e.target.value) || 0)
                        }
                        className="w-12 rounded-lg border border-slate-700 bg-slate-900 px-1.5 py-1 text-center text-[11px] text-white"
                      />
                      <span className="text-[10px] text-slate-500">s</span>
                    </div>
                  </div>
                ))}

                {/* Keyword Callouts */}
                {aiPlan.keywordCues.map((cue, idx) => (
                  <div
                    key={cue.id || idx}
                    onClick={() => handleSeekSeconds(cue.atSeconds || 0)}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span>{cue.customIcon || "✨"}</span>
                      <div>
                        <p className="font-semibold text-white">
                          Callout: {cue.customLabel || cue.keyword}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          At {formatClock(cue.atSeconds || 0)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAiPlan({
                          ...aiPlan,
                          keywordCues: aiPlan.keywordCues.filter((_, i) => i !== idx),
                        });
                      }}
                      className="text-slate-500 hover:text-rose-400 px-1.5 cursor-pointer"
                      title="Remove callout"
                    >
                      ✕
                    </button>
                  </div>
                ))}

                {/* Diagram if enabled */}
                {aiPlan.diagram?.enabled && (
                  <div
                    onClick={() => handleSeekSeconds(aiPlan.diagram?.atSeconds || 0)}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={aiPlan.diagram.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() =>
                          setAiPlan({
                            ...aiPlan,
                            diagram: aiPlan.diagram
                              ? { ...aiPlan.diagram, enabled: false }
                              : undefined,
                            splitScreenIntervals: [],
                          })
                        }
                        className="accent-blue-500"
                      />
                      <div>
                        <p className="font-semibold text-white">☁️ Diagram: {aiPlan.diagram.title}</p>
                        <p className="text-[10px] text-slate-400">
                          At {formatClock(aiPlan.diagram.atSeconds)} ({aiPlan.diagram.durationSeconds}s)
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Terminal if enabled */}
                {aiPlan.terminal?.enabled && (
                  <div
                    onClick={() => handleSeekSeconds(aiPlan.terminal?.atSeconds || 0)}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={aiPlan.terminal.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() =>
                          setAiPlan({
                            ...aiPlan,
                            terminal: aiPlan.terminal
                              ? { ...aiPlan.terminal, enabled: false }
                              : undefined,
                          })
                        }
                        className="accent-blue-500"
                      />
                      <div>
                        <p className="font-semibold text-white">💻 Terminal Clip: {aiPlan.terminal.heading || aiPlan.terminal.title}</p>
                        <p className="text-[10px] text-slate-400">
                          At {formatClock(aiPlan.terminal.atSeconds)} ({aiPlan.terminal.durationSeconds}s)
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Outro */}
                {aiPlan.outro && (
                  <div
                    onClick={() => handleSeekSeconds(aiPlan.outro?.atSeconds || 0)}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={aiPlan.outro.enabled}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() =>
                          setAiPlan({
                            ...aiPlan,
                            outro: aiPlan.outro
                              ? { ...aiPlan.outro, enabled: !aiPlan.outro.enabled }
                              : undefined,
                          })
                        }
                        className="accent-blue-500"
                      />
                      <div>
                        <p className="font-semibold text-white">🚀 Outro: {aiPlan.outro.title}</p>
                        <p className="text-[10px] text-slate-400">
                          At {formatClock(aiPlan.outro.atSeconds)}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Burned-In Subtitles (CC) Toggle */}
                {(aiPlan.subtitles?.length || 0) > 0 && (
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={aiPlan.subtitlesEnabled !== false}
                        onChange={() =>
                          setAiPlan({
                            ...aiPlan,
                            subtitlesEnabled: aiPlan.subtitlesEnabled === false,
                          })
                        }
                        className="accent-blue-500"
                      />
                      <div>
                        <p className="font-semibold text-white">
                          💬 Burned-In Subtitles ({aiPlan.subtitles?.length || 0} lines)
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Synced to spoken speech
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Spoken Subtitles (Seek & Inline Edit) */}
            {aiPlan.subtitles && aiPlan.subtitles.length > 0 && (
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    💬 Spoken Subtitles
                  </h3>
                  <span className="text-[10px] text-slate-500">
                    Click time to seek • Edit text inline
                  </span>
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {aiPlan.subtitles.map((seg) => (
                    <div
                      key={seg.id}
                      className="flex items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/70 px-2.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => handleSeekSeconds(seg.startSeconds)}
                        className="shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-blue-300 hover:bg-blue-500/30 cursor-pointer"
                        title={`Seek to ${formatClock(seg.startSeconds)}`}
                      >
                        {formatClock(seg.startSeconds)}
                      </button>
                      <input
                        type="text"
                        value={seg.text}
                        onChange={(e) => {
                          const nextText = e.target.value;
                          setAiPlan({
                            ...aiPlan,
                            subtitles: (aiPlan.subtitles || []).map((s) =>
                              s.id === seg.id ? { ...s, text: nextText } : s
                            ),
                          });
                        }}
                        className="w-full bg-transparent text-xs text-slate-100 focus:outline-none focus:text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Ask AI for Revision */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (revisionPrompt.trim()) {
                  handleRunAiEdit(revisionPrompt.trim());
                }
              }}
              className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 space-y-2.5"
            >
              <label className="block text-xs font-bold text-slate-300">
                Need any tweak? Tell AI:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={revisionPrompt}
                  onChange={(e) => setRevisionPrompt(e.target.value)}
                  placeholder="e.g. Move the first image to 15s, or make callouts shorter"
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isRevising || !revisionPrompt.trim()}
                  className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
                >
                  {isRevising ? "Updating..." : "Update"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // STAGE 1: SIMPLE 4-STEP GUIDED AI QUESTIONNAIRE
  // ============================================================================
  const canProceedStep1 = hasCustomVideo || Boolean(videoUrl);
  const canProceedStep2 = Boolean(speakerName.trim() && speakerRole.trim());
  const canProceedStep3 = Boolean(videoTopic.trim());

  return (
    <div className="mx-auto w-full max-w-3xl py-4 space-y-6">
      {/* Intro Heading */}
      <div className="text-center space-y-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-[11px] font-semibold text-blue-300">
          ✨ Powered by Gemini AI
        </span>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
          Let&apos;s Edit Your Video
        </h1>
        <p className="text-xs sm:text-sm text-slate-400">
          Answer 4 quick questions and AI will put your titles, pop-ups, and visuals together for review.
        </p>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { num: 1, label: "1. Video" },
          { num: 2, label: "2. About You" },
          { num: 3, label: "3. Topic" },
          { num: 4, label: "4. Pop-Ups" },
        ].map((item) => {
          const active = step === item.num;
          const done = step > item.num;
          return (
            <button
              key={item.num}
              type="button"
              onClick={() => setStep(item.num as SetupStep)}
              className={`rounded-xl border px-3 py-2 text-xs font-bold transition-all cursor-pointer ${
                active
                  ? "border-blue-500 bg-blue-600/20 text-white shadow-md shadow-blue-500/10"
                  : done
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200"
              }`}
            >
              {done ? `✓ ${item.label.slice(3)}` : item.label}
            </button>
          );
        })}
      </div>

      {aiError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {aiError}
        </div>
      )}

      {/* Active Step Card */}
      <div className="rounded-3xl border border-slate-800/80 bg-slate-900/60 p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6">
        {step === 1 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">1. Upload the video you want to edit</h2>
              <p className="text-xs text-slate-400 mt-1">
                Pick a video from your computer. We&apos;ll detect its length and format automatically.
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingVideo(true);
              }}
              onDragLeave={() => setIsDraggingVideo(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingVideo(false);
                if (e.dataTransfer.files?.[0]) {
                  handleMainVideoFile(e.dataTransfer.files[0]);
                }
              }}
              onClick={() => videoInputRef.current?.click()}
              className={`cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition-all ${
                isDraggingVideo
                  ? "border-blue-500 bg-blue-500/10"
                  : "border-slate-700 bg-slate-950/60 hover:border-blue-500/60"
              }`}
            >
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) {
                    handleMainVideoFile(e.target.files[0]);
                  }
                }}
              />

              <div className="text-3xl mb-2">📹</div>
              {hasCustomVideo ? (
                <div className="space-y-1">
                  <p className="text-sm font-bold text-emerald-400">✓ {videoFileName}</p>
                  <p className="text-xs text-slate-400">
                    Duration: {formatClock(videoDurationSeconds)} • Format: {aspectRatio} (click to change)
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">
                    Click to select or drag your video here
                  </p>
                  <p className="text-xs text-slate-400">MP4, MOV, or WebM</p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={handleUseSampleVideo}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 underline underline-offset-4 cursor-pointer"
              >
                Or try with built-in sample video
              </button>

              <button
                type="button"
                disabled={!canProceedStep1}
                onClick={() => setStep(2)}
                className="rounded-xl bg-blue-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
              >
                Next →
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">2. What is your name & what do you do?</h2>
              <p className="text-xs text-slate-400 mt-1">
                AI will use this for your on-screen speaker badge and outro.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Your Name
                </label>
                <input
                  type="text"
                  value={speakerName}
                  onChange={(e) => setSpeakerName(e.target.value)}
                  placeholder="e.g. Folarin Favour"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  What do you do?
                </label>
                <input
                  type="text"
                  value={speakerRole}
                  onChange={(e) => setSpeakerRole(e.target.value)}
                  placeholder="e.g. Cloud Solutions Architect, Software Developer, Product Creator..."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={!canProceedStep2}
                onClick={() => setStep(3)}
                className="rounded-xl bg-blue-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
              >
                Next →
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">3. What is this video all about?</h2>
              <p className="text-xs text-slate-400 mt-1">
                Explain in plain words what you talk about or show in the video so AI knows what titles and callouts to add.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Video Description / Topic
                </label>
                <textarea
                  rows={4}
                  value={videoTopic}
                  onChange={(e) => setVideoTopic(e.target.value)}
                  placeholder="Example: In this video I explain how we cut AWS S3 storage costs by 70% using S3 Glacier lifecycle rules, and walk through the IAM permissions needed."
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Video Title <span className="text-slate-500 font-normal">(optional — leave blank for AI to write one)</span>
                </label>
                <input
                  type="text"
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  placeholder="e.g. How to Cut Cloud Storage Costs"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={!canProceedStep3}
                onClick={() => setStep(4)}
                className="rounded-xl bg-blue-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
              >
                Next →
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">
                4. Any pictures or video pop-ups to include?
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Upload screenshots, photos, or short clips you want AI to pop up during the video (or skip if you just want AI titles and callouts).
              </p>
            </div>

            {/* Popup Upload Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingMedia(true);
              }}
              onDragLeave={() => setIsDraggingMedia(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingMedia(false);
                handlePopupMediaFiles(e.dataTransfer.files);
              }}
              onClick={() => mediaInputRef.current?.click()}
              className={`cursor-pointer rounded-2xl border-2 border-dashed p-5 text-center transition-all ${
                isDraggingMedia
                  ? "border-blue-500 bg-blue-500/10"
                  : "border-slate-700 bg-slate-950/60 hover:border-blue-500/50"
              }`}
            >
              <input
                ref={mediaInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => handlePopupMediaFiles(e.target.files)}
              />
              <p className="text-xs font-semibold text-white">
                🖼️ + Upload Pictures or Video Clips (optional)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                PNG, JPG, WEBP, GIF, MP4, WebM
              </p>
            </div>

            {/* Or Let AI Create a Graphic Pop-up */}
            <div className="rounded-2xl border border-indigo-500/25 bg-indigo-950/20 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-indigo-200">
                  ✨ Or let AI create a picture/graphic pop-up for you
                </label>
                <span className="text-[10px] text-slate-400">
                  Animated diagrams &amp; terminal clips also auto-create below
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={aiVisualPrompt}
                  onChange={(e) => setAiVisualPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleGenerateAiVisual();
                    }
                  }}
                  placeholder="e.g. Visual card showing 70% AWS S3 Glacier cost savings"
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={isGeneratingVisual || !aiVisualPrompt.trim()}
                  onClick={handleGenerateAiVisual}
                  className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {isGeneratingVisual ? "Creating..." : "Create Graphic"}
                </button>
              </div>
              {aiVisualNotice && (
                <p className="text-[11px] text-amber-300/90">{aiVisualNotice}</p>
              )}
            </div>

            {/* Uploaded Pop-ups List */}
            {mediaAssets.length > 0 && (
              <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                {mediaAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/80 p-2.5"
                  >
                    <div className="h-12 w-16 rounded-lg overflow-hidden bg-slate-800 shrink-0 border border-slate-700">
                      {asset.kind === "video" ? (
                        <video src={asset.src} muted className="h-full w-full object-cover" />
                      ) : (
                        <img
                          src={asset.src}
                          alt={asset.fileName}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300">
                          {asset.kind}
                        </span>
                        <span className="text-xs font-medium text-white truncate">
                          {asset.fileName}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={asset.userNote || ""}
                        onChange={(e) => handleUpdateAssetNote(asset.id, e.target.value)}
                        placeholder="Optional note: e.g. 'Show at 15s when I explain pricing'"
                        className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveMediaAsset(asset.id)}
                      className="text-slate-500 hover:text-rose-400 px-2 text-sm cursor-pointer"
                      title="Remove"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Extra Pop-up/Graphic Instructions */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Any other pop-ups or graphics you want? <span className="text-slate-500 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={additionalPopupNotes}
                onChange={(e) => setAdditionalPopupNotes(e.target.value)}
                placeholder="e.g. Pop up '70% Cheaper' at 20s, or include a quick architecture diagram"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                ← Back
              </button>

              <button
                type="button"
                disabled={isGenerating}
                onClick={() => handleRunAiEdit()}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3 text-xs sm:text-sm font-bold text-white shadow-lg shadow-blue-600/30 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-60 transition-all cursor-pointer"
              >
                {isGenerating ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    <span>{processingPhase || "Gemini AI is editing your video..."}</span>
                  </>
                ) : (
                  <>
                    <span>✨ Let AI Edit My Video</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
