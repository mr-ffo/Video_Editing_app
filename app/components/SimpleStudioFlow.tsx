"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Player, type PlayerRef } from "@remotion/player";
import { AdaptiveVideoOverlay } from "../../src/compositions/AdaptiveVideoOverlay";
import type {
  AiEditPlan,
  AttentionAccent,
  AttentionWordCue,
  HookAnalysisResult,
  KeywordPopupRequest,
  MediaPopupAsset,
  MediaPopupKind,
  SubtitleSegment,
  SubtitleStyle,
} from "../../src/types/aiEdit";
import { buildAttentionWordsFromSubtitles } from "../../src/lib/geminiEditor";
import {
  detectSpeechRangesFromMediaUrl,
  smartSyncSubtitles,
  stripFillerWords,
} from "../../src/lib/subtitleSync";
import { analyzeVideoColorGrade } from "../../src/lib/autoColorGrade";
import type { CutRegion } from "../../src/types/video";
import {
  extractAudioWavChunksForAi,
  uint8ArrayToBase64,
} from "../../src/lib/audioExtractor";
import type { AspectRatio } from "../../src/types/scene";
import { ASPECT_RATIOS } from "../../src/types/scene";
import {
  parseSafeJson,
  refreshS3MediaUrls,
  uploadFileOrBlobToS3,
  type UploadedS3Media,
} from "../../src/lib/browserUpload";
import {
  createGuidedProject,
  findReusableVisualForKeyword,
  loadGuidedProjectsFromStorage,
  loadSavedAiVisuals,
  saveAiVisualToCache,
  saveGuidedProjectsToStorage,
  upsertGuidedProject,
  type GuidedProject,
  type SavedAiVisualEntry,
} from "../../src/lib/guidedProjectStorage";
import type { StudioConfig } from "./SidebarControls";

const CREATOR_PROFILE_KEY = "syntax_ops_creator_profile_v1";

interface SimpleStudioFlowProps {
  onRequestExport: (exportData: {
    config: Partial<StudioConfig>;
    aiEditPlan: AiEditPlan;
    aspectRatio: AspectRatio;
    localVideoFile?: File | null;
    pendingVideoUpload?: Promise<UploadedS3Media> | null;
    onVideoUploadedS3Key?: (uploaded: UploadedS3Media) => void;
  }) => void;
  onSwitchToPro?: () => void;
  importedCloudProject?: {
    jobId: string;
    videoS3Key?: string;
    videoSrc?: string;
    aiEditPlan: AiEditPlan;
  } | null;
}

type SetupStep = 1 | 2 | 3 | 4;
type FlowStage = "setup" | "review";

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function extractWordsFromCaption(text: string): string[] {
  const words = text
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-zA-Z0-9$%-]+|[^a-zA-Z0-9$%-]+$/g, ""))
    .filter((w) => w.length >= 2);
  return Array.from(new Set(words));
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
      const dur =
        Number.isFinite(video.duration) && video.duration > 1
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
  importedCloudProject = null,
}) => {
  const lastImportedJobRef = useRef<string | null>(null);
  // Saved Projects State
  const [projects, setProjects] = useState<GuidedProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("");
  const [projectName, setProjectName] = useState<string>("My First Video");
  const [projectCreatedAt, setProjectCreatedAt] = useState<string>(() =>
    new Date().toISOString()
  );
  const [hasHydratedProjects, setHasHydratedProjects] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [libraryItems, setLibraryItems] = useState<SavedAiVisualEntry[]>([]);
  const [isLibraryOpen, setIsLibraryOpen] = useState<boolean>(false);

  const projectsRef = useRef<GuidedProject[]>([]);
  const activeProjectIdRef = useRef<string>("");
  const isSwitchingProjectRef = useRef<boolean>(false);
  const localVideoFileRef = useRef<{ projectId: string; file: File } | null>(null);
  const pendingVideoUploadRef = useRef<{
    projectId: string;
    promise: Promise<UploadedS3Media>;
  } | null>(null);

  const [stage, setStage] = useState<FlowStage>("setup");
  const [step, setStep] = useState<SetupStep>(1);

  // Step 1: Main Video
  const [videoUrl, setVideoUrl] = useState<string>("test-video.mp4");
  const [videoS3Key, setVideoS3Key] = useState<string | undefined>(undefined);
  const [videoCloudStatus, setVideoCloudStatus] = useState<string | null>(null);
  const [videoFileName, setVideoFileName] = useState<string>("test-video.mp4");
  const [hasCustomVideo, setHasCustomVideo] = useState<boolean>(false);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState<number>(68);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>("16:9");
  const [isDraggingVideo, setIsDraggingVideo] = useState<boolean>(false);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Step 2: Captions, Selected Pop-Up Keywords & Detected Cuts
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [transcribeProgress, setTranscribeProgress] = useState<string | null>(null);
  const [isAnalyzingCaptions, setIsAnalyzingCaptions] = useState<boolean>(false);
  const [expandAllSubtitles, setExpandAllSubtitles] = useState<boolean>(false);
  const [transcript, setTranscript] = useState<SubtitleSegment[]>([]);
  const [transcriptVideoUrl, setTranscriptVideoUrl] = useState<string | null>(null);
  const [transcriptNotice, setTranscriptNotice] = useState<string | null>(null);
  const [includeSubtitles, setIncludeSubtitles] = useState<boolean>(true);
  const [suggestedKeywords, setSuggestedKeywords] = useState<
    Array<{
      keyword: string;
      atSeconds: number;
      mediaPreference: "image" | "animated" | "video" | "auto";
      reason?: string;
    }>
  >([]);
  const [selectedKeywords, setSelectedKeywords] = useState<KeywordPopupRequest[]>([]);
  const [customKeywordInput, setCustomKeywordInput] = useState<string>("");
  const [detectedCuts, setDetectedCuts] = useState<
    Array<CutRegion & { id: string; enabled: boolean }>
  >([]);
  const [trimSilenceAndFillers, setTrimSilenceAndFillers] = useState<boolean>(true);

  // Step 3: Creator Info, Topic & AI Retention Coach
  const [speakerName, setSpeakerName] = useState<string>("");
  const [speakerRole, setSpeakerRole] = useState<string>("");
  const [videoTopic, setVideoTopic] = useState<string>("");
  const [videoTitle, setVideoTitle] = useState<string>("");
  const [openingHookText, setOpeningHookText] = useState<string>("");
  const [isAnalyzingHooks, setIsAnalyzingHooks] = useState<boolean>(false);
  const [hookAnalysis, setHookAnalysis] = useState<HookAnalysisResult | null>(null);

  // Step 4: Pictures, Video Pop-Ups & Pro Retention Controls
  const [mediaAssets, setMediaAssets] = useState<MediaPopupAsset[]>([]);
  const [additionalPopupNotes, setAdditionalPopupNotes] = useState<string>("");
  const [aiVisualPrompt, setAiVisualPrompt] = useState<string>("");
  const [isGeneratingVisual, setIsGeneratingVisual] = useState<boolean>(false);
  const [isGeneratingKeywordVisuals, setIsGeneratingKeywordVisuals] = useState<boolean>(false);
  const [autoGenerateKeywordImages, setAutoGenerateKeywordImages] = useState<boolean>(true);
  const [enableAutoZoom, setEnableAutoZoom] = useState<boolean>(true);
  const [enableRetentionHooks, setEnableRetentionHooks] = useState<boolean>(true);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>("attention");
  const [attentionAccent, setAttentionAccent] = useState<AttentionAccent>("yellow");
  const [attentionWordsEnabled, setAttentionWordsEnabled] = useState<boolean>(true);
  const [customAttentionWordInput, setCustomAttentionWordInput] = useState<string>("");
  const [aiVisualNotice, setAiVisualNotice] = useState<string | null>(null);
  const [isDraggingMedia, setIsDraggingMedia] = useState<boolean>(false);
  const mediaInputRef = useRef<HTMLInputElement>(null);

  // AI Processing & Review State
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [processingPhase, setProcessingPhase] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiPlan, setAiPlan] = useState<AiEditPlan | null>(null);
  const [planHistoryPast, setPlanHistoryPast] = useState<AiEditPlan[]>([]);
  const [planHistoryFuture, setPlanHistoryFuture] = useState<AiEditPlan[]>([]);
  const [isSmartSyncing, setIsSmartSyncing] = useState<boolean>(false);
  const [smartSyncStatus, setSmartSyncStatus] = useState<string | null>(null);
  const [isAutoGrading, setIsAutoGrading] = useState<boolean>(false);
  const [autoGradeNote, setAutoGradeNote] = useState<string | null>(null);
  const [isSubtitlesCollapsed, setIsSubtitlesCollapsed] = useState<boolean>(false);
  const lastAutoGradedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (stage !== "review" || !aiPlan || !videoUrl) return;
    if (aiPlan.colorGrade?.preset) return;
    if (lastAutoGradedUrlRef.current === videoUrl) return;
    lastAutoGradedUrlRef.current = videoUrl;
    let cancelled = false;
    setIsAutoGrading(true);
    void analyzeVideoColorGrade(videoUrl)
      .then((result) => {
        if (cancelled) return;
        setAiPlan((prev) =>
          prev && !prev.colorGrade?.preset
            ? { ...prev, colorGrade: result.colorGrade }
            : prev
        );
        setAutoGradeNote(result.reason);
      })
      .finally(() => {
        if (!cancelled) setIsAutoGrading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stage, aiPlan, videoUrl]);

  const commitAiPlan = useCallback((nextPlan: AiEditPlan) => {
    setAiPlan((prev) => {
      if (prev) {
        setPlanHistoryPast((past) => [...past.slice(-39), prev]);
        setPlanHistoryFuture([]);
      }
      return nextPlan;
    });
  }, []);

  const handleUndoPlan = useCallback(() => {
    setPlanHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      setAiPlan((current) => {
        if (current) {
          setPlanHistoryFuture((future) => [current, ...future.slice(0, 39)]);
        }
        return previous;
      });
      return past.slice(0, -1);
    });
  }, []);

  const handleRedoPlan = useCallback(() => {
    setPlanHistoryFuture((future) => {
      if (future.length === 0) return future;
      const next = future[0];
      setAiPlan((current) => {
        if (current) {
          setPlanHistoryPast((past) => [...past.slice(-39), current]);
        }
        return next;
      });
      return future.slice(1);
    });
  }, []);

  useEffect(() => {
    if (stage !== "review") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndoPlan();
      } else if ((e.key.toLowerCase() === "z" && e.shiftKey) || e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedoPlan();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stage, handleUndoPlan, handleRedoPlan]);

  const [modelUsed, setModelUsed] = useState<string>("");
  const [revisionPrompt, setRevisionPrompt] = useState<string>("");
  const [isRevising, setIsRevising] = useState<boolean>(false);

  const playerRef = useRef<PlayerRef>(null);

  const hydrateS3MediaForProject = useCallback(async (project: GuidedProject) => {
    const keys = Array.from(
      new Set(
        [
          project.videoS3Key,
          ...(project.mediaAssets || []).map((a) => a.s3Key),
          ...(project.aiPlan?.mediaPopups || []).map((p) => p.s3Key),
        ].filter((k): k is string => Boolean(k))
      )
    );

    if (keys.length === 0) return;

    if (project.videoS3Key && !project.videoUrl) {
      setVideoCloudStatus("⏳ Restoring saved video from cloud...");
    }

    try {
      const urlMap = await refreshS3MediaUrls(keys);
      if (activeProjectIdRef.current !== project.id) return;

      if (project.videoS3Key && urlMap[project.videoS3Key]) {
        const freshUrl = urlMap[project.videoS3Key];
        setVideoUrl(freshUrl);
        if (project.transcript.length > 0) {
          setTranscriptVideoUrl(freshUrl);
        }
        setVideoCloudStatus("☁️ Restored from cloud (no re-upload needed)");
      } else if (project.videoS3Key) {
        setVideoCloudStatus("⚠️ Saved cloud video unavailable — re-upload if needed");
      }

      setMediaAssets((prev) =>
        prev.map((a) =>
          a.s3Key && urlMap[a.s3Key] && (!a.src || !a.src.startsWith("blob:"))
            ? { ...a, src: urlMap[a.s3Key] }
            : a
        )
      );

      setAiPlan((prevPlan) =>
        prevPlan
          ? {
              ...prevPlan,
              mediaPopups: prevPlan.mediaPopups.map((p) =>
                p.s3Key && urlMap[p.s3Key] && (!p.src || !p.src.startsWith("blob:"))
                  ? { ...p, src: urlMap[p.s3Key] }
                  : p
              ),
            }
          : prevPlan
      );
    } catch {
      if (activeProjectIdRef.current === project.id && project.videoS3Key) {
        setVideoCloudStatus("⚠️ Could not reach cloud storage — click retry or re-select");
      }
    }
  }, []);

  const applyProjectToState = useCallback(
    (project: GuidedProject, defaultProfile?: { name?: string; role?: string }) => {
      isSwitchingProjectRef.current = true;
      activeProjectIdRef.current = project.id;
      setActiveProjectId(project.id);
      setProjectName(project.name || "Untitled Video Project");
      setProjectCreatedAt(project.createdAt || new Date().toISOString());
      setStage(project.stage === "review" && project.aiPlan ? "review" : "setup");
      setStep(project.step || 1);
      setVideoUrl(project.videoUrl || (project.hasCustomVideo ? "" : "test-video.mp4"));
      setVideoS3Key(project.videoS3Key);
      setVideoCloudStatus(
        project.videoS3Key
          ? "☁️ Saved in cloud — no need to re-upload"
          : null
      );
      setVideoFileName(project.videoFileName || "test-video.mp4");
      setHasCustomVideo(Boolean(project.hasCustomVideo));
      setVideoDurationSeconds(project.videoDurationSeconds || 68);
      setAspectRatio(project.aspectRatio || "16:9");
      setTranscript(project.transcript || []);
      setTranscriptVideoUrl(
        project.transcript?.length > 0 && project.videoUrl ? project.videoUrl : null
      );
      setTranscriptNotice(null);
      setIncludeSubtitles(project.includeSubtitles ?? true);
      setSuggestedKeywords(project.suggestedKeywords || []);
      setSelectedKeywords(project.selectedKeywords || []);
      setCustomKeywordInput("");
      setDetectedCuts(project.detectedCuts || []);
      setTrimSilenceAndFillers(project.trimSilenceAndFillers ?? true);
      setSpeakerName(project.speakerName || defaultProfile?.name || "");
      setSpeakerRole(project.speakerRole || defaultProfile?.role || "");
      setVideoTopic(project.videoTopic || "");
      setVideoTitle(project.videoTitle || "");
      setOpeningHookText(project.openingHookText || "");
      setHookAnalysis(project.hookAnalysis || null);
      setMediaAssets(project.mediaAssets || []);
      setAdditionalPopupNotes(project.additionalPopupNotes || "");
      setAutoGenerateKeywordImages(project.autoGenerateKeywordImages ?? true);
      setEnableAutoZoom(project.enableAutoZoom ?? true);
      setEnableRetentionHooks(project.enableRetentionHooks ?? true);
      setSubtitleStyle(project.subtitleStyle || project.aiPlan?.subtitleStyle || "attention");
      setAttentionAccent(project.attentionAccent || project.aiPlan?.attentionAccent || "yellow");
      setAttentionWordsEnabled(project.attentionWordsEnabled ?? project.aiPlan?.attentionWordsEnabled ?? true);
      setAiPlan(project.aiPlan || null);
      setModelUsed(project.modelUsed || "");
      setAiError(null);
      setRevisionPrompt("");

      setTimeout(() => {
        isSwitchingProjectRef.current = false;
      }, 60);

      void hydrateS3MediaForProject(project);
    },
    [hydrateS3MediaForProject]
  );

  // Initial load from localStorage + creator profile defaults
  useEffect(() => {
    let defaultProfile: { name?: string; role?: string } = {};
    try {
      const raw = localStorage.getItem(CREATOR_PROFILE_KEY);
      if (raw) {
        defaultProfile = JSON.parse(raw) as { name?: string; role?: string };
      }
    } catch {
      // ignore storage errors
    }

    const { projects: loadedProjects, activeProjectId: loadedActiveId } =
      loadGuidedProjectsFromStorage();
    projectsRef.current = loadedProjects;
    setProjects(loadedProjects);

    const active =
      loadedProjects.find((p) => p.id === loadedActiveId) || loadedProjects[0];
    if (active) {
      applyProjectToState(active, defaultProfile);
    }
    setHasHydratedProjects(true);
  }, [applyProjectToState]);

  // Open a past cloud export directly into the Review screen for editing on any device
  useEffect(() => {
    if (!importedCloudProject || lastImportedJobRef.current === importedCloudProject.jobId) {
      return;
    }
    lastImportedJobRef.current = importedCloudProject.jobId;
    const plan = importedCloudProject.aiEditPlan;
    setProjectName(plan.episodeTitle || `Cloud Project (${importedCloudProject.jobId})`);
    setAiPlan(plan);
    setAspectRatio(plan.aspectRatio || "16:9");
    setVideoDurationSeconds(plan.videoDurationSeconds || 60);
    setTranscript(plan.subtitles || []);
    setIncludeSubtitles(plan.subtitlesEnabled !== false);
    if (importedCloudProject.videoS3Key) {
      setVideoS3Key(importedCloudProject.videoS3Key);
      setHasCustomVideo(true);
    }
    if (importedCloudProject.videoSrc) {
      setVideoUrl(importedCloudProject.videoSrc);
      setHasCustomVideo(true);
    }
    if (plan.lowerThird?.name) setSpeakerName(plan.lowerThird.name);
    if (plan.lowerThird?.role) setSpeakerRole(plan.lowerThird.role);
    setModelUsed("Cloud Loaded");
    setStage("review");
  }, [importedCloudProject]);

  const buildCurrentProjectSnapshot = useCallback((): GuidedProject => {
    return {
      id: activeProjectIdRef.current || activeProjectId,
      name: projectName.trim() || "Untitled Video Project",
      schemaVersion: 1,
      createdAt: projectCreatedAt,
      updatedAt: new Date().toISOString(),
      stage,
      step,
      videoUrl,
      videoS3Key,
      videoFileName,
      hasCustomVideo,
      videoDurationSeconds,
      aspectRatio,
      transcript,
      includeSubtitles,
      suggestedKeywords,
      selectedKeywords,
      detectedCuts,
      trimSilenceAndFillers,
      speakerName,
      speakerRole,
      videoTopic,
      videoTitle,
      openingHookText,
      hookAnalysis,
      mediaAssets,
      additionalPopupNotes,
      autoGenerateKeywordImages,
      enableAutoZoom,
      enableRetentionHooks,
      subtitleStyle,
      attentionAccent,
      attentionWordsEnabled,
      aiPlan,
      modelUsed,
    };
  }, [
    activeProjectId,
    projectName,
    projectCreatedAt,
    stage,
    step,
    videoUrl,
    videoS3Key,
    videoFileName,
    hasCustomVideo,
    videoDurationSeconds,
    aspectRatio,
    transcript,
    includeSubtitles,
    suggestedKeywords,
    selectedKeywords,
    detectedCuts,
    trimSilenceAndFillers,
    speakerName,
    speakerRole,
    videoTopic,
    videoTitle,
    openingHookText,
    hookAnalysis,
    mediaAssets,
    additionalPopupNotes,
    autoGenerateKeywordImages,
    enableAutoZoom,
    enableRetentionHooks,
    subtitleStyle,
    attentionAccent,
    attentionWordsEnabled,
    aiPlan,
    modelUsed,
  ]);

  // Continuous debounced auto-save as the user edits
  useEffect(() => {
    if (!hasHydratedProjects || isSwitchingProjectRef.current) return;
    if (!activeProjectIdRef.current) return;

    setSaveStatus("saving");
    const timer = setTimeout(() => {
      const snapshot = buildCurrentProjectSnapshot();
      const nextList = upsertGuidedProject(projectsRef.current, snapshot);
      projectsRef.current = nextList;
      setProjects(nextList);
      const ok = saveGuidedProjectsToStorage(nextList, snapshot.id);
      setSaveStatus(ok ? "saved" : "idle");
    }, 350);

    return () => clearTimeout(timer);
  }, [hasHydratedProjects, buildCurrentProjectSnapshot]);

  const handleSelectProject = (nextId: string) => {
    if (!nextId || nextId === activeProjectIdRef.current) return;
    // Save current project immediately before switching
    const currentSnapshot = buildCurrentProjectSnapshot();
    const savedList = upsertGuidedProject(projectsRef.current, currentSnapshot);
    projectsRef.current = savedList;
    saveGuidedProjectsToStorage(savedList, nextId);
    setProjects(savedList);

    const target = savedList.find((p) => p.id === nextId);
    if (target) {
      applyProjectToState(target);
    }
  };

  const handleCreateNewProject = () => {
    const currentSnapshot = buildCurrentProjectSnapshot();
    const updatedList = upsertGuidedProject(projectsRef.current, currentSnapshot);
    const nextProject = createGuidedProject(
      `Video Project ${updatedList.length + 1}`,
      { speakerName, speakerRole }
    );
    const nextList = [nextProject, ...updatedList];
    projectsRef.current = nextList;
    setProjects(nextList);
    saveGuidedProjectsToStorage(nextList, nextProject.id);
    applyProjectToState(nextProject, { name: speakerName, role: speakerRole });
  };

  const handleDeleteActiveProject = () => {
    const currentName = projectName || "this project";
    if (!window.confirm(`Delete "${currentName}"? This cannot be undone.`)) return;

    const remaining = projectsRef.current.filter(
      (p) => p.id !== activeProjectIdRef.current
    );

    if (remaining.length === 0) {
      const fresh = createGuidedProject("My First Video", {
        speakerName,
        speakerRole,
      });
      projectsRef.current = [fresh];
      setProjects([fresh]);
      saveGuidedProjectsToStorage([fresh], fresh.id);
      applyProjectToState(fresh, { name: speakerName, role: speakerRole });
      return;
    }

    const nextActive = remaining[0];
    projectsRef.current = remaining;
    setProjects(remaining);
    if (nextActive) {
      saveGuidedProjectsToStorage(remaining, nextActive.id);
      applyProjectToState(nextActive);
    }
  };

  const refreshLibraryItems = useCallback(async () => {
    const localEntries = loadSavedAiVisuals();
    let remoteEntries: SavedAiVisualEntry[] = [];
    try {
      const res = await fetch("/api/media-library");
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{
            id: string;
            keywordKey: string;
            displayLabel: string;
            promptText: string;
            fileName: string;
            kind: MediaPopupKind;
            src: string;
            s3Key?: string;
            updatedAt: string;
          }>;
        };
        if (Array.isArray(data.items)) {
          remoteEntries = data.items;
        }
      }
    } catch {
      // fall back to localStorage entries cleanly
    }

    const mergedMap = new Map<string, SavedAiVisualEntry>();
    [...remoteEntries, ...localEntries].forEach((entry) => {
      const key = entry.keywordKey || entry.id;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, entry);
      }
    });
    setLibraryItems(Array.from(mergedMap.values()));
  }, []);

  useEffect(() => {
    void refreshLibraryItems();
  }, [refreshLibraryItems]);

  const syncAssetToMediaLibrary = async (
    asset: MediaPopupAsset,
    label?: string
  ) => {
    try {
      await fetch("/api/media-library", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: asset.id,
          displayLabel: label || asset.sourceKeyword || asset.userNote || asset.fileName,
          promptText: asset.userNote || label || asset.fileName,
          fileName: asset.fileName,
          kind: asset.kind,
          mediaPreference: asset.aiGenerated ? "animated" : asset.kind,
          src: asset.src.startsWith("blob:") ? "" : asset.src,
          s3Key: asset.s3Key,
        }),
      });
    } catch {
      // local cache still persists offline
    } finally {
      void refreshLibraryItems();
    }
  };

  const handleAttachLibraryItem = async (entry: SavedAiVisualEntry) => {
    let resolvedSrc = entry.src;
    if (!resolvedSrc && entry.s3Key) {
      try {
        const urls = await refreshS3MediaUrls([entry.s3Key]);
        if (urls[entry.s3Key]) {
          resolvedSrc = urls[entry.s3Key];
        }
      } catch {
        // hydrated on export
      }
    }

    const newAsset: MediaPopupAsset = {
      id: entry.id.startsWith("reused-") ? entry.id : `reused-${entry.id}`,
      kind: entry.kind,
      src: resolvedSrc,
      s3Key: entry.s3Key,
      fileName: entry.fileName,
      userNote: entry.promptText || entry.displayLabel,
      sourceKeyword: entry.displayLabel,
      aiGenerated: true,
    };

    setMediaAssets((prev) =>
      prev.some((a) => a.id === newAsset.id) ? prev : [...prev, newAsset]
    );
    setAiVisualNotice(`Added "${entry.displayLabel}" from your AI Media Library.`);
    setIsLibraryOpen(false);
  };

  const handleDeleteLibraryItem = async (entry: SavedAiVisualEntry) => {
    if (!window.confirm(`Remove "${entry.displayLabel}" from your AI Media Library?`)) {
      return;
    }
    try {
      await fetch(`/api/media-library?id=${encodeURIComponent(entry.id)}`, {
        method: "DELETE",
      });
    } catch {
      // ignore network error
    }
    try {
      const remaining = loadSavedAiVisuals().filter((i) => i.id !== entry.id);
      localStorage.setItem("syntax_ops_saved_ai_visuals_v1", JSON.stringify(remaining));
    } catch {
      // ignore
    }
    setLibraryItems((prev) => prev.filter((i) => i.id !== entry.id));
  };

  const renderProjectsAndLibraryBar = () => (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/75 px-4 py-3 backdrop-blur-xl shadow-lg">
      <div className="flex items-center gap-2.5 flex-1 min-w-[230px]">
        <span className="text-xs font-bold text-slate-300 shrink-0">📁 Project:</span>
        <select
          value={activeProjectId}
          onChange={(e) => handleSelectProject(e.target.value)}
          aria-label="Select saved project"
          className="flex-1 max-w-xs rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white focus:border-blue-500 focus:outline-none cursor-pointer"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.videoS3Key ? "☁️ Saved" : p.hasCustomVideo ? "Draft" : "Empty"})
            </option>
          ))}
        </select>
        <span className="text-[11px] font-medium text-emerald-400 shrink-0">
          {saveStatus === "saving"
            ? "Saving..."
            : saveStatus === "saved"
            ? "✓ Auto-saved"
            : ""}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            void refreshLibraryItems();
            setIsLibraryOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-600/20 px-3 py-1.5 text-xs font-bold text-indigo-200 hover:bg-indigo-600/35 transition-colors cursor-pointer"
        >
          <span>📚 AI Library ({libraryItems.length})</span>
        </button>
        <button
          type="button"
          onClick={handleCreateNewProject}
          className="inline-flex items-center gap-1 rounded-xl border border-blue-500/40 bg-blue-600/25 px-3 py-1.5 text-xs font-bold text-blue-100 hover:bg-blue-600/40 transition-colors cursor-pointer"
        >
          + New Project
        </button>
        <button
          type="button"
          onClick={handleDeleteActiveProject}
          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 transition-colors cursor-pointer"
          title="Delete this project"
        >
          🗑️ Delete
        </button>
      </div>
    </div>
  );

  const renderLibraryModal = () => {
    if (!isLibraryOpen) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
        <div className="w-full max-w-3xl max-h-[82vh] flex flex-col rounded-3xl border border-slate-700/80 bg-[#0d1322] shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
            <div>
              <h3 className="text-sm font-bold text-white">
                📚 AI Media Knowledge Base ({libraryItems.length})
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                All created animations, pictures, and videos are saved in <code className="text-blue-300">data/ai-media-library.json</code> and reused automatically to save tokens.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsLibraryOpen(false)}
              className="rounded-xl border border-slate-700 px-3 py-1 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {libraryItems.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-8 text-center text-xs text-slate-400">
                No saved AI visuals yet. When Gemini creates an image or animation for any keyword or sentence, it saves here automatically so it won&apos;t spend tokens recreating it.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {libraryItems.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-3"
                  >
                    <div className="h-14 w-20 rounded-xl overflow-hidden bg-slate-900 border border-slate-700 shrink-0 flex items-center justify-center">
                      {entry.src ? (
                        entry.kind === "video" ? (
                          <video src={entry.src} muted className="h-full w-full object-cover" />
                        ) : (
                          <img
                            src={entry.src}
                            alt={entry.displayLabel}
                            className="h-full w-full object-cover"
                          />
                        )
                      ) : (
                        <span className="text-[10px] text-slate-400">☁️ S3</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-xs font-bold text-white truncate" title={entry.displayLabel}>
                        {entry.displayLabel}
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {entry.fileName} • {entry.s3Key ? "☁️ Cloud" : "Inline SVG"}
                      </p>
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void handleAttachLibraryItem(entry)}
                          className="rounded-lg bg-blue-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-blue-500 cursor-pointer"
                        >
                          + Use in Project
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteLibraryItem(entry)}
                          className="rounded-lg border border-slate-700 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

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

  const resetTranscriptState = () => {
    setTranscriptNotice(null);
    setTranscript([]);
    setTranscriptVideoUrl(null);
    setSuggestedKeywords([]);
    setSelectedKeywords([]);
    setDetectedCuts([]);
    setHookAnalysis(null);
  };

  const startBackgroundVideoUpload = (file: File, targetProjectId: string) => {
    setVideoCloudStatus("☁️ Saving video to cloud: 0%");

    const uploadPromise = uploadFileOrBlobToS3(file, file.name, (loaded, total) => {
      if (activeProjectIdRef.current !== targetProjectId || total <= 0) return;
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      setVideoCloudStatus(`☁️ Saving video to cloud: ${pct}%`);
    });

    pendingVideoUploadRef.current = {
      projectId: targetProjectId,
      promise: uploadPromise,
    };

    uploadPromise
      .then((uploaded) => {
        if (activeProjectIdRef.current === targetProjectId) {
          setVideoS3Key(uploaded.fileKey);
          setVideoCloudStatus("☁️ Saved in cloud — no need to re-upload");
        } else {
          const nextList = projectsRef.current.map((proj) =>
            proj.id === targetProjectId
              ? {
                  ...proj,
                  videoS3Key: uploaded.fileKey,
                  updatedAt: new Date().toISOString(),
                }
              : proj
          );
          projectsRef.current = nextList;
          setProjects(nextList);
          saveGuidedProjectsToStorage(nextList, activeProjectIdRef.current);
        }
      })
      .catch((err: unknown) => {
        if (activeProjectIdRef.current === targetProjectId) {
          const msg = err instanceof Error ? err.message : "Cloud backup failed";
          setVideoCloudStatus(`⚠️ Cloud sync paused (${msg}) — retry or upload on export`);
        }
      })
      .finally(() => {
        if (pendingVideoUploadRef.current?.promise === uploadPromise) {
          pendingVideoUploadRef.current = null;
        }
      });

    return uploadPromise;
  };

  const retryVideoCloudUpload = async () => {
    const activeId = activeProjectIdRef.current;
    if (localVideoFileRef.current?.projectId === activeId) {
      await startBackgroundVideoUpload(localVideoFileRef.current.file, activeId);
    }
  };

  const handleMainVideoFile = async (file: File) => {
    if (!file.type.startsWith("video/")) {
      setAiError("Please select an MP4, WebM, or MOV video file.");
      return;
    }
    setAiError(null);
    resetTranscriptState();
    const targetProjectId = activeProjectIdRef.current;
    const url = URL.createObjectURL(file);
    localVideoFileRef.current = { projectId: targetProjectId, file };
    setVideoUrl(url);
    setVideoFileName(file.name);
    setVideoS3Key(undefined);
    setHasCustomVideo(true);

    if (
      !projectName.trim() ||
      projectName === "My First Video" ||
      projectName.startsWith("Video Project ") ||
      projectName === "Untitled Video Project"
    ) {
      const cleanName = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      if (cleanName) setProjectName(cleanName);
    }

    detectVideoMetadata(url).then((meta) => {
      if (activeProjectIdRef.current === targetProjectId) {
        setVideoDurationSeconds(meta.durationSeconds);
        setAspectRatio(meta.aspectRatio);
      }
    });

    // Background upload to S3 immediately so reload/push never forces re-upload
    await startBackgroundVideoUpload(file, targetProjectId);
  };

  const extractCaptionsForCurrentVideo = async (
    targetUrl: string = videoUrl
  ) => {
    let resolvedTargetUrl = targetUrl;
    if (!resolvedTargetUrl && videoS3Key) {
      try {
        const refreshed = await refreshS3MediaUrls([videoS3Key]);
        if (refreshed[videoS3Key]) {
          resolvedTargetUrl = refreshed[videoS3Key];
          setVideoUrl(resolvedTargetUrl);
        }
      } catch {
        // handled below
      }
    }

    if (transcriptVideoUrl === resolvedTargetUrl && transcript.length > 0) {
      setStep(2);
      return;
    }

    setAiError(null);
    setTranscriptNotice(null);
    setIsTranscribing(true);
    setTranscribeProgress("Preparing audio track...");

    try {
      const chunks = await extractAudioWavChunksForAi(resolvedTargetUrl, 120);
      if (chunks.length === 0) {
        setTranscriptNotice(
          "No audio track detected (silent video or unsupported container). You can add captions manually below or skip straight to Step 3."
        );
        setTranscriptVideoUrl(resolvedTargetUrl);
        setStep(2);
        return;
      }

      const allSegments: SubtitleSegment[] = [];
      const allCuts: Array<CutRegion & { id: string; enabled: boolean }> = [];
      const allSuggestions: Array<{
        keyword: string;
        atSeconds: number;
        mediaPreference: "image" | "animated" | "video" | "auto";
        reason?: string;
      }> = [];
      const inferredTopics: string[] = [];
      let failedChunks = 0;

      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        const chunk = chunks[cIdx];
        const partStart = formatClock(chunk.startOffsetSeconds);
        const partEnd = formatClock(
          chunk.startOffsetSeconds + chunk.durationSeconds
        );
        setTranscribeProgress(
          chunks.length > 1
            ? `Transcribing part ${cIdx + 1}/${chunks.length} (${partStart}–${partEnd})...`
            : `Listening & extracting all subtitles (${partStart}–${partEnd})...`
        );

        let chunkSuccess = false;
        for (let attempt = 0; attempt < 2 && !chunkSuccess; attempt++) {
          try {
            let transcribeBody: Record<string, unknown>;
            if (chunk.wavBytes.byteLength > 2_500_000) {
              const urlRes = await fetch("/api/upload-url", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  fileName: `audio-part-${cIdx + 1}.wav`,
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
                body: new Blob([chunk.wavBytes.slice().buffer], {
                  type: "audio/wav",
                }),
              });
              if (!putRes.ok) {
                throw new Error(`Audio upload returned ${putRes.status}`);
              }

              transcribeBody = {
                audioKey: urlData.fileKey,
                audioUrl: urlData.readUrl || urlData.publicUrl,
                mimeType: "audio/wav",
                videoDurationSeconds: chunk.durationSeconds,
                videoTopic: videoTopic.trim() || undefined,
              };
            } else {
              transcribeBody = {
                audioBase64: uint8ArrayToBase64(chunk.wavBytes),
                mimeType: "audio/wav",
                videoDurationSeconds: chunk.durationSeconds,
                videoTopic: videoTopic.trim() || undefined,
              };
            }

            const transRes = await fetch("/api/ai-transcribe", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(transcribeBody),
            });
            const transData = await parseSafeJson(transRes);
            if (!transRes.ok) {
              throw new Error(
                transData.error ||
                  `Transcription server timed out (HTTP ${transRes.status}).`
              );
            }

            const chunkSegs: SubtitleSegment[] = Array.isArray(transData.segments)
              ? transData.segments
              : [];
            chunkSegs.forEach((seg) => {
              allSegments.push({
                id: `sub-${allSegments.length + 1}`,
                startSeconds: Number(
                  (seg.startSeconds + chunk.startOffsetSeconds).toFixed(2)
                ),
                endSeconds: Number(
                  (seg.endSeconds + chunk.startOffsetSeconds).toFixed(2)
                ),
                text: seg.text,
              });
            });

            const rawCuts: CutRegion[] = Array.isArray(transData.cuts)
              ? transData.cuts
              : [];
            rawCuts.forEach((cut) => {
              const s = Number(
                ((cut.startSeconds ?? 0) + chunk.startOffsetSeconds).toFixed(2)
              );
              const e = Number(
                ((cut.endSeconds ?? 0) + chunk.startOffsetSeconds).toFixed(2)
              );
              allCuts.push({
                startSeconds: s,
                endSeconds: e,
                startFrame: Math.round(s * 30),
                endFrame: Math.round(e * 30),
                reason: cut.reason || "silence",
                id: `cut-${allCuts.length + 1}`,
                enabled: true,
              });
            });

            if (Array.isArray(transData.suggestedKeywords)) {
              transData.suggestedKeywords.forEach(
                (kw: {
                  keyword: string;
                  atSeconds: number;
                  mediaPreference?: "image" | "animated" | "video" | "auto";
                  reason?: string;
                }) => {
                  allSuggestions.push({
                    keyword: kw.keyword,
                    atSeconds: Number(
                      ((kw.atSeconds || 0) + chunk.startOffsetSeconds).toFixed(1)
                    ),
                    mediaPreference: kw.mediaPreference || "image",
                    reason: kw.reason,
                  });
                }
              );
            }

            if (
              typeof transData.inferredTopic === "string" &&
              transData.inferredTopic.trim()
            ) {
              inferredTopics.push(transData.inferredTopic.trim());
            }

            chunkSuccess = true;
          } catch (chunkErr) {
            if (attempt === 1) {
              failedChunks += 1;
              if (chunks.length === 1) throw chunkErr;
            }
          }
        }
      }

      setTranscript(allSegments);
      setTranscriptVideoUrl(resolvedTargetUrl);
      setDetectedCuts(allCuts);

      if (inferredTopics.length > 0 && !videoTopic.trim()) {
        setVideoTopic(inferredTopics[0]);
      }

      if (allSuggestions.length > 0) {
        setSuggestedKeywords(allSuggestions);
        await applyAiKeywordSuggestions(allSuggestions, allSegments);
      }

      if (allSegments.length === 0) {
        setTranscriptNotice(
          "No clear speech detected — you can add manual captions below or continue to describe your video."
        );
      } else if (failedChunks > 0) {
        setTranscriptNotice(
          `Loaded ${allSegments.length} subtitles (${failedChunks} audio segment failed temporarily — you can click Re-extract Audio or click AI Auto-Pick Words & Sentences).`
        );
      } else if (allSuggestions.length > 0) {
        setTranscriptNotice(
          `✨ Extracted all ${allSegments.length} subtitles across the full video and auto-selected ${allSuggestions.length} words & sentences for animated/image/video pop-ups.`
        );
      }
      setStep(2);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to transcribe video.";
      setTranscriptNotice(
        `Caption extraction skipped (${msg}) — you can still add notes and continue.`
      );
      setStep(2);
    } finally {
      setIsTranscribing(false);
      setTranscribeProgress(null);
    }
  };

  const applyAiKeywordSuggestions = async (
    suggestions: Array<{
      keyword: string;
      atSeconds: number;
      mediaPreference: "image" | "animated" | "video" | "auto";
      reason?: string;
    }>,
    segments: SubtitleSegment[]
  ) => {
    if (!Array.isArray(suggestions) || suggestions.length === 0) return;

    const workingAssets = [...mediaAssets];
    const cacheKeysToHydrate: string[] = [];
    const additions: KeywordPopupRequest[] = [];

    for (let idx = 0; idx < suggestions.length; idx++) {
      const sk = suggestions[idx];
      const norm = sk.keyword.trim().toLowerCase();
      if (!norm) continue;

      const matchingSeg =
        segments.find(
          (s) =>
            s.text.toLowerCase().includes(norm) &&
            Math.abs(s.startSeconds - sk.atSeconds) <= 8
        ) || segments.find((s) => s.text.toLowerCase().includes(norm));

      const reusable = findReusableVisualForKeyword(sk.keyword, workingAssets);
      let linkedAssetId: string | undefined = undefined;
      if (reusable) {
        linkedAssetId = reusable.asset.id;
        if (!workingAssets.some((a) => a.id === reusable.asset.id)) {
          workingAssets.push(reusable.asset);
          if (reusable.asset.s3Key && !reusable.asset.src) {
            cacheKeysToHydrate.push(reusable.asset.s3Key);
          }
        }
      }

      additions.push({
        id: `kw-auto-${Date.now()}-${idx}`,
        keyword: sk.keyword.trim(),
        captionId: matchingSeg?.id,
        atSeconds: Number(sk.atSeconds.toFixed(1)),
        mediaPreference: sk.mediaPreference || "image",
        assetId: linkedAssetId,
        reason: sk.reason,
      });
    }

    if (cacheKeysToHydrate.length > 0) {
      try {
        const urls = await refreshS3MediaUrls(cacheKeysToHydrate);
        for (let i = 0; i < workingAssets.length; i++) {
          const a = workingAssets[i];
          if (a.s3Key && urls[a.s3Key] && !a.src) {
            workingAssets[i] = { ...a, src: urls[a.s3Key] };
          }
        }
      } catch {
        // non-fatal; hydrated on export
      }
    }

    if (workingAssets.length !== mediaAssets.length) {
      setMediaAssets(workingAssets);
    }

    setSelectedKeywords((prev) => {
      const merged = [...prev];
      for (const item of additions) {
        const alreadyPicked = merged.some(
          (existing) =>
            existing.keyword.toLowerCase() === item.keyword.toLowerCase() &&
            Math.abs(existing.atSeconds - item.atSeconds) < 4
        );
        if (!alreadyPicked) {
          merged.push(item);
        }
      }
      return merged;
    });
  };

  const handleAnalyzeCaptionsForKeywords = async () => {
    if (transcript.length === 0) {
      setAiError("Add or extract at least one caption line first.");
      return;
    }
    setIsAnalyzingCaptions(true);
    setAiError(null);
    setTranscriptNotice(null);

    try {
      const res = await fetch("/api/ai-analyze-captions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript,
          videoDurationSeconds,
          videoTopic: videoTopic.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to analyze captions.");
      }

      if (typeof data.inferredTopic === "string" && data.inferredTopic.trim()) {
        setVideoTopic(data.inferredTopic.trim());
      }
      if (
        typeof data.suggestedTitle === "string" &&
        data.suggestedTitle.trim() &&
        !videoTitle.trim()
      ) {
        setVideoTitle(data.suggestedTitle.trim());
      }

      const suggestions = Array.isArray(data.suggestedKeywords)
        ? data.suggestedKeywords
        : [];
      setSuggestedKeywords(suggestions);
      await applyAiKeywordSuggestions(suggestions, transcript);

      setTranscriptNotice(
        `✨ Gemini read all ${transcript.length} captions, understood the topic, and auto-selected ${suggestions.length} word(s) & sentence(s) for animated, image, and video pop-ups (reusing saved images).`
      );
    } catch (err: unknown) {
      setAiError(
        err instanceof Error ? err.message : "Failed to analyze captions."
      );
    } finally {
      setIsAnalyzingCaptions(false);
    }
  };

  const handleUseSampleVideo = () => {
    resetTranscriptState();
    setVideoUrl("test-video.mp4");
    setVideoFileName("test-video.mp4");
    setVideoS3Key(undefined);
    setVideoCloudStatus(null);
    setHasCustomVideo(true);
    setVideoDurationSeconds(68);
    setAspectRatio("16:9");
    extractCaptionsForCurrentVideo("test-video.mp4");
  };

  const toggleCaptionKeyword = (
    keyword: string,
    atSeconds: number,
    captionId?: string,
    preferredKind: "image" | "animated" | "video" | "auto" = "image"
  ) => {
    const normalized = keyword.trim().toLowerCase();
    if (!normalized) return;

    const existing = selectedKeywords.find(
      (k) => k.keyword.toLowerCase() === normalized && Math.abs(k.atSeconds - atSeconds) < 3
    );
    if (existing) {
      setSelectedKeywords((prev) => prev.filter((k) => k.id !== existing.id));
    } else {
      setSelectedKeywords((prev) => [
        ...prev,
        {
          id: `kw-${Date.now()}-${prev.length}`,
          keyword: keyword.trim(),
          captionId,
          atSeconds: Number(atSeconds.toFixed(1)),
          mediaPreference: preferredKind,
        },
      ]);
    }
  };

  const handleAnalyzeHooks = async () => {
    setIsAnalyzingHooks(true);
    setAiError(null);
    try {
      const topicPayload =
        videoTopic.trim() ||
        transcript
          .slice(0, 10)
          .map((t) => t.text)
          .join(" ");
      if (!topicPayload) {
        throw new Error("Add captions or a short topic description first.");
      }

      const res = await fetch("/api/ai-hooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          speakerName: speakerName.trim() || undefined,
          speakerRole: speakerRole.trim() || undefined,
          videoTopic: topicPayload,
          videoDurationSeconds,
          transcript,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to analyze hooks.");
      }
      setHookAnalysis(data as HookAnalysisResult);
      if (!openingHookText && data.openingLines?.[0]?.line) {
        setOpeningHookText(data.openingLines[0].line);
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : "Failed to analyze hooks.");
    } finally {
      setIsAnalyzingHooks(false);
    }
  };

  const handlePopupMediaFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: Array<{ asset: MediaPopupAsset; file: File }> = [];

    Array.from(files).forEach((file, idx) => {
      const isImage = file.type.startsWith("image/");
      const isVideo = file.type.startsWith("video/");
      if (!isImage && !isVideo) return;

      const kind: MediaPopupKind = isVideo ? "video" : "image";
      added.push({
        file,
        asset: {
          id: `asset-${Date.now()}-${idx}`,
          kind,
          src: URL.createObjectURL(file),
          fileName: file.name,
          userNote: "",
        },
      });
    });

    if (added.length > 0) {
      const targetProjectId = activeProjectIdRef.current;
      setMediaAssets((prev) => [...prev, ...added.map((entry) => entry.asset)]);

      // Persist each uploaded picture/clip to S3 in background so page reloads keep it
      added.forEach(async ({ file, asset }) => {
        try {
          const uploaded = await uploadFileOrBlobToS3(file, file.name);
          const cleanLabel = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || file.name;
          void syncAssetToMediaLibrary(
            {
              ...asset,
              s3Key: uploaded.fileKey,
              src: uploaded.readUrl || uploaded.publicUrl || "",
            },
            cleanLabel
          );
          if (activeProjectIdRef.current === targetProjectId) {
            setMediaAssets((prev) =>
              prev.map((a) =>
                a.id === asset.id ? { ...a, s3Key: uploaded.fileKey } : a
              )
            );
            setAiPlan((prevPlan) =>
              prevPlan
                ? {
                    ...prevPlan,
                    mediaPopups: prevPlan.mediaPopups.map((p) =>
                      p.assetId === asset.id || p.fileName === asset.fileName
                        ? { ...p, s3Key: uploaded.fileKey }
                        : p
                    ),
                  }
                : prevPlan
            );
          } else {
            setProjects((prevProjects) =>
              prevProjects.map((proj) =>
                proj.id === targetProjectId
                  ? {
                      ...proj,
                      updatedAt: new Date().toISOString(),
                      mediaAssets: proj.mediaAssets.map((a) =>
                        a.id === asset.id ? { ...a, s3Key: uploaded.fileKey } : a
                      ),
                    }
                  : proj
              )
            );
          }
        } catch {
          // ExportModal can still upload the blob if background cloud sync fails
        }
      });
    }
  };

  const handleRemoveMediaAsset = (id: string) => {
    setMediaAssets((prev) => prev.filter((a) => a.id !== id));
    setSelectedKeywords((prev) =>
      prev.map((kw) => (kw.assetId === id ? { ...kw, assetId: undefined } : kw))
    );
  };

  const handleUpdateAssetNote = (id: string, note: string) => {
    setMediaAssets((prev) =>
      prev.map((a) => (a.id === id ? { ...a, userNote: note } : a))
    );
  };

  const generateSingleVisualAsset = async (
    promptText: string,
    userNote?: string,
    sourceKeyword?: string,
    poolAssets?: MediaPopupAsset[]
  ): Promise<MediaPopupAsset | null> => {
    const lookupKey = sourceKeyword || promptText;
    const reusable = findReusableVisualForKeyword(
      lookupKey,
      poolAssets || mediaAssets
    );
    if (reusable) {
      let reusedAsset = reusable.asset;
      if (reusedAsset.s3Key && !reusedAsset.src) {
        try {
          const urls = await refreshS3MediaUrls([reusedAsset.s3Key]);
          if (urls[reusedAsset.s3Key]) {
            reusedAsset = { ...reusedAsset, src: urls[reusedAsset.s3Key] };
          }
        } catch {
          // ExportModal refreshes s3Key on render as fallback
        }
      }
      return reusedAsset;
    }

    const res = await fetch("/api/ai-generate-visual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: promptText,
        sourceKeyword: sourceKeyword || undefined,
        aspectRatio,
        videoTopic: videoTopic.trim() || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Failed to create AI visual.");
    }
    if (data.notice) {
      setAiVisualNotice(data.notice);
    }

    let asset: MediaPopupAsset = {
      ...(data.asset as MediaPopupAsset),
      userNote: userNote || promptText,
      sourceKeyword: sourceKeyword || promptText,
      aiGenerated: true,
    };

    if (
      asset.src.startsWith("data:image/") &&
      !asset.src.startsWith("data:image/svg+xml")
    ) {
      try {
        const uploaded = await uploadFileOrBlobToS3(asset.src, asset.fileName);
        asset = { ...asset, s3Key: uploaded.fileKey };
      } catch {
        // fallback to inline raster until export
      }
    }

    saveAiVisualToCache(asset, sourceKeyword || promptText);
    void syncAssetToMediaLibrary(asset, sourceKeyword || promptText);
    return asset;
  };

  const handleGenerateAiVisual = async () => {
    if (!aiVisualPrompt.trim()) return;
    setIsGeneratingVisual(true);
    setAiError(null);
    setAiVisualNotice(null);

    try {
      const promptText = aiVisualPrompt.trim();
      const created = await generateSingleVisualAsset(promptText, undefined, promptText);
      if (created) {
        setMediaAssets((prev) =>
          prev.some((a) => a.id === created.id) ? prev : [...prev, created]
        );
        setAiVisualPrompt("");
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : "Failed to create AI visual.");
    } finally {
      setIsGeneratingVisual(false);
    }
  };

  const generateVisualsForUnmatchedKeywords = async (
    currentKeywords: KeywordPopupRequest[],
    currentAssets: MediaPopupAsset[],
    maxNewToGenerate = 6
  ): Promise<{
    updatedKeywords: KeywordPopupRequest[];
    updatedAssets: MediaPopupAsset[];
  }> => {
    const nextAssets = [...currentAssets];
    const nextKeywords = [...currentKeywords];
    let newGeneratedCount = 0;

    for (let i = 0; i < nextKeywords.length; i++) {
      const kw = nextKeywords[i];
      if (kw.assetId || kw.mediaPreference === "video") continue;

      // 1. Check saved project assets & cross-project AI visual cache first
      const reusable = findReusableVisualForKeyword(kw.keyword, nextAssets);
      if (reusable) {
        let reusedAsset = reusable.asset;
        if (reusedAsset.s3Key && !reusedAsset.src) {
          try {
            const urls = await refreshS3MediaUrls([reusedAsset.s3Key]);
            if (urls[reusedAsset.s3Key]) {
              reusedAsset = { ...reusedAsset, src: urls[reusedAsset.s3Key] };
            }
          } catch {
            // fallback handled cleanly on render
          }
        }
        if (!nextAssets.some((a) => a.id === reusedAsset.id)) {
          nextAssets.push(reusedAsset);
        }
        nextKeywords[i] = { ...kw, assetId: reusedAsset.id };
        continue;
      }

      if (newGeneratedCount >= maxNewToGenerate) continue;

      // 2. Generate brand new visual once and save alongside subtitles/cache
      try {
        const isAnimated = kw.mediaPreference === "animated";
        const promptText = isAnimated
          ? `Clean, dynamic animated infographic motion-graphic diagram illustrating: "${kw.keyword}"`
          : `Clean, modern visual graphic / illustration for "${kw.keyword}"`;
        const noteText = isAnimated
          ? `Animated motion graphic at ${kw.atSeconds}s for "${kw.keyword}"`
          : `Show at ${kw.atSeconds}s for keyword "${kw.keyword}"`;
        const created = await generateSingleVisualAsset(
          promptText,
          noteText,
          kw.keyword,
          nextAssets
        );
        if (created) {
          if (!nextAssets.some((a) => a.id === created.id)) {
            nextAssets.push(created);
            newGeneratedCount += 1;
          }
          nextKeywords[i] = { ...kw, assetId: created.id };
        }
      } catch {
        // Continue with remaining keywords if one visual generation fails
      }
    }

    return { updatedKeywords: nextKeywords, updatedAssets: nextAssets };
  };

  const handleGenerateSelectedKeywordVisuals = async () => {
    setIsGeneratingKeywordVisuals(true);
    setAiError(null);
    setAiVisualNotice(null);
    try {
      const { updatedKeywords, updatedAssets } =
        await generateVisualsForUnmatchedKeywords(selectedKeywords, mediaAssets, 6);
      setSelectedKeywords(updatedKeywords);
      setMediaAssets(updatedAssets);
    } catch (err: unknown) {
      setAiError(
        err instanceof Error ? err.message : "Failed to generate keyword visuals."
      );
    } finally {
      setIsGeneratingKeywordVisuals(false);
    }
  };

  const handleRunAiEdit = async (revision?: string) => {
    const resolvedTopic =
      videoTopic.trim() ||
      transcript
        .slice(0, 10)
        .map((t) => t.text)
        .join(" ");

    if (!speakerName.trim() || !speakerRole.trim() || !resolvedTopic) {
      setAiError(
        "Please fill in your name, what you do, and what the video is about."
      );
      return;
    }

    saveCreatorProfile(speakerName, speakerRole);
    setAiError(null);
    if (revision) {
      setIsRevising(true);
    } else {
      setIsGenerating(true);
    }

    try {
      let workingAssets = mediaAssets;
      let workingKeywords = selectedKeywords;

      if (!revision && autoGenerateKeywordImages) {
        const unmatchedCount = workingKeywords.filter(
          (kw) => !kw.assetId && kw.mediaPreference !== "video"
        ).length;
        if (unmatchedCount > 0) {
          setProcessingPhase(
            `1/2 Linking saved visuals & preparing graphics for ${unmatchedCount} keyword(s)...`
          );
          const resGen = await generateVisualsForUnmatchedKeywords(
            workingKeywords,
            workingAssets,
            6
          );
          workingKeywords = resGen.updatedKeywords;
          workingAssets = resGen.updatedAssets;
          setSelectedKeywords(workingKeywords);
          setMediaAssets(workingAssets);
        }
      }

      setProcessingPhase(
        revision
          ? "Updating edits with Gemini AI..."
          : "2/2 AI building zooms, hooks, pop-ups & captions..."
      );

      const assetSrcMap: Record<string, string> = {};
      workingAssets.forEach((a) => {
        assetSrcMap[a.id] = a.src;
      });

      const activeTranscript =
        revision && aiPlan?.subtitles && aiPlan.subtitles.length > 0
          ? aiPlan.subtitles
          : transcript;

      const enabledCuts = detectedCuts
        .filter((c) => c.enabled)
        .map((c) => ({
          startSeconds: c.startSeconds,
          endSeconds: c.endSeconds,
          startFrame: c.startFrame,
          endFrame: c.endFrame,
          reason: c.reason,
        }));

      const res = await fetch("/api/ai-edit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          speakerName: speakerName.trim(),
          speakerRole: speakerRole.trim(),
          videoTopic: resolvedTopic,
          videoTitle: videoTitle.trim() || undefined,
          openingHookText: openingHookText.trim() || undefined,
          videoDurationSeconds,
          aspectRatio,
          mediaAssets: workingAssets.map((a) => ({
            id: a.id,
            kind: a.kind,
            fileName: a.fileName,
            userNote: a.userNote,
          })),
          selectedKeywords: workingKeywords,
          additionalPopupNotes: additionalPopupNotes.trim() || undefined,
          assetSrcMap,
          revisionInstruction: revision,
          previousPlan: revision ? aiPlan : undefined,
          transcript: activeTranscript.length > 0 ? activeTranscript : undefined,
          detectedCuts: enabledCuts,
          trimSilenceAndFillers: trimSilenceAndFillers && enabledCuts.length > 0,
          enableAutoZoom,
          enableRetentionHooks,
          subtitleStyle,
          attentionAccent,
          attentionWordsEnabled,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "AI editing failed.");
      }

      const rawPlan = data.plan as AiEditPlan;
      const attachS3Keys = (plan: AiEditPlan): AiEditPlan => ({
        ...plan,
        mediaPopups: (plan.mediaPopups || []).map((popup) => {
          const matchedAsset = workingAssets.find(
            (a) =>
              (popup.assetId && a.id === popup.assetId) ||
              (popup.src && a.src === popup.src) ||
              (popup.fileName && a.fileName === popup.fileName)
          );
          return matchedAsset?.s3Key && !popup.s3Key
            ? { ...popup, s3Key: matchedAsset.s3Key }
            : popup;
        }),
      });

      const finalPlan: AiEditPlan = {
        ...attachS3Keys(rawPlan),
        subtitlesEnabled:
          includeSubtitles && (rawPlan.subtitles?.length || 0) > 0,
        subtitleStyle,
        attentionAccent,
        attentionWordsEnabled,
      };

      setAiPlan(finalPlan);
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
      trimSilenceAndFillers: Boolean(aiPlan.trimSilenceAndFillers),
      aiEditPlan: aiPlan,
      aspectRatio: aiPlan.aspectRatio,
    };
  }, [aiPlan, videoUrl]);

  const triggerExport = () => {
    if (!aiPlan) return;
    const exportProjectId = activeProjectIdRef.current;
    const syncedPlan: AiEditPlan = {
      ...aiPlan,
      mediaPopups: aiPlan.mediaPopups.map((popup) => {
        const matched = mediaAssets.find(
          (a) =>
            (popup.assetId && a.id === popup.assetId) ||
            (popup.fileName && a.fileName === popup.fileName)
        );
        return matched?.s3Key && !popup.s3Key
          ? { ...popup, s3Key: matched.s3Key }
          : popup;
      }),
    };
    const activeLocalFile =
      localVideoFileRef.current?.projectId === exportProjectId
        ? localVideoFileRef.current.file
        : null;
    const activePendingUpload =
      pendingVideoUploadRef.current?.projectId === exportProjectId
        ? pendingVideoUploadRef.current.promise
        : null;

    onRequestExport({
      config: {
        compositionId: "VideoOverlay",
        videoUrl,
        videoFileName,
        videoS3Key,
        speakerName: syncedPlan.lowerThird.name,
        speakerTitle: syncedPlan.lowerThird.role,
        episodeTitle: syncedPlan.episodeTitle,
        durationMinutes: Math.max(
          0.1,
          Number((syncedPlan.videoDurationSeconds / 60).toFixed(2))
        ),
        playbackRate: syncedPlan.playbackRate ?? 1.0,
        trimSilenceAndFillers: Boolean(syncedPlan.trimSilenceAndFillers),
        keywordCues: syncedPlan.keywordCues,
      },
      aiEditPlan: syncedPlan,
      aspectRatio: syncedPlan.aspectRatio,
      localVideoFile: activeLocalFile,
      pendingVideoUpload: activePendingUpload,
      onVideoUploadedS3Key: (uploaded) => {
        if (activeProjectIdRef.current === exportProjectId) {
          setVideoS3Key(uploaded.fileKey);
          setVideoCloudStatus("☁️ Saved in cloud — no need to re-upload");
        } else {
          const nextList = projectsRef.current.map((proj) =>
            proj.id === exportProjectId
              ? {
                  ...proj,
                  videoS3Key: uploaded.fileKey,
                  updatedAt: new Date().toISOString(),
                }
              : proj
          );
          projectsRef.current = nextList;
          setProjects(nextList);
          saveGuidedProjectsToStorage(nextList, activeProjectIdRef.current);
        }
      },
    });
  };

  // ============================================================================
  // STAGE 2: REVIEW & PUBLIC EXPORT VIEW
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
        {renderProjectsAndLibraryBar()}
        {renderLibraryModal()}
        {/* Top Review Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 px-5 py-3.5 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setStage("setup")}
              className="rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer"
            >
              ← Edit Captions / Setup
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white">{projectName || aiPlan.episodeTitle}</h2>
                <span className="text-[10px] font-semibold text-emerald-400">
                  {saveStatus === "saving" ? "Saving..." : "✓ Auto-saved"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Edited by Gemini ({modelUsed}) • {formatClock(aiPlan.videoDurationSeconds)} • {aiPlan.aspectRatio}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Live Platform Format Switcher */}
            <div className="flex items-center rounded-xl border border-slate-700 bg-slate-950/80 p-1 text-[11px]">
              {(
                [
                  { id: "16:9", label: "16:9 YT" },
                  { id: "9:16", label: "9:16 TikTok" },
                  { id: "1:1", label: "1:1 IG" },
                ] as const
              ).map((fmt) => {
                const active = (aiPlan.aspectRatio || aspectRatio) === fmt.id;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => {
                      setAspectRatio(fmt.id);
                      setAiPlan({ ...aiPlan, aspectRatio: fmt.id });
                    }}
                    className={`rounded-lg px-2.5 py-1 font-bold transition-colors cursor-pointer ${
                      active
                        ? "bg-blue-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {fmt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={triggerExport}
              className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-blue-600/30 hover:from-blue-500 hover:to-indigo-500 transition-all cursor-pointer"
            >
              🚀 Export Final Video (MP4)
            </button>
          </div>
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
          {/* Center-Left: Sticky Live Edited Video Player */}
          <div className="lg:col-span-7 lg:sticky lg:top-20 lg:self-start rounded-2xl border border-white/10 bg-[#141519] p-4 sm:p-5 flex flex-col items-center gap-3">
            {!videoUrl && (
              <div className="w-full rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  ⚠️ Main video source is not loaded (preview cleared before cloud save). Re-select your video in Step 1 to see &amp; hear it underneath your edits.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStep(1);
                    setStage("setup");
                  }}
                  className="rounded-lg bg-amber-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-amber-500 cursor-pointer shrink-0"
                >
                  Go to Step 1
                </button>
              </div>
            )}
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

            <p className="text-xs text-slate-400 text-center">
              Press play to review your AI-edited video. Toggle or click any timestamp on the right to jump straight to it.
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
                Edits, Zooms, Hooks &amp; Pop-Ups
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

                {/* Smart Auto-Zoom Cues */}
                {(aiPlan.zoomCues?.length || 0) > 0 && (
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={(aiPlan.zoomCues?.length || 0) > 0}
                        onChange={() =>
                          setAiPlan({
                            ...aiPlan,
                            zoomCues: [],
                          })
                        }
                        className="accent-blue-500"
                      />
                      <div>
                        <p className="font-semibold text-white">
                          🔍 Smart Auto-Zoom ({aiPlan.zoomCues?.length} camera punch-ins)
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Smooth emphasis zooms synced to speech
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Retention Hooks */}
                {(aiPlan.retentionHooks || []).map((hook) => (
                  <div
                    key={hook.id}
                    onClick={() => handleSeekSeconds(hook.atSeconds)}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-amber-500/40 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-amber-200 truncate">
                        🪝 {hook.kind === "opening-hook" ? "Opening Hook" : "Re-Hook"}: {hook.headline}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        At {formatClock(hook.atSeconds)} ({hook.durationSeconds}s)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAiPlan({
                          ...aiPlan,
                          retentionHooks: (aiPlan.retentionHooks || []).filter(
                            (h) => h.id !== hook.id
                          ),
                        });
                      }}
                      className="text-slate-500 hover:text-rose-400 px-1.5 cursor-pointer"
                      title="Remove hook"
                    >
                      ✕
                    </button>
                  </div>
                ))}

                {/* Filler/Silence Cuts summary */}
                {(aiPlan.cuts?.length || 0) > 0 && (
                  <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={Boolean(aiPlan.trimSilenceAndFillers)}
                        onChange={() =>
                          setAiPlan({
                            ...aiPlan,
                            trimSilenceAndFillers: !aiPlan.trimSilenceAndFillers,
                          })
                        }
                        className="accent-blue-500"
                      />
                      <div>
                        <p className="font-semibold text-white">
                          ✂️ Silence &amp; Filler Cuts ({aiPlan.cuts?.length} removed)
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Alternating 1.06x multi-cam punch-ins
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Uploaded / Generated Picture & Video Popups */}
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
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">
                          {popup.kind === "video" ? "🎥" : "🖼️"} {popup.caption || popup.fileName}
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
                      <span className="text-[10px] text-slate-500">@</span>
                      <input
                        type="number"
                        min={0}
                        max={Math.max(1, aiPlan.videoDurationSeconds - 1)}
                        step={0.5}
                        value={popup.atSeconds}
                        onChange={(e) =>
                          handleUpdatePopupTime(popup.id, Number(e.target.value))
                        }
                        className="w-12 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center text-[11px] text-white"
                      />
                      <span className="text-[10px] text-slate-500">s</span>
                    </div>
                  </div>
                ))}

                {/* Keyword Callouts */}
                {aiPlan.keywordCues.map((cue, idx) => (
                  <div
                    key={`${cue.keyword}-${idx}`}
                    onClick={() => handleSeekSeconds(cue.atSeconds || 0)}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs hover:border-blue-500/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm">{cue.customIcon || "✨"}</span>
                      <div>
                        <p className="font-semibold text-white">
                          Pop-up: {cue.customLabel || cue.keyword}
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
                        <p className="font-semibold text-white">
                          💻 Terminal Clip: {aiPlan.terminal.heading || aiPlan.terminal.title}
                        </p>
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

                {/* Huge Attention Captions & Big Word Popups (Live Editor) */}
                <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-3 text-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-bold text-yellow-200">
                      🔥 Huge Attention Captions
                    </p>
                    <label className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={aiPlan.attentionWordsEnabled !== false}
                        onChange={() => {
                          const next = aiPlan.attentionWordsEnabled === false;
                          setAttentionWordsEnabled(next);
                          setAiPlan({ ...aiPlan, attentionWordsEnabled: next });
                        }}
                        className="accent-yellow-400"
                      />
                      <span>Big Word Pops</span>
                    </label>
                  </div>

                  {/* Caption Style Switcher */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSubtitleStyle("attention");
                        setAiPlan({ ...aiPlan, subtitleStyle: "attention", subtitlesEnabled: true });
                      }}
                      className={`rounded-lg px-2 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                        (aiPlan.subtitleStyle || subtitleStyle) === "attention"
                          ? "bg-yellow-400 text-slate-950"
                          : "border border-slate-700 bg-slate-900/70 text-slate-300 hover:text-white"
                      }`}
                    >
                      🔥 Bold Highlight
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSubtitleStyle("standard");
                        setAiPlan({ ...aiPlan, subtitleStyle: "standard" });
                      }}
                      className={`rounded-lg px-2 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                        (aiPlan.subtitleStyle || subtitleStyle) === "standard"
                          ? "bg-blue-600 text-white"
                          : "border border-slate-700 bg-slate-900/70 text-slate-300 hover:text-white"
                      }`}
                    >
                      💬 Standard Pill
                    </button>
                  </div>

                  {/* Accent Color Swatches */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400">Highlight Color</span>
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: "yellow", hex: "#facc15", label: "Yellow" },
                          { id: "cyan", hex: "#22d3ee", label: "Cyan" },
                          { id: "green", hex: "#4ade80", label: "Green" },
                          { id: "rose", hex: "#fb7185", label: "Rose" },
                        ] as const
                      ).map((swatch) => {
                        const active = (aiPlan.attentionAccent || attentionAccent) === swatch.id;
                        return (
                          <button
                            key={swatch.id}
                            type="button"
                            title={swatch.label}
                            onClick={() => {
                              setAttentionAccent(swatch.id);
                              setAiPlan({ ...aiPlan, attentionAccent: swatch.id });
                            }}
                            style={{ backgroundColor: swatch.hex }}
                            className={`h-4 w-4 rounded-full cursor-pointer transition-transform ${
                              active ? "scale-125 ring-2 ring-white" : "opacity-75 hover:opacity-100"
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Giant Word Popups List & Quick Add */}
                  <div className="space-y-1.5 pt-1 border-t border-yellow-500/20">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-slate-300">
                        💥 Big Word Popups ({aiPlan.attentionWords?.length || 0})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const generated = buildAttentionWordsFromSubtitles(
                            aiPlan.subtitles || transcript,
                            selectedKeywords,
                            aiPlan.videoDurationSeconds || videoDurationSeconds,
                            aiPlan.attentionAccent || attentionAccent
                          );
                          setAttentionWordsEnabled(true);
                          setAiPlan({
                            ...aiPlan,
                            attentionWordsEnabled: true,
                            attentionWords: generated,
                          });
                        }}
                        className="rounded-md border border-yellow-400/40 bg-yellow-400/15 px-2 py-0.5 text-[10px] font-bold text-yellow-200 hover:bg-yellow-400/25 cursor-pointer"
                      >
                        ⚡ Auto-Pick Words
                      </button>
                    </div>

                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={customAttentionWordInput}
                        onChange={(e) => setCustomAttentionWordInput(e.target.value)}
                        placeholder='Add word (e.g. "STOP!" or "99.9%")'
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && customAttentionWordInput.trim()) {
                            e.preventDefault();
                            const text = customAttentionWordInput.trim().toUpperCase().slice(0, 28);
                            const currentFrame = playerRef.current?.getCurrentFrame() ?? 0;
                            const atSec = Math.max(
                              0.5,
                              Math.min(
                                Math.max(0.5, (aiPlan.videoDurationSeconds || videoDurationSeconds) - 1),
                                Number((currentFrame / 30).toFixed(1))
                              )
                            );
                            const newCue: AttentionWordCue = {
                              id: `attn-user-${Date.now()}`,
                              text,
                              atSeconds: atSec,
                              durationSeconds: 1.2,
                              position: "center",
                            };
                            setAttentionWordsEnabled(true);
                            setAiPlan({
                              ...aiPlan,
                              attentionWordsEnabled: true,
                              attentionWords: [...(aiPlan.attentionWords || []), newCue].sort(
                                (a, b) => a.atSeconds - b.atSeconds
                              ),
                            });
                            setCustomAttentionWordInput("");
                          }
                        }}
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1 text-[11px] text-white placeholder:text-slate-500 outline-none focus:border-yellow-400"
                      />
                      <button
                        type="button"
                        disabled={!customAttentionWordInput.trim()}
                        onClick={() => {
                          const text = customAttentionWordInput.trim().toUpperCase().slice(0, 28);
                          if (!text) return;
                          const currentFrame = playerRef.current?.getCurrentFrame() ?? 0;
                          const atSec = Math.max(
                            0.5,
                            Math.min(
                              Math.max(0.5, (aiPlan.videoDurationSeconds || videoDurationSeconds) - 1),
                              Number((currentFrame / 30).toFixed(1))
                            )
                          );
                          const newCue: AttentionWordCue = {
                            id: `attn-user-${Date.now()}`,
                            text,
                            atSeconds: atSec,
                            durationSeconds: 1.2,
                            position: "center",
                          };
                          setAttentionWordsEnabled(true);
                          setAiPlan({
                            ...aiPlan,
                            attentionWordsEnabled: true,
                            attentionWords: [...(aiPlan.attentionWords || []), newCue].sort(
                              (a, b) => a.atSeconds - b.atSeconds
                            ),
                          });
                          setCustomAttentionWordInput("");
                        }}
                        className="rounded-lg bg-yellow-400 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-yellow-300 disabled:opacity-40 cursor-pointer"
                      >
                        + Add
                      </button>
                    </div>

                    {(aiPlan.attentionWords?.length || 0) > 0 && (
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-1">
                        {(aiPlan.attentionWords || []).map((cue) => (
                          <div
                            key={cue.id}
                            className="inline-flex items-center gap-1 rounded-full border border-yellow-400/35 bg-slate-950/80 px-2 py-0.5 text-[10px] font-bold text-yellow-200"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (playerRef.current) {
                                  playerRef.current.seekTo(Math.max(0, Math.round(cue.atSeconds * 30)));
                                }
                              }}
                              className="hover:underline cursor-pointer"
                              title={`Jump to ${formatClock(cue.atSeconds)}`}
                            >
                              {cue.text} <span className="text-slate-400 font-normal">{formatClock(cue.atSeconds)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setAiPlan({
                                  ...aiPlan,
                                  attentionWords: (aiPlan.attentionWords || []).filter(
                                    (w) => w.id !== cue.id
                                  ),
                                })
                              }
                              className="text-slate-400 hover:text-rose-400 cursor-pointer"
                              title="Remove word popup"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Pro Studio Color Grade (live preview + MP4 export) */}
            <div className="rounded-2xl border border-white/10 bg-[#141519] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                    Studio Color Grade
                  </h3>
                  <span className="text-[10px] text-zinc-500">
                    Applies to your video underneath while keeping captions sharp.
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isAutoGrading || !videoUrl}
                    onClick={async () => {
                      if (!videoUrl) return;
                      setIsAutoGrading(true);
                      setAutoGradeNote(null);
                      try {
                        const result = await analyzeVideoColorGrade(videoUrl);
                        commitAiPlan({
                          ...aiPlan,
                          colorGrade: result.colorGrade,
                        });
                        setAutoGradeNote(result.reason);
                      } finally {
                        setIsAutoGrading(false);
                      }
                    }}
                    title="Analyze your video's lighting, contrast, saturation & warmth to automatically pick the best studio look"
                    className="rounded-md bg-white px-2.5 py-1 text-[10px] font-bold text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
                  >
                    {isAutoGrading ? "Analyzing..." : "Auto Grade"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAutoGradeNote(null);
                      commitAiPlan({
                        ...aiPlan,
                        colorGrade: {
                          preset: "natural",
                          contrast: 1,
                          saturation: 1,
                          brightness: 1,
                          vignette: 0,
                          warmth: 0,
                        },
                      });
                    }}
                    className="rounded-md border border-white/10 bg-[#0b0b0d] px-2 py-1 text-[10px] font-semibold text-zinc-300 hover:bg-white/10 cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              </div>

              {autoGradeNote && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-medium text-emerald-200">
                  {autoGradeNote}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "natural", label: "Natural", contrast: 1.0, saturation: 1.0, brightness: 1.0, vignette: 0, warmth: 0 },
                    { id: "studio-crisp", label: "Studio Crisp", contrast: 1.14, saturation: 1.12, brightness: 1.03, vignette: 0.22, warmth: 0 },
                    { id: "cinema-film", label: "Cinema Film", contrast: 1.2, saturation: 1.08, brightness: 0.97, vignette: 0.36, warmth: 0.06 },
                    { id: "teal-orange", label: "Teal & Orange", contrast: 1.18, saturation: 1.16, brightness: 0.98, vignette: 0.34, warmth: 0.04 },
                    { id: "moody-matte", label: "Moody Matte", contrast: 1.06, saturation: 0.82, brightness: 0.94, vignette: 0.44, warmth: 0.05 },
                    { id: "warm-glow", label: "Warm Glow", contrast: 1.1, saturation: 1.18, brightness: 1.04, vignette: 0.2, warmth: 0.14 },
                  ] as const
                ).map((p) => {
                  const active = (aiPlan.colorGrade?.preset || "natural") === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        commitAiPlan({
                          ...aiPlan,
                          colorGrade: {
                            preset: p.id,
                            contrast: p.contrast,
                            saturation: p.saturation,
                            brightness: p.brightness,
                            vignette: p.vignette,
                            warmth: p.warmth,
                          },
                        })
                      }
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? "border-white bg-white text-zinc-950"
                          : "border-white/10 bg-[#0b0b0d] text-zinc-300 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1 text-[10px] text-zinc-400">
                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Contrast</span>
                    <span className="font-mono text-zinc-200">{Math.round((aiPlan.colorGrade?.contrast ?? 1) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.45}
                    step={0.01}
                    value={aiPlan.colorGrade?.contrast ?? 1}
                    onChange={(e) =>
                      setAiPlan({
                        ...aiPlan,
                        colorGrade: { ...aiPlan.colorGrade, contrast: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-white cursor-pointer"
                  />
                </label>

                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Saturation</span>
                    <span className="font-mono text-zinc-200">{Math.round((aiPlan.colorGrade?.saturation ?? 1) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1.6}
                    step={0.01}
                    value={aiPlan.colorGrade?.saturation ?? 1}
                    onChange={(e) =>
                      setAiPlan({
                        ...aiPlan,
                        colorGrade: { ...aiPlan.colorGrade, saturation: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-white cursor-pointer"
                  />
                </label>

                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Brightness</span>
                    <span className="font-mono text-zinc-200">{Math.round((aiPlan.colorGrade?.brightness ?? 1) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.25}
                    step={0.01}
                    value={aiPlan.colorGrade?.brightness ?? 1}
                    onChange={(e) =>
                      setAiPlan({
                        ...aiPlan,
                        colorGrade: { ...aiPlan.colorGrade, brightness: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-white cursor-pointer"
                  />
                </label>

                <label className="space-y-1">
                  <div className="flex justify-between">
                    <span>Lens Vignette</span>
                    <span className="font-mono text-zinc-200">{Math.round((aiPlan.colorGrade?.vignette ?? 0) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.7}
                    step={0.02}
                    value={aiPlan.colorGrade?.vignette ?? 0}
                    onChange={(e) =>
                      setAiPlan({
                        ...aiPlan,
                        colorGrade: { ...aiPlan.colorGrade, vignette: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-white cursor-pointer"
                  />
                </label>
              </div>
            </div>

            {/* Smart AI Background Removal / Replacement (GitHub Actions export) */}
            <div className="rounded-2xl border border-white/10 bg-[#141519] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                    Smart Background
                  </h3>
                  <span className="text-[10px] text-zinc-500">
                    AI cutout &amp; studio replacement runs free on cloud export (MediaPipe).
                  </span>
                </div>
                {aiPlan.backgroundRemoval?.enabled && (
                  <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    Active on export
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "off", label: "Original" },
                    { id: "blur", label: "Studio Blur" },
                    { id: "dark-studio", label: "Dark Studio" },
                    { id: "editorial-grid", label: "Editorial Grid" },
                    { id: "green-screen", label: "Green Screen" },
                  ] as const
                ).map((opt) => {
                  const active =
                    opt.id === "off"
                      ? !aiPlan.backgroundRemoval?.enabled
                      : Boolean(
                          aiPlan.backgroundRemoval?.enabled &&
                            aiPlan.backgroundRemoval.mode === opt.id
                        );
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        commitAiPlan({
                          ...aiPlan,
                          backgroundRemoval:
                            opt.id === "off"
                              ? { enabled: false, mode: "blur" }
                              : { enabled: true, mode: opt.id },
                        })
                      }
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                        active
                          ? "border-white bg-white text-zinc-950"
                          : "border-white/10 bg-[#0b0b0d] text-zinc-300 hover:border-white/25 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Spoken Subtitles (Seek, Sync Offset & Inline Timing Edit) */}
            {aiPlan.subtitles && aiPlan.subtitles.length > 0 && (
              <div className="rounded-2xl border border-white/10 bg-[#141519] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsSubtitlesCollapsed((v) => !v)}
                      className="flex items-center gap-1.5 text-left cursor-pointer group"
                      title={isSubtitlesCollapsed ? "Show subtitle editor" : "Hide subtitle editor"}
                    >
                      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300 group-hover:text-white">
                        Final Subtitles ({aiPlan.subtitles.length})
                      </h3>
                      <span className="rounded-md border border-white/10 bg-[#0b0b0d] px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300 group-hover:bg-white/10">
                        {isSubtitlesCollapsed ? "Show ▾" : "Hide ▴"}
                      </span>
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        commitAiPlan({
                          ...aiPlan,
                          subtitlesEnabled: aiPlan.subtitlesEnabled === false ? true : false,
                        })
                      }
                      title="Hide our captions if you already added subtitles in another app"
                      className={`rounded-md border px-2 py-1 text-[10px] font-bold cursor-pointer transition-colors ${
                        aiPlan.subtitlesEnabled !== false
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                          : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-white"
                      }`}
                    >
                      Captions: {aiPlan.subtitlesEnabled !== false ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        commitAiPlan({
                          ...aiPlan,
                          enableMusic: aiPlan.enableMusic === false ? true : false,
                        })
                      }
                      title="Toggle looping royalty-free ambient background music underneath your video"
                      className={`rounded-md border px-2 py-1 text-[10px] font-bold cursor-pointer transition-colors ${
                        aiPlan.enableMusic !== false
                          ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-200"
                          : "border-white/10 bg-[#0b0b0d] text-zinc-400 hover:text-white"
                      }`}
                    >
                      Music: {aiPlan.enableMusic !== false ? "ON" : "OFF"}
                    </button>
                    <div className="flex items-center rounded-md border border-white/10 bg-[#0b0b0d] p-0.5 mr-1">
                      <button
                        type="button"
                        disabled={planHistoryPast.length === 0}
                        onClick={handleUndoPlan}
                        title="Undo subtitle edit (Ctrl+Z)"
                        className="rounded px-2 py-0.5 text-[10px] font-bold text-white hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                      >
                        ↩ Undo
                      </button>
                      <button
                        type="button"
                        disabled={planHistoryFuture.length === 0}
                        onClick={handleRedoPlan}
                        title="Redo subtitle edit (Ctrl+Shift+Z)"
                        className="rounded px-2 py-0.5 text-[10px] font-bold text-white hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                      >
                        ↪ Redo
                      </button>
                    </div>
                    {[-0.5, -0.2, 0.2, 0.5].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => {
                          const nextSubs = (aiPlan.subtitles || []).map((s) => {
                            const start = Math.max(0, Number((s.startSeconds + delta).toFixed(2)));
                            const end = Math.max(start + 0.4, Number((s.endSeconds + delta).toFixed(2)));
                            return { ...s, startSeconds: start, endSeconds: end };
                          });
                          commitAiPlan({ ...aiPlan, subtitles: nextSubs });
                        }}
                        title={`Shift all subtitles by ${delta > 0 ? `+${delta}` : delta}s`}
                        className="rounded-md border border-white/10 bg-[#0b0b0d] px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/10 cursor-pointer"
                      >
                        {delta > 0 ? `+${delta}s` : `${delta}s`}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const subs = aiPlan.subtitles || [];
                        const nextSubs = subs.map((s, idx) => {
                          const dur = Math.max(0.5, s.endSeconds - s.startSeconds);
                          const nextStart = subs[idx + 1]?.startSeconds;
                          const stretchedEnd = s.startSeconds + dur * 1.15;
                          const clampedEnd =
                            typeof nextStart === "number"
                              ? Math.min(stretchedEnd, Math.max(s.endSeconds, nextStart - 0.05))
                              : stretchedEnd;
                          return {
                            ...s,
                            endSeconds: Number(Math.max(s.startSeconds + 0.5, clampedEnd).toFixed(2)),
                          };
                        });
                        commitAiPlan({ ...aiPlan, subtitles: nextSubs });
                      }}
                      title="Keep every subtitle on screen 15% longer without overlapping"
                      className="rounded-md border border-white/10 bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20 cursor-pointer"
                    >
                      Slower +15%
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const subs = aiPlan.subtitles || [];
                        if (subs.length === 0) return;
                        const firstStart = Math.max(0, subs[0].startSeconds);
                        const totalSpan = Math.max(
                          subs.length * 0.6,
                          (aiPlan.videoDurationSeconds || videoDurationSeconds || 30) - firstStart
                        );
                        const weights = subs.map((s) =>
                          Math.max(1, s.text.trim().split(/\s+/).filter(Boolean).length)
                        );
                        const totalWeight = weights.reduce((a, b) => a + b, 0);
                        let cursor = firstStart;
                        const nextSubs = subs.map((s, idx) => {
                          const share = (weights[idx] / Math.max(1, totalWeight)) * totalSpan;
                          const start = Number(cursor.toFixed(2));
                          cursor += share;
                          const end = Number(
                            Math.max(start + 0.4, idx === subs.length - 1 ? firstStart + totalSpan : cursor).toFixed(2)
                          );
                          return { ...s, startSeconds: start, endSeconds: end };
                        });
                        commitAiPlan({ ...aiPlan, subtitles: nextSubs });
                      }}
                      title="Space all subtitle lines proportionally across the full video duration by word count (Undo-safe)"
                      className="rounded-md border border-white/10 bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20 cursor-pointer"
                    >
                      Auto-Fit All
                    </button>
                    <button
                      type="button"
                      disabled={isSmartSyncing}
                      onClick={async () => {
                        const subs = aiPlan.subtitles || [];
                        if (subs.length === 0) return;
                        setIsSmartSyncing(true);
                        setSmartSyncStatus(null);
                        try {
                          const speechRanges = videoUrl
                            ? await detectSpeechRangesFromMediaUrl(videoUrl)
                            : [];
                          const aligned = smartSyncSubtitles(subs, {
                            videoDurationSeconds:
                              aiPlan.videoDurationSeconds || videoDurationSeconds || 30,
                            speechRanges,
                          });
                          commitAiPlan({ ...aiPlan, subtitles: aligned });
                          const modeLabel =
                            speechRanges.length > 0
                              ? `audio waveform (${speechRanges.length} speech bursts)`
                              : "syllable timing";
                          setSmartSyncStatus(
                            `✓ Synced ${aligned.length} lines using ${modeLabel}. Press Play to check or Undo to revert.`
                          );
                        } catch {
                          setSmartSyncStatus("Sync could not complete — try Auto-Fit All or adjust Start/End manually.");
                        } finally {
                          setIsSmartSyncing(false);
                        }
                      }}
                      title="Analyze audio speech pauses + syllable length to auto-sync subtitles cleanly (Undo-safe)"
                      className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
                    >
                      {isSmartSyncing ? "Syncing..." : "Smart Sync"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const subs = aiPlan.subtitles || [];
                        if (subs.length === 0) return;
                        const { subtitles: cleaned, removedCount } = stripFillerWords(subs);
                        if (removedCount > 0) {
                          commitAiPlan({ ...aiPlan, subtitles: cleaned });
                          setSmartSyncStatus(`✓ Removed ${removedCount} filler word${removedCount === 1 ? "" : "s"} (Undo to revert).`);
                        } else {
                          setSmartSyncStatus("No filler words (um, uh, er, you know) found.");
                        }
                      }}
                      title="Remove spoken filler words like um, uh, er, you know from captions (video-use cleanup, Undo-safe)"
                      className="rounded-md border border-white/10 bg-white/10 px-2 py-1 text-[10px] font-semibold text-white hover:bg-white/20 cursor-pointer"
                    >
                      Clean Fillers
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const subs = aiPlan.subtitles || [];
                        const last = subs[subs.length - 1];
                        const start = last ? Number((last.endSeconds + 0.1).toFixed(2)) : 0;
                        const newLine: SubtitleSegment = {
                          id: `sub-user-${Date.now()}`,
                          startSeconds: start,
                          endSeconds: Number((start + 2.5).toFixed(2)),
                          text: "New subtitle line",
                        };
                        commitAiPlan({ ...aiPlan, subtitles: [...subs, newLine] });
                      }}
                      className="rounded-md border border-white/10 bg-white px-2 py-1 text-[10px] font-bold text-zinc-950 hover:bg-zinc-200 cursor-pointer"
                    >
                      + Add Line
                    </button>
                  </div>
                </div>
                {!isSubtitlesCollapsed && (
                  <>
                {smartSyncStatus && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-medium text-emerald-200">
                    {smartSyncStatus}
                  </div>
                )}
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {aiPlan.subtitles.map((seg, segIdx) => {
                    const splitSubtitleAt = (cursorPos?: number | null) => {
                      const raw = seg.text.trim();
                      if (!raw) return;
                      let left = "";
                      let right = "";
                      if (
                        typeof cursorPos === "number" &&
                        cursorPos > 0 &&
                        cursorPos < seg.text.length
                      ) {
                        left = seg.text.slice(0, cursorPos).trim();
                        right = seg.text.slice(cursorPos).trim();
                      }
                      if (!left || !right) {
                        const words = raw.split(/\s+/);
                        if (words.length < 2) return;
                        const mid = Math.ceil(words.length / 2);
                        left = words.slice(0, mid).join(" ");
                        right = words.slice(mid).join(" ");
                      }
                      const totalDur = Math.max(0.8, seg.endSeconds - seg.startSeconds);
                      const ratio = Math.min(
                        0.85,
                        Math.max(0.15, left.length / Math.max(1, left.length + right.length))
                      );
                      const midTime = Number((seg.startSeconds + totalDur * ratio).toFixed(2));
                      const firstPart: SubtitleSegment = {
                        ...seg,
                        text: left,
                        endSeconds: midTime,
                      };
                      const secondPart: SubtitleSegment = {
                        id: `${seg.id}-split-${Date.now()}`,
                        text: right,
                        startSeconds: midTime,
                        endSeconds: Number(Math.max(midTime + 0.4, seg.endSeconds).toFixed(2)),
                      };
                      const nextSubs = [...(aiPlan.subtitles || [])];
                      nextSubs.splice(segIdx, 1, firstPart, secondPart);
                      commitAiPlan({ ...aiPlan, subtitles: nextSubs });
                    };

                    const getNowSeconds = () => {
                      const f = playerRef.current?.getCurrentFrame();
                      if (typeof f === "number" && Number.isFinite(f)) {
                        return Number((f / 30).toFixed(1));
                      }
                      return seg.startSeconds;
                    };

                    return (
                      <div
                        key={seg.id}
                        className="rounded-xl border border-white/10 bg-[#0b0b0d] p-2.5 space-y-2"
                      >
                        {/* Row 1: Seek chip + Editable sentence (Enter splits at cursor!) */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSeekSeconds(seg.startSeconds)}
                            className="shrink-0 rounded-md bg-white/10 px-1.5 py-1 text-[10px] font-mono font-semibold text-zinc-200 hover:bg-white/20 cursor-pointer"
                            title={`Jump preview to ${formatClock(seg.startSeconds)}`}
                          >
                            {formatClock(seg.startSeconds)}
                          </button>
                          <input
                            type="text"
                            value={seg.text}
                            onChange={(e) => {
                              const nextText = e.target.value;
                              commitAiPlan({
                                ...aiPlan,
                                subtitles: (aiPlan.subtitles || []).map((s) =>
                                  s.id === seg.id ? { ...s, text: nextText } : s
                                ),
                              });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                splitSubtitleAt(e.currentTarget.selectionStart);
                              }
                            }}
                            placeholder="Type subtitle text... (press Enter to split)"
                            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-xs text-zinc-100 focus:border-white/15 focus:bg-[#141519] focus:outline-none"
                          />
                        </div>

                        {/* Row 2: Clearly labeled Start / End + Now snap + Split + Delete */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <label className="flex items-center gap-1 text-zinc-400">
                              <span>Start</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0}
                                value={Number(seg.startSeconds.toFixed(1))}
                                onChange={(e) => {
                                  const val = Math.max(0, Number(e.target.value) || 0);
                                  commitAiPlan({
                                    ...aiPlan,
                                    subtitles: (aiPlan.subtitles || []).map((s) =>
                                      s.id === seg.id
                                        ? {
                                            ...s,
                                            startSeconds: val,
                                            endSeconds: Math.max(val + 0.3, s.endSeconds),
                                          }
                                        : s
                                    ),
                                  });
                                }}
                                className="w-14 rounded-md border border-white/10 bg-[#141519] px-1.5 py-0.5 text-center font-mono text-[11px] text-white focus:border-white/35 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nowSec = getNowSeconds();
                                  commitAiPlan({
                                    ...aiPlan,
                                    subtitles: (aiPlan.subtitles || []).map((s) =>
                                      s.id === seg.id
                                        ? {
                                            ...s,
                                            startSeconds: nowSec,
                                            endSeconds: Math.max(nowSec + 0.3, s.endSeconds),
                                          }
                                        : s
                                    ),
                                  });
                                }}
                                title="Set Start time to current video position"
                                className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-300 hover:bg-white/20 cursor-pointer"
                              >
                                Now
                              </button>
                            </label>

                            <span className="text-zinc-600">→</span>

                            <label className="flex items-center gap-1 text-zinc-400">
                              <span>End</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0.3}
                                value={Number(seg.endSeconds.toFixed(1))}
                                onChange={(e) => {
                                  const val = Math.max(
                                    seg.startSeconds + 0.3,
                                    Number(e.target.value) || seg.startSeconds + 0.5
                                  );
                                  commitAiPlan({
                                    ...aiPlan,
                                    subtitles: (aiPlan.subtitles || []).map((s) =>
                                      s.id === seg.id ? { ...s, endSeconds: val } : s
                                    ),
                                  });
                                }}
                                className="w-14 rounded-md border border-white/10 bg-[#141519] px-1.5 py-0.5 text-center font-mono text-[11px] text-white focus:border-white/35 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nowSec = Math.max(seg.startSeconds + 0.3, getNowSeconds());
                                  commitAiPlan({
                                    ...aiPlan,
                                    subtitles: (aiPlan.subtitles || []).map((s) =>
                                      s.id === seg.id ? { ...s, endSeconds: nowSec } : s
                                    ),
                                  });
                                }}
                                title="Set End time to current video position"
                                className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold text-zinc-300 hover:bg-white/20 cursor-pointer"
                              >
                                Now
                              </button>
                            </label>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => splitSubtitleAt(null)}
                              title="Cut this sentence into two lines (or press Enter inside the text)"
                              className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:bg-white/15 cursor-pointer"
                            >
                              Split ↵
                            </button>
                            {(aiPlan.subtitles || []).length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  commitAiPlan({
                                    ...aiPlan,
                                    subtitles: (aiPlan.subtitles || []).filter((s) => s.id !== seg.id),
                                  });
                                }}
                                title="Delete subtitle line"
                                className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                  </>
                )}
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
                  placeholder="e.g. Zoom closer at 15s, or move the re-hook earlier"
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
  // STAGE 1: CAPTION-FIRST 4-STEP GUIDED AI STUDIO
  // ============================================================================
  const canProceedStep1 = hasCustomVideo || Boolean(videoUrl);
  const canProceedStep3 = Boolean(
    speakerName.trim() &&
      speakerRole.trim() &&
      (videoTopic.trim() || transcript.length > 0)
  );
  const unmatchedImageKeywords = selectedKeywords.filter(
    (k) => !k.assetId && k.mediaPreference !== "video"
  );

  return (
    <div className="mx-auto w-full max-w-4xl py-4 space-y-6">
      {renderProjectsAndLibraryBar()}
      {renderLibraryModal()}

      {/* Compact Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">
          Upload &amp; Edit
        </h1>
        <div className="flex items-center rounded-lg border border-white/10 bg-[#141519] p-0.5 text-[11px]">
          {(["9:16", "16:9", "1:1"] as AspectRatio[]).map((ratio) => (
            <button
              key={ratio}
              type="button"
              onClick={() => setAspectRatio(ratio)}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors cursor-pointer ${
                aspectRatio === ratio
                  ? "bg-white text-zinc-950"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              {ratio}
            </button>
          ))}
        </div>
      </div>

      {/* Minimal Pill Stepper */}
      <div className="grid grid-cols-4 gap-1.5">
        {[
          { num: 1, label: "Video" },
          { num: 2, label: "Captions" },
          { num: 3, label: "Hooks" },
          { num: 4, label: "Style" },
        ].map((item) => {
          const active = step === item.num;
          const done = step > item.num;
          return (
            <button
              key={item.num}
              type="button"
              onClick={() => setStep(item.num as SetupStep)}
              className={`rounded-full border px-2 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer truncate ${
                active
                  ? "border-white bg-white text-zinc-950"
                  : done
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : "border-white/10 bg-[#141519] text-zinc-400 hover:text-white"
              }`}
            >
              {done ? `✓ ${item.label}` : `${item.num}. ${item.label}`}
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
      <div className="rounded-2xl border border-white/10 bg-[#141519] p-4 sm:p-6 space-y-5">
        {step === 1 && (
          <div className="space-y-4">
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Project name (e.g. AWS Tutorial)"
              className="w-full rounded-xl border border-white/10 bg-[#0b0b0d] px-3.5 py-2.5 text-sm font-medium text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
            />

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
                !videoUrl && !videoS3Key ? (
                  <div className="space-y-1.5">
                    <p className="text-sm font-bold text-amber-400">⚠️ {videoFileName}</p>
                    <p className="text-xs text-amber-200/90">
                      Browser preview cleared before cloud save finished — click here to re-select this video once (your captions &amp; AI images are kept).
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <p className="text-sm font-bold text-emerald-400">✓ {videoFileName}</p>
                    <p className="text-xs text-slate-400">
                      Duration: {formatClock(videoDurationSeconds)} • Output: {aspectRatio} ({aspectRatio === "9:16" ? "1080×1920" : aspectRatio === "1:1" ? "1080×1080" : "1920×1080"})
                    </p>
                    <div
                      className="flex flex-wrap items-center justify-center gap-1.5 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(
                        [
                          { id: "16:9", label: "📺 16:9 YouTube" },
                          { id: "9:16", label: "📱 9:16 TikTok / Reels" },
                          { id: "1:1", label: "⬛ 1:1 Instagram" },
                        ] as const
                      ).map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setAspectRatio(fmt.id)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                            aspectRatio === fmt.id
                              ? "bg-blue-600 text-white"
                              : "border border-slate-700 bg-slate-900/80 text-slate-300 hover:text-white"
                          }`}
                        >
                          {fmt.label}
                        </button>
                      ))}
                    </div>
                    {(videoCloudStatus || videoS3Key) && (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-0.5 text-[11px] font-semibold text-emerald-300">
                          {videoCloudStatus || "☁️ Saved in cloud — no need to re-upload"}
                        </p>
                        {videoCloudStatus?.startsWith("⚠️") && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void retryVideoCloudUpload();
                            }}
                            className="rounded-full bg-blue-600 px-3 py-0.5 text-[11px] font-bold text-white hover:bg-blue-500 cursor-pointer"
                          >
                            ↻ Retry Cloud Save
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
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
                disabled={isTranscribing}
                onClick={handleUseSampleVideo}
                className="text-xs font-medium text-blue-400 hover:text-blue-300 underline underline-offset-4 cursor-pointer disabled:opacity-40"
              >
                Or try sample video
              </button>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  disabled={!canProceedStep1 || isTranscribing}
                  onClick={() => {
                    setIncludeSubtitles(false);
                    setStep(3);
                  }}
                  title="Already added subtitles in another app? Skip caption extraction and go straight to Hooks & Edits."
                  className="flex-1 sm:flex-initial rounded-lg border border-white/10 bg-[#0b0b0d] px-4 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                >
                  Skip Captions
                </button>
                <button
                  type="button"
                  disabled={!canProceedStep1 || isTranscribing}
                  onClick={() => extractCaptionsForCurrentVideo()}
                  className="flex flex-1 sm:flex-initial items-center justify-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-bold text-zinc-950 hover:bg-zinc-200 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isTranscribing ? (
                    <>
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-zinc-950 border-t-transparent" />
                      <span>{transcribeProgress || "Extracting captions..."}</span>
                    </>
                  ) : (
                    <span>Next: Auto Captions →</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">
                  2. Edit Captions &amp; Pick Keywords for Pop-Ups
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  AI reads your captions to pick key words and sentences automatically. Edit any line, or click <strong className="text-blue-300">words / + Sentence</strong> below to turn them into animated graphics, images, or video pop-ups.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isAnalyzingCaptions || isTranscribing || transcript.length === 0}
                  onClick={handleAnalyzeCaptionsForKeywords}
                  className="rounded-lg border border-indigo-500/40 bg-indigo-600/20 px-3 py-1.5 text-[11px] font-bold text-indigo-200 hover:bg-indigo-600/35 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isAnalyzingCaptions
                    ? "Reading All Captions..."
                    : "✨ AI Auto-Pick Words & Sentences"}
                </button>
                <button
                  type="button"
                  disabled={isTranscribing}
                  onClick={() => {
                    setTranscriptVideoUrl(null);
                    extractCaptionsForCurrentVideo();
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  {isTranscribing
                    ? transcribeProgress || "Extracting All Subtitles..."
                    : "↻ Re-extract Audio"}
                </button>
              </div>
            </div>

            {transcriptNotice && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
                ℹ️ {transcriptNotice}
              </div>
            )}

            {/* Caption Style Picker (Huge Attention Captions vs Standard) */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/5 px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-yellow-200">🔥 Caption Style:</span>
                <button
                  type="button"
                  onClick={() => setSubtitleStyle("attention")}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                    subtitleStyle === "attention"
                      ? "bg-yellow-400 text-slate-950"
                      : "border border-slate-700 bg-slate-900/70 text-slate-300 hover:text-white"
                  }`}
                >
                  🔥 Huge Attention Highlight
                </button>
                <button
                  type="button"
                  onClick={() => setSubtitleStyle("standard")}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                    subtitleStyle === "standard"
                      ? "bg-blue-600 text-white"
                      : "border border-slate-700 bg-slate-900/70 text-slate-300 hover:text-white"
                  }`}
                >
                  💬 Standard Pill
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attentionWordsEnabled}
                    onChange={(e) => setAttentionWordsEnabled(e.target.checked)}
                    className="accent-yellow-400"
                  />
                  <span>💥 Big Word Pops</span>
                </label>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: "yellow", hex: "#facc15", label: "Yellow" },
                      { id: "cyan", hex: "#22d3ee", label: "Cyan" },
                      { id: "green", hex: "#4ade80", label: "Green" },
                      { id: "rose", hex: "#fb7185", label: "Rose" },
                    ] as const
                  ).map((swatch) => (
                    <button
                      key={swatch.id}
                      type="button"
                      title={`Highlight color: ${swatch.label}`}
                      onClick={() => setAttentionAccent(swatch.id)}
                      style={{ backgroundColor: swatch.hex }}
                      className={`h-4 w-4 rounded-full cursor-pointer transition-transform ${
                        attentionAccent === swatch.id
                          ? "scale-125 ring-2 ring-white"
                          : "opacity-75 hover:opacity-100"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {videoTopic.trim() && (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 px-3.5 py-2.5 text-xs text-emerald-200">
                <span className="font-bold">🧠 AI Video Understanding:</span>{" "}
                {videoTopic}
              </div>
            )}

            {/* AI Suggested / Auto-Selected Visual Keywords & Sentences */}
            {suggestedKeywords.length > 0 && (
              <div className="rounded-2xl border border-indigo-500/25 bg-indigo-950/20 p-3.5 space-y-2">
                <p className="text-[11px] font-bold text-indigo-200">
                  ✨ AI Auto-Selected Words &amp; Sentences for Visual Pop-Ups (click to toggle):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {suggestedKeywords.map((sk, idx) => {
                    const isPicked = selectedKeywords.some(
                      (k) => k.keyword.toLowerCase() === sk.keyword.toLowerCase()
                    );
                    const modeIcon =
                      sk.mediaPreference === "animated"
                        ? "✨"
                        : sk.mediaPreference === "video"
                        ? "🎬"
                        : "🖼️";
                    return (
                      <button
                        key={`${sk.keyword}-${idx}`}
                        type="button"
                        title={sk.reason || "Click to toggle this pop-up"}
                        onClick={() =>
                          toggleCaptionKeyword(
                            sk.keyword,
                            sk.atSeconds,
                            undefined,
                            sk.mediaPreference
                          )
                        }
                        className={`rounded-full px-3 py-1 text-[11px] font-semibold border transition-all cursor-pointer max-w-full truncate ${
                          isPicked
                            ? "border-blue-400 bg-blue-600 text-white"
                            : "border-indigo-500/30 bg-slate-900/80 text-indigo-200 hover:border-blue-400"
                        }`}
                      >
                        {isPicked ? "✓ " : "+ "}
                        {modeIcon} {sk.keyword} ({formatClock(sk.atSeconds)})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* All Subtitles Header + Expand Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">
                📝 All Subtitles ({transcript.length} line{transcript.length === 1 ? "" : "s"}
                {transcript.length > 0
                  ? ` • 0:00 – ${formatClock(transcript[transcript.length - 1]?.endSeconds || 0)}`
                  : ""}
                )
              </span>
              {transcript.length > 4 && (
                <button
                  type="button"
                  onClick={() => setExpandAllSubtitles((prev) => !prev)}
                  className="rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  {expandAllSubtitles ? "↕ Compact Scroll Box" : "↕ Show All Subtitles"}
                </button>
              )}
            </div>

            {/* Editable Captions + Clickable Word & Sentence Picker */}
            <div
              className={`space-y-2.5 pr-1 ${
                expandAllSubtitles ? "" : "max-h-[420px] overflow-y-auto"
              }`}
            >
              {transcript.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-5 text-center space-y-2">
                  <p className="text-xs text-slate-400">
                    No captions extracted yet for this video.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setTranscript([
                        {
                          id: `sub-${Date.now()}`,
                          startSeconds: 1,
                          endSeconds: Math.min(4, videoDurationSeconds),
                          text: "Intro talking point",
                        },
                      ])
                    }
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-blue-300 hover:bg-slate-700 cursor-pointer"
                  >
                    + Add Caption Line Manually
                  </button>
                </div>
              ) : (
                transcript.map((seg) => {
                  const words = extractWordsFromCaption(seg.text);
                  const sentencePicked = selectedKeywords.some(
                    (k) =>
                      k.keyword.trim().toLowerCase() === seg.text.trim().toLowerCase() &&
                      Math.abs(k.atSeconds - seg.startSeconds) < 3
                  );
                  return (
                    <div
                      key={seg.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="shrink-0 rounded bg-blue-500/15 px-2 py-0.5 text-[10px] font-mono font-bold text-blue-300">
                          {formatClock(seg.startSeconds)} – {formatClock(seg.endSeconds)}
                        </span>
                        <input
                          type="text"
                          value={seg.text}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTranscript((prev) =>
                              prev.map((s) =>
                                s.id === seg.id ? { ...s, text: val } : s
                              )
                            );
                          }}
                          className="flex-1 min-w-[180px] rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs text-white focus:border-blue-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            toggleCaptionKeyword(
                              seg.text,
                              seg.startSeconds,
                              seg.id,
                              "animated"
                            )
                          }
                          title="Select this full sentence to animate or turn into an image/video pop-up"
                          className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-bold transition-colors cursor-pointer ${
                            sentencePicked
                              ? "border-indigo-400 bg-indigo-600 text-white"
                              : "border-indigo-500/35 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/25"
                          }`}
                        >
                          {sentencePicked ? "★ Sentence" : "+ Sentence"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setTranscript((prev) => prev.filter((s) => s.id !== seg.id))
                          }
                          className="text-slate-500 hover:text-rose-400 px-1 text-xs cursor-pointer"
                          title="Delete caption line"
                        >
                          ✕
                        </button>
                      </div>

                      {words.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pl-1">
                          <span className="text-[10px] text-slate-500 mr-1">
                            Pick keyword:
                          </span>
                          {words.map((word, wIdx) => {
                            const picked = selectedKeywords.some(
                              (k) =>
                                k.keyword.toLowerCase() === word.toLowerCase() &&
                                Math.abs(k.atSeconds - seg.startSeconds) < 3
                            );
                            return (
                              <button
                                key={`${seg.id}-${word}-${wIdx}`}
                                type="button"
                                onClick={() =>
                                  toggleCaptionKeyword(word, seg.startSeconds, seg.id)
                                }
                                className={`rounded-md px-2 py-0.5 text-[11px] transition-all cursor-pointer border ${
                                  picked
                                    ? "border-amber-400 bg-amber-500/20 text-amber-200 font-bold"
                                    : "border-slate-800 bg-slate-900 text-slate-300 hover:border-blue-500/50 hover:text-white"
                                }`}
                              >
                                {picked ? "★ " : ""}
                                {word}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Custom Word / Sentence Picker + Selected Tray */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  🎯 Selected Words &amp; Sentences for Pop-Ups ({selectedKeywords.length})
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customKeywordInput}
                    onChange={(e) => setCustomKeywordInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && customKeywordInput.trim()) {
                        e.preventDefault();
                        const kw = customKeywordInput.trim();
                        const matchingSeg = transcript.find((t) =>
                          t.text.toLowerCase().includes(kw.toLowerCase())
                        );
                        toggleCaptionKeyword(
                          kw,
                          matchingSeg ? matchingSeg.startSeconds : 5,
                          matchingSeg?.id,
                          kw.includes(" ") ? "animated" : "image"
                        );
                        setCustomKeywordInput("");
                      }
                    }}
                    placeholder="Add word or sentence (e.g. 'S3 Glacier saves 80%')"
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!customKeywordInput.trim()) return;
                      const kw = customKeywordInput.trim();
                      const matchingSeg = transcript.find((t) =>
                        t.text.toLowerCase().includes(kw.toLowerCase())
                      );
                      toggleCaptionKeyword(
                        kw,
                        matchingSeg ? matchingSeg.startSeconds : 5,
                        matchingSeg?.id,
                        kw.includes(" ") ? "animated" : "image"
                      );
                      setCustomKeywordInput("");
                    }}
                    className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-blue-300 hover:bg-slate-700 cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              </div>

              {selectedKeywords.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {selectedKeywords.map((kw) => (
                    <div
                      key={kw.id}
                      className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-100 max-w-full"
                    >
                      <span className="font-semibold truncate max-w-[260px]" title={kw.keyword}>
                        {kw.keyword}
                      </span>
                      <span className="text-[10px] text-amber-300/80 shrink-0">
                        @{formatClock(kw.atSeconds)}
                      </span>
                      <select
                        value={kw.mediaPreference}
                        onChange={(e) => {
                          const val = e.target.value as
                            | "image"
                            | "animated"
                            | "video"
                            | "auto";
                          setSelectedKeywords((prev) =>
                            prev.map((item) =>
                              item.id === kw.id ? { ...item, mediaPreference: val } : item
                            )
                          );
                        }}
                        className="rounded bg-slate-900/90 border border-slate-700 px-1.5 py-0.5 text-[10px] text-white"
                      >
                        <option value="animated">✨ Animated</option>
                        <option value="image">🖼️ Image</option>
                        <option value="video">🎬 Video Pop-Up</option>
                        <option value="auto">⚡ Auto Visual</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedKeywords((prev) => prev.filter((item) => item.id !== kw.id))
                        }
                        className="text-amber-300/70 hover:text-rose-400 cursor-pointer"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Click any word or &ldquo;+ Sentence&rdquo; in the subtitles above to turn it into an animated graphic, image, or video pop-up.
                </p>
              )}
            </div>

            {/* Subtitle & Silence/Filler Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSubtitles}
                  onChange={(e) => setIncludeSubtitles(e.target.checked)}
                  className="mt-0.5 accent-blue-500"
                />
                <div>
                  <p className="font-semibold text-white">💬 Burned-In Captions (CC)</p>
                  <p className="text-[10px] text-slate-400">
                    Render your edited captions cleanly in the final MP4
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={trimSilenceAndFillers}
                  onChange={(e) => setTrimSilenceAndFillers(e.target.checked)}
                  className="mt-0.5 accent-blue-500"
                />
                <div>
                  <p className="font-semibold text-white">
                    ✂️ Cut Fillers &amp; Dead Silence ({detectedCuts.filter((c) => c.enabled).length} detected)
                  </p>
                  <p className="text-[10px] text-slate-400">
                    Trims pauses &amp; &ldquo;um/uh&rdquo; with 1.06x punch-ins
                  </p>
                </div>
              </label>
            </div>

            {detectedCuts.length > 0 && trimSilenceAndFillers && (
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                {detectedCuts.map((cut) => (
                  <button
                    key={cut.id}
                    type="button"
                    onClick={() =>
                      setDetectedCuts((prev) =>
                        prev.map((c) =>
                          c.id === cut.id ? { ...c, enabled: !c.enabled } : c
                        )
                      )
                    }
                    className={`rounded-md px-2 py-0.5 text-[10px] border cursor-pointer ${
                      cut.enabled
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                        : "border-slate-800 bg-slate-900 text-slate-500 line-through"
                    }`}
                  >
                    {cut.reason || "cut"} ({formatClock(cut.startSeconds ?? 0)})
                  </button>
                ))}
              </div>
            )}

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
                onClick={() => setStep(3)}
                className="rounded-xl bg-blue-600 px-6 py-2.5 text-xs font-bold text-white hover:bg-blue-500 cursor-pointer"
              >
                Next: Info &amp; Hooks →
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">
                3. Your Details, Topic &amp; Retention Hooks
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Tell us who you are and generate viral opening lines + mid-video re-hooks analyzed straight from your edited captions.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Your Name
                </label>
                <input
                  type="text"
                  value={speakerName}
                  onChange={(e) => setSpeakerName(e.target.value)}
                  placeholder="e.g. Folarin Favour"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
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
                  placeholder="e.g. Cloud Solutions Architect"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                What is this video all about?
              </label>
              <textarea
                rows={3}
                value={videoTopic}
                onChange={(e) => setVideoTopic(e.target.value)}
                placeholder="Example: Explaining AWS IAM and how S3 Glacier lifecycle rules save up to 70% on storage."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Video Title <span className="text-slate-500 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  placeholder="Leave blank for AI title"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Opening Hook Overlay <span className="text-slate-500 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={openingHookText}
                  onChange={(e) => setOpeningHookText(e.target.value)}
                  placeholder="Pick an AI hook below or write one"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            {/* AI Retention Coach */}
            <div className="rounded-2xl border border-amber-500/25 bg-amber-950/15 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-amber-200">
                    🪝 AI High-Retention Hook &amp; Edit Coach
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Analyzes your final captions to craft opening lines, mid-video re-hooks &amp; creative edit ideas
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isAnalyzingHooks}
                  onClick={handleAnalyzeHooks}
                  className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {isAnalyzingHooks ? "Analyzing Captions..." : "✨ Generate Hooks & Ideas"}
                </button>
              </div>

              {hookAnalysis && (
                <div className="space-y-3 pt-1">
                  {hookAnalysis.openingLines.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-300">
                        Choose an Opening Hook Line:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {hookAnalysis.openingLines.map((opt, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setOpeningHookText(opt.line)}
                            className={`text-left rounded-xl border p-2.5 text-xs transition-all cursor-pointer ${
                              openingHookText === opt.line
                                ? "border-amber-400 bg-amber-500/15 text-white"
                                : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-amber-500/40"
                            }`}
                          >
                            <span className="block text-[10px] font-bold uppercase text-amber-400 mb-0.5">
                              {opt.style}
                            </span>
                            {opt.line}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {hookAnalysis.crazyEditIdeas.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-300">
                        AI Visual / Crazy Edit Suggestions (click to include):
                      </p>
                      <div className="space-y-1.5">
                        {hookAnalysis.crazyEditIdeas.map((idea, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                          >
                            <div>
                              <p className="font-semibold text-blue-300">
                                {idea.title} (@{formatClock(idea.atSeconds)})
                              </p>
                              <p className="text-[11px] text-slate-400">{idea.description}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setAdditionalPopupNotes((prev) =>
                                  prev
                                    ? `${prev}; ${idea.title} at ${idea.atSeconds}s: ${idea.description}`
                                    : `${idea.title} at ${idea.atSeconds}s: ${idea.description}`
                                )
                              }
                              className="shrink-0 rounded-lg bg-blue-600/20 border border-blue-500/40 px-2.5 py-1 text-[11px] font-semibold text-blue-300 hover:bg-blue-600/35 cursor-pointer"
                            >
                              + Apply
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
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
                Next: Pop-Ups &amp; Edits →
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-white">
                4. Pop-Up Media, AI Visuals &amp; Pro Retention Effects
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Upload B-roll clips or screenshots, auto-generate AI graphics for your selected keywords, and customize zoom/hook behavior.
              </p>
            </div>

            {/* Selected Caption Keywords Action Card */}
            {selectedKeywords.length > 0 && (
              <div className="rounded-2xl border border-amber-500/25 bg-amber-950/15 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-amber-200">
                      🎯 {selectedKeywords.length} Selected Caption Keyword(s) Ready
                    </p>
                    <p className="text-[11px] text-slate-400">
                      AI can automatically create pop-up images/graphics for image keywords, while Video Pop-Ups use clips you upload below.
                    </p>
                  </div>
                  {unmatchedImageKeywords.length > 0 && (
                    <button
                      type="button"
                      disabled={isGeneratingKeywordVisuals}
                      onClick={handleGenerateSelectedKeywordVisuals}
                      className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {isGeneratingKeywordVisuals
                        ? "Generating Visuals..."
                        : `✨ Create ${unmatchedImageKeywords.length} AI Image(s) Now`}
                    </button>
                  )}
                </div>
                <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoGenerateKeywordImages}
                    onChange={(e) => setAutoGenerateKeywordImages(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Auto-generate AI images for any remaining selected keywords when editing
                </label>
              </div>
            )}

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
                🖼️ + Upload Pictures or B-Roll Video Clips (optional)
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                PNG, JPG, WEBP, GIF, MP4, WebM
              </p>
            </div>

            {/* Or Let AI Create a Graphic Pop-up */}
            <div className="rounded-2xl border border-indigo-500/25 bg-indigo-950/20 p-4 space-y-2.5">
              <label className="block text-xs font-bold text-indigo-200">
                ✨ Or describe a custom AI picture/graphic pop-up to create
              </label>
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
                  placeholder="e.g. Clean visual showing 70% AWS S3 Glacier cost savings"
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

            {/* Uploaded / Created Pop-ups List */}
            {mediaAssets.length > 0 && (
              <div className="space-y-2.5 max-h-52 overflow-y-auto pr-1">
                {mediaAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/80 p-2.5"
                  >
                    <div className="h-12 w-16 rounded-lg overflow-hidden bg-slate-800 shrink-0 border border-slate-700 flex items-center justify-center">
                      {!asset.src ? (
                        <span className="text-[10px] text-slate-400">⏳</span>
                      ) : asset.kind === "video" ? (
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
                        {asset.s3Key ? (
                          <span className="ml-auto shrink-0 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            {asset.aiGenerated ? "✨☁️ Saved AI" : "☁️ Saved"}
                          </span>
                        ) : asset.src.startsWith("data:image/svg+xml") || asset.aiGenerated ? (
                          <span className="ml-auto shrink-0 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            ✨ Saved AI
                          </span>
                        ) : asset.src.startsWith("blob:") ? (
                          <span className="ml-auto shrink-0 rounded-full bg-blue-500/15 border border-blue-500/30 px-2 py-0.5 text-[10px] font-semibold text-blue-300">
                            ⏳ Saving...
                          </span>
                        ) : null}
                      </div>
                      <input
                        type="text"
                        value={asset.userNote || ""}
                        onChange={(e) => handleUpdateAssetNote(asset.id, e.target.value)}
                        placeholder="Note: e.g. 'Show when I mention S3 Glacier'"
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

            {/* Pro Retention & Framing Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableAutoZoom}
                  onChange={(e) => setEnableAutoZoom(e.target.checked)}
                  className="mt-0.5 accent-blue-500"
                />
                <div>
                  <p className="font-semibold text-white">🔍 Smart Auto-Zooming &amp; Framing</p>
                  <p className="text-[10px] text-slate-400">
                    Dynamic punch-ins on key insights &amp; active speaker
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableRetentionHooks}
                  onChange={(e) => setEnableRetentionHooks(e.target.checked)}
                  className="mt-0.5 accent-blue-500"
                />
                <div>
                  <p className="font-semibold text-white">🪝 High-Retention Hooks &amp; Re-Hooks</p>
                  <p className="text-[10px] text-slate-400">
                    Opening hook + pattern interrupts to retain viewers
                  </p>
                </div>
              </label>
            </div>

            {/* Extra Pop-up/Graphic Instructions */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Any extra edits, animations, or instructions? <span className="text-slate-500 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={additionalPopupNotes}
                onChange={(e) => setAdditionalPopupNotes(e.target.value)}
                placeholder="e.g. Pop up '70% Cheaper' when I talk about Glacier, or include a quick architecture diagram"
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
