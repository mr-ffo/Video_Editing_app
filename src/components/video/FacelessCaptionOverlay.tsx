import React, { useMemo } from "react";
import { interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { AnimatedIconBadge } from "./AnimatedIconBadge";
import {
  buildCaptionChunks,
  getActiveCaptionChunk,
} from "../../lib/captionVisualMatcher";

interface FacelessCaptionOverlayProps {
  text: string;
  durationInFrames: number;
  isPortrait: boolean;
  accentHex: string;
  isLightBg: boolean;
  isEditorialGrid?: boolean;
  showCaptions?: boolean;
  captionMode?: "sentence" | "punchy";
  showSentenceVisuals?: boolean;
  /** Skip matching a bundled SVG that is already the hero card of this scene */
  existingSceneImageSrc?: string;
}

/**
 * Engaging sentence-aware caption bar + synchronized floating animated SVG/icon pop-up.
 * Reads the scene caption, splits into punchy sentence chunks (or 2-word uppercase mode),
 * highlights each spoken word with spring physics, and pops up a matching animated icon /
 * bundled SVG illustration for every single sentence.
 */
export const FacelessCaptionOverlay: React.FC<FacelessCaptionOverlayProps> = ({
  text,
  durationInFrames,
  isPortrait,
  accentHex,
  isLightBg,
  isEditorialGrid = false,
  showCaptions = true,
  captionMode = "sentence",
  showSentenceVisuals = true,
  existingSceneImageSrc,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const isPunchy = captionMode === "punchy";
  const maxWords = isPunchy ? 2 : isPortrait ? 7 : 9;

  const chunks = useMemo(
    () =>
      buildCaptionChunks(
        text,
        durationInFrames,
        maxWords,
        existingSceneImageSrc
      ),
    [text, durationInFrames, maxWords, existingSceneImageSrc]
  );

  const activeChunk = getActiveCaptionChunk(chunks, frame);
  if (!activeChunk) return null;

  const localFrame = Math.max(0, frame - activeChunk.startFrame);
  const chunkDur = Math.max(1, activeChunk.endFrame - activeChunk.startFrame);

  // Smooth spring pop on every new caption sentence
  const chunkEnter = spring({
    frame: localFrame,
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.6 },
  });
  const chunkExit = interpolate(
    localFrame,
    [Math.max(0, chunkDur - 5), chunkDur],
    [1, 0.72],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  // Word-by-word highlight timing within the active sentence chunk
  const activeWordIdx = Math.min(
    activeChunk.words.length - 1,
    Math.floor((localFrame / Math.max(1, chunkDur - 3)) * activeChunk.words.length)
  );

  // Floating animated SVG/icon pop-up per sentence
  const visualPop = spring({
    frame: localFrame,
    fps,
    config: { damping: 12, stiffness: 220, mass: 0.68 },
  });
  const visualFloatY = Math.sin(localFrame / 14) * 5;
  const visualExit = interpolate(
    localFrame,
    [Math.max(0, chunkDur - 6), chunkDur],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );
  const visualOpacity = Math.min(1, visualPop * 1.25) * visualExit;

  const resolvedSvgSrc = activeChunk.svgSrc
    ? activeChunk.svgSrc.startsWith("http") || activeChunk.svgSrc.startsWith("data:")
      ? activeChunk.svgSrc
      : staticFile(activeChunk.svgSrc.replace(/^\/+/, ""))
    : null;

  const accent = isEditorialGrid ? "#f05032" : accentHex;
  const labelText = activeChunk.svgTitle || activeChunk.keyWord || activeChunk.icon;

  return (
    <>
      {/* Per-Sentence Floating Animated Visual Card (SVG illustration + animated icon) */}
      {showSentenceVisuals && (
        <div
          style={{
            position: "absolute",
            top: isPortrait ? (isEditorialGrid ? 118 : 88) : isEditorialGrid ? 88 : 56,
            right: isPortrait ? 44 : 56,
            zIndex: 28,
            opacity: visualOpacity,
            transform: `translateY(${interpolate(visualPop, [0, 1], [-18, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            }) + visualFloatY}px) scale(${interpolate(visualPop, [0, 1], [0.76, 1], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })})`,
            pointerEvents: "none",
          }}
        >
          {resolvedSvgSrc ? (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                padding: isPortrait ? 12 : 10,
                borderRadius: 20,
                backgroundColor: isEditorialGrid || isLightBg
                  ? "rgba(255,255,255,0.94)"
                  : "rgba(15,23,42,0.88)",
                border: `1.5px solid ${accent}77`,
                boxShadow: isEditorialGrid || isLightBg
                  ? "0 14px 36px rgba(15,23,42,0.14)"
                  : `0 16px 40px rgba(0,0,0,0.55), 0 0 24px ${accent}33`,
                width: isPortrait ? 168 : 156,
              }}
            >
              <div style={{ position: "relative", width: "100%" }}>
                {/* eslint-disable-next-line @remotion/warn-native-media-tag */}
                <img
                  src={resolvedSvgSrc}
                  alt=""
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  style={{
                    width: "100%",
                    height: isPortrait ? 88 : 78,
                    objectFit: "contain",
                    display: "block",
                  }}
                />
                {/* Corner animated SVG icon badge that re-draws on every sentence */}
                <div
                  style={{
                    position: "absolute",
                    bottom: -6,
                    right: -6,
                    width: 34,
                    height: 34,
                    borderRadius: 999,
                    backgroundColor: accent,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: "0 4px 12px rgba(0,0,0,0.28)",
                  }}
                >
                  <AnimatedIconBadge
                    name={activeChunk.icon}
                    size={18}
                    color="#ffffff"
                    strokeWidth={2.6}
                    localFrame={localFrame}
                  />
                </div>
              </div>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  color: isEditorialGrid || isLightBg ? "#18181b" : "#f1f5f9",
                  fontFamily: "Inter, system-ui, sans-serif",
                  maxWidth: "100%",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {labelText}
              </span>
            </div>
          ) : (
            /* Crisp Animated Icon Pill when no literal diagram keyword matched */
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                padding: isPortrait ? "10px 18px" : "8px 16px",
                borderRadius: 999,
                backgroundColor: isEditorialGrid || isLightBg
                  ? "rgba(255,255,255,0.95)"
                  : "rgba(15,23,42,0.88)",
                border: `1.5px solid ${accent}88`,
                boxShadow: isEditorialGrid || isLightBg
                  ? "0 12px 28px rgba(15,23,42,0.12)"
                  : `0 12px 32px rgba(0,0,0,0.5), 0 0 22px ${accent}33`,
              }}
            >
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 999,
                  backgroundColor: `${accent}22`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <AnimatedIconBadge
                  name={activeChunk.icon}
                  size={20}
                  color={accent}
                  strokeWidth={2.5}
                  localFrame={localFrame}
                />
              </div>
              <span
                style={{
                  fontSize: isPortrait ? 16 : 14,
                  fontWeight: 800,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: isEditorialGrid || isLightBg ? "#18181b" : "#f8fafc",
                  fontFamily: "Inter, system-ui, sans-serif",
                }}
              >
                {labelText}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Engaging Word-by-Word Animated Caption Bar */}
      {showCaptions && activeChunk.words.length > 0 && (
        <div
          style={{
            position: "absolute",
            bottom: isPortrait ? 76 : 44,
            left: isPortrait ? 44 : 110,
            right: isPortrait ? 44 : 110,
            display: "flex",
            justifyContent: "center",
            zIndex: 29,
            pointerEvents: "none",
            opacity: Math.min(1, chunkEnter * 1.2) * chunkExit,
            transform: `translateY(${interpolate(chunkEnter, [0, 1], [16, 0], {
              extrapolateLeft: "clamp",
              extrapolateRight: "clamp",
            })}px)`,
          }}
        >
          <div
            style={{
              maxWidth: "96%",
              borderRadius: isEditorialGrid ? 20 : 18,
              backgroundColor: isEditorialGrid
                ? "#1f242c"
                : isLightBg
                  ? "rgba(15,23,42,0.92)"
                  : "rgba(9,12,18,0.86)",
              border: isEditorialGrid
                ? "1px solid rgba(255,255,255,0.08)"
                : `1.5px solid ${accent}44`,
              padding: isPortrait ? "18px 26px" : "13px 26px",
              boxShadow: isEditorialGrid
                ? "0 18px 40px rgba(0,0,0,0.24)"
                : `0 18px 44px rgba(0,0,0,0.5), 0 0 28px ${accent}1a`,
              textAlign: "center",
              lineHeight: 1.32,
              backdropFilter: "blur(8px)",
            }}
          >
            {activeChunk.words.map((word, wIdx) => {
              const isSpoken = wIdx === activeWordIdx;
              const isPast = wIdx < activeWordIdx;
              const clean = word.toLowerCase().replace(/[^a-z0-9]/g, "");
              const isKey = Boolean(activeChunk.keyWord) && clean === activeChunk.keyWord;
              const wordScale = isSpoken ? 1.09 : 1;

              return (
                <span
                  key={`${activeChunk.index}-${wIdx}`}
                  style={{
                    fontSize: isPunchy ? (isPortrait ? 52 : 42) : isPortrait ? 36 : 29,
                    fontWeight: isPunchy || isSpoken || isKey ? 900 : 700,
                    textTransform: isPunchy ? "uppercase" : "none",
                    letterSpacing: isPunchy ? "0.02em" : undefined,
                    color: isSpoken
                      ? accent
                      : isKey
                        ? "#ffffff"
                        : isPast
                          ? "#e2e8f0"
                          : "rgba(226,232,240,0.68)",
                    textShadow: isSpoken && !isEditorialGrid ? `0 0 18px ${accent}66` : undefined,
                    fontFamily: "Inter, system-ui, sans-serif",
                    marginRight: wIdx === activeChunk.words.length - 1 ? 0 : isPunchy ? 14 : 10,
                    display: "inline-block",
                    transform: `scale(${wordScale})`,
                    textDecoration: isKey && !isSpoken && isEditorialGrid ? "underline" : "none",
                    textDecorationColor: accent,
                    textDecorationThickness: "3px",
                    textUnderlineOffset: "5px",
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
};
