import type { AttentionAccent, SubtitleStyle } from "./aiEdit";
import type { AspectRatio } from "./scene";

export type StyleSheetPresetId =
  | "editorial-grid"
  | "keynote-blue"
  | "neon-lime"
  | "editorial-light"
  | "aurora-glass"
  | "cyber-hud"
  | "bauhaus-bold"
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
  | "chart"
  | "bullets"
  | "flow"
  | "code"
  | "quote"
  | "cta"
  | "kinetic"
  | "scramble";

export type FacelessSfxKind = "impact" | "whoosh" | "pop" | "none";

export interface FacelessScene {
  id: string;
  sceneType: FacelessSceneType;
  eyebrow?: string;
  headline: string;
  subtext?: string;
  highlightWord?: string;
  narration?: string;
  voiceoverSrc?: string;
  visualPrompt?: string;
  imageSrc?: string;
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
  enableMusic?: boolean;
  musicVolume?: number;
  enableVoiceover?: boolean;
  voiceName?: string;
  enableCaptions?: boolean;
  captionMode?: "sentence" | "punchy";
  enableSentenceVisuals?: boolean;
  /** Single unbroken continuous narration track generated at render time */
  fullVoiceoverSrc?: string;
  scenes: FacelessScene[];
}
