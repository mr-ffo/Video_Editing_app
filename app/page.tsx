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
    <div className="flex min-h-screen flex-col bg-[#0b0b0d] text-zinc-100">
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0b0b0d]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-xs font-black tracking-tight text-zinc-950">
              S
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-white truncate">SyntaxOps</span>
                <span className="hidden sm:inline-block rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                  Studio
                </span>
              </div>
            </div>
          </div>

          {/* Responsive Mode Switcher */}
          <nav className="order-3 flex w-full sm:order-2 sm:w-auto items-center rounded-lg border border-white/10 bg-[#141519] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setStudioMode("upload")}
              className={`flex-1 sm:flex-initial rounded-md px-3.5 py-1.5 font-semibold transition-colors cursor-pointer ${
                studioMode === "upload"
                  ? "bg-white text-zinc-950"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Upload Edit
            </button>
            <button
              type="button"
              onClick={() => setStudioMode("faceless")}
              className={`flex-1 sm:flex-initial rounded-md px-3.5 py-1.5 font-semibold transition-colors cursor-pointer ${
                studioMode === "faceless"
                  ? "bg-white text-zinc-950"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              Faceless
            </button>
          </nav>

          <div className="order-2 sm:order-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsPastExportsOpen(true)}
              className="rounded-lg border border-white/10 bg-[#141519] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer"
            >
              Exports
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Sign out of SyntaxOps Studio"
              className="rounded-lg border border-transparent px-2.5 py-1.5 text-xs font-medium text-zinc-400 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Content */}
      <main className="flex-1 mx-auto flex w-full max-w-7xl flex-col gap-4 px-3.5 py-4 sm:px-6 sm:py-6">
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
