import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { ZoomCue } from "../../types/aiEdit";

export interface SmartZoomLayerProps {
  zoomCues?: ZoomCue[];
  children: React.ReactNode;
}

/**
 * Deterministic camera zoom & reframing wrapper for Remotion.
 * Smoothly punches in to highlight spoken emphasis moments and eases back to 1.0x.
 */
export const SmartZoomLayer: React.FC<SmartZoomLayerProps> = ({
  zoomCues = [],
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (!zoomCues || zoomCues.length === 0) {
    return <>{children}</>;
  }

  let activeScale = 1.0;
  let originX = 50;
  let originY = 42;

  for (const cue of zoomCues) {
    const startFrame = Math.max(0, Math.round(cue.atSeconds * fps));
    const totalFrames = Math.max(24, Math.round((cue.durationSeconds || 3.5) * fps));
    const endFrame = startFrame + totalFrames;

    if (frame < startFrame || frame > endFrame) {
      continue;
    }

    const enterProgress = spring({
      frame: frame - startFrame,
      fps,
      config: { damping: 20, stiffness: 110, mass: 0.9 },
    });

    const exitFrames = Math.min(18, Math.floor(totalFrames / 3));
    const exitProgress = interpolate(
      frame,
      [Math.max(startFrame, endFrame - exitFrames), endFrame],
      [1, 0],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
    );

    const strength = Math.min(1, enterProgress) * exitProgress;
    const targetScale = Math.min(1.35, Math.max(1.04, cue.scale || 1.15));
    const computedScale = interpolate(strength, [0, 1], [1, targetScale], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });

    if (computedScale > activeScale) {
      activeScale = computedScale;
      originX = Math.min(85, Math.max(15, cue.focusX ?? 50));
      originY = Math.min(80, Math.max(20, cue.focusY ?? 42));
    }
  }

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          transform: `scale(${activeScale})`,
          transformOrigin: `${originX}% ${originY}%`,
        }}
      >
        {children}
      </div>
    </div>
  );
};
