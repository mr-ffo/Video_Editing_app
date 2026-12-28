import type { AttentionAccent, SubtitleStyle } from "./aiEdit";
import type { AspectRatio } from "./scene";

export type StyleSheetPresetId =
  | "keynote-blue"
  | "neon-lime"
  | "hormozi-bold"
  | "tech-minimalist"
  | "cinematic-doc"
  | "viral-explainer"
  | "custom";

export interface VideoStyleSheet {
  id: StyleSheetPresetId;
  name: string;
  emoji: string;
  description: string;
  pacing: string;
  openingStyle: string;
  transitions: string;
  movement: string;
  backgroundHex: string;
  primaryHex: string;
  accentHex: string;
  attentionAccent: AttentionAccent;
  subtitleStyle: SubtitleStyle;
  wordsPerChunk: number;
  sfxVolume: number;
  enableSfx: boolean;
  highlightMode?: "glow" | "selection-box";
  rules: string[];
  customNotes?: string;
}

export type FacelessSceneType =
  | "hook"
  | "stat"
  | "gauge"
  | "bullets"
  | "flow"
  | "code"
  | "quote"
  | "cta";

export type FacelessSfxKind = "impact" | "whoosh" | "pop" | "none";

export interface FacelessScene {
  id: string;
  sceneType: FacelessSceneType;
  eyebrow?: string;
  headline: string;
  subtext?: string;
  highlightWord?: string;
  items?: string[];
  metricValue?: string;
  metricLabel?: string;
  scoreMax?: number;
  codeLines?: string[];
  durationSeconds: number;
  sfx: FacelessSfxKind;
}

export interface FacelessVideoPlan {
  title: string;
  summary: string;
  aspectRatio: AspectRatio;
  totalDurationSeconds: number;
  styleSheet: VideoStyleSheet;
  showAvatar?: boolean;
  scenes: FacelessScene[];
}
