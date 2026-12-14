import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { SubtitleSegment } from "../../types/aiEdit";
import type { AspectRatio } from "../../types/scene";

export interface SubtitleOverlayProps {
  subtitles?: SubtitleSegment[];
  enabled?: boolean;
  aspectRatio?: AspectRatio;
}

/**
 * Deterministic, frame-driven burned-in subtitle bar for Remotion compositions.
 * Styled consistently with the SyntaxOps Studio dark glassmorphism theme.
 */
export const SubtitleOverlay: React.FC<SubtitleOverlayProps> = ({
  subtitles,
  enabled = true,
  aspectRatio = "16:9",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (!enabled || !subtitles || subtitles.length === 0) {
    return null;
  }

  const currentSec = frame / fps;
  const active = subtitles.find(
    (seg) => currentSec >= seg.startSeconds && currentSec <= seg.endSeconds
  );

  if (!active || !active.text.trim()) {
    return null;
  }

  const startFrame = Math.round(active.startSeconds * fps);
  const endFrame = Math.max(startFrame + 1, Math.round(active.endSeconds * fps));
  const localFrame = Math.max(0, frame - startFrame);
  const totalSegmentFrames = endFrame - startFrame;

  const enterSpring = spring({
    frame: localFrame,
    fps,
    config: { damping: 20, stiffness: 260, mass: 0.7 },
  });

  const fadeOutFrames = Math.min(6, Math.floor(totalSegmentFrames / 3));
  const fadeOut =
    fadeOutFrames > 1
      ? interpolate(
          frame,
          [endFrame - fadeOutFrames, endFrame],
          [1, 0],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
        )
      : 1;

  const opacity = Math.min(1, enterSpring) * fadeOut;
  const translateY = interpolate(enterSpring, [0, 1], [10, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const isPortrait = aspectRatio === "9:16";
  const isSquare = aspectRatio === "1:1";

  const bottomOffset = isPortrait ? 190 : isSquare ? 96 : 68;
  const fontSize = isPortrait ? 38 : isSquare ? 34 : 36;
  const paddingX = isPortrait ? 28 : 30;
  const paddingY = isPortrait ? 14 : 13;

  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: bottomOffset,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        paddingLeft: 48,
        paddingRight: 48,
        pointerEvents: "none",
        zIndex: 28,
        opacity,
        transform: `translateY(${translateY}px)`,
      }}
    >
      <div
        style={{
          maxWidth: isPortrait ? "90%" : "78%",
          backgroundColor: "rgba(9, 13, 24, 0.84)",
          border: "1px solid rgba(255, 255, 255, 0.16)",
          borderRadius: 14,
          padding: `${paddingY}px ${paddingX}px`,
          boxShadow: "0 12px 32px rgba(0, 0, 0, 0.52)",
          backdropFilter: "blur(10px)",
          textAlign: "center",
        }}
      >
        <span
          style={{
            color: "#f8fafc",
            fontSize,
            fontWeight: 700,
            lineHeight: 1.32,
            letterSpacing: "-0.01em",
            fontFamily:
              "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
            textShadow: "0 2px 6px rgba(0, 0, 0, 0.65)",
          }}
        >
          {active.text}
        </span>
      </div>
    </div>
  );
};
