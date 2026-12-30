"use client";

import React, { useCallback, useEffect, useState } from "react";
import { parseSafeJson } from "../../src/lib/browserUpload";

export interface CloudRenderHistoryItem {
  jobId: string;
  compositionId: string;
  status: string;
  outputFileName: string;
  fileSizeMb?: number;
  updatedAt: string;
  actionsUrl?: string;
  error?: string;
  hasProps: boolean;
  downloadUrl?: string;
  previewUrl?: string;
}

export interface LoadedCloudProjectPayload {
  jobId: string;
  compositionId: string;
  videoS3Key?: string;
  inputProps: Record<string, unknown>;
}

interface PastExportsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenForEditing: (project: LoadedCloudProjectPayload) => void;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export const PastExportsModal: React.FC<PastExportsModalProps> = ({
  isOpen,
  onClose,
  onOpenForEditing,
}) => {
  const [items, setItems] = useState<CloudRenderHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingJobId, setLoadingJobId] = useState<string | null>(null);
  const [playingJobId, setPlayingJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/render-history");
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to load past exports.");
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load past exports.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      void loadHistory();
    } else {
      setPlayingJobId(null);
    }
  }, [isOpen, loadHistory]);

  if (!isOpen) return null;

  const handleOpenEdit = async (jobId: string) => {
    setLoadingJobId(jobId);
    setError(null);
    try {
      const res = await fetch(
        `/api/render-history?jobId=${encodeURIComponent(jobId)}&includeProps=true`
      );
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Could not load project data.");
      onOpenForEditing({
        jobId: String(data.jobId || jobId),
        compositionId: String(data.compositionId || "VideoOverlay"),
        videoS3Key: typeof data.videoS3Key === "string" ? data.videoS3Key : undefined,
        inputProps: (data.inputProps || {}) as Record<string, unknown>,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open project.");
    } finally {
      setLoadingJobId(null);
    }
  };

  const handleDelete = async (jobId: string) => {
    if (!window.confirm("Delete this saved cloud project & MP4 from S3?")) return;
    try {
      const res = await fetch(`/api/render-history?jobId=${encodeURIComponent(jobId)}`, {
        method: "DELETE",
      });
      const data = await parseSafeJson(res);
      if (!res.ok) throw new Error(data.error || "Delete failed.");
      setItems((prev) => prev.filter((item) => item.jobId !== jobId));
      if (playingJobId === jobId) setPlayingJobId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete project.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-5 backdrop-blur-md">
      <div className="relative flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-800 bg-slate-900/95 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h3 className="text-base font-extrabold text-white">
              ☁️ Past Projects &amp; Exports (All Devices)
            </h3>
            <p className="text-[11px] text-slate-400">
              Synced from Amazon S3 — watch, download, or reopen any project to edit on phone or laptop.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadHistory}
              disabled={isLoading}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
            >
              {isLoading ? "Loading..." : "↻ Refresh"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-2 text-lg text-slate-400 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {isLoading && items.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Loading your saved cloud projects from S3...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-8 text-center space-y-1.5">
              <p className="text-sm font-bold text-slate-200">No cloud exports found yet</p>
              <p className="text-xs text-slate-400">
                Any video you export via GitHub Actions automatically saves here so you can watch, download, or re-edit it from any device.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const isFaceless = item.compositionId === "FacelessMotionVideo";
              const isPlaying = playingJobId === item.jobId;
              const videoStreamUrl = item.previewUrl || item.downloadUrl;
              const statusColor =
                item.status === "done"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : item.status === "error"
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-300";

              return (
                <div
                  key={item.jobId}
                  className="rounded-2xl border border-slate-800 bg-slate-950/70 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-blue-300">
                          {isFaceless ? "✨ Faceless Motion" : "🎬 Edited Video"}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${statusColor}`}
                        >
                          {item.status}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-white break-all">
                        {item.outputFileName}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {formatDate(item.updatedAt)}
                        {item.fileSizeMb ? ` • ${item.fileSizeMb} MB` : ""}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDelete(item.jobId)}
                      className="text-xs text-slate-500 hover:text-rose-400 cursor-pointer px-1"
                      title="Delete from S3"
                    >
                      🗑️
                    </button>
                  </div>

                  {item.error && (
                    <p className="rounded-lg bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-300">
                      {item.error}
                    </p>
                  )}

                  {/* Built-in Free HTML5 Video Player (watch before downloading) */}
                  {isPlaying && videoStreamUrl && (
                    <div className="overflow-hidden rounded-xl border border-slate-700 bg-black">
                      <video
                        key={videoStreamUrl}
                        src={videoStreamUrl}
                        controls
                        autoPlay
                        playsInline
                        preload="metadata"
                        className="w-full max-h-[380px] object-contain"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    {videoStreamUrl && (
                      <button
                        type="button"
                        onClick={() => setPlayingJobId(isPlaying ? null : item.jobId)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                          isPlaying
                            ? "bg-slate-700 text-white hover:bg-slate-600"
                            : "bg-indigo-600 text-white hover:bg-indigo-500"
                        }`}
                      >
                        {isPlaying ? "⏹ Hide Player" : "▶️ Watch Video"}
                      </button>
                    )}

                    {item.downloadUrl && (
                      <a
                        href={item.downloadUrl}
                        download
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 transition-colors"
                      >
                        ⬇️ Download MP4
                      </a>
                    )}

                    {item.hasProps && (
                      <button
                        type="button"
                        disabled={loadingJobId === item.jobId}
                        onClick={() => handleOpenEdit(item.jobId)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {loadingJobId === item.jobId ? "Opening..." : "✏️ Open & Edit"}
                      </button>
                    )}

                    {item.actionsUrl && (
                      <a
                        href={item.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                      >
                        📦 GitHub Run ↗
                      </a>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
