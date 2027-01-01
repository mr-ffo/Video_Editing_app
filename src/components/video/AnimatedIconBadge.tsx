import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export type AnimatedIconName =
  | "bolt"
  | "rocket"
  | "shield"
  | "chart"
  | "code"
  | "check"
  | "brain"
  | "target"
  | "clock"
  | "globe"
  | "lock"
  | "layers";

const ICON_KEYWORDS: Array<{ name: AnimatedIconName; words: string[] }> = [
  { name: "rocket", words: ["launch", "ship", "fast", "growth", "scale", "boost", "skyrocket", "start"] },
  { name: "shield", words: ["security", "secure", "protect", "safe", "guard", "firewall", "ddos", "defense"] },
  { name: "lock", words: ["encrypt", "password", "auth", "token", "secret", "private", "key", "decrypt"] },
  { name: "chart", words: ["growth", "revenue", "money", "cost", "metric", "stat", "profit", "rate", "analytics", "retention"] },
  { name: "code", words: ["code", "api", "script", "build", "dev", "deploy", "bug", "python", "react", "terminal", "cli"] },
  { name: "brain", words: ["ai", "agent", "model", "llm", "smart", "prompt", "gemini", "claude", "learn", "think"] },
  { name: "target", words: ["goal", "focus", "hook", "viral", "audience", "win", "strategy", "result", "fix"] },
  { name: "clock", words: ["time", "second", "minute", "hour", "speed", "instant", "delay", "fast", "quick", "save"] },
  { name: "globe", words: ["cloud", "global", "web", "cdn", "edge", "world", "internet", "online", "aws"] },
  { name: "layers", words: ["stack", "system", "pipeline", "flow", "architecture", "database", "cache", "step", "layer"] },
  { name: "check", words: ["done", "ready", "free", "simple", "easy", "pro", "best", "works", "approved"] },
];

export function pickIconForSceneText(text: string): AnimatedIconName {
  const hay = text.toLowerCase();
  for (const entry of ICON_KEYWORDS) {
    if (entry.words.some((w) => hay.includes(w))) {
      return entry.name;
    }
  }
  return "bolt";
}

interface AnimatedIconBadgeProps {
  name: AnimatedIconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}

/**
 * Lightweight, frame-accurate animated SVG icon inspired by lucide-animated / react-bits.
 * Uses pure Remotion spring & stroke-dashoffset math (works identically in Preview & MP4 export).
 */
export const AnimatedIconBadge: React.FC<AnimatedIconBadgeProps> = ({
  name,
  size = 38,
  color = "#ffffff",
  strokeWidth = 2.4,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pop = spring({
    frame,
    fps,
    config: { damping: 11, stiffness: 210, mass: 0.7 },
  });
  const pulse = 1 + Math.sin(frame / 14) * 0.05;
  const drawProg = interpolate(frame, [0, 18], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const dashOffset = 100 * (1 - drawProg);
  const floatY = Math.sin(frame / 16) * 2.5;

  const common = {
    stroke: color,
    strokeWidth,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
    pathLength: 100,
    strokeDasharray: 100,
    strokeDashoffset: dashOffset,
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={{
        transform: `scale(${pop * pulse}) translateY(${floatY}px)`,
        overflow: "visible",
      }}
    >
      {name === "bolt" && <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" {...common} />}
      {name === "rocket" && (
        <>
          <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z" {...common} />
          <path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z" {...common} />
        </>
      )}
      {name === "shield" && <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" {...common} />}
      {name === "lock" && (
        <>
          <rect x="4" y="11" width="16" height="10" rx="2" {...common} />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" {...common} />
        </>
      )}
      {name === "chart" && (
        <>
          <path d="M3 3v18h18" {...common} />
          <path d="m7 14 4-4 4 4 5-6" {...common} />
        </>
      )}
      {name === "code" && (
        <>
          <path d="m16 18 6-6-6-6" {...common} />
          <path d="m8 6-6 6 6 6" {...common} />
        </>
      )}
      {name === "check" && (
        <>
          <circle cx="12" cy="12" r="9" {...common} />
          <path d="m8.5 12.5 2.5 2.5 5-5" {...common} />
        </>
      )}
      {name === "brain" && (
        <>
          <path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24A2.5 2.5 0 0 1 9.5 2z" {...common} />
          <path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24A2.5 2.5 0 0 0 14.5 2z" {...common} />
        </>
      )}
      {name === "target" && (
        <>
          <circle cx="12" cy="12" r="9" {...common} />
          <circle cx="12" cy="12" r="5" {...common} />
          <circle cx="12" cy="12" r="1.2" fill={color} />
        </>
      )}
      {name === "clock" && (
        <>
          <circle cx="12" cy="12" r="9" {...common} />
          <path d="M12 7v5l3 2" {...common} />
        </>
      )}
      {name === "globe" && (
        <>
          <circle cx="12" cy="12" r="9" {...common} />
          <path d="M3 12h18" {...common} />
          <path d="M12 3a13 13 0 0 1 4 9 13 13 0 0 1-4 9 13 13 0 0 1-4-9 13 13 0 0 1 4-9z" {...common} />
        </>
      )}
      {name === "layers" && (
        <>
          <path d="m12 2 9 5-9 5-9-5 9-5z" {...common} />
          <path d="m3 12 9 5 9-5" {...common} />
          <path d="m3 17 9 5 9-5" {...common} />
        </>
      )}
    </svg>
  );
};
