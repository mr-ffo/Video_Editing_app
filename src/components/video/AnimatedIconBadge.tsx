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
  | "layers"
  | "sparkles"
  | "flame"
  | "dollar"
  | "play";

const ICON_KEYWORDS: Array<{ name: AnimatedIconName; words: string[] }> = [
  { name: "flame", words: ["viral", "hot", "trend", "fire", "explod", "urgent", "crazy", "secret", "warning", "stop"] },
  { name: "dollar", words: ["money", "cost", "price", "free", "profit", "pay", "revenue", "dollar", "budget", "cheap", "million", "earn"] },
  { name: "play", words: ["video", "edit", "watch", "stream", "media", "audio", "voice", "music", "caption", "youtube", "tiktok", "reel", "clip"] },
  { name: "sparkles", words: ["magic", "create", "design", "style", "animated", "animation", "graphic", "visual", "clean", "stunning", "modern"] },
  { name: "rocket", words: ["launch", "ship", "fast", "growth", "scale", "boost", "skyrocket", "start", "grow"] },
  { name: "shield", words: ["security", "secure", "protect", "safe", "guard", "firewall", "ddos", "defense", "attack", "hack"] },
  { name: "lock", words: ["encrypt", "password", "auth", "token", "private", "key", "decrypt", "login", "access"] },
  { name: "chart", words: ["metric", "stat", "rate", "analytics", "retention", "data", "percent", "score", "number", "chart", "dashboard"] },
  { name: "code", words: ["code", "api", "script", "build", "dev", "deploy", "bug", "python", "react", "terminal", "cli", "github", "docker"] },
  { name: "brain", words: ["ai", "agent", "model", "llm", "smart", "prompt", "gemini", "claude", "learn", "think", "neural", "automate", "workflow"] },
  { name: "target", words: ["goal", "focus", "hook", "audience", "win", "strategy", "result", "fix", "tip", "step"] },
  { name: "clock", words: ["time", "second", "minute", "hour", "speed", "instant", "delay", "quick", "save", "wait"] },
  { name: "globe", words: ["cloud", "global", "web", "cdn", "edge", "world", "internet", "online", "aws", "server", "deploy"] },
  { name: "layers", words: ["stack", "system", "pipeline", "flow", "architecture", "database", "cache", "layer", "sync", "connect"] },
  { name: "check", words: ["done", "ready", "simple", "easy", "pro", "best", "works", "approved", "success", "complete"] },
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
  localFrame?: number;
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
  localFrame,
}) => {
  const currentFrame = useCurrentFrame();
  const frame = localFrame !== undefined ? Math.max(0, localFrame) : currentFrame;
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
      {name === "sparkles" && (
        <>
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" {...common} />
          <path d="M19 3v4" {...common} />
          <path d="M21 5h-4" {...common} />
        </>
      )}
      {name === "flame" && (
        <path d="M12 2c.5 3.5-1.5 5.5-2.5 7C8 11.2 7 12.8 7 15a5 5 0 0 0 10 0c0-2.8-1.8-5.1-3-6.5-.5 1.8-1.6 2.8-2.5 3.1.2-2.8-.6-6.2.5-9.6z" {...common} />
      )}
      {name === "dollar" && (
        <>
          <line x1="12" y1="2" x2="12" y2="22" {...common} />
          <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" {...common} />
        </>
      )}
      {name === "play" && (
        <>
          <circle cx="12" cy="12" r="9" {...common} />
          <polygon points="10 8 16 12 10 16 10 8" {...common} />
        </>
      )}
    </svg>
  );
};
