import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";

export interface FacelessAvatarPresenterProps {
  accentHex?: string;
  isPortrait?: boolean;
  poseIndex?: number;
}

/**
 * Clean, deterministic flat-vector 2D presenter avatar for faceless explainer videos.
 * Features breathing drift, natural periodic blinking, subtle talking mouth pulse,
 * and expressive hand gesture variation across scenes — zero camera footage required.
 */
export const FacelessAvatarPresenter: React.FC<FacelessAvatarPresenterProps> = ({
  accentHex = "#bef264",
  isPortrait = true,
  poseIndex = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Gentle breathing motion
  const breathY = Math.sin((frame / (fps * 2.4)) * Math.PI * 2) * 3.5;
  // Subtle head nod/tilt
  const headTilt = Math.sin((frame / (fps * 3.2)) * Math.PI * 2) * 2.2;
  // Natural periodic blink every ~3.4 seconds
  const blinkCycle = frame % Math.round(fps * 3.4);
  const isBlinking = blinkCycle >= Math.round(fps * 3.25);
  // Subtle talking mouth cadence
  const mouthOpen = 0.35 + 0.65 * Math.abs(Math.sin(frame * 0.42)) * (Math.sin(frame * 0.09) > -0.25 ? 1 : 0.15);

  // Expressive arm rotation based on scene pose
  const baseArmAngle = poseIndex % 3 === 0 ? -18 : poseIndex % 3 === 1 ? -42 : 6;
  const armWave = Math.sin((frame / (fps * 1.8)) * Math.PI * 2) * 6;
  const armRotate = baseArmAngle + armWave;

  const size = isPortrait ? 310 : 250;

  return (
    <div
      style={{
        position: "absolute",
        bottom: isPortrait ? 78 : 22,
        right: isPortrait ? 28 : 42,
        width: size,
        height: size * 1.08,
        pointerEvents: "none",
        zIndex: 25,
        transform: `translateY(${breathY}px)`,
        filter: `drop-shadow(0 18px 34px rgba(0, 0, 0, 0.7))`,
      }}
    >
      <svg
        viewBox="0 0 260 280"
        width="100%"
        height="100%"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Subtle Rim Glow Behind Avatar */}
        <ellipse cx="132" cy="145" rx="92" ry="96" fill={accentHex} opacity="0.1" />

        {/* Gesturing Right Arm (from viewer's left) */}
        <g transform={`translate(76 205) rotate(${armRotate})`}>
          <rect x="-14" y="-82" width="26" height="86" rx="13" fill="#1e242b" stroke="#334155" strokeWidth="2" />
          {/* Sleeve cuff */}
          <rect x="-15" y="-84" width="28" height="10" rx="5" fill="#475569" />
          {/* Hand */}
          <circle cx="-1" cy="-94" r="14" fill="#d8b494" />
          {/* Pointing finger */}
          <rect x="-6" y="-114" width="9" height="22" rx="4.5" fill="#d8b494" />
        </g>

        {/* Torso / Open Dark Jacket + White Tee */}
        <path
          d="M66 280 C66 210 92 184 134 184 C176 184 202 210 202 280 Z"
          fill="#1a1f26"
          stroke="#2f3742"
          strokeWidth="2.5"
        />
        {/* Inner White Shirt */}
        <path d="M108 188 L134 196 L160 188 L156 280 L112 280 Z" fill="#f1f5f9" />
        {/* Jacket Lapels */}
        <path d="M108 188 L112 280 L88 280 L92 198 Z" fill="#11151a" />
        <path d="M160 188 L156 280 L180 280 L176 198 Z" fill="#11151a" />
        {/* Subtle Accent Lapel Pin */}
        <circle cx="170" cy="222" r="5" fill={accentHex} />

        {/* Neck */}
        <rect x="118" y="160" width="32" height="36" rx="12" fill="#cfa482" />
        <ellipse cx="134" cy="176" rx="16" ry="7" fill="#b98a68" opacity="0.45" />

        {/* Head Group */}
        <g transform={`translate(134 126) rotate(${headTilt})`}>
          {/* Ears */}
          <circle cx="-54" cy="4" r="11" fill="#d2a885" />
          <circle cx="54" cy="4" r="11" fill="#d2a885" />

          {/* Face Base */}
          <rect x="-52" y="-56" width="104" height="108" rx="44" fill="#e0bc9b" />
          {/* Soft jawline shadow */}
          <path d="M-40 24 Q0 58 40 24 Q20 48 0 48 Q-20 48 -40 24 Z" fill="#cca07c" opacity="0.3" />

          {/* Hair */}
          <path
            d="M-54 -14 C-56 -64 -24 -76 4 -76 C36 -76 58 -60 54 -12 C44 -34 26 -42 2 -42 C-24 -42 -42 -32 -54 -14 Z"
            fill="#2b211c"
          />
          {/* Hair Highlight */}
          <path
            d="M-28 -58 C-10 -66 16 -66 30 -54"
            stroke="#4b3a30"
            strokeWidth="4"
            strokeLinecap="round"
            opacity="0.6"
          />

          {/* Eyebrows */}
          <path d="M-30 -16 Q-20 -22 -10 -17" stroke="#2b211c" strokeWidth="4.2" strokeLinecap="round" />
          <path d="M10 -17 Q20 -22 30 -16" stroke="#2b211c" strokeWidth="4.2" strokeLinecap="round" />

          {/* Eyes */}
          {isBlinking ? (
            <>
              <path d="M-28 -2 Q-20 3 -12 -2" stroke="#1e293b" strokeWidth="3.5" strokeLinecap="round" />
              <path d="M12 -2 Q20 3 28 -2" stroke="#1e293b" strokeWidth="3.5" strokeLinecap="round" />
            </>
          ) : (
            <>
              <ellipse cx="-20" cy="-2" rx="6.5" ry="7.2" fill="#ffffff" />
              <circle cx="-19" cy="-2" r="4" fill="#1e293b" />
              <circle cx="-17.5" cy="-3.5" r="1.4" fill="#ffffff" />

              <ellipse cx="20" cy="-2" rx="6.5" ry="7.2" fill="#ffffff" />
              <circle cx="21" cy="-2" r="4" fill="#1e293b" />
              <circle cx="22.5" cy="-3.5" r="1.4" fill="#ffffff" />
            </>
          )}

          {/* Nose */}
          <path d="M0 4 L-2 16 Q0 19 4 16" stroke="#b98a68" strokeWidth="2.8" strokeLinecap="round" />

          {/* Talking Mouth */}
          <ellipse
            cx="0"
            cy="30"
            rx="11"
            ry={2.8 + mouthOpen * 5.2}
            fill="#883e3b"
          />
          <rect
            x="-7"
            y={27 - mouthOpen * 1.5}
            width="14"
            height={2.6}
            rx="1.3"
            fill="#ffffff"
            opacity={mouthOpen > 0.2 ? 0.92 : 0}
          />
        </g>
      </svg>
    </div>
  );
};
