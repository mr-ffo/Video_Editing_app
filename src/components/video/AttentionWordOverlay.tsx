import React from "react";
import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { AttentionAccent, AttentionWordCue } from "../../types/aiEdit";
import type { AspectRatio } from "../../types/scene";
import { ATTENTION_ACCENT_HEX } from "./SubtitleOverlay";

export interface AttentionWordOverlayProps {
  cues?: AttentionWordCue[];
  enabled?: boolean;
  aspectRatio?: AspectRatio;
  defaultAccent?: AttentionAccent;
}

const SingleAttentionWord: React.FC<{
  cue: AttentionWordCue;
  index: number;
  durationInFrames: number;
  aspectRatio: AspectRatio;
  defaultColor: string;
}> = ({ cue, index, durationInFrames, aspectRatio, defaultColor }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 11, stiffness: 300, mass: 0.6 },
  });

  const exitFrames = Math.min(8, Math.max(3, Math.floor(durationInFrames / 4)));
  const exit = interpolate(
    frame,
    [Math.max(0, durationInFrames - exitFrames), durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  // Slam in from slightly larger scale with punchy settle
  const scale = interpolate(enter, [0, 1], [1.45, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const opacity = Math.min(1, enter * 1.4) * exit;

  // Deterministic alternating tilt (-2.5deg / +2deg) — no randomness
  const tiltDeg = index % 2 === 0 ? -2.5 : 2;
  const color = cue.color && /^#[0-9a-fA-F]{3,8}$/.test(cue.color) ? cue.color : defaultColor;

  const isPortrait = aspectRatio === "9:16";
  const isSquare = aspectRatio === "1:1";
  const wordLen = cue.text.trim().length;
  const baseSize = isPortrait ? 112 : isSquare ? 96 : 124;
  const fontSize =
    wordLen > 14 ? Math.round(baseSize * 0.62) : wordLen > 9 ? Math.round(baseSize * 0.8) : baseSize;

  const justifyContent =
    cue.position === "upper"
      ? "flex-start"
      : cue.position === "lower"
        ? "flex-end"
        : "center";
  const paddingTop = cue.position === "upper" ? (isPortrait ? 260 : 120) : 0;
  const paddingBottom = cue.position === "lower" ? (isPortrait ? 420 : 210) : 0;

  return (
    <AbsoluteFill
      style={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        flexDirection: "column",
        paddingLeft: 48,
        paddingRight: 48,
        paddingTop,
        paddingBottom,
        pointerEvents: "none",
        zIndex: 34,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent,
          alignItems: "center",
          width: "100%",
          height: "100%",
          opacity,
          transform: `scale(${scale * (0.94 + exit * 0.06)}) rotate(${tiltDeg}deg)`,
        }}
      >
        <div
          style={{
            color,
            fontSize,
            fontWeight: 900,
            lineHeight: 0.98,
            letterSpacing: "-0.03em",
            textTransform: "uppercase",
            textAlign: "center",
            maxWidth: "92%",
            fontFamily:
              "Montserrat, Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
            WebkitTextStroke: "8px #020617",
            paintOrder: "stroke fill",
            textShadow: `0 10px 0 #020617, 0 0 42px ${color}aa, 0 18px 40px rgba(0, 0, 0, 0.85)`,
          }}
        >
          {cue.text}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/**
 * Renders giant slam-in attention word popups synced to key transcript moments.
 */
export const AttentionWordOverlay: React.FC<AttentionWordOverlayProps> = ({
  cues = [],
  enabled = true,
  aspectRatio = "16:9",
  defaultAccent = "yellow",
}) => {
  const { fps, durationInFrames } = useVideoConfig();

  if (!enabled || !cues || cues.length === 0) return null;

  const defaultColor = ATTENTION_ACCENT_HEX[defaultAccent] || ATTENTION_ACCENT_HEX.yellow;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {cues.map((cue, idx) => {
        if (!cue.text?.trim()) return null;
        const startFrame = Math.max(
          0,
          Math.min(Math.round(cue.atSeconds * fps), Math.max(0, durationInFrames - 12))
        );
        const requested = Math.max(18, Math.round((cue.durationSeconds || 1.2) * fps));
        const safeDur = Math.min(requested, Math.max(12, durationInFrames - startFrame));

        return (
          <Sequence
            key={cue.id || `attn-${idx}`}
            from={startFrame}
            durationInFrames={safeDur}
            name={`AttentionWord-${idx}`}
          >
            <SingleAttentionWord
              cue={cue}
              index={idx}
              durationInFrames={safeDur}
              aspectRatio={aspectRatio}
              defaultColor={defaultColor}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
