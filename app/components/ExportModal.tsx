"use client";

import React, { useEffect, useRef, useState } from "react";
import type { StudioConfig } from "./SidebarControls";
import type { AspectRatio, SceneItem } from "../../src/types/scene";
import type { AiEditPlan } from "../../src/types/aiEdit";

import {
  parseSafeJson,
  refreshS3MediaUrls,
  uploadFileOrBlobToS3,
  type UploadedS3Media,
} from "../../src/lib/browserUpload";

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: StudioConfig;
  scenes?: SceneItem[];
  aspectRatio?: AspectRatio;
  aiEditPlan?: AiEditPlan | null;
  localVideoFile?: File | null;
  pendingVideoUpload?: Promise<UploadedS3Media> | null;
  onVideoUploadedS3Key?: (uploaded: UploadedS3Media) => void;
}

type ExportState = "idle" | "uploading" | "rendering" | "completed" | "error";

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  config,
  scenes = [],
  aspectRatio = "16:9",
  aiEditPlan = null,
  localVideoFile = null,
  pendingVideoUpload = null,
  onVideoUploadedS3Key,
}) => {
  const [state, setState] = useState<ExportState>("idle");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [outputUrl, setOutputUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [actionsUrl, setActionsUrl] = useState<string | null>(null);
  const [renderEngine, setRenderEngine] = useState<"github" | "lambda">("github");
  const [copiedPublicUrl, setCopiedPublicUrl] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [overrideFile, setOverrideFile] = useState<File | null>(null);
  const retryFileInputRef = useRef<HTMLInputElement>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setOverrideFile(null);
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    }
    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const startRender = async (explicitFile?: File, engineOverride?: "github" | "lambda") => {
    const engine = engineOverride || renderEngine;
    try {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }

      setState("uploading");
      setStatusMessage("Preparing video assets and render payload...");
      setProgressPercent(5);
      setErrorMessage(null);
      setActionsUrl(null);

      let finalVideoUrl = config.videoUrl;
      let finalVideoS3Key = config.videoS3Key || "";
      const fileToUpload = explicitFile || overrideFile || localVideoFile;

      // 1. Reuse saved S3 key first; otherwise await in-flight upload or upload raw File directly
      if (!explicitFile && config.videoS3Key) {
        setStatusMessage("Refreshing saved video URL from Amazon S3...");
        setProgressPercent(18);
        const refreshed = await refreshS3MediaUrls([config.videoS3Key]);
        if (refreshed[config.videoS3Key]) {
          finalVideoUrl = refreshed[config.videoS3Key];
        } else if (fileToUpload) {
          const uploaded = await uploadFileOrBlobToS3(
            fileToUpload,
            fileToUpload.name || config.videoFileName || `video-${Date.now()}.mp4`,
            (loaded, total) => {
              if (total > 0) {
                const pct = Math.min(100, Math.round((loaded / total) * 100));
                const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
                const mbTotal = (total / (1024 * 1024)).toFixed(1);
                setProgressPercent(Math.round(8 + pct * 0.16));
                setStatusMessage(`Uploading video to S3: ${pct}% (${mbLoaded} / ${mbTotal} MB)...`);
              }
            }
          );
          onVideoUploadedS3Key?.(uploaded);
          finalVideoS3Key = uploaded.fileKey;
          finalVideoUrl = uploaded.readUrl;
        } else {
          finalVideoUrl = "";
        }
        setProgressPercent(24);
      } else if (!explicitFile && pendingVideoUpload) {
        setStatusMessage("Finishing in-progress upload to Amazon S3...");
        setProgressPercent(14);
        try {
          const uploaded = await pendingVideoUpload;
          onVideoUploadedS3Key?.(uploaded);
          finalVideoS3Key = uploaded.fileKey;
          finalVideoUrl = uploaded.readUrl;
          setProgressPercent(24);
        } catch {
          // Fall through to direct upload below
        }
      }

      const needsUpload =
        Boolean(explicitFile) ||
        !finalVideoUrl ||
        finalVideoUrl.startsWith("blob:");

      if (needsUpload) {
        if (fileToUpload) {
          setStatusMessage(`Uploading "${fileToUpload.name}" to Amazon S3...`);
          setProgressPercent(8);
          const uploaded = await uploadFileOrBlobToS3(
            fileToUpload,
            fileToUpload.name || config.videoFileName || `video-${Date.now()}.mp4`,
            (loaded, total) => {
              if (total > 0) {
                const pct = Math.min(100, Math.round((loaded / total) * 100));
                const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
                const mbTotal = (total / (1024 * 1024)).toFixed(1);
                setProgressPercent(Math.round(8 + pct * 0.16));
                setStatusMessage(`Uploading video to S3: ${pct}% (${mbLoaded} / ${mbTotal} MB)...`);
              }
            }
          );
          onVideoUploadedS3Key?.(uploaded);
          finalVideoS3Key = uploaded.fileKey;
          finalVideoUrl = uploaded.readUrl;
          setProgressPercent(24);
        } else if (finalVideoUrl.startsWith("blob:")) {
          setStatusMessage("Uploading your video to Amazon S3...");
          setProgressPercent(8);
          const uploaded = await uploadFileOrBlobToS3(
            finalVideoUrl,
            config.videoFileName || `video-${Date.now()}.mp4`,
            (loaded, total) => {
              if (total > 0) {
                const pct = Math.min(100, Math.round((loaded / total) * 100));
                const mbLoaded = (loaded / (1024 * 1024)).toFixed(1);
                const mbTotal = (total / (1024 * 1024)).toFixed(1);
                setProgressPercent(Math.round(8 + pct * 0.16));
                setStatusMessage(`Uploading video to S3: ${pct}% (${mbLoaded} / ${mbTotal} MB)...`);
              }
            }
          );
          onVideoUploadedS3Key?.(uploaded);
          finalVideoUrl = uploaded.readUrl;
          setProgressPercent(24);
        } else {
          throw new Error(
            `Could not read local media "${config.videoFileName || "video"}" because the temporary preview expired before cloud upload completed. Use the button below to re-select it once.`
          );
        }
      }

      // 1b. Refresh saved S3 popup keys or upload any remaining local blob/raster popups
      let resolvedAiPlan: AiEditPlan | null = aiEditPlan;
      if (aiEditPlan) {
        const enabledPopups = aiEditPlan.mediaPopups.filter((p) => p.enabled !== false);
        const savedKeys = enabledPopups
          .map((p) => p.s3Key)
          .filter((k): k is string => Boolean(k));

        const refreshedPopupMap =
          savedKeys.length > 0 ? await refreshS3MediaUrls(savedKeys) : {};

        const uploadablePopups = enabledPopups.filter((p) => {
          if (p.s3Key && refreshedPopupMap[p.s3Key]) return false;
          return (
            p.src.startsWith("blob:") ||
            p.src.startsWith("data:image/png") ||
            p.src.startsWith("data:image/jpeg") ||
            p.src.startsWith("data:image/jpg") ||
            p.src.startsWith("data:image/webp")
          );
        });

        const uploadedMap = new Map<string, string>();
        if (uploadablePopups.length > 0) {
          setStatusMessage(`Uploading ${uploadablePopups.length} pop-up media asset(s) to S3...`);
          for (let i = 0; i < uploadablePopups.length; i++) {
            const p = uploadablePopups[i];
            const uploaded = await uploadFileOrBlobToS3(p.src, p.fileName || `popup-${i}`);
            uploadedMap.set(p.id, uploaded.readUrl);
          }
        }

        resolvedAiPlan = {
          ...aiEditPlan,
          mediaPopups: aiEditPlan.mediaPopups.map((p) => ({
            ...p,
            src:
              (p.s3Key && refreshedPopupMap[p.s3Key]) ||
              uploadedMap.get(p.id) ||
              p.src,
          })),
        };
        setProgressPercent(30);
      }

      // 2. Dispatch Render to AWS Lambda
      setState("rendering");
      setStatusMessage("Dispatching render job to AWS Lambda cluster...");
      setProgressPercent(35);

      const isDynamic = !resolvedAiPlan && config.compositionId === "DynamicProject";
      const targetCompositionId = resolvedAiPlan ? "VideoOverlay" : config.compositionId;
      const targetDurationMinutes = resolvedAiPlan
        ? Math.max(0.1, Number(((resolvedAiPlan.videoDurationSeconds || 60) / 60).toFixed(2)))
        : config.durationMinutes;

      const inputProps = isDynamic
        ? {
            scenes,
            aspectRatio,
          }
        : resolvedAiPlan
        ? {
            durationMinutes: targetDurationMinutes,
            videoSrc: finalVideoUrl,
            customKeywordCues: resolvedAiPlan.keywordCues,
            episodeTitle: resolvedAiPlan.episodeTitle,
            speakerName: resolvedAiPlan.lowerThird.name,
            speakerTitle: resolvedAiPlan.lowerThird.role,
            playbackRate: resolvedAiPlan.playbackRate ?? config.playbackRate,
            trimSilenceAndFillers:
              resolvedAiPlan.trimSilenceAndFillers ?? config.trimSilenceAndFillers,
            aiEditPlan: resolvedAiPlan,
            aspectRatio: resolvedAiPlan.aspectRatio,
          }
        : {
            durationMinutes: config.durationMinutes,
            videoSrc: finalVideoUrl,
            customKeywordCues: config.keywordCues,
            episodeTitle: config.episodeTitle,
            speakerName: config.speakerName,
            speakerTitle: config.speakerTitle,
            playbackRate: config.playbackRate,
          };

      if (engine === "github") {
        setStatusMessage("Starting free cloud render on GitHub Actions...");
        const ghRes = await fetch("/api/render-github", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            compositionId: targetCompositionId,
            durationMinutes: targetDurationMinutes,
            inputProps,
            videoS3Key: finalVideoS3Key,
          }),
        });
        const ghData = await parseSafeJson(ghRes);
        if (!ghRes.ok) {
          throw new Error(ghData.error || "Failed to start GitHub Actions render.");
        }

        const { jobId, actionsUrl: initialActionsUrl } = ghData;
        if (initialActionsUrl) setActionsUrl(String(initialActionsUrl));
        setStatusMessage("Queued on GitHub Actions (up to 60 min timeout)...");
        setProgressPercent(40);

        let consecutiveGhErrors = 0;
        pollIntervalRef.current = setInterval(async () => {
          try {
            const stRes = await fetch(
              `/api/render-github/status?jobId=${encodeURIComponent(String(jobId))}`
            );
            const stData = await parseSafeJson(stRes);
            if (!stRes.ok) {
              consecutiveGhErrors++;
              if (consecutiveGhErrors >= 8) {
                if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
                setState("error");
                setErrorMessage(stData.error || "Lost connection to GitHub render status.");
              }
              return;
            }
            consecutiveGhErrors = 0;
            if (stData.actionsUrl) setActionsUrl(String(stData.actionsUrl));

            if (stData.status === "error") {
              if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
              setState("error");
              setErrorMessage(stData.error || "GitHub Actions render failed.");
              return;
            }

            if (typeof stData.progress === "number") {
              const mapped = Math.max(40, Math.min(98, Math.round(35 + stData.progress * 0.63)));
              setProgressPercent(mapped);
            }
            if (stData.message) {
              setStatusMessage(String(stData.message));
            }

            if (stData.status === "done") {
              if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
              setProgressPercent(100);
              setOutputUrl(stData.outputUrl || stData.downloadUrl || null);
              setDownloadUrl(stData.downloadUrl || stData.outputUrl || null);
              setState("completed");
              setStatusMessage("Render complete on GitHub Actions! MP4 ready to download.");
            }
          } catch {
            consecutiveGhErrors++;
            if (consecutiveGhErrors >= 8) {
              if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
              setState("error");
              setErrorMessage("Lost connection while polling GitHub Actions status.");
            }
          }
        }, 5000);
        return;
      }

      let renderRes: Response;
      try {
        renderRes = await fetch("/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            compositionId: targetCompositionId,
            durationMinutes: targetDurationMinutes,
            inputProps,
          }),
        });
      } catch (netErr: unknown) {
        throw new Error(
          `Network error reaching /api/render (${netErr instanceof Error ? netErr.message : "Failed to fetch"}).`
        );
      }

      const renderData = await parseSafeJson(renderRes);
      if (!renderRes.ok) {
        throw new Error(renderData.error || "Failed to initiate Lambda render");
      }

      const { renderId, bucketName } = renderData;
      setStatusMessage("Parallel Lambdas rendering video frames...");

      // 3. Poll progress until complete (with transient HTTP & network error tolerance)
      let consecutiveErrors = 0;
      let isFatalFailure = false;
      pollIntervalRef.current = setInterval(async () => {
        try {
          const progressRes = await fetch(
            `/api/progress?renderId=${encodeURIComponent(renderId)}&bucketName=${encodeURIComponent(bucketName)}`
          );
          const progressData = await parseSafeJson(progressRes);

          if (!progressRes.ok) {
            consecutiveErrors++;
            if (consecutiveErrors >= 8) {
              isFatalFailure = true;
              if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
              throw new Error(progressData.error || "Failed to poll render progress");
            }
            return;
          }

          consecutiveErrors = 0;

          if (progressData.fatalErrorEncountered) {
            isFatalFailure = true;
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            const errorMsg = Array.isArray(progressData.errors)
              ? progressData.errors.join("; ")
              : (progressData.errors || "Render error on Lambda");
            throw new Error(errorMsg);
          }

          // Map overallProgress [0..1] to [35..98%]
          const mapped = Math.round(35 + (progressData.overallProgress || 0) * 63);
          setProgressPercent(mapped);

          if (progressData.chunks) {
            setStatusMessage(
              `Rendering chunks in parallel (${Math.round((progressData.overallProgress || 0) * 100)}%)...`
            );
          }

          if (progressData.done) {
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            setProgressPercent(100);
            setOutputUrl(progressData.outputFile);
            setDownloadUrl(progressData.downloadUrl || progressData.outputFile);
            setState("completed");
            setStatusMessage("Render complete! MP4 ready for public sharing & download.");
          }
        } catch (pollErr: unknown) {
          if (!isFatalFailure) {
            consecutiveErrors++;
            if (consecutiveErrors < 8) {
              setStatusMessage(
                `Reconnecting to render status (${consecutiveErrors}/8)...`
              );
              return;
            }
          }
          if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
          setState("error");
          setErrorMessage(pollErr instanceof Error ? pollErr.message : "Polling failed");
        }
      }, 2500);
    } catch (err: unknown) {
      setState("error");
      setErrorMessage(err instanceof Error ? err.message : "Render failed to start");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="relative w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900/95 p-6 shadow-2xl backdrop-blur-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600/20 text-lg">
              🚀
            </span>
            <div>
              <h3 className="text-base font-bold text-white">Cloud Video Export</h3>
              <p className="text-xs text-slate-400">Free GitHub Actions (60m) or AWS Lambda</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-white transition-colors text-lg px-2"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div className="my-6 flex flex-col gap-4">
          {state === "idle" && (
            <div className="flex flex-col gap-3 text-xs text-slate-300">
              {/* Engine Selector */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRenderEngine("github")}
                  className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                    renderEngine === "github"
                      ? "border-emerald-500/70 bg-emerald-500/10 text-white"
                      : "border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <p className="font-bold text-[12px]">☁️ GitHub Actions</p>
                  <p className="text-[10px] opacity-80 mt-0.5">
                    FREE • 60 min timeout • Best for long videos
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setRenderEngine("lambda")}
                  className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
                    renderEngine === "lambda"
                      ? "border-blue-500/70 bg-blue-500/10 text-white"
                      : "border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <p className="font-bold text-[12px]">🚀 AWS Lambda</p>
                  <p className="text-[10px] opacity-80 mt-0.5">
                    Fast for short clips • 10-worker AWS limit
                  </p>
                </button>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <p className="font-semibold text-white mb-1">Render Summary</p>
                <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400">
                  <span>Composition: <strong className="text-white">{config.compositionId}</strong></span>
                  <span>
                    Duration:{" "}
                    <strong className="text-amber-400">
                      {aiEditPlan
                        ? `${Math.floor(aiEditPlan.videoDurationSeconds / 60)}m ${Math.round(aiEditPlan.videoDurationSeconds % 60)}s`
                        : `${config.durationMinutes} min`}
                    </strong>
                  </span>
                  <span>
                    Resolution:{" "}
                    <strong className="text-white">
                      {aspectRatio === "9:16"
                        ? "1080 × 1920"
                        : aspectRatio === "1:1"
                          ? "1080 × 1080"
                          : "1920 × 1080"}
                    </strong>
                  </span>
                  <span>Frame Rate: <strong className="text-white">30 fps</strong></span>
                </div>
              </div>
              <p className="text-slate-400">
                {renderEngine === "github"
                  ? "Runs on a free GitHub cloud runner (no work on your computer, no AWS concurrency limits). Your MP4 downloads directly here AND is saved as a GitHub Artifact for 14 days."
                  : "Rendering runs across AWS Lambdas in parallel (best for short videos under ~2 minutes on free AWS accounts)."}
              </p>
            </div>
          )}

          {(state === "uploading" || state === "rendering") && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">{statusMessage}</span>
                <span className="font-bold text-blue-400">{progressPercent}%</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-600 to-indigo-500 transition-all duration-300 rounded-full"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="italic">Please keep this tab open while rendering.</span>
                {actionsUrl && (
                  <a
                    href={actionsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-emerald-400 hover:underline font-semibold"
                  >
                    Open GitHub Run ↗
                  </a>
                )}
              </div>
            </div>
          )}

          {state === "completed" && outputUrl && (
            <div className="flex flex-col items-center justify-center gap-3 py-2 text-center">
              <h4 className="text-base font-bold text-white">🎉 Your Video is Ready!</h4>
              <div className="w-full overflow-hidden rounded-xl border border-slate-700 bg-black">
                <video
                  src={outputUrl}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full max-h-[260px] object-contain"
                />
              </div>
              <p className="text-[11px] text-slate-400 max-w-sm">
                Watch your finished 1080p MP4 above before downloading.
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                <a
                  href={downloadUrl || outputUrl}
                  download
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-emerald-600/30 hover:bg-emerald-500 transition-all"
                >
                  ⬇️ Download MP4 Video
                </a>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(outputUrl);
                    setCopiedPublicUrl(true);
                    setTimeout(() => setCopiedPublicUrl(false), 2500);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-all cursor-pointer"
                >
                  {copiedPublicUrl ? "✓ Link Copied!" : "🔗 Copy Link"}
                </button>
                {actionsUrl && (
                  <a
                    href={actionsUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-slate-700 transition-all"
                  >
                    📦 GitHub Artifact
                  </a>
                )}
              </div>
              <a
                href={outputUrl}
                target="_blank"
                rel="noreferrer"
                className="max-w-full truncate text-[10px] text-blue-400 hover:underline px-2"
              >
                {outputUrl}
              </a>
            </div>
          )}

          {state === "error" && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200 space-y-3">
              <div>
                <p className="font-bold text-red-400 mb-1">Render Failed</p>
                <p className="text-[11px] leading-relaxed text-red-300">{errorMessage}</p>
              </div>
              <input
                ref={retryFileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  e.target.value = "";
                  if (picked) {
                    setOverrideFile(picked);
                    void startRender(picked);
                  }
                }}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRenderEngine("github");
                    void startRender(undefined, "github");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-[11px] font-bold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
                >
                  ☁️ Export via GitHub Actions (Free)
                </button>
                <button
                  type="button"
                  onClick={() => retryFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-[11px] font-bold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer"
                >
                  📁 Re-select Video File
                </button>
              </div>
              <div className="rounded-lg border border-red-500/20 bg-slate-950/70 p-2 text-[10px] text-slate-400">
                For GitHub Actions, set <code className="text-emerald-400">GITHUB_TOKEN</code> in Vercel and add your AWS S3 secrets in GitHub Repo Settings → Secrets → Actions.
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700/80 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
          >
            {state === "completed" ? "Done" : "Cancel"}
          </button>
          {state === "idle" && (
            <button
              type="button"
              onClick={() => startRender()}
              className={`rounded-xl px-5 py-2 text-xs font-bold text-white shadow-lg transition-all cursor-pointer ${
                renderEngine === "github"
                  ? "bg-gradient-to-r from-emerald-600 to-teal-600 shadow-emerald-600/30 hover:from-emerald-500 hover:to-teal-500"
                  : "bg-gradient-to-r from-blue-600 to-indigo-600 shadow-blue-600/30 hover:from-blue-500 hover:to-indigo-500"
              }`}
            >
              {renderEngine === "github"
                ? "☁️ Start Free GitHub Render"
                : "🚀 Start Lambda Render"}
            </button>
          )}
          {state === "error" && (
            <button
              type="button"
              onClick={() => startRender()}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500 transition-colors cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
