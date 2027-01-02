import React from "react";
import {
  AbsoluteFill,
  Audio,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { FacelessAvatarPresenter } from "../components/video/FacelessAvatarPresenter";
import { AnimatedIconBadge, pickIconForSceneText } from "../components/video/AnimatedIconBadge";
import { FacelessCaptionOverlay } from "../components/video/FacelessCaptionOverlay";
import { Hero3DStage } from "../components/video/Hero3DStage";
import { GSAP_EASE } from "../lib/motionEasing";
import { KineticWordStack, ScrambleText } from "../components/templates";
import { DEFAULT_STYLE_SHEET } from "../data/styleSheetPresets";
import type { FacelessScene, FacelessVideoPlan, VideoStyleSheet } from "../types/styleSheet";

export interface FacelessMotionVideoProps {
  plan?: FacelessVideoPlan;
}

const FALLBACK_PLAN: FacelessVideoPlan = {
  title: "Faceless Motion Studio",
  summary: "Describe any topic and Gemini builds a pro animated video.",
  aspectRatio: "9:16",
  totalDurationSeconds: 18,
  showAvatar: true,
  styleSheet: DEFAULT_STYLE_SHEET,
  scenes: [
    {
      id: "demo-1",
      sceneType: "hook",
      eyebrow: "SYNTAX OPS STUDIO",
      headline: "Stop editing videos manually",
      highlightWord: "manually",
      subtext: "Turn any idea into crisp motion graphics in seconds.",
      durationSeconds: 3.5,
      sfx: "impact",
    },
    {
      id: "demo-2",
      sceneType: "stat",
      eyebrow: "COST PER VIDEO",
      headline: "Cut Your Costs",
      metricValue: "$0",
      metricLabel: "Free cloud rendering via GitHub Actions",
      durationSeconds: 3.5,
      sfx: "whoosh",
    },
    {
      id: "demo-3",
      sceneType: "gauge",
      eyebrow: "RETENTION SCORE",
      headline: "Upgrade your content",
      highlightWord: "content",
      metricValue: "92",
      scoreMax: 100,
      metricLabel: "Hooks • SFX • Selection-Box Captions",
      durationSeconds: 4,
      sfx: "whoosh",
    },
    {
      id: "demo-4",
      sceneType: "bullets",
      eyebrow: "HOW IT WORKS",
      headline: "Three simple steps",
      highlightWord: "simple",
      items: ["Pick Keynote or Neon style", "Describe your topic", "Export 1080p MP4 free"],
      durationSeconds: 4,
      sfx: "pop",
    },
    {
      id: "demo-5",
      sceneType: "cta",
      eyebrow: "READY?",
      headline: "Build your first video",
      highlightWord: "first",
      subtext: "Zero camera needed. Pure motion graphics.",
      durationSeconds: 3,
      sfx: "impact",
    },
  ],
};

function isLightColor(hex: string): boolean {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 165;
}

function renderHighlightedHeadline(
  headline: string,
  highlightWord: string | undefined,
  accentHex: string,
  primaryHex: string,
  highlightMode: "glow" | "selection-box",
  frame: number,
  fps: number,
  isLightBg: boolean
): React.ReactNode {
  const words = headline.trim().split(/\s+/).filter(Boolean);
  const targetClean = (highlightWord || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  return words.map((word, idx) => {
    const wClean = word.toLowerCase().replace(/[^a-z0-9]/g, "");
    const isHit =
      Boolean(targetClean) &&
      (wClean === targetClean || wClean.includes(targetClean));

    const wSpring = spring({
      frame: Math.max(0, frame - idx * 3),
      fps,
      config: { damping: 14, stiffness: 250, mass: 0.6 },
    });
    const ty = interpolate(wSpring, [0, 1], [22, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const sc = interpolate(wSpring, [0, 1], [0.88, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
    const op = Math.min(1, wSpring * 1.25);

    if (highlightMode === "selection-box") {
      if (isHit) {
        return (
          <span
            key={`${word}-${idx}`}
            style={{
              position: "relative",
              display: "inline-block",
              color: primaryHex,
              fontWeight: 800,
              padding: "2px 14px 6px",
              margin: "4px 8px",
              border: `2.5px solid ${accentHex}`,
              borderRadius: 4,
              backgroundColor: `${accentHex}16`,
              boxShadow: `0 0 24px ${accentHex}28`,
              opacity: op,
              transform: `translateY(${ty}px) scale(${sc})`,
            }}
          >
            <span
              style={{
                position: "absolute",
                top: -6,
                left: -6,
                width: 11,
                height: 11,
                borderRadius: 999,
                backgroundColor: accentHex,
                boxShadow: `0 0 10px ${accentHex}`,
              }}
            />
            <span
              style={{
                position: "absolute",
                bottom: -6,
                right: -6,
                width: 11,
                height: 11,
                borderRadius: 999,
                backgroundColor: accentHex,
                boxShadow: `0 0 10px ${accentHex}`,
              }}
            />
            {word}
          </span>
        );
      }
      return (
        <span
          key={`${word}-${idx}`}
          style={{
            display: "inline-block",
            margin: "0 7px",
            color: isLightBg ? "rgba(15, 23, 42, 0.52)" : "rgba(226, 232, 240, 0.55)",
            fontWeight: 500,
            opacity: op,
            transform: `translateY(${ty}px) scale(${sc})`,
          }}
        >
          {word}
        </span>
      );
    }

    return (
      <span
        key={`${word}-${idx}`}
        style={{
          display: "inline-block",
          margin: "0 7px",
          color: isHit ? accentHex : primaryHex,
          textShadow: isHit ? `0 0 30px ${accentHex}66` : undefined,
          opacity: op,
          transform: `translateY(${ty}px) scale(${isHit ? sc * 1.04 : sc})`,
        }}
      >
        {word}
      </span>
    );
  });
}

/** Mechanical split flip-counter digit tiles (inspired by reelsuniai_20261228_1.mp4). */
const SplitFlipCounter: React.FC<{
  value: string;
  label?: string;
  accentHex: string;
  frame: number;
  fps: number;
  isPortrait: boolean;
}> = ({ value, label, accentHex, frame, fps, isPortrait }) => {
  const chars = value.trim().slice(0, 6).split("");
  const tileW = isPortrait ? 132 : 122;
  const tileH = isPortrait ? 194 : 178;
  const fontSize = isPortrait ? 124 : 112;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 22 }}>
      <div
        style={{
          padding: isPortrait ? "30px 34px 36px" : "26px 32px 32px",
          borderRadius: 28,
          backgroundColor: "#111520",
          border: "1.5px solid rgba(148, 163, 184, 0.25)",
          boxShadow: `0 28px 60px rgba(0,0,0,0.72), 0 0 40px ${accentHex}1c`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 18,
        }}
      >
        {label && (
          <span
            style={{
              color: "#cbd5e1",
              fontSize: isPortrait ? 24 : 20,
              fontWeight: 700,
              letterSpacing: "0.14em",
              textTransform: "uppercase",
              fontFamily: "Inter, system-ui, sans-serif",
            }}
          >
            {label}
          </span>
        )}
        <div style={{ display: "flex", gap: 14 }}>
          {chars.map((ch, idx) => {
            const tileSpring = spring({
              frame: Math.max(0, frame - idx * 4),
              fps,
              config: { damping: 12, stiffness: 240, mass: 0.6 },
            });
            return (
              <div
                key={`${ch}-${idx}`}
                style={{
                  position: "relative",
                  width: tileW,
                  height: tileH,
                  borderRadius: 20,
                  backgroundColor: "#181d2a",
                  border: "1.5px solid rgba(255,255,255,0.12)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.1), 0 12px 24px rgba(0,0,0,0.5)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize,
                  fontWeight: 900,
                  color: "#f8fafc",
                  fontFamily: "Montserrat, Inter, system-ui, sans-serif",
                  transform: `scale(${interpolate(tileSpring, [0, 1], [0.75, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })})`,
                }}
              >
                {ch}
                {/* Mechanical horizontal flip seam */}
                <span
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: "50%",
                    height: 3,
                    backgroundColor: "#06080f",
                    opacity: 0.85,
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Spotlight Floor Halo */}
      <div
        style={{
          width: isPortrait ? 560 : 500,
          height: 22,
          borderRadius: 999,
          border: `1.5px solid ${accentHex}66`,
          boxShadow: `0 0 36px ${accentHex}55`,
          opacity: 0.75,
        }}
      />
    </div>
  );
};

/** Animated circular score gauge (inspired by contentlab.cc_20261228_2.mp4). */
const RadialScoreGauge: React.FC<{
  scoreStr: string;
  maxScore?: number;
  label?: string;
  accentHex: string;
  frame: number;
  fps: number;
  isPortrait: boolean;
}> = ({ scoreStr, maxScore = 100, label, accentHex, frame, fps, isPortrait }) => {
  const numeric = Math.max(0, Math.min(maxScore, parseFloat(scoreStr.replace(/[^0-9.]/g, "")) || 0));
  const prog = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 120, mass: 0.9 },
  });
  const currentScore = Math.round(numeric * Math.min(1, prog));
  const pct = maxScore > 0 ? (numeric * Math.min(1, prog)) / maxScore : 0;

  const size = isPortrait ? 310 : 270;
  const stroke = 20;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - pct);

  return (
    <div
      style={{
        padding: isPortrait ? "34px 40px" : "28px 36px",
        borderRadius: 28,
        backgroundColor: "#14181d",
        border: "1.5px solid rgba(255,255,255,0.12)",
        boxShadow: `0 24px 56px rgba(0,0,0,0.62), 0 0 36px ${accentHex}18`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 16,
      }}
    >
      <div style={{ position: "relative", width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={accentHex}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ filter: `drop-shadow(0 0 12px ${accentHex}88)` }}
          />
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <span
            style={{
              fontSize: isPortrait ? 92 : 80,
              fontWeight: 900,
              color: accentHex,
              lineHeight: 1,
              fontFamily: "Montserrat, Inter, system-ui, sans-serif",
            }}
          >
            {currentScore}
          </span>
          <span
            style={{
              fontSize: isPortrait ? 26 : 22,
              fontWeight: 600,
              color: "#94a3b8",
              marginTop: 6,
              fontFamily: "Inter, system-ui, sans-serif",
            }}
          >
            / {maxScore}
          </span>
        </div>
      </div>
      {label && (
        <span
          style={{
            color: "#cbd5e1",
            fontSize: isPortrait ? 24 : 20,
            fontWeight: 600,
            fontFamily: "Inter, system-ui, sans-serif",
            textAlign: "center",
          }}
        >
          {label}
        </span>
      )}
    </div>
  );
};

/** Animated ascending growth line chart with glowing head dot & shaded gradient fill. */
const AnimatedGrowthChart: React.FC<{
  label?: string;
  metricValue?: string;
  accentHex: string;
  frame: number;
  fps: number;
  isPortrait: boolean;
  isLightBg: boolean;
}> = ({ label, metricValue, accentHex, frame, fps, isPortrait, isLightBg }) => {
  const prog = interpolate(
    spring({ frame, fps, config: { damping: 18, stiffness: 90, mass: 1 } }),
    [0, 1],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const w = isPortrait ? 780 : 880;
  const h = isPortrait ? 310 : 280;
  const pathD = "M 30 250 C 160 245, 220 190, 340 175 C 460 160, 520 95, 650 85 C 700 80, 725 45, 750 38";
  const areaD = `${pathD} L 750 270 L 30 270 Z`;
  const pathLen = 880;
  const headX = interpolate(prog, [0, 1], [30, 750], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const headY = interpolate(prog, [0, 0.35, 0.65, 1], [250, 190, 115, 38], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  return (
    <div
      style={{
        width: "100%",
        maxWidth: isPortrait ? 860 : 980,
        padding: isPortrait ? "26px 30px" : "24px 32px",
        borderRadius: 24,
        backgroundColor: isLightBg ? "#ffffff" : "#111520",
        border: `1.5px solid ${isLightBg ? "rgba(15,23,42,0.12)" : `${accentHex}44`}`,
        boxShadow: isLightBg
          ? "0 20px 50px rgba(15,23,42,0.12)"
          : `0 24px 56px rgba(0,0,0,0.62), 0 0 36px ${accentHex}1c`,
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span
          style={{
            color: isLightBg ? "#334155" : "#cbd5e1",
            fontSize: isPortrait ? 24 : 20,
            fontWeight: 700,
            fontFamily: "Inter, system-ui, sans-serif",
          }}
        >
          {label || "Growth Trajectory"}
        </span>
        <span
          style={{
            padding: "5px 14px",
            borderRadius: 999,
            backgroundColor: `${accentHex}20`,
            border: `1px solid ${accentHex}66`,
            color: accentHex,
            fontSize: isPortrait ? 22 : 18,
            fontWeight: 800,
            fontFamily: "Montserrat, Inter, system-ui, sans-serif",
          }}
        >
          {metricValue || "+312%"}
        </span>
      </div>

      <svg width="100%" viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
        <defs>
          <linearGradient id="chartFillGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentHex} stopOpacity="0.32" />
            <stop offset="100%" stopColor={accentHex} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        {[70, 140, 210].map((y) => (
          <line
            key={y}
            x1="20"
            y1={y}
            x2={w - 20}
            y2={y}
            stroke={isLightBg ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.07)"}
            strokeDasharray="6 8"
          />
        ))}
        <path d={areaD} fill="url(#chartFillGrad)" opacity={prog} />
        <path
          d={pathD}
          fill="none"
          stroke={accentHex}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={pathLen}
          strokeDashoffset={pathLen * (1 - prog)}
          style={{ filter: `drop-shadow(0 0 10px ${accentHex}99)` }}
        />
        <circle
          cx={headX}
          cy={headY}
          r="18"
          fill={accentHex}
          opacity={0.25 * prog}
        />
        <circle
          cx={headX}
          cy={headY}
          r="9"
          fill="#ffffff"
          stroke={accentHex}
          strokeWidth="5"
          opacity={prog}
        />
      </svg>
    </div>
  );
};

const EDITORIAL_PASTELS = [
  { bg: "#e0f2fe", fg: "#2563eb" },
  { bg: "#cffafe", fg: "#0891b2" },
  { bg: "#ede9fe", fg: "#7c3aed" },
  { bg: "#fef3c7", fg: "#d97706" },
  { bg: "#dcfce7", fg: "#16a34a" },
];

/**
 * Editorial Grid signature scene renderer (inspired by iamraj4u__20261231_1.mp4):
 * - Off-white graph-paper canvas with clean top coral-dot eyebrow & segmented progress bar
 * - Floating dark hero banner, macOS browser mockup, fanned-out tilted numbered cards
 * - Hand-drawn animated coral marker underline & italic serif + giant coral numeral
 * - Signature bottom dark rounded caption pill with coral highlight word
 */
const EditorialGridSceneCard: React.FC<{
  scene: FacelessScene;
  durationInFrames: number;
  isPortrait: boolean;
  sceneIndex: number;
  totalScenes: number;
  showCaptions: boolean;
  captionMode?: "sentence" | "punchy";
  showSentenceVisuals: boolean;
}> = ({
  scene,
  durationInFrames,
  isPortrait,
  sceneIndex,
  totalScenes,
  showCaptions,
  captionMode = "sentence",
  showSentenceVisuals,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 15, stiffness: 200, mass: 0.75 },
  });
  const exitFrames = Math.min(7, Math.floor(durationInFrames / 5));
  const exit = interpolate(
    frame,
    [Math.max(0, durationInFrames - exitFrames), durationInFrames],
    [1, 0],
    { easing: GSAP_EASE.power2In, extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );
  const opacity = Math.min(1, enter * 1.2) * exit;
  const liftY = interpolate(enter, [0, 1], [32, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const underlineProg = interpolate(frame, [10, 26], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const coral = "#f05032";
  const ink = "#14171c";
  const captionText = scene.narration || scene.subtext || scene.headline;

  const items =
    scene.items && scene.items.length > 0
      ? scene.items.slice(0, 5)
      : ["Step One", "Step Two", "Step Three"];

  const segCount = Math.min(6, Math.max(3, totalScenes));
  const activeSeg = Math.min(segCount - 1, Math.floor((sceneIndex / Math.max(1, totalScenes)) * segCount));

  return (
    <AbsoluteFill style={{ opacity }}>
      {/* Top Minimal Editorial Header */}
      <div
        style={{
          position: "absolute",
          top: isPortrait ? 64 : 40,
          left: isPortrait ? 48 : 64,
          right: isPortrait ? 48 : 64,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          zIndex: 20,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              width: 10,
              height: 10,
              borderRadius: 999,
              backgroundColor: coral,
            }}
          />
          <span
            style={{
              fontFamily: "Inter, system-ui, sans-serif",
              fontSize: isPortrait ? 20 : 16,
              fontWeight: 700,
              letterSpacing: "0.14em",
              color: "#52525b",
              textTransform: "uppercase",
            }}
          >
            {scene.eyebrow || `SECTION 0${sceneIndex + 1}`}
          </span>
        </div>

        {/* Segmented Step Progress Bar */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {Array.from({ length: segCount }).map((_, idx) => (
            <div
              key={idx}
              style={{
                width: idx === activeSeg ? 32 : 18,
                height: 6,
                borderRadius: 999,
                backgroundColor: idx === activeSeg ? coral : "#d4d4d8",
              }}
            />
          ))}
        </div>
      </div>

      {/* Main Content Stage */}
      <AbsoluteFill
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          paddingLeft: isPortrait ? 56 : 110,
          paddingRight: isPortrait ? 56 : 110,
          paddingBottom: isPortrait ? 190 : 120,
          paddingTop: isPortrait ? 90 : 60,
          transform: `translateY(${liftY}px)`,
        }}
      >
        {scene.sceneType === "hook" || scene.sceneType === "cta" ? (
          <div style={{ width: "100%", maxWidth: isPortrait ? 860 : 960, display: "flex", flexDirection: "column", alignItems: "center", gap: 36 }}>
            {/* Stacked Dark Floating Hero Banner */}
            <div style={{ position: "relative", width: "100%" }}>
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  transform: "translateY(18px) scale(0.97)",
                  borderRadius: 28,
                  backgroundColor: "rgba(20,23,28,0.12)",
                }}
              />
              <div
                style={{
                  position: "relative",
                  borderRadius: 28,
                  backgroundColor: ink,
                  padding: isPortrait ? "42px 44px" : "36px 48px",
                  display: "flex",
                  alignItems: "center",
                  gap: 28,
                  boxShadow: "0 24px 60px rgba(15,23,42,0.22)",
                }}
              >
                <div
                  style={{
                    width: isPortrait ? 92 : 76,
                    height: isPortrait ? 92 : 76,
                    borderRadius: 999,
                    background: "radial-gradient(circle, rgba(240,80,50,0.28) 0%, #111827 72%)",
                    border: "1.5px solid rgba(240,80,50,0.45)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    fontSize: isPortrait ? 38 : 32,
                    fontWeight: 900,
                    color: "#ffffff",
                  }}
                >
                  <AnimatedIconBadge
                    name={pickIconForSceneText(`${scene.eyebrow || ""} ${scene.headline} ${scene.subtext || ""}`)}
                    size={isPortrait ? 44 : 38}
                    color="#ffffff"
                  />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, textAlign: "left" }}>
                  <span
                    style={{
                      fontSize: isPortrait ? 18 : 15,
                      fontWeight: 700,
                      letterSpacing: "0.14em",
                      color: coral,
                      textTransform: "uppercase",
                      fontFamily: "Inter, system-ui, sans-serif",
                    }}
                  >
                    {scene.eyebrow || "FEATURED"}
                  </span>
                  <span
                    style={{
                      fontSize: isPortrait ? 52 : 46,
                      fontWeight: 900,
                      lineHeight: 1.06,
                      color: "#ffffff",
                      letterSpacing: "-0.02em",
                      fontFamily: "Montserrat, Inter, system-ui, sans-serif",
                    }}
                  >
                    {scene.headline}
                  </span>
                </div>
              </div>
            </div>

            {scene.subtext && (
              <div style={{ position: "relative", display: "inline-block", maxWidth: "90%", textAlign: "center" }}>
                <span
                  style={{
                    fontSize: isPortrait ? 34 : 28,
                    fontWeight: 700,
                    color: ink,
                    fontFamily: "Inter, system-ui, sans-serif",
                  }}
                >
                  {scene.subtext}
                </span>
                <svg
                  width="100%"
                  height="16"
                  viewBox="0 0 300 16"
                  preserveAspectRatio="none"
                  style={{ display: "block", marginTop: 4 }}
                >
                  <path
                    d="M 4 11 Q 150 2 296 9"
                    fill="none"
                    stroke={coral}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray="320"
                    strokeDashoffset={320 * (1 - underlineProg)}
                  />
                </svg>
              </div>
            )}
          </div>
        ) : scene.sceneType === "code" || scene.sceneType === "flow" ? (
          <div style={{ width: "100%", maxWidth: isPortrait ? 880 : 980, display: "flex", flexDirection: "column", alignItems: "center", gap: 36 }}>
            {/* Minimal macOS Browser Mockup Card */}
            <div
              style={{
                width: "100%",
                borderRadius: 24,
                backgroundColor: "#ffffff",
                border: "1px solid rgba(20,23,28,0.08)",
                boxShadow: "0 24px 64px rgba(15,23,42,0.1)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "16px 22px",
                  borderBottom: "1px solid rgba(20,23,28,0.06)",
                  backgroundColor: "#fafaf8",
                }}
              >
                <div style={{ width: 13, height: 13, borderRadius: 999, backgroundColor: "#ef4444" }} />
                <div style={{ width: 13, height: 13, borderRadius: 999, backgroundColor: "#f59e0b" }} />
                <div style={{ width: 13, height: 13, borderRadius: 999, backgroundColor: "#22c55e" }} />
                <div
                  style={{
                    flex: 1,
                    marginLeft: 12,
                    padding: "6px 16px",
                    borderRadius: 999,
                    backgroundColor: "#eeede6",
                    fontSize: 16,
                    fontWeight: 600,
                    color: "#52525b",
                    textAlign: "center",
                    fontFamily: "Inter, system-ui, sans-serif",
                  }}
                >
                  {(scene.eyebrow || "workspace.studio").toLowerCase().replace(/\s+/g, ".")}
                </div>
              </div>
              <div style={{ padding: isPortrait ? "34px 36px" : "28px 36px", display: "flex", flexDirection: "column", gap: 18 }}>
                {(scene.codeLines && scene.codeLines.length > 0 ? scene.codeLines : items).slice(0, 4).map((line, i) => {
                  const barColors = ["#3b82f6", "#16a34a", "#52525b", "#f59e0b"];
                  const barPct = interpolate(frame, [i * 5, i * 5 + 22], [12, 88 - i * 14], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  });
                  return (
                    <div key={i} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <span
                        style={{
                          fontSize: isPortrait ? 24 : 20,
                          fontWeight: 700,
                          color: ink,
                          fontFamily: "Inter, system-ui, sans-serif",
                          textAlign: "left",
                        }}
                      >
                        {line}
                      </span>
                      <div style={{ height: 10, borderRadius: 999, backgroundColor: "#f1f0eb", overflow: "hidden" }}>
                        <div
                          style={{
                            height: "100%",
                            width: `${barPct}%`,
                            borderRadius: 999,
                            backgroundColor: barColors[i % barColors.length],
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ position: "relative", textAlign: "center" }}>
              <span
                style={{
                  fontSize: isPortrait ? 58 : 50,
                  fontWeight: 900,
                  lineHeight: 1.05,
                  color: ink,
                  textTransform: "uppercase",
                  letterSpacing: "-0.025em",
                  fontFamily: "Montserrat, Inter, system-ui, sans-serif",
                }}
              >
                {scene.headline}
              </span>
            </div>
          </div>
        ) : scene.sceneType === "bullets" ? (
          <div style={{ width: "100%", maxWidth: isPortrait ? 900 : 1080, display: "flex", flexDirection: "column", alignItems: "center", gap: 46 }}>
            <div style={{ position: "relative", textAlign: "center" }}>
              <span
                style={{
                  fontSize: isPortrait ? 60 : 52,
                  fontWeight: 900,
                  lineHeight: 1.05,
                  color: ink,
                  textTransform: "uppercase",
                  letterSpacing: "-0.025em",
                  fontFamily: "Montserrat, Inter, system-ui, sans-serif",
                }}
              >
                {scene.headline}
              </span>
              <svg
                width="260"
                height="16"
                viewBox="0 0 260 16"
                style={{ display: "block", margin: "6px auto 0" }}
              >
                <path
                  d="M 4 11 Q 130 2 256 10"
                  fill="none"
                  stroke={coral}
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray="280"
                  strokeDashoffset={280 * (1 - underlineProg)}
                />
              </svg>
            </div>

            {/* Fanned-out tilted numbered feature cards */}
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                gap: isPortrait ? 18 : 22,
                width: "100%",
              }}
            >
              {items.map((label, idx) => {
                const palette = EDITORIAL_PASTELS[idx % EDITORIAL_PASTELS.length];
                const cardPop = spring({
                  frame: Math.max(0, frame - idx * 4),
                  fps,
                  config: { damping: 14, stiffness: 200, mass: 0.7 },
                });
                const tilt = (idx - (items.length - 1) / 2) * 3.5;
                const arcY = Math.abs(idx - (items.length - 1) / 2) * 14;
                return (
                  <div
                    key={idx}
                    style={{
                      width: isPortrait ? 168 : 196,
                      padding: isPortrait ? "22px 16px" : "24px 18px",
                      borderRadius: 22,
                      backgroundColor: "#ffffff",
                      border: "1px solid rgba(20,23,28,0.06)",
                      boxShadow: "0 16px 38px rgba(15,23,42,0.1)",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 14,
                      opacity: Math.min(1, cardPop * 1.2),
                      transform: `translateY(${arcY + (1 - cardPop) * 38}px) rotate(${tilt}deg) scale(${0.86 + cardPop * 0.14})`,
                    }}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 999,
                        backgroundColor: palette.bg,
                        color: palette.fg,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 20,
                        fontWeight: 800,
                        fontFamily: "Inter, system-ui, sans-serif",
                      }}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </div>
                    <span
                      style={{
                        fontSize: isPortrait ? 20 : 18,
                        fontWeight: 800,
                        color: ink,
                        textAlign: "center",
                        lineHeight: 1.2,
                        fontFamily: "Inter, system-ui, sans-serif",
                      }}
                    >
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* Editorial italic serif + giant coral numeral (frame 5 style) */
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
            <span
              style={{
                fontSize: isPortrait ? 24 : 20,
                fontWeight: 700,
                letterSpacing: "0.14em",
                color: "#71717a",
                textTransform: "uppercase",
                fontFamily: "Inter, system-ui, sans-serif",
              }}
            >
              {scene.eyebrow || `POINT 0${sceneIndex + 1}`}
            </span>
            <span
              style={{
                fontSize: isPortrait ? 84 : 74,
                fontStyle: "italic",
                fontWeight: 400,
                color: ink,
                lineHeight: 1.0,
                fontFamily: "Georgia, 'Times New Roman', serif",
              }}
            >
              {scene.highlightWord || scene.headline.split(/\s+/)[0] || "feature"}
            </span>
            <span
              style={{
                fontSize: isPortrait ? 220 : 170,
                fontWeight: 900,
                color: coral,
                lineHeight: 0.92,
                letterSpacing: "-0.04em",
                fontFamily: "Montserrat, Inter, system-ui, sans-serif",
              }}
            >
              {scene.metricValue || String(sceneIndex + 1)}
            </span>
            <div
              style={{
                marginTop: 18,
                padding: isPortrait ? "16px 32px" : "14px 28px",
                borderRadius: 999,
                backgroundColor: "#ffffff",
                border: "1px solid rgba(20,23,28,0.08)",
                boxShadow: "0 14px 34px rgba(15,23,42,0.08)",
              }}
            >
              <span
                style={{
                  fontSize: isPortrait ? 28 : 24,
                  fontWeight: 800,
                  color: ink,
                  fontFamily: "Inter, system-ui, sans-serif",
                }}
              >
                {scene.metricLabel || scene.headline}
              </span>
            </div>
          </div>
        )}
      </AbsoluteFill>

      {/* Engaging Full-Sentence Caption Bar + Auto-Matched Animated SVG / Icon Pop-ups */}
      <FacelessCaptionOverlay
        text={captionText}
        durationInFrames={durationInFrames}
        isPortrait={isPortrait}
        accentHex={coral}
        isLightBg={true}
        isEditorialGrid={true}
        showCaptions={showCaptions}
        captionMode={captionMode}
        showSentenceVisuals={showSentenceVisuals}
        existingSceneImageSrc={scene.imageSrc}
      />
    </AbsoluteFill>
  );
};

const SCENE_SECONDARY_ACCENTS = [
  "#8b5cf6", // violet
  "#06b6d4", // cyan
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ec4899", // pink
  "#3b82f6", // blue
];

const MotionSceneCard: React.FC<{
  scene: FacelessScene;
  styleSheet: VideoStyleSheet;
  durationInFrames: number;
  isPortrait: boolean;
  showAvatar: boolean;
  sceneIndex: number;
  showCaptions: boolean;
  captionMode?: "sentence" | "punchy";
  showSentenceVisuals: boolean;
}> = ({
  scene,
  styleSheet,
  durationInFrames,
  isPortrait,
  showAvatar,
  sceneIndex,
  showCaptions,
  captionMode = "sentence",
  showSentenceVisuals,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 13, stiffness: 240, mass: 0.65 },
  });

  const exitFrames = Math.min(8, Math.floor(durationInFrames / 5));
  const exit = interpolate(
    frame,
    [Math.max(0, durationInFrames - exitFrames), durationInFrames],
    [1, 0],
    { easing: GSAP_EASE.power2In, extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  // Alternate 3 energetic entrance styles so cuts never feel repetitive
  const transitionMode = sceneIndex % 3;
  const opacity = Math.min(1, enter * 1.25) * exit;
  const translateY =
    transitionMode === 1
      ? interpolate(enter, [0, 1], [72, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })
      : interpolate(enter, [0, 1], [24, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const translateX =
    transitionMode === 2
      ? interpolate(enter, [0, 1], [sceneIndex % 2 === 0 ? -90 : 90, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 0;
  const scale =
    transitionMode === 0
      ? interpolate(enter, [0, 1], [1.14, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })
      : interpolate(enter, [0, 1], [0.92, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  // Quick accent flash sweep at scene cut
  const cutFlash = interpolate(frame, [0, 4, 11], [0.38, 0.16, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const accent = styleSheet.accentHex || "#3b82f6";
  const secondaryAccent = SCENE_SECONDARY_ACCENTS[sceneIndex % SCENE_SECONDARY_ACCENTS.length];
  const primary = styleSheet.primaryHex || "#f8fafc";
  const isLightBg = isLightColor(styleSheet.backgroundHex || "#05060a");
  const highlightMode = styleSheet.highlightMode || "glow";
  const isSelectionBox = highlightMode === "selection-box";

  const isLocalSvg =
    Boolean(scene.imageSrc) &&
    (scene.imageSrc!.startsWith("/library/") || scene.imageSrc!.toLowerCase().endsWith(".svg"));

  const headlineSize = isPortrait
    ? isSelectionBox
      ? 60
      : isLocalSvg
        ? 62
        : 76
    : isLocalSvg
      ? 56
      : 68;
  const subSize = isPortrait ? 30 : 26;
  const padX = isPortrait ? 68 : 110;
  // Lift content cleanly when the bottom-right 2D avatar presenter is enabled
  const paddingBottom = showAvatar ? (isPortrait ? 310 : 90) : 0;

  // Continuous smooth camera push-in so scenes never feel static after landing
  const cameraDriftScale = interpolate(frame, [0, Math.max(1, durationInFrames)], [1.0, 1.055], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // Slow smooth Ken Burns zoom/pan motion for realistic scene imagery
  const kbScale = interpolate(frame, [0, Math.max(1, durationInFrames)], [1.02, 1.16], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const kbX = interpolate(frame, [0, Math.max(1, durationInFrames)], [-16, 16], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const svgFloatY = Math.sin(frame / 18 + sceneIndex) * 7;

  if (scene.sceneType === "kinetic") {
    const words =
      scene.items && scene.items.length > 0
        ? scene.items.slice(0, 5)
        : scene.headline.split(/\s+/).filter(Boolean).slice(0, 5);
    return (
      <AbsoluteFill style={{ opacity }}>
        <KineticWordStack
          backgroundColor="transparent"
          accentColor={accent}
          textColor={isLightBg ? "#0f172a" : "#f8fafc"}
          words={words.length > 0 ? words : ["BUILD", "NOW"]}
        />
        <FacelessCaptionOverlay
          text={scene.narration || scene.subtext || scene.headline}
          durationInFrames={durationInFrames}
          isPortrait={isPortrait}
          accentHex={accent}
          isLightBg={isLightBg}
          showCaptions={showCaptions}
          captionMode={captionMode}
          showSentenceVisuals={showSentenceVisuals}
          existingSceneImageSrc={scene.imageSrc}
        />
      </AbsoluteFill>
    );
  }

  if (scene.sceneType === "scramble") {
    return (
      <AbsoluteFill style={{ opacity }}>
        <ScrambleText
          text={(scene.highlightWord || scene.headline || "READY").slice(0, 22).toUpperCase()}
          label={(scene.eyebrow || "DECRYPTING").toUpperCase()}
          background="transparent"
          textColor={accent}
          labelColor={isLightBg ? "#334155" : "#94a3b8"}
          scrambleDuration={Math.min(55, Math.max(24, Math.round(durationInFrames * 0.55)))}
          charset="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%&*"
        />
        <FacelessCaptionOverlay
          text={scene.narration || scene.subtext || scene.headline}
          durationInFrames={durationInFrames}
          isPortrait={isPortrait}
          accentHex={accent}
          isLightBg={isLightBg}
          showCaptions={showCaptions}
          captionMode={captionMode}
          showSentenceVisuals={showSentenceVisuals}
          existingSceneImageSrc={scene.imageSrc}
        />
      </AbsoluteFill>
    );
  }

  const resolvedImgSrc = scene.imageSrc
    ? scene.imageSrc.startsWith("http") || scene.imageSrc.startsWith("data:")
      ? scene.imageSrc
      : staticFile(scene.imageSrc.replace(/^\/+/, ""))
    : null;

  return (
    <AbsoluteFill style={{ opacity }}>
      {/* Per-scene atmospheric color wash so every scene feels visually fresh */}
      <AbsoluteFill
        style={{
          background: isLightBg
            ? `radial-gradient(circle at ${sceneIndex % 2 === 0 ? "18% 22%" : "82% 28%"}, ${secondaryAccent}22 0%, transparent 55%)`
            : `radial-gradient(circle at ${sceneIndex % 2 === 0 ? "15% 20%" : "85% 25%"}, ${secondaryAccent}38 0%, transparent 56%)`,
          pointerEvents: "none",
        }}
      />

      {/* Cinematic Ken Burns Visual Backdrop (for raster photos — clearly visible!) */}
      {resolvedImgSrc && !isLocalSvg && (
        <AbsoluteFill style={{ overflow: "hidden" }}>
          {/* eslint-disable-next-line @remotion/warn-native-media-tag */}
          <img
            src={resolvedImgSrc}
            alt=""
            onError={(e) => {
              e.currentTarget.style.display = "none";
            }}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity: isLightBg ? 0.24 : 0.52,
              transform: `scale(${kbScale}) translateX(${kbX}px)`,
            }}
          />
          <AbsoluteFill
            style={{
              background: isLightBg
                ? "linear-gradient(180deg, rgba(247,245,239,0.72) 0%, rgba(247,245,239,0.52) 45%, rgba(247,245,239,0.84) 100%)"
                : "linear-gradient(180deg, rgba(5,6,10,0.52) 0%, rgba(5,6,10,0.34) 45%, rgba(5,6,10,0.76) 100%)",
            }}
          />
        </AbsoluteFill>
      )}

      {/* Brief punchy cut flash sweep */}
      {cutFlash > 0.01 && (
        <AbsoluteFill
          style={{
            background: `linear-gradient(135deg, ${accent} 0%, ${secondaryAccent} 100%)`,
            opacity: cutFlash,
            pointerEvents: "none",
          }}
        />
      )}

      <AbsoluteFill
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          paddingLeft: padX,
          paddingRight: padX,
          paddingBottom,
          textAlign: "center",
          transform: `translate(${translateX}px, ${translateY}px) scale(${scale * cameraDriftScale})`,
        }}
      >
        {/* Crisp Floating Hero Visual Card for local bundled Illos / unDraw SVGs */}
        {resolvedImgSrc && isLocalSvg && (
          <div
            style={{
              marginBottom: isPortrait ? 30 : 22,
              padding: isPortrait ? 20 : 16,
              borderRadius: 28,
              backgroundColor: isLightBg ? "rgba(255,255,255,0.92)" : "rgba(15,23,42,0.78)",
              border: `1.5px solid ${accent}66`,
              boxShadow: `0 20px 60px rgba(0,0,0,0.45), 0 0 36px ${secondaryAccent}33`,
              transform: `translateY(${svgFloatY}px)`,
              maxWidth: isPortrait ? 520 : 420,
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {/* eslint-disable-next-line @remotion/warn-native-media-tag */}
            <img
              src={resolvedImgSrc}
              alt=""
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
              style={{
                width: "100%",
                maxHeight: isPortrait ? 290 : 210,
                objectFit: "contain",
              }}
            />
          </div>
        )}
      {/* Eyebrow Badge */}
      {scene.eyebrow && (
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: isPortrait ? "9px 22px" : "7px 18px",
            borderRadius: 999,
            backgroundColor: `${accent}${isLightBg ? "14" : "20"}`,
            border: `1.5px solid ${accent}80`,
            color: accent,
            fontSize: isPortrait ? 20 : 16,
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            fontFamily: "Montserrat, Inter, system-ui, sans-serif",
            marginBottom: isPortrait ? 30 : 22,
          }}
        >
          {scene.eyebrow}
        </div>
      )}

      {/* Headline (staggered word-by-word spring choreography) */}
      <h1
        style={{
          margin: 0,
          color: primary,
          fontSize:
            scene.sceneType === "quote"
              ? Math.round(headlineSize * 0.8)
              : scene.sceneType === "stat" || scene.sceneType === "gauge" || scene.sceneType === "chart"
                ? Math.round(headlineSize * 0.72)
                : headlineSize,
          fontWeight: isSelectionBox ? 700 : 900,
          lineHeight: 1.24,
          letterSpacing: "-0.025em",
          textTransform: isSelectionBox || scene.sceneType === "quote" ? "none" : "uppercase",
          fontStyle: scene.sceneType === "quote" ? "italic" : "normal",
          fontFamily: "Inter, Montserrat, system-ui, sans-serif",
          textShadow: isLightBg ? "none" : "0 8px 30px rgba(0,0,0,0.6)",
          maxWidth: isPortrait ? 920 : 1380,
          marginBottom: scene.sceneType === "stat" || scene.sceneType === "gauge" || scene.sceneType === "chart" ? 30 : 0,
        }}
      >
        {scene.sceneType === "quote"
          ? `“${scene.headline}”`
          : renderHighlightedHeadline(
              scene.headline,
              scene.highlightWord,
              accent,
              primary,
              highlightMode,
              frame,
              fps,
              isLightBg
            )}
      </h1>

      {/* Split Flip-Counter Stat Card (3D Perspective Stage) */}
      {scene.sceneType === "stat" && scene.metricValue && (
        <Hero3DStage accentHex={accent} secondaryHex={secondaryAccent} isLightBg={isLightBg} isPortrait={isPortrait}>
          <SplitFlipCounter
            value={scene.metricValue}
            label={scene.metricLabel}
            accentHex={accent}
            frame={frame}
            fps={fps}
            isPortrait={isPortrait}
          />
        </Hero3DStage>
      )}

      {/* Radial Score Gauge (3D Perspective Stage) */}
      {scene.sceneType === "gauge" && scene.metricValue && (
        <Hero3DStage accentHex={accent} secondaryHex={secondaryAccent} isLightBg={isLightBg} isPortrait={isPortrait}>
          <RadialScoreGauge
            scoreStr={scene.metricValue}
            maxScore={scene.scoreMax || 100}
            label={scene.metricLabel}
            accentHex={accent}
            frame={frame}
            fps={fps}
            isPortrait={isPortrait}
          />
        </Hero3DStage>
      )}

      {/* Animated Glowing Growth Chart (3D Perspective Stage) */}
      {scene.sceneType === "chart" && (
        <Hero3DStage accentHex={accent} secondaryHex={secondaryAccent} isLightBg={isLightBg} isPortrait={isPortrait}>
          <AnimatedGrowthChart
            label={scene.metricLabel || scene.subtext}
            metricValue={scene.metricValue}
            accentHex={accent}
            frame={frame}
            fps={fps}
            isPortrait={isPortrait}
            isLightBg={isLightBg}
          />
        </Hero3DStage>
      )}

      {/* Accent Bar (for non-stat / non-gauge / non-chart scenes) */}
      {scene.sceneType !== "stat" && scene.sceneType !== "gauge" && scene.sceneType !== "chart" && (
        <div
          style={{
            width: interpolate(enter, [0, 1], [0, isPortrait ? 140 : 130], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }),
            height: 6,
            borderRadius: 999,
            backgroundColor: accent,
            boxShadow: `0 0 22px ${accent}88`,
            marginTop: 26,
            marginBottom: scene.subtext || scene.items?.length || scene.codeLines?.length ? 26 : 0,
          }}
        />
      )}

      {/* Subtext */}
      {scene.subtext && scene.sceneType !== "stat" && scene.sceneType !== "gauge" && (
        <p
          style={{
            margin: 0,
            color: "rgba(226, 232, 240, 0.88)",
            fontSize: subSize,
            fontWeight: 500,
            lineHeight: 1.4,
            maxWidth: isPortrait ? 860 : 1120,
            fontFamily: "Inter, system-ui, sans-serif",
          }}
        >
          {scene.subtext}
        </p>
      )}

      {/* Animated Bullet Steps */}
      {scene.sceneType === "bullets" && scene.items && scene.items.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: isPortrait ? 16 : 14,
            marginTop: 20,
            width: "100%",
            maxWidth: isPortrait ? 860 : 960,
            textAlign: "left",
          }}
        >
          {scene.items.slice(0, 4).map((item, idx) => {
            const itemSpring = spring({
              frame: Math.max(0, frame - 6 - idx * 8),
              fps,
              config: { damping: 14, stiffness: 220, mass: 0.65 },
            });
            return (
              <div
                key={idx}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 18,
                  padding: isPortrait ? "18px 24px" : "15px 22px",
                  borderRadius: 18,
                  backgroundColor: "rgba(17, 21, 32, 0.86)",
                  border: `1.5px solid ${accent}44`,
                  boxShadow: "0 14px 34px rgba(0,0,0,0.45)",
                  opacity: Math.min(1, itemSpring),
                  transform: `translateX(${interpolate(itemSpring, [0, 1], [-30, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}px)`,
                }}
              >
                <div
                  style={{
                    width: isPortrait ? 44 : 38,
                    height: isPortrait ? 44 : 38,
                    borderRadius: 12,
                    backgroundColor: accent,
                    color: "#020617",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: isPortrait ? 22 : 18,
                    fontWeight: 900,
                    flexShrink: 0,
                    fontFamily: "Montserrat, Inter, system-ui, sans-serif",
                  }}
                >
                  {idx + 1}
                </div>
                <span
                  style={{
                    color: primary,
                    fontSize: isPortrait ? 28 : 24,
                    fontWeight: 700,
                    lineHeight: 1.25,
                    fontFamily: "Inter, system-ui, sans-serif",
                  }}
                >
                  {item}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Animated Pipeline / Flow Nodes */}
      {scene.sceneType === "flow" && scene.items && scene.items.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: isPortrait ? "column" : "row",
            alignItems: "center",
            justifyContent: "center",
            gap: isPortrait ? 14 : 18,
            marginTop: 22,
            width: "100%",
            maxWidth: isPortrait ? 820 : 1480,
          }}
        >
          {scene.items.slice(0, 4).map((node, idx) => {
            const nodeSpring = spring({
              frame: Math.max(0, frame - 5 - idx * 10),
              fps,
              config: { damping: 13, stiffness: 230, mass: 0.6 },
            });
            return (
              <React.Fragment key={idx}>
                <div
                  style={{
                    padding: isPortrait ? "20px 30px" : "22px 28px",
                    minWidth: isPortrait ? 480 : 210,
                    borderRadius: 18,
                    backgroundColor: "#111520",
                    border: `2px solid ${idx === scene.items!.length - 1 ? accent : `${accent}66`}`,
                    boxShadow: `0 12px 32px rgba(0,0,0,0.5), 0 0 22px ${accent}22`,
                    color: primary,
                    fontSize: isPortrait ? 28 : 24,
                    fontWeight: 800,
                    fontFamily: "Inter, system-ui, sans-serif",
                    opacity: Math.min(1, nodeSpring),
                    transform: `scale(${interpolate(nodeSpring, [0, 1], [0.82, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })})`,
                  }}
                >
                  {node}
                </div>
                {idx < Math.min(4, scene.items!.length) - 1 && (
                  <span style={{ color: accent, fontSize: 32, fontWeight: 900, opacity: Math.min(1, nodeSpring) }}>
                    {isPortrait ? "↓" : "→"}
                  </span>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {/* Animated Terminal / Code Block */}
      {scene.sceneType === "code" && scene.codeLines && scene.codeLines.length > 0 && (
        <div
          style={{
            marginTop: 22,
            width: "100%",
            maxWidth: isPortrait ? 880 : 1140,
            borderRadius: 20,
            backgroundColor: "rgba(9, 12, 18, 0.94)",
            border: `1.5px solid ${accent}55`,
            boxShadow: `0 20px 50px rgba(0,0,0,0.6), 0 0 28px ${accent}1a`,
            padding: isPortrait ? "24px 26px" : "22px 28px",
            textAlign: "left",
          }}
        >
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <span style={{ width: 12, height: 12, borderRadius: 999, backgroundColor: "#ef4444" }} />
            <span style={{ width: 12, height: 12, borderRadius: 999, backgroundColor: "#f59e0b" }} />
            <span style={{ width: 12, height: 12, borderRadius: 999, backgroundColor: "#22c55e" }} />
          </div>
          {scene.codeLines.slice(0, 7).map((line, idx) => {
            const lineOpacity = interpolate(frame, [4 + idx * 7, 10 + idx * 7], [0, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            });
            return (
              <div
                key={idx}
                style={{
                  color: line.trim().startsWith("#") || line.trim().startsWith("//") ? "#94a3b8" : idx === 0 ? accent : "#e2e8f0",
                  fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, monospace",
                  fontSize: isPortrait ? 23 : 22,
                  lineHeight: 1.55,
                  opacity: lineOpacity,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {line}
              </div>
            );
          })}
        </div>
      )}
      </AbsoluteFill>

      {/* Engaging Word-by-Word Caption Bar + Per-Sentence Animated SVG / Icon Pop-ups */}
      <FacelessCaptionOverlay
        text={scene.narration || scene.subtext || scene.headline}
        durationInFrames={durationInFrames}
        isPortrait={isPortrait}
        accentHex={accent}
        isLightBg={isLightBg}
        showCaptions={showCaptions}
        captionMode={captionMode}
        showSentenceVisuals={showSentenceVisuals}
        existingSceneImageSrc={scene.imageSrc}
      />
    </AbsoluteFill>
  );
};

/**
 * Faceless Motion-Video composition: turns any Gemini-generated storyboard
 * into a cohesive, animated, SFX-synced 1080p MP4 with zero camera footage required.
 */
export const FacelessMotionVideo: React.FC<FacelessMotionVideoProps> = ({
  plan = FALLBACK_PLAN,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();

  const resolvedPlan = plan && plan.scenes && plan.scenes.length > 0 ? plan : FALLBACK_PLAN;
  const styleSheet = resolvedPlan.styleSheet || DEFAULT_STYLE_SHEET;
  const isPortrait = height > width;
  const accent = styleSheet.accentHex || "#3b82f6";
  const bg = styleSheet.backgroundHex || "#05060a";
  const isLightBg = isLightColor(bg);
  const showAvatar = Boolean(resolvedPlan.showAvatar);
  const showCaptions = resolvedPlan.enableCaptions !== false;
  const captionMode = resolvedPlan.captionMode || "sentence";
  const showSentenceVisuals = resolvedPlan.enableSentenceVisuals !== false;

  const sceneTimings: Array<{ scene: FacelessScene; from: number; dur: number }> = [];
  let cursor = 0;
  let activePoseIndex = 0;
  for (let i = 0; i < resolvedPlan.scenes.length; i++) {
    const scene = resolvedPlan.scenes[i];
    const dur = Math.max(Math.round(1.5 * fps), Math.round((scene.durationSeconds || 3.5) * fps));
    if (frame >= cursor && frame < cursor + dur) activePoseIndex = i;
    sceneTimings.push({ scene, from: cursor, dur });
    cursor += dur;
  }

  const isEditorialGrid = styleSheet.id === "editorial-grid";
  const driftX = Math.sin(frame / 55) * 40;
  const driftY = Math.cos(frame / 70) * 30;
  const progressPct = Math.min(100, (frame / Math.max(1, durationInFrames)) * 100);

  return (
    <AbsoluteFill style={{ backgroundColor: isEditorialGrid ? "#faf9f5" : bg, overflow: "hidden" }}>
      {/* Clean Editorial Graph Paper OR Live Scrolling Architectural Grid */}
      <AbsoluteFill
        style={{
          backgroundImage: isEditorialGrid
            ? "linear-gradient(rgba(20,23,28,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(20,23,28,0.045) 1px, transparent 1px)"
            : isLightBg
              ? "linear-gradient(rgba(15,23,42,0.065) 1px, transparent 1px), linear-gradient(90deg, rgba(15,23,42,0.065) 1px, transparent 1px)"
              : "linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)",
          backgroundSize: isEditorialGrid ? "42px 42px" : "54px 54px",
          backgroundPosition: isEditorialGrid
            ? "0px 0px"
            : `${(frame * 0.4) % 54}px ${(frame * 0.65) % 54}px`,
        }}
      />

      {!isEditorialGrid && (
      <>
      {/* Subtle rotating orbital geometry rings for continuous motion depth */}
      <div
        style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          width: isPortrait ? 860 : 980,
          height: isPortrait ? 860 : 980,
          marginLeft: isPortrait ? -430 : -490,
          marginTop: isPortrait ? -430 : -490,
          borderRadius: 9999,
          border: `1px dashed ${accent}${isLightBg ? "20" : "24"}`,
          transform: `rotate(${frame * 0.14}deg)`,
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          width: isPortrait ? 600 : 680,
          height: isPortrait ? 600 : 680,
          marginLeft: isPortrait ? -300 : -340,
          marginTop: isPortrait ? -300 : -340,
          borderRadius: 9999,
          border: `1px solid ${SCENE_SECONDARY_ACCENTS[activePoseIndex % SCENE_SECONDARY_ACCENTS.length]}${isLightBg ? "18" : "22"}`,
          transform: `rotate(${-frame * 0.22}deg)`,
          pointerEvents: "none",
        }}
      />

      {/* Deterministic floating glowing spark/bokeh particles */}
      {Array.from({ length: 14 }).map((_, i) => {
        const px = ((i * 19.3 + 7) % 94) + 3;
        const speed = 0.08 + (i % 4) * 0.04;
        const py = 108 - ((frame * speed + i * 17) % 116);
        const size = 4 + (i % 3) * 4;
        const pColor = i % 2 === 0 ? accent : SCENE_SECONDARY_ACCENTS[(i + activePoseIndex) % SCENE_SECONDARY_ACCENTS.length];
        const pOpacity = isLightBg ? 0.2 : 0.22 + (i % 3) * 0.12;
        return (
          <div
            key={`pt-${i}`}
            style={{
              position: "absolute",
              left: `${px}%`,
              top: `${py}%`,
              width: size,
              height: size,
              borderRadius: 9999,
              backgroundColor: pColor,
              boxShadow: `0 0 ${size * 3}px ${pColor}`,
              opacity: pOpacity,
              transform: `translateX(${Math.sin(frame / 35 + i * 1.7) * 18}px)`,
              pointerEvents: "none",
            }}
          />
        );
      })}

      {/* Style-Specific Visual Stage (mg-styles-15) */}
      {styleSheet.id === "aurora-glass" ? (
        <>
          <div
            style={{
              position: "absolute",
              top: "-10%",
              left: "-12%",
              width: "75%",
              height: "55%",
              borderRadius: 9999,
              background: "radial-gradient(circle, rgba(168,85,247,0.42) 0%, transparent 68%)",
              transform: `translate(${driftX * 1.4}px, ${driftY * 1.2}px)`,
            }}
          />
          <div
            style={{
              position: "absolute",
              top: "25%",
              right: "-18%",
              width: "70%",
              height: "55%",
              borderRadius: 9999,
              background: "radial-gradient(circle, rgba(34,211,238,0.34) 0%, transparent 68%)",
              transform: `translate(${-driftX}px, ${driftY}px)`,
            }}
          />
          <div
            style={{
              position: "absolute",
              bottom: "-12%",
              left: "18%",
              width: "72%",
              height: "48%",
              borderRadius: 9999,
              background: "radial-gradient(circle, rgba(236,72,153,0.3) 0%, transparent 68%)",
              transform: `translate(${driftX * 0.7}px, ${-driftY}px)`,
            }}
          />
        </>
      ) : styleSheet.id === "cyber-hud" ? (
        <>
          {/* Tactical FUI Corner Targeting Brackets */}
          {[
            { top: 72, left: 36, bt: true, bl: true },
            { top: 72, right: 36, bt: true, br: true },
            { bottom: 68, left: 36, bb: true, bl: true },
            { bottom: 68, right: 36, bb: true, br: true },
          ].map((c, idx) => (
            <div
              key={idx}
              style={{
                position: "absolute",
                width: 44,
                height: 44,
                top: c.top,
                bottom: c.bottom,
                left: c.left,
                right: c.right,
                borderTop: c.bt ? `3px solid ${accent}` : undefined,
                borderBottom: c.bb ? `3px solid ${accent}` : undefined,
                borderLeft: c.bl ? `3px solid ${accent}` : undefined,
                borderRight: c.br ? `3px solid ${accent}` : undefined,
                opacity: 0.75,
                pointerEvents: "none",
              }}
            />
          ))}
          {/* Subtle animated horizontal telemetry scanline */}
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: `${(frame * 1.1) % 100}%`,
              height: 2,
              background: `linear-gradient(90deg, transparent, ${accent}66, transparent)`,
              pointerEvents: "none",
            }}
          />
        </>
      ) : styleSheet.id === "bauhaus-bold" ? (
        <>
          {/* Asymmetric Swiss Modernist Geometric Color Blocks */}
          <div
            style={{
              position: "absolute",
              top: isPortrait ? -80 : -110,
              right: isPortrait ? -60 : -40,
              width: isPortrait ? 300 : 340,
              height: isPortrait ? 300 : 340,
              borderRadius: 9999,
              backgroundColor: "#2563eb",
              opacity: 0.9,
              transform: `translate(${driftX * 0.25}px, ${driftY * 0.2}px)`,
            }}
          />
          <div
            style={{
              position: "absolute",
              bottom: isPortrait ? 40 : 20,
              left: -50,
              width: 190,
              height: 190,
              backgroundColor: "#f59e0b",
              transform: `rotate(${18 + Math.sin(frame / 90) * 4}deg)`,
              opacity: 0.92,
            }}
          />
          <div
            style={{
              position: "absolute",
              top: isPortrait ? 130 : 90,
              left: 34,
              width: 24,
              height: 110,
              backgroundColor: "#dc2626",
            }}
          />
        </>
      ) : (
        <>
          {/* Ambient Accent Glow Orbs */}
          <div
            style={{
              position: "absolute",
              top: isPortrait ? 140 : -120,
              left: -120,
              width: isPortrait ? 600 : 720,
              height: isPortrait ? 600 : 720,
              borderRadius: 9999,
              background: `radial-gradient(circle, ${accent}24 0%, transparent 68%)`,
              transform: `translate(${driftX}px, ${driftY}px)`,
            }}
          />
          <div
            style={{
              position: "absolute",
              bottom: isPortrait ? 80 : -160,
              left: "50%",
              width: isPortrait ? 780 : 960,
              height: 360,
              marginLeft: isPortrait ? -390 : -480,
              borderRadius: 9999,
              background: `radial-gradient(ellipse, ${accent}22 0%, transparent 70%)`,
              opacity: 0.75,
            }}
          />
        </>
      )}

      </>
      )}

      {/* Looping Ambient Tech Background Music */}
      {resolvedPlan.enableMusic !== false && (
        <Audio
          src={staticFile("sfx/bg-music.wav")}
          volume={Math.min(0.35, resolvedPlan.musicVolume ?? 0.12)}
          loop
        />
      )}

      {/* Single Unbroken Continuous AI Narration Track (no breaks or tone resets between scenes) */}
      {resolvedPlan.fullVoiceoverSrc && (
        <Audio
          src={
            resolvedPlan.fullVoiceoverSrc.startsWith("http") ||
            resolvedPlan.fullVoiceoverSrc.startsWith("data:")
              ? resolvedPlan.fullVoiceoverSrc
              : staticFile(resolvedPlan.fullVoiceoverSrc)
          }
          volume={1}
        />
      )}

      {/* Scenes, AI Voiceover Narration (fallback) & Synced Sound Effects */}
      {sceneTimings.map(({ scene, from, dur }, idx) => (
        <Sequence
          key={scene.id || `fm-scene-${idx}`}
          from={from}
          durationInFrames={dur}
          name={`FacelessScene-${idx + 1}`}
        >
          {isEditorialGrid ? (
            <EditorialGridSceneCard
              scene={scene}
              durationInFrames={dur}
              isPortrait={isPortrait}
              sceneIndex={idx}
              totalScenes={sceneTimings.length}
              showCaptions={showCaptions}
              captionMode={captionMode}
              showSentenceVisuals={showSentenceVisuals}
            />
          ) : (
            <MotionSceneCard
              scene={scene}
              styleSheet={styleSheet}
              durationInFrames={dur}
              isPortrait={isPortrait}
              showAvatar={showAvatar}
              sceneIndex={idx}
              showCaptions={showCaptions}
              captionMode={captionMode}
              showSentenceVisuals={showSentenceVisuals}
            />
          )}
          {!resolvedPlan.fullVoiceoverSrc && scene.voiceoverSrc && (
            <Audio
              src={
                scene.voiceoverSrc.startsWith("http") || scene.voiceoverSrc.startsWith("data:")
                  ? scene.voiceoverSrc
                  : staticFile(scene.voiceoverSrc)
              }
              volume={1}
            />
          )}
          {styleSheet.enableSfx !== false && scene.sfx !== "none" && (
            <Audio
              src={staticFile(`sfx/${scene.sfx || "whoosh"}.wav`)}
              volume={Math.min(0.45, styleSheet.sfxVolume ?? 0.24)}
            />
          )}
        </Sequence>
      ))}

      {/* Optional Animated 2D Vector Presenter Avatar */}
      {showAvatar && (
        <FacelessAvatarPresenter
          accentHex={accent}
          isPortrait={isPortrait}
          poseIndex={activePoseIndex}
        />
      )}

      {/* Top Retention Progress Bar (hidden in Editorial Grid which uses segmented indicator) */}
      {!isEditorialGrid && (
        <div
          style={{
            position: "absolute",
            top: isPortrait ? 48 : 26,
            left: isPortrait ? 44 : 48,
            right: isPortrait ? 44 : 48,
            height: 6,
            borderRadius: 999,
            backgroundColor: "rgba(255,255,255,0.12)",
            overflow: "hidden",
            zIndex: 30,
          }}
        >
          <div
            style={{
              height: "100%",
              width: `${progressPct}%`,
              backgroundColor: accent,
              boxShadow: `0 0 16px ${accent}`,
            }}
          />
        </div>
      )}

      {/* Subtle Brand Footer */}
      <div
        style={{
          position: "absolute",
          bottom: isPortrait ? 44 : 24,
          left: isPortrait ? 44 : 48,
          color: "rgba(148, 163, 184, 0.55)",
          fontSize: isPortrait ? 18 : 14,
          fontWeight: 700,
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          fontFamily: "Inter, system-ui, sans-serif",
          zIndex: 30,
        }}
      >
        {resolvedPlan.title}
      </div>
    </AbsoluteFill>
  );
};
