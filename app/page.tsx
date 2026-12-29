"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ExportModal } from "./components/ExportModal";
import { FacelessMotionStudio } from "./components/FacelessMotionStudio";
import {
  PastExportsModal,
  type LoadedCloudProjectPayload,
} from "./components/PastExportsModal";
import type { StudioConfig } from "./components/SidebarControls";
import { SimpleStudioFlow } from "./components/SimpleStudioFlow";
import { defaultInitialConfig } from "../src/lib/projectStorage";
import type { AspectRatio } from "../src/types/scene";
import type { AiEditPlan } from "../src/types/aiEdit";
import type { FacelessVideoPlan } from "../src/types/styleSheet";
import type { UploadedS3Media } from "../src/lib/browserUpload";

export default function StudioDashboard() {
  const router = useRouter();
  const [studioMode, setStudioMode] = useState<"upload" | "faceless">("upload");
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isPastExportsOpen, setIsPastExportsOpen] = useState(false);
  const [loadedFacelessPlan, setLoadedFacelessPlan] = useState<FacelessVideoPlan | null>(null);
  const [loadedCloudVideoProject, setLoadedCloudVideoProject] = useState<{
    jobId: string;
    videoS3Key?: string;
    videoSrc?: string;
    aiEditPlan: AiEditPlan;
  } | null>(null);
  const [aiExportData, setAiExportData] = useState<{
    config: Partial<StudioConfig>;
    aiEditPlan: AiEditPlan;
    aspectRatio: AspectRatio;
    localVideoFile?: File | null;
    pendingVideoUpload?: Promise<UploadedS3Media> | null;
    onVideoUploadedS3Key?: (uploaded: UploadedS3Media) => void;
  } | null>(null);

  const handleOpenCloudProject = (project: LoadedCloudProjectPayload) => {
    const props = project.inputProps || {};
    if (project.compositionId === "FacelessMotionVideo" && props.plan) {
      setLoadedFacelessPlan(props.plan as FacelessVideoPlan);
      setStudioMode("faceless");
      return;
    }
    if (props.aiEditPlan) {
      setLoadedCloudVideoProject({
        jobId: project.jobId,
        videoS3Key: project.videoS3Key,
        videoSrc: typeof props.videoSrc === "string" ? props.videoSrc : undefined,
        aiEditPlan: props.aiEditPlan as AiEditPlan,
      });
      setStudioMode("upload");
    }
  };

  const handleLogout = async () => {
    if (window.confirm("Sign out of Syntax Ops Studio?")) {
      try {
        await fetch("/api/auth/logout", { method: "POST" });
      } finally {
        router.push("/login");
        router.refresh();
      }
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#080d1a] text-slate-100">
      {/* Clean Top Navbar */}
      <header className="sticky top-0 z-30 flex flex-wrap min-h-16 items-center justify-between gap-3 border-b border-slate-800/80 bg-slate-950/80 px-4 sm:px-6 py-2.5 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-amber-500 font-extrabold text-white shadow-lg shadow-blue-500/20">
            S
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold tracking-tight text-white">SyntaxOps</span>
              <span className="rounded-md bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-blue-400 border border-blue-500/20">
                AI Video Studio
              </span>
            </div>
            <p className="text-[10px] text-slate-400">
              Caption-First AI Editor &amp; Faceless Motion Generator
            </p>
          </div>
        </div>

        {/* 2-Way Studio Mode Switcher */}
        <div className="flex items-center rounded-xl border border-slate-800 bg-slate-900/80 p-1 text-xs">
          <button
            type="button"
            onClick={() => setStudioMode("upload")}
            className={`rounded-lg px-3.5 py-1.5 font-bold transition-all cursor-pointer ${
              studioMode === "upload"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            🎬 Edit Uploaded Video
          </button>
          <button
            type="button"
            onClick={() => setStudioMode("faceless")}
            className={`rounded-lg px-3.5 py-1.5 font-bold transition-all cursor-pointer ${
              studioMode === "faceless"
                ? "bg-yellow-400 text-slate-950 shadow-sm"
                : "text-slate-400 hover:text-white"
            }`}
          >
            ✨ Faceless Motion Video
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPastExportsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 transition-all cursor-pointer"
          >
            <span>☁️ Past Exports</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title="Sign out of Syntax Ops Studio"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-rose-400 transition-all cursor-pointer"
          >
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      {/* Main Studio Content */}
      <main className="flex-1 flex flex-col gap-4 p-4 lg:p-6">
        {studioMode === "upload" ? (
          <SimpleStudioFlow
            importedCloudProject={loadedCloudVideoProject}
            onRequestExport={(data) => {
              setAiExportData(data);
              setIsExportOpen(true);
            }}
          />
        ) : (
          <FacelessMotionStudio initialPlan={loadedFacelessPlan} />
        )}
      </main>

      {/* Cross-Device Past Projects & Exports Modal */}
      <PastExportsModal
        isOpen={isPastExportsOpen}
        onClose={() => setIsPastExportsOpen(false)}
        onOpenForEditing={handleOpenCloudProject}
      />

      {/* Cloud Render Modal */}
      <ExportModal
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        config={
          aiExportData
            ? { ...defaultInitialConfig, ...aiExportData.config }
            : defaultInitialConfig
        }
        aspectRatio={aiExportData?.aspectRatio || "16:9"}
        aiEditPlan={aiExportData?.aiEditPlan || null}
        localVideoFile={aiExportData?.localVideoFile || null}
        pendingVideoUpload={aiExportData?.pendingVideoUpload || null}
        onVideoUploadedS3Key={aiExportData?.onVideoUploadedS3Key}
      />
    </div>
  );
}
