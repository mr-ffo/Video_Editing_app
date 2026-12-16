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

  const startRender = async (explicitFile?: File) => {
    try {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }

      setState("uploading");
      setStatusMessage("Preparing video assets and render payload...");
      setProgressPercent(5);
      setErrorMessage(null);

      let finalVideoUrl = config.videoUrl;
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
              <h3 className="text-base font-bold text-white">AWS Lambda Cloud Render</h3>
              <p className="text-xs text-slate-400">High-speed parallel video rendering</p>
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
                Rendering runs across multiple AWS Lambdas in parallel (~30–45 seconds), keeping your local machine cool and fast.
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
              <p className="text-[11px] text-slate-500 italic">
                Please keep this tab open while rendering.
              </p>
            </div>
          )}

          {state === "completed" && outputUrl && (
            <div className="flex flex-col items-center justify-center gap-3 py-4 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-3xl shadow-lg shadow-emerald-500/20">
                🎉
              </div>
              <h4 className="text-base font-bold text-white">Your Video is Ready!</h4>
              <p className="text-xs text-slate-400 max-w-sm">
                Successfully rendered 1080p MP4 via AWS Lambda. Anyone with the public link can watch or download it.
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
                  {copiedPublicUrl ? "✓ Public Link Copied!" : "🔗 Copy Public Link"}
                </button>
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
              <button
                type="button"
                onClick={() => retryFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-[11px] font-bold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
              >
                📁 Re-select Video File &amp; Retry Export
              </button>
              <div className="rounded-lg border border-red-500/20 bg-slate-950/70 p-2 text-[10px] text-slate-400">
                Ensure <code className="text-amber-400">REMOTION_AWS_ACCESS_KEY_ID</code>, <code className="text-amber-400">REMOTION_AWS_SECRET_ACCESS_KEY</code>, <code className="text-amber-400">REMOTION_FUNCTION_NAME</code>, and <code className="text-amber-400">REMOTION_SERVE_URL</code> are defined in your <code className="text-blue-400">.env</code> file.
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
              className="rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-blue-600/30 hover:from-blue-500 hover:to-indigo-500 transition-all"
            >
              Start Cloud Render
            </button>
          )}
          {state === "error" && (
            <button
              type="button"
              onClick={() => startRender()}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500 transition-colors"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
