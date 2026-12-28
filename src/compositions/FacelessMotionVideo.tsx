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
import { DEFAULT_STYLE_SHEET } from "../data/styleSheetPresets";
import type { FacelessScene, FacelessVideoPlan, VideoStyleSheet } from "../types/styleSheet";

export interface FacelessMotionVideoProps {
  plan?: FacelessVideoPlan;
}

const FALLBACK_PLAN: FacelessVideoPlan = {
  title: "Faceless Motion Studio",
  summary: "Describe any topic and Gemini builds a pro animated video.",
  aspectRatio: "9:16",
  totalDurationSeconds: 15,
  styleSheet: DEFAULT_STYLE_SHEET,
  scenes: [
    {
      id: "demo-1",
      sceneType: "hook",
      eyebrow: "SYNTAX OPS STUDIO",
      headline: "Stop Editing Videos For Hours",
      highlightWord: "Hours",
      subtext: "Turn any idea into crisp motion graphics in seconds.",
      durationSeconds: 3.5,
      sfx: "impact",
    },
    {
      id: "demo-2",
      sceneType: "stat",
      eyebrow: "THE DIFFERENCE",
      headline: "Ship Content Faster",
      metricValue: "10x",
      metricLabel: "Faster turnaround with AI storyboards",
      durationSeconds: 3.5,
      sfx: "whoosh",
    },
    {
      id: "demo-3",
      sceneType: "bullets",
      eyebrow: "HOW IT WORKS",
      headline: "Three Simple Steps",
      items: ["Pick a viral style sheet", "Describe your topic", "Export 1080p MP4 free"],
      durationSeconds: 4.5,
      sfx: "pop",
    },
    {
      id: "demo-4",
      sceneType: "cta",
      eyebrow: "READY?",
      headline: "Describe Your First Video",
      highlightWord: "First",
      subtext: "Zero camera needed. Pure motion graphics.",
      durationSeconds: 3.5,
      sfx: "impact",
    },
  ],
};

function renderHighlightedHeadline(
  headline: string,
  highlightWord: string | undefined,
  accentHex: string
): React.ReactNode {
  if (!highlightWord?.trim()) return headline;
  const escaped = highlightWord.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "i");
  const parts = headline.split(regex);
  return parts.map((part, idx) =>
    regex.test(part) ? (
      <span
        key={idx}
        style={{
          color: accentHex,
          textShadow: `0 0 34px ${accentHex}66`,
        }}
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

const MotionSceneCard: React.FC<{
  scene: FacelessScene;
  styleSheet: VideoStyleSheet;
  durationInFrames: number;
  isPortrait: boolean;
}> = ({ scene, styleSheet, durationInFrames, isPortrait }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.7 },
  });

  const exitFrames = Math.min(8, Math.floor(durationInFrames / 5));
  const exit = interpolate(
    frame,
    [Math.max(0, durationInFrames - exitFrames), durationInFrames],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const opacity = Math.min(1, enter * 1.2) * exit;
  const translateY = interpolate(enter, [0, 1], [36, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scale = interpolate(enter, [0, 1], [0.92, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const accent = styleSheet.accentHex || "#facc15";
  const primary = styleSheet.primaryHex || "#f8fafc";

  const headlineSize = isPortrait ? 78 : 74;
  const subSize = isPortrait ? 32 : 28;
  const padX = isPortrait ? 72 : 120;

  return (
    <AbsoluteFill
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        paddingLeft: padX,
        paddingRight: padX,
        textAlign: "center",
        opacity,
        transform: `translateY(${translateY}px) scale(${scale})`,
      }}
    >
      {/* Eyebrow Badge */}
      {scene.eyebrow && (
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: isPortrait ? "10px 24px" : "8px 20px",
            borderRadius: 999,
            backgroundColor: `${accent}22`,
            border: `1.5px solid ${accent}88`,
            color: accent,
            fontSize: isPortrait ? 22 : 18,
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            fontFamily: "Montserrat, Inter, system-ui, sans-serif",
            marginBottom: isPortrait ? 34 : 26,
          }}
        >
          {scene.eyebrow}
        </div>
      )}

      {/* Main Stat Display */}
      {scene.sceneType === "stat" && scene.metricValue && (
        <div
          style={{
            fontSize: isPortrait ? 186 : 168,
            fontWeight: 900,
            lineHeight: 0.95,
            color: accent,
            letterSpacing: "-0.04em",
            fontFamily: "Montserrat, Inter, system-ui, sans-serif",
            WebkitTextStroke: "4px #020617",
            paintOrder: "stroke fill",
            textShadow: `0 12px 0 #020617, 0 0 56px ${accent}66`,
            marginBottom: 24,
          }}
        >
          {scene.metricValue}
        </div>
      )}

      {/* Headline */}
      <h1
        style={{
          margin: 0,
          color: primary,
          fontSize:
            scene.sceneType === "quote"
              ? Math.round(headlineSize * 0.78)
              : scene.sceneType === "stat"
                ? Math.round(headlineSize * 0.72)
                : headlineSize,
          fontWeight: 900,
          lineHeight: 1.06,
          letterSpacing: "-0.03em",
          textTransform: scene.sceneType === "quote" ? "none" : "uppercase",
          fontStyle: scene.sceneType === "quote" ? "italic" : "normal",
          fontFamily: "Montserrat, Inter, system-ui, sans-serif",
          textShadow: "0 8px 30px rgba(0,0,0,0.65)",
          maxWidth: isPortrait ? 920 : 1380,
        }}
      >
        {scene.sceneType === "quote" ? `“${scene.headline}”` : renderHighlightedHeadline(scene.headline, scene.highlightWord, accent)}
      </h1>

      {/* Accent Bar */}
      <div
        style={{
          width: interpolate(enter, [0, 1], [0, isPortrait ? 180 : 160], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          }),
          height: 7,
          borderRadius: 999,
          backgroundColor: accent,
          boxShadow: `0 0 22px ${accent}88`,
          marginTop: 28,
          marginBottom: scene.subtext || scene.items?.length || scene.codeLines?.length ? 28 : 0,
        }}
      />

      {/* Metric Label or Subtext */}
      {(scene.metricLabel || scene.subtext) && (
        <p
          style={{
            margin: 0,
            color: "rgba(226, 232, 240, 0.92)",
            fontSize: subSize,
            fontWeight: 600,
            lineHeight: 1.38,
            maxWidth: isPortrait ? 860 : 1120,
            fontFamily: "Inter, system-ui, sans-serif",
          }}
        >
          {scene.metricLabel || scene.subtext}
        </p>
      )}

      {/* Animated Bullet Steps */}
      {scene.sceneType === "bullets" && scene.items && scene.items.length > 0 && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: isPortrait ? 20 : 16,
            marginTop: 22,
            width: "100%",
            maxWidth: isPortrait ? 860 : 980,
            textAlign: "left",
          }}
        >
          {scene.items.slice(0, 5).map((item, idx) => {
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
                  gap: 20,
                  padding: isPortrait ? "20px 26px" : "16px 24px",
                  borderRadius: 20,
                  backgroundColor: "rgba(15, 23, 42, 0.78)",
                  border: `1.5px solid ${accent}44`,
                  boxShadow: "0 14px 34px rgba(0,0,0,0.45)",
                  opacity: Math.min(1, itemSpring),
                  transform: `translateX(${interpolate(itemSpring, [0, 1], [-34, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}px)`,
                }}
              >
                <div
                  style={{
                    width: isPortrait ? 48 : 42,
                    height: isPortrait ? 48 : 42,
                    borderRadius: 14,
                    backgroundColor: accent,
                    color: "#020617",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: isPortrait ? 24 : 20,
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
                    fontSize: isPortrait ? 30 : 26,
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
            marginTop: 26,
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
                    padding: isPortrait ? "22px 32px" : "24px 30px",
                    minWidth: isPortrait ? 520 : 220,
                    borderRadius: 20,
                    backgroundColor: "rgba(15, 23, 42, 0.85)",
                    border: `2px solid ${idx === scene.items!.length - 1 ? accent : `${accent}66`}`,
                    boxShadow: `0 12px 32px rgba(0,0,0,0.45), 0 0 22px ${accent}22`,
                    color: primary,
                    fontSize: isPortrait ? 30 : 24,
                    fontWeight: 800,
                    fontFamily: "Inter, system-ui, sans-serif",
                    opacity: Math.min(1, nodeSpring),
                    transform: `scale(${interpolate(nodeSpring, [0, 1], [0.8, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })})`,
                  }}
                >
                  {node}
                </div>
                {idx < Math.min(4, scene.items!.length) - 1 && (
                  <span
                    style={{
                      color: accent,
                      fontSize: isPortrait ? 36 : 34,
                      fontWeight: 900,
                      opacity: Math.min(1, nodeSpring),
                    }}
                  >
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
            marginTop: 26,
            width: "100%",
            maxWidth: isPortrait ? 880 : 1140,
            borderRadius: 20,
            backgroundColor: "rgba(2, 6, 23, 0.92)",
            border: `1.5px solid ${accent}55`,
            boxShadow: `0 20px 50px rgba(0,0,0,0.6), 0 0 28px ${accent}1a`,
            padding: isPortrait ? "26px 28px" : "24px 30px",
            textAlign: "left",
          }}
        >
          <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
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
                  fontSize: isPortrait ? 24 : 23,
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
  const accent = styleSheet.accentHex || "#facc15";
  const bg = styleSheet.backgroundHex || "#06080f";

  // Precompute frame offsets cleanly
  const sceneTimings: Array<{ scene: FacelessScene; from: number; dur: number }> = [];
  let cursor = 0;
  for (const scene of resolvedPlan.scenes) {
    const dur = Math.max(Math.round(1.5 * fps), Math.round((scene.durationSeconds || 3.5) * fps));
    sceneTimings.push({ scene, from: cursor, dur });
    cursor += dur;
  }

  // Slow ambient glow orb movement (pure CSS transform, fast & deterministic)
  const driftX = Math.sin(frame / 55) * 45;
  const driftY = Math.cos(frame / 70) * 35;
  const progressPct = Math.min(100, (frame / Math.max(1, durationInFrames)) * 100);

  return (
    <AbsoluteFill style={{ backgroundColor: bg, overflow: "hidden" }}>
      {/* Subtle animated dot grid */}
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)`,
          backgroundSize: "44px 44px",
          opacity: 0.55,
        }}
      />

      {/* Ambient Accent Glow Orbs */}
      <div
        style={{
          position: "absolute",
          top: isPortrait ? 180 : -120,
          left: -120,
          width: isPortrait ? 640 : 760,
          height: isPortrait ? 640 : 760,
          borderRadius: 9999,
          background: `radial-gradient(circle, ${accent}2b 0%, transparent 68%)`,
          transform: `translate(${driftX}px, ${driftY}px)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          bottom: isPortrait ? 180 : -140,
          right: -120,
          width: isPortrait ? 620 : 720,
          height: isPortrait ? 620 : 720,
          borderRadius: 9999,
          background: `radial-gradient(circle, #3b82f626 0%, transparent 70%)`,
          transform: `translate(${-driftX}px, ${-driftY}px)`,
        }}
      />

      {/* Scenes & Synced Sound Effects */}
      {sceneTimings.map(({ scene, from, dur }, idx) => (
        <Sequence
          key={scene.id || `fm-scene-${idx}`}
          from={from}
          durationInFrames={dur}
          name={`FacelessScene-${idx + 1}`}
        >
          <MotionSceneCard
            scene={scene}
            styleSheet={styleSheet}
            durationInFrames={dur}
            isPortrait={isPortrait}
          />
          {styleSheet.enableSfx !== false && scene.sfx !== "none" && (
            <Audio
              src={staticFile(`sfx/${scene.sfx || "whoosh"}.wav`)}
              volume={Math.min(0.45, styleSheet.sfxVolume ?? 0.24)}
            />
          )}
        </Sequence>
      ))}

      {/* Top Retention Progress Bar */}
      <div
        style={{
          position: "absolute",
          top: isPortrait ? 52 : 28,
          left: isPortrait ? 44 : 48,
          right: isPortrait ? 44 : 48,
          height: 7,
          borderRadius: 999,
          backgroundColor: "rgba(255,255,255,0.14)",
          overflow: "hidden",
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

      {/* Subtle Brand Footer */}
      <div
        style={{
          position: "absolute",
          bottom: isPortrait ? 58 : 28,
          left: 0,
          right: 0,
          textAlign: "center",
          color: "rgba(148, 163, 184, 0.7)",
          fontSize: isPortrait ? 20 : 16,
          fontWeight: 700,
          letterSpacing: "0.14em",
          textTransform: "uppercase",
          fontFamily: "Inter, system-ui, sans-serif",
        }}
      >
        {resolvedPlan.title}
      </div>
    </AbsoluteFill>
  );
};
