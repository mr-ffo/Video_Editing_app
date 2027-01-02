import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

interface Hero3DStageProps {
  accentHex: string;
  secondaryHex?: string;
  isLightBg?: boolean;
  isPortrait?: boolean;
  children: React.ReactNode;
}

/**
 * Lightweight, 100% free CSS 3D perspective stage (zero WebGL / zero GPU needed).
 * Renders smooth Three.js / Blender-style floating parallax depth cards with
 * rotating glass sheen & orbital halo — works identically in live Preview and
 * free CPU-only GitHub Actions MP4 exports.
 */
export const Hero3DStage: React.FC<Hero3DStageProps> = ({
  accentHex,
  secondaryHex = "#8b5cf6",
  isLightBg = false,
  isPortrait = false,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 150, mass: 0.9 },
  });

  // Gentle continuous 3D camera orbit (subtle, editorial — never dizzying)
  const rotY = Math.sin(frame / 28) * 7.5 + interpolate(enter, [0, 1], [-14, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const rotX = Math.cos(frame / 36) * 4.5 + interpolate(enter, [0, 1], [10, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const floatY = Math.sin(frame / 22) * 7;

  // Glossy glass sheen sweep traveling across the card surface
  const sheenPos = interpolate(frame % 110, [0, 65], [-120, 220], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <div
      style={{
        perspective: 1200,
        width: "100%",
        maxWidth: isPortrait ? 900 : 1120,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        position: "relative",
      }}
    >
      {/* Back depth shadow halo tilted in 3D space */}
      <div
        style={{
          position: "absolute",
          inset: "8% 6%",
          borderRadius: 36,
          background: `radial-gradient(ellipse at 50% 60%, ${accentHex}44 0%, ${secondaryHex}22 45%, transparent 74%)`,
          filter: "blur(32px)",
          transform: `translateY(${24 + floatY * 0.5}px) rotateX(${rotX * 0.5}deg) rotateY(${rotY * 0.5}deg)`,
          opacity: isLightBg ? 0.35 : 0.72,
          pointerEvents: "none",
        }}
      />

      {/* Tilted 3D Perspective Container */}
      <div
        style={{
          position: "relative",
          width: "100%",
          borderRadius: 32,
          padding: isPortrait ? "36px 32px" : "30px 44px",
          background: isLightBg
            ? "linear-gradient(145deg, rgba(255,255,255,0.92) 0%, rgba(248,250,252,0.84) 100%)"
            : "linear-gradient(145deg, rgba(17,24,39,0.72) 0%, rgba(9,12,20,0.62) 100%)",
          border: `1.5px solid ${accentHex}${isLightBg ? "44" : "55"}`,
          boxShadow: isLightBg
            ? `0 28px 64px rgba(15,23,42,0.12), inset 0 1px 0 rgba(255,255,255,0.9)`
            : `0 32px 72px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.14), 0 0 42px ${accentHex}1e`,
          transformStyle: "preserve-3d",
          transform: `translateY(${floatY}px) rotateX(${rotX}deg) rotateY(${rotY}deg) scale(${0.92 + enter * 0.08})`,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        {/* Subtle Glass Sheen Sweep */}
        <div
          style={{
            position: "absolute",
            top: "-40%",
            bottom: "-40%",
            left: `${sheenPos}%`,
            width: "34%",
            background: "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.09) 50%, transparent 100%)",
            transform: "skewX(-22deg)",
            pointerEvents: "none",
          }}
        />
        <div style={{ position: "relative", zIndex: 2, width: "100%", display: "flex", flexDirection: "column", alignItems: "center" }}>
          {children}
        </div>
      </div>
    </div>
  );
};
