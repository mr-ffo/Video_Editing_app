import type {
  AiEditPlan,
  AttentionAccent,
  HookAnalysisResult,
  KeywordPopupRequest,
  MediaPopupAsset,
  SubtitleSegment,
  SubtitleStyle,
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
    mediaPreference: "image" | "animated" | "video" | "auto";
    reason?: string;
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
  subtitleStyle?: SubtitleStyle;
  attentionAccent?: AttentionAccent;
  attentionWordsEnabled?: boolean;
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
    subtitleStyle: "attention",
    attentionAccent: "yellow",
    attentionWordsEnabled: true,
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

// ============================================================================
// Reusable AI Visual Cache (saved alongside subtitles so AI never repeats work)
// ============================================================================

export const SAVED_AI_VISUALS_STORAGE_KEY = "syntax_ops_saved_ai_visuals_v1";

export interface SavedAiVisualEntry {
  id: string;
  keywordKey: string;
  displayLabel: string;
  promptText: string;
  fileName: string;
  kind: MediaPopupAsset["kind"];
  src: string;
  s3Key?: string;
  updatedAt: string;
}

export function normalizeKeywordKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function doesAssetMatchKeyword(
  asset: MediaPopupAsset,
  normKw: string
): boolean {
  if (!normKw) return false;
  if (asset.sourceKeyword && normalizeKeywordKey(asset.sourceKeyword) === normKw) {
    return true;
  }
  const normNote = normalizeKeywordKey(asset.userNote || "");
  if (normNote && (normNote === normKw || normNote.includes(normKw))) {
    return true;
  }
  const normFile = normalizeKeywordKey(
    asset.fileName.replace(/\.[^.]+$/, "")
  );
  if (normKw.length >= 3 && normFile.includes(normKw)) {
    return true;
  }
  return false;
}

export function loadSavedAiVisuals(): SavedAiVisualEntry[] {
  if (typeof window === "undefined" || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SAVED_AI_VISUALS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedAiVisualEntry =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.keywordKey === "string" &&
        (typeof item.s3Key === "string" ||
          (typeof item.src === "string" && item.src.length > 0))
    );
  } catch {
    return [];
  }
}

export function saveAiVisualToCache(
  asset: MediaPopupAsset,
  keywordOrPrompt?: string
): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  const label = (keywordOrPrompt || asset.sourceKeyword || asset.userNote || asset.fileName).trim();
  const keywordKey = normalizeKeywordKey(label);
  if (!keywordKey) return;

  // Persist SVG inline or S3 key + small raster fallback (avoid blowing localStorage quota)
  const isSvg = asset.src.startsWith("data:image/svg+xml");
  const isSafeUrl = asset.src.startsWith("https://");
  const isSmallData =
    asset.src.startsWith("data:image/") && asset.src.length <= 120_000;

  let persistedSrc = "";
  if (isSvg || isSafeUrl) {
    persistedSrc = asset.src;
  } else if (!asset.s3Key && isSmallData) {
    persistedSrc = asset.src;
  }

  if (!persistedSrc && !asset.s3Key) return;

  const entry: SavedAiVisualEntry = {
    id: asset.id,
    keywordKey,
    displayLabel: label,
    promptText: asset.userNote || label,
    fileName: asset.fileName,
    kind: asset.kind,
    src: persistedSrc,
    s3Key: asset.s3Key,
    updatedAt: new Date().toISOString(),
  };

  try {
    const existing = loadSavedAiVisuals().filter(
      (e) => e.keywordKey !== keywordKey && e.id !== entry.id
    );
    const next = [entry, ...existing].slice(0, 40);
    window.localStorage.setItem(
      SAVED_AI_VISUALS_STORAGE_KEY,
      JSON.stringify(next)
    );
  } catch {
    // ignore storage quota errors
  }
}

export function findReusableVisualForKeyword(
  keyword: string,
  projectAssets: MediaPopupAsset[]
): { source: "project" | "cache"; asset: MediaPopupAsset } | null {
  const normKw = normalizeKeywordKey(keyword);
  if (!normKw) return null;

  // 1. Check current project's saved assets alongside subtitles
  const inProject = projectAssets.find(
    (a) =>
      (Boolean(a.src) || Boolean(a.s3Key)) &&
      doesAssetMatchKeyword(a, normKw)
  );
  if (inProject) {
    return { source: "project", asset: inProject };
  }

  // 2. Check cross-project saved AI visual cache
  const cachedList = loadSavedAiVisuals();
  const inCache = cachedList.find(
    (c) =>
      c.keywordKey === normKw ||
      (normKw.length >= 3 && c.keywordKey.includes(normKw)) ||
      (c.keywordKey.length >= 3 && normKw.includes(c.keywordKey))
  );
  if (inCache) {
    const restoredAsset: MediaPopupAsset = {
      id: inCache.id.startsWith("reused-") ? inCache.id : `reused-${inCache.id}`,
      kind: inCache.kind,
      src: inCache.src,
      s3Key: inCache.s3Key,
      fileName: inCache.fileName,
      userNote: `Saved visual for "${keyword}"`,
      sourceKeyword: keyword,
      aiGenerated: true,
    };
    return { source: "cache", asset: restoredAsset };
  }

  return null;
}

