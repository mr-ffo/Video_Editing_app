import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type {
  AttentionAccent,
  SubtitleSegment,
  SubtitleStyle,
} from "../../types/aiEdit";
import type { AspectRatio } from "../../types/scene";

export const ATTENTION_ACCENT_HEX: Record<AttentionAccent, string> = {
  yellow: "#facc15",
  cyan: "#22d3ee",
  green: "#4ade80",
  rose: "#fb7185",
};

export interface SubtitleOverlayProps {
  subtitles?: SubtitleSegment[];
  enabled?: boolean;
  aspectRatio?: AspectRatio;
  styleMode?: SubtitleStyle;
  accent?: AttentionAccent;
}

/**
 * Deterministic, character-weighted word index inside a subtitle segment
 * so the active highlight advances naturally with speech pace.
 */
function getActiveWordIndex(words: string[], progress: number): number {
  if (words.length <= 1) return 0;
  const clamped = Math.max(0, Math.min(0.9999, progress));
  const weights = words.map((w) => Math.max(2, w.replace(/[^a-zA-Z0-9]/g, "").length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const target = clamped * totalWeight;

  let acc = 0;
  for (let i = 0; i < words.length; i++) {
    acc += weights[i];
    if (target < acc) return i;
  }
  return words.length - 1;
}

/**
 * Returns true if a word deserves extra visual emphasis even when not active.
 */
function isImpactToken(word: string): boolean {
  const clean = word.trim();
  if (!clean) return false;
  if (/\d/.test(clean)) return true;
  if (clean.endsWith("!") || clean.endsWith("?")) return true;
  const letters = clean.replace(/[^a-zA-Z]/g, "");
  return letters.length >= 2 && letters === letters.toUpperCase();
}

/**
 * Deterministic, frame-driven burned-in subtitle overlay for Remotion compositions.
 * Supports both classic "standard" pill captions and bold "attention" word-highlight captions.
 */
export const SubtitleOverlay: React.FC<SubtitleOverlayProps> = ({
  subtitles,
  enabled = true,
  aspectRatio = "16:9",
  styleMode = "standard",
  accent = "yellow",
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
  const totalSegmentFrames = Math.max(1, endFrame - startFrame);

  const isPortrait = aspectRatio === "9:16";
  const isSquare = aspectRatio === "1:1";

  // High-Retention / Hormozi-Style Attention Captions
  if (styleMode === "attention") {
    const words = active.text.trim().split(/\s+/).filter(Boolean);
    const progress = localFrame / totalSegmentFrames;
    const activeWordIdx = getActiveWordIndex(words, progress);

    const chunkSize = isPortrait ? 3 : 4;
    const chunkStart = Math.floor(activeWordIdx / chunkSize) * chunkSize;
    const visibleWords = words.slice(chunkStart, chunkStart + chunkSize);
    const localActiveIdx = activeWordIdx - chunkStart;

    const accentColor = ATTENTION_ACCENT_HEX[accent] || ATTENTION_ACCENT_HEX.yellow;

    const chunkDurationFrames = Math.max(
      4,
      Math.round((totalSegmentFrames * visibleWords.length) / Math.max(1, words.length))
    );
    const chunkProgress =
      (progress - chunkStart / Math.max(1, words.length)) *
      (Math.max(1, words.length) / Math.max(1, visibleWords.length));
    const chunkFrame = Math.max(0, Math.round(chunkProgress * chunkDurationFrames));

    const popSpring = spring({
      frame: chunkFrame,
      fps,
      config: { damping: 12, stiffness: 320, mass: 0.55 },
    });

    const fadeOutFrames = Math.min(4, Math.floor(totalSegmentFrames / 4));
    const fadeOut =
      fadeOutFrames > 1
        ? interpolate(frame, [endFrame - fadeOutFrames, endFrame], [1, 0], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          })
        : 1;

    const containerScale = interpolate(popSpring, [0, 1], [0.88, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

    const bottomOffset = isPortrait ? 240 : isSquare ? 120 : 88;
    const baseFontSize = isPortrait ? 64 : isSquare ? 54 : 62;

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
          paddingLeft: 40,
          paddingRight: 40,
          pointerEvents: "none",
          zIndex: 30,
          opacity: Math.min(1, popSpring) * fadeOut,
          transform: `scale(${containerScale})`,
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "center",
            columnGap: isPortrait ? 16 : 18,
            rowGap: 6,
            maxWidth: isPortrait ? "92%" : "86%",
            textAlign: "center",
          }}
        >
          {visibleWords.map((word, idx) => {
            const isActive = idx === localActiveIdx;
            const isPast = idx < localActiveIdx;
            const isImpact = isImpactToken(word);
            const wordColor = isActive
              ? accentColor
              : isImpact
                ? "#ffffff"
                : isPast
                  ? "#f8fafc"
                  : "rgba(255, 255, 255, 0.9)";

            const wordScale = isActive ? 1.18 : isImpact ? 1.04 : 1;
            const strokeColor = "#020617";

            return (
              <span
                key={`${active.id}-${chunkStart + idx}-${word}`}
                style={{
                  display: "inline-block",
                  color: wordColor,
                  fontSize: baseFontSize,
                  fontWeight: 900,
                  lineHeight: 1.08,
                  letterSpacing: "-0.02em",
                  textTransform: "uppercase",
                  fontFamily:
                    "Montserrat, Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
                  transform: `scale(${wordScale}) ${isActive ? "rotate(-1.5deg)" : ""}`,
                  WebkitTextStroke: `4px ${strokeColor}`,
                  paintOrder: "stroke fill",
                  textShadow: isActive
                    ? `0 6px 0 ${strokeColor}, 0 0 28px ${accentColor}99, 0 12px 24px rgba(0,0,0,0.8)`
                    : `0 5px 0 ${strokeColor}, 0 10px 20px rgba(0,0,0,0.75)`,
                  padding: "2px 6px",
                }}
              >
                {word}
              </span>
            );
          })}
        </div>
      </div>
    );
  }

  // Standard Dark Glass Pill Subtitles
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
