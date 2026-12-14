import type { AspectRatio } from "./scene";
import type { KeywordCue } from "./callout";
import type { DiagramConfig } from "./diagram";
import type { SplitScreenInterval } from "./timeline";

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
  fileName: string;
  userNote?: string;
}

export interface MediaPopupCue {
  id: string;
  assetId: string;
  kind: MediaPopupKind;
  src: string;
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
  videoDurationSeconds: number;
  aspectRatio: AspectRatio;
  mediaAssets: Array<{
    id: string;
    kind: MediaPopupKind;
    fileName: string;
    userNote?: string;
  }>;
  additionalPopupNotes?: string;
  revisionInstruction?: string;
  previousPlan?: AiEditPlan;
  transcript?: SubtitleSegment[];
}
