import type {
  AiEditPlan,
  HookAnalysisResult,
  KeywordPopupRequest,
  MediaPopupAsset,
  SubtitleSegment,
} from "../types/aiEdit";
import type { AspectRatio } from "../types/scene";
import type { CutRegion } from "../types/video";

export const GUIDED_PROJECTS_STORAGE_KEY = "syntax_ops_guided_projects_v1";
export const GUIDED_ACTIVE_PROJECT_KEY = "syntax_ops_guided_active_id_v1";

export type GuidedSetupStep = 1 | 2 | 3 | 4;
export type GuidedFlowStage = "setup" | "review";

export interface GuidedCutItem extends CutRegion {
  id: string;
  enabled: boolean;
}

export interface GuidedProject {
  id: string;
  name: string;
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  stage: GuidedFlowStage;
  step: GuidedSetupStep;
  videoUrl: string;
  videoS3Key?: string;
  videoFileName: string;
  hasCustomVideo: boolean;
  videoDurationSeconds: number;
  aspectRatio: AspectRatio;
  transcript: SubtitleSegment[];
  includeSubtitles: boolean;
  suggestedKeywords: Array<{
    keyword: string;
    atSeconds: number;
    mediaPreference: "image" | "video" | "auto";
  }>;
  selectedKeywords: KeywordPopupRequest[];
  detectedCuts: GuidedCutItem[];
  trimSilenceAndFillers: boolean;
  speakerName: string;
  speakerRole: string;
  videoTopic: string;
  videoTitle: string;
  openingHookText: string;
  hookAnalysis: HookAnalysisResult | null;
  mediaAssets: MediaPopupAsset[];
  additionalPopupNotes: string;
  autoGenerateKeywordImages: boolean;
  enableAutoZoom: boolean;
  enableRetentionHooks: boolean;
  aiPlan: AiEditPlan | null;
  modelUsed: string;
}

let projectIdSeq = 0;

function generateGuidedProjectId(): string {
  projectIdSeq += 1;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `gp-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `gp-${Date.now()}-${projectIdSeq}`;
}

export function createGuidedProject(
  name: string = "Untitled Video Project",
  defaults?: { speakerName?: string; speakerRole?: string }
): GuidedProject {
  const now = new Date().toISOString();
  return {
    id: generateGuidedProjectId(),
    name: name.trim() || "Untitled Video Project",
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
    stage: "setup",
    step: 1,
    videoUrl: "test-video.mp4",
    videoFileName: "test-video.mp4",
    hasCustomVideo: false,
    videoDurationSeconds: 68,
    aspectRatio: "16:9",
    transcript: [],
    includeSubtitles: true,
    suggestedKeywords: [],
    selectedKeywords: [],
    detectedCuts: [],
    trimSilenceAndFillers: true,
    speakerName: defaults?.speakerName || "",
    speakerRole: defaults?.speakerRole || "",
    videoTopic: "",
    videoTitle: "",
    openingHookText: "",
    hookAnalysis: null,
    mediaAssets: [],
    additionalPopupNotes: "",
    autoGenerateKeywordImages: true,
    enableAutoZoom: true,
    enableRetentionHooks: true,
    aiPlan: null,
    modelUsed: "",
  };
}

/**
 * Strips volatile blob: URLs before writing to localStorage while preserving permanent s3Key references
 * and safe URLs (data:image/svg+xml, https://, sample filenames) so media restores cleanly after reload.
 */
export function sanitizeGuidedProjectForStorage(
  project: GuidedProject
): GuidedProject {
  const isPersistableSrc = (src: string, s3Key?: string) => {
    if (!src || src.startsWith("blob:")) return false;
    if (
      s3Key &&
      src.startsWith("data:image/") &&
      !src.startsWith("data:image/svg+xml")
    ) {
      return false;
    }
    return true;
  };

  const safeAssets: MediaPopupAsset[] = (project.mediaAssets || []).map((a) => ({
    ...a,
    src: isPersistableSrc(a.src, a.s3Key) ? a.src : "",
  }));

  let safePlan = project.aiPlan;
  if (safePlan) {
    safePlan = {
      ...safePlan,
      mediaPopups: (safePlan.mediaPopups || []).map((p) => ({
        ...p,
        src: isPersistableSrc(p.src, p.s3Key) ? p.src : "",
      })),
    };
  }

  return {
    ...project,
    videoUrl: isPersistableSrc(project.videoUrl, project.videoS3Key)
      ? project.videoUrl
      : "",
    mediaAssets: safeAssets,
    aiPlan: safePlan,
  };
}

export function isValidGuidedProject(raw: unknown): raw is GuidedProject {
  if (!raw || typeof raw !== "object") return false;
  const p = raw as Partial<GuidedProject>;
  return (
    typeof p.id === "string" &&
    p.id.length > 0 &&
    typeof p.name === "string" &&
    typeof p.videoDurationSeconds === "number"
  );
}

export function loadGuidedProjectsFromStorage(): {
  projects: GuidedProject[];
  activeProjectId: string;
} {
  if (typeof window === "undefined" || !window.localStorage) {
    const fallback = createGuidedProject("My First Video");
    return { projects: [fallback], activeProjectId: fallback.id };
  }

  let loaded: GuidedProject[] = [];
  try {
    const raw = window.localStorage.getItem(GUIDED_PROJECTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        loaded = parsed.filter(isValidGuidedProject);
      }
    }
  } catch {
    loaded = [];
  }

  if (loaded.length === 0) {
    const initial = createGuidedProject("My First Video");
    return { projects: [initial], activeProjectId: initial.id };
  }

  let activeId = "";
  try {
    activeId = window.localStorage.getItem(GUIDED_ACTIVE_PROJECT_KEY) || "";
  } catch {
    activeId = "";
  }

  const matched = loaded.find((p) => p.id === activeId);
  return {
    projects: loaded,
    activeProjectId: matched ? matched.id : loaded[0].id,
  };
}

export function saveGuidedProjectsToStorage(
  projects: GuidedProject[],
  activeProjectId: string
): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    const sanitized = projects.map(sanitizeGuidedProjectForStorage);
    window.localStorage.setItem(
      GUIDED_PROJECTS_STORAGE_KEY,
      JSON.stringify(sanitized)
    );
    window.localStorage.setItem(GUIDED_ACTIVE_PROJECT_KEY, activeProjectId);
    return true;
  } catch {
    // Handle QuotaExceededError gracefully (try saving without heavy data URLs inside assets)
    try {
      const compact = projects.map((p) => ({
        ...sanitizeGuidedProjectForStorage(p),
        mediaAssets: (p.mediaAssets || []).map((a) => ({
          ...a,
          src: a.src.startsWith("data:") && a.src.length > 80_000 ? "" : a.src,
        })),
      }));
      window.localStorage.setItem(
        GUIDED_PROJECTS_STORAGE_KEY,
        JSON.stringify(compact)
      );
      window.localStorage.setItem(GUIDED_ACTIVE_PROJECT_KEY, activeProjectId);
      return true;
    } catch {
      return false;
    }
  }
}

export function upsertGuidedProject(
  projects: GuidedProject[],
  updated: GuidedProject
): GuidedProject[] {
  const exists = projects.some((p) => p.id === updated.id);
  if (!exists) return [updated, ...projects];
  return projects.map((p) => (p.id === updated.id ? updated : p));
}
