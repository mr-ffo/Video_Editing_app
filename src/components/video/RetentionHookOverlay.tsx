import React from "react";
import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { RetentionHookCue } from "../../types/aiEdit";
import type { AspectRatio } from "../../types/scene";

export interface RetentionHookOverlayProps {
  hooks?: RetentionHookCue[];
  aspectRatio?: AspectRatio;
}

const SingleRetentionHook: React.FC<{
  hook: RetentionHookCue;
  durationInFrames: number;
  aspectRatio: AspectRatio;
}> = ({ hook, durationInFrames, aspectRatio }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 180, mass: 0.7 },
  });

  const exitFrames = Math.min(12, Math.floor(durationInFrames / 4));
  const exit = interpolate(
    frame,
    [Math.max(0, durationInFrames - exitFrames), durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const combined = Math.min(enter, exit);
  const translateY = interpolate(combined, [0, 1], [-28, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scale = interpolate(combined, [0, 1], [0.92, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const isPortrait = aspectRatio === "9:16";
  const isQuestion = hook.style === "question";
  const isAlert = hook.style === "alert";

  const accentColor = isAlert
    ? "#f43f5e"
    : isQuestion
      ? "#f59e0b"
      : "#3b82f6";
  const badgeText =
    hook.kind === "opening-hook"
      ? "⚡ HOOK"
      : isQuestion
        ? "🤔 QUICK QUESTION"
        : isAlert
          ? "🔥 DON'T MISS THIS"
          : "👀 KEY TAKEAWAY";

  return (
    <div
      style={{
        position: "absolute",
        top: isPortrait ? 130 : 48,
        left: 0,
        right: 0,
        display: "flex",
        justifyContent: "center",
        paddingLeft: 40,
        paddingRight: 40,
        pointerEvents: "none",
        opacity: Math.max(0, Math.min(1, combined)),
        transform: `translateY(${translateY}px) scale(${scale})`,
        zIndex: 25,
      }}
    >
      <div
        style={{
          maxWidth: isPortrait ? 900 : 1080,
          backgroundColor: "rgba(9, 14, 28, 0.88)",
          border: `1.5px solid ${accentColor}`,
          borderRadius: 18,
          padding: isPortrait ? "16px 26px" : "16px 32px",
          boxShadow: `0 18px 46px rgba(0, 0, 0, 0.65), 0 0 28px ${accentColor}33`,
          backdropFilter: "blur(12px)",
          textAlign: "center",
        }}
      >
        <div
          style={{
            display: "inline-block",
            padding: "3px 12px",
            borderRadius: 999,
            backgroundColor: `${accentColor}26`,
            border: `1px solid ${accentColor}66`,
            color: accentColor,
            fontSize: isPortrait ? 16 : 14,
            fontWeight: 800,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            fontFamily: "Inter, system-ui, sans-serif",
            marginBottom: 8,
          }}
        >
          {badgeText}
        </div>
        <div
          style={{
            color: "#ffffff",
            fontSize: isPortrait ? 34 : 32,
            fontWeight: 800,
            lineHeight: 1.2,
            letterSpacing: "-0.02em",
            fontFamily: "Inter, system-ui, sans-serif",
          }}
        >
          {hook.headline}
        </div>
        {hook.subtext && (
          <div
            style={{
              marginTop: 6,
              color: "#cbd5e1",
              fontSize: isPortrait ? 21 : 19,
              fontWeight: 500,
              fontFamily: "Inter, system-ui, sans-serif",
            }}
          >
            {hook.subtext}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Renders animated opening hooks and mid-video retention pattern-interrupts.
 */
export const RetentionHookOverlay: React.FC<RetentionHookOverlayProps> = ({
  hooks = [],
  aspectRatio = "16:9",
}) => {
  const { fps, durationInFrames } = useVideoConfig();

  if (!hooks || hooks.length === 0) return null;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {hooks.map((hook, idx) => {
        const startFrame = Math.max(
          0,
          Math.min(Math.round(hook.atSeconds * fps), Math.max(0, durationInFrames - 15))
        );
        const requested = Math.max(24, Math.round((hook.durationSeconds || 3.5) * fps));
        const safeDur = Math.min(requested, Math.max(15, durationInFrames - startFrame));

        return (
          <Sequence
            key={hook.id || `hook-${idx}`}
            from={startFrame}
            durationInFrames={safeDur}
            name={`RetentionHook-${idx}`}
          >
            <SingleRetentionHook
              hook={hook}
              durationInFrames={safeDur}
              aspectRatio={aspectRatio}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
