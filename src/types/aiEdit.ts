import type { AspectRatio } from "./scene";
import type { KeywordCue } from "./callout";
import type { DiagramConfig } from "./diagram";
import type { SplitScreenInterval } from "./timeline";
import type { CutRegion } from "./video";

export type MediaPopupKind = "image" | "video";

export type MediaPopupLayout =
  | "card-top-right"
  | "card-bottom-right"
  | "card-left"
  | "center-spotlight"
  | "fullscreen-broll";

export type MediaPopupAnimation = "pop" | "slide-left" | "slide-up" | "zoom";

export interface MediaPopupAsset {
  id: string;
  kind: MediaPopupKind;
  src: string;
  s3Key?: string;
  fileName: string;
  userNote?: string;
  sourceKeyword?: string;
  aiGenerated?: boolean;
}

export interface MediaPopupCue {
  id: string;
  assetId: string;
  kind: MediaPopupKind;
  src: string;
  s3Key?: string;
  fileName: string;
  caption?: string;
  atSeconds: number;
  durationSeconds: number;
  layout: MediaPopupLayout;
  animation: MediaPopupAnimation;
  muted?: boolean;
  enabled?: boolean;
}

export interface AiTitleOverlay {
  enabled: boolean;
  title: string;
  subtitle?: string;
  atSeconds: number;
  durationSeconds: number;
}

export interface AiSpeakerOverlay {
  enabled: boolean;
  name: string;
  role: string;
  atSeconds: number;
  durationSeconds: number;
}

export interface AiDiagramOverlay {
  enabled: boolean;
  title: string;
  atSeconds: number;
  durationSeconds: number;
  config?: DiagramConfig;
}

export interface AiMetricsOverlay {
  enabled: boolean;
  title: string;
  subtitle?: string;
  atSeconds: number;
  durationSeconds: number;
}

export interface AiTerminalOverlay {
  enabled: boolean;
  title: string;
  heading?: string;
  commands: Array<{
    command: string;
    output?: string[];
  }>;
  atSeconds: number;
  durationSeconds: number;
}

export interface AiOutroOverlay {
  enabled: boolean;
  title: string;
  atSeconds: number;
  durationSeconds: number;
}

export interface SubtitleSegment {
  id: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export type SubtitleStyle = "standard" | "attention";
export type AttentionAccent = "yellow" | "cyan" | "green" | "rose";

export interface AttentionWordCue {
  id: string;
  text: string;
  atSeconds: number;
  durationSeconds: number;
  color?: string;
  position?: "center" | "lower" | "upper";
}

export interface KeywordPopupRequest {
  id: string;
  keyword: string;
  captionId?: string;
  atSeconds: number;
  mediaPreference: "image" | "animated" | "video" | "auto";
  prompt?: string;
  assetId?: string;
  reason?: string;
}

export interface ZoomCue {
  id: string;
  atSeconds: number;
  durationSeconds: number;
  scale: number;
  focusX?: number;
  focusY?: number;
  reason?: string;
}

export interface RetentionHookCue {
  id: string;
  kind: "opening-hook" | "re-hook";
  headline: string;
  subtext?: string;
  atSeconds: number;
  durationSeconds: number;
  style?: "banner" | "question" | "alert";
}

export interface OpeningHookOption {
  style: string;
  line: string;
}

export interface HookAnalysisResult {
  openingLines: OpeningHookOption[];
  reHooks: Array<{
    atSeconds: number;
    headline: string;
    subtext?: string;
    reason: string;
  }>;
  crazyEditIdeas: Array<{
    title: string;
    description: string;
    atSeconds: number;
  }>;
  modelUsed: string;
}

export interface AiEditPlan {
  summary: string;
  episodeTitle: string;
  videoDurationSeconds: number;
  aspectRatio: AspectRatio;
  intro: AiTitleOverlay;
  lowerThird: AiSpeakerOverlay;
  mediaPopups: MediaPopupCue[];
  keywordCues: KeywordCue[];
  subtitlesEnabled?: boolean;
  subtitles?: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  attentionAccent?: AttentionAccent;
  attentionWordsEnabled?: boolean;
  attentionWords?: AttentionWordCue[];
  enableSfx?: boolean;
  sfxVolume?: number;
  enableMusic?: boolean;
  musicVolume?: number;
  colorGrade?: {
    preset?: "natural" | "studio-crisp" | "cinema-film" | "teal-orange" | "moody-matte" | "warm-glow";
    contrast?: number;    // 0.7 - 1.5 (default 1.0)
    saturation?: number;  // 0.5 - 1.6 (default 1.0)
    brightness?: number;  // 0.75 - 1.3 (default 1.0)
    vignette?: number;    // 0 - 0.7 (default 0)
    warmth?: number;      // 0 - 0.35 sepia tint (default 0)
  };
  backgroundRemoval?: {
    enabled: boolean;
    mode: "blur" | "dark-studio" | "editorial-grid" | "green-screen";
  };
  styleSheetId?: string;
  customStyleNotes?: string;
  zoomCues?: ZoomCue[];
  retentionHooks?: RetentionHookCue[];
  cuts?: CutRegion[];
  trimSilenceAndFillers?: boolean;
  diagram?: AiDiagramOverlay;
  metrics?: AiMetricsOverlay;
  terminal?: AiTerminalOverlay;
  outro?: AiOutroOverlay;
  splitScreenIntervals?: SplitScreenInterval[];
  playbackRate?: number;
}

export interface AiEditRequest {
  speakerName: string;
  speakerRole: string;
  videoTopic: string;
  videoTitle?: string;
  openingHookText?: string;
  videoDurationSeconds: number;
  aspectRatio: AspectRatio;
  mediaAssets: Array<{
    id: string;
    kind: MediaPopupKind;
    fileName: string;
    userNote?: string;
    s3Key?: string;
  }>;
  selectedKeywords?: KeywordPopupRequest[];
  additionalPopupNotes?: string;
  revisionInstruction?: string;
  previousPlan?: AiEditPlan;
  transcript?: SubtitleSegment[];
  detectedCuts?: CutRegion[];
  trimSilenceAndFillers?: boolean;
  enableAutoZoom?: boolean;
  enableRetentionHooks?: boolean;
  subtitleStyle?: SubtitleStyle;
  attentionAccent?: AttentionAccent;
  attentionWordsEnabled?: boolean;
  enableSfx?: boolean;
  styleSheetId?: string;
  customStyleNotes?: string;
}
