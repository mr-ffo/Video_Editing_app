import React from "react";
import { Audio, Sequence, staticFile, useVideoConfig } from "remotion";
import type {
  AttentionWordCue,
  MediaPopupCue,
  RetentionHookCue,
} from "../../types/aiEdit";

export interface SoundEffectsOverlayProps {
  enabled?: boolean;
  volume?: number;
  attentionWords?: AttentionWordCue[];
  mediaPopups?: MediaPopupCue[];
  retentionHooks?: RetentionHookCue[];
}

/**
 * Plays deterministic, royalty-free procedural WAV sound effects
 * synced to Giant Attention Words (impact), Retention Hooks (whoosh),
 * and Media Popups (pop). Works identically in preview, Lambda, and GitHub Actions.
 */
export const SoundEffectsOverlay: React.FC<SoundEffectsOverlayProps> = ({
  enabled = true,
  volume = 0.24,
  attentionWords = [],
  mediaPopups = [],
  retentionHooks = [],
}) => {
  const { fps, durationInFrames } = useVideoConfig();

  if (!enabled || volume <= 0) return null;

  const events: Array<{ key: string; frame: number; src: string; vol: number; dur: number }> = [];

  for (let i = 0; i < attentionWords.length; i++) {
    const cue = attentionWords[i];
    if (!cue?.text?.trim()) continue;
    const f = Math.max(0, Math.round(cue.atSeconds * fps));
    if (f < durationInFrames - 6) {
      events.push({
        key: `sfx-attn-${cue.id || i}`,
        frame: f,
        src: "sfx/impact.wav",
        vol: Math.min(0.6, volume * 1.15),
        dur: Math.round(0.45 * fps),
      });
    }
  }

  for (let i = 0; i < retentionHooks.length; i++) {
    const hook = retentionHooks[i];
    if (!hook?.headline?.trim()) continue;
    const f = Math.max(0, Math.round(hook.atSeconds * fps));
    if (f < durationInFrames - 6) {
      events.push({
        key: `sfx-hook-${hook.id || i}`,
        frame: f,
        src: "sfx/whoosh.wav",
        vol: Math.min(0.55, volume * 0.95),
        dur: Math.round(0.45 * fps),
      });
    }
  }

  for (let i = 0; i < mediaPopups.length; i++) {
    const popup = mediaPopups[i];
    if (!popup || popup.enabled === false) continue;
    const f = Math.max(0, Math.round(popup.atSeconds * fps));
    if (f < durationInFrames - 6) {
      events.push({
        key: `sfx-pop-${popup.id || i}`,
        frame: f,
        src: "sfx/pop.wav",
        vol: Math.min(0.5, volume * 0.85),
        dur: Math.round(0.25 * fps),
      });
    }
  }

  // Sort chronologically and avoid piling identical SFX within 8 frames
  events.sort((a, b) => a.frame - b.frame);
  const deduped: typeof events = [];
  for (const ev of events) {
    const clash = deduped.some(
      (prev) => prev.src === ev.src && Math.abs(prev.frame - ev.frame) < 8
    );
    if (!clash) deduped.push(ev);
  }

  return (
    <>
      {deduped.map((ev) => (
        <Sequence
          key={ev.key}
          from={ev.frame}
          durationInFrames={Math.min(ev.dur, Math.max(1, durationInFrames - ev.frame))}
          name={ev.key}
        >
          <Audio src={staticFile(ev.src)} volume={ev.vol} />
        </Sequence>
      ))}
    </>
  );
};
