import React from "react";
import { AbsoluteFill, Audio, Sequence, staticFile } from "remotion";
import { KeywordOverlay } from "../components/callouts/KeywordOverlay";
import { BackgroundVideo } from "../components/video/BackgroundVideo";
import { calculateRemovedSeconds } from "../components/video/cutOptimizer";
import { MediaPopupOverlay } from "../components/video/MediaPopupOverlay";
import { RetentionHookOverlay } from "../components/video/RetentionHookOverlay";
import { SmartVideo } from "../components/video/SmartVideo";
import { SmartZoomLayer } from "../components/video/SmartZoomLayer";
import { SplitScreenContainer } from "../components/video/SplitScreenContainer";
import { AttentionWordOverlay } from "../components/video/AttentionWordOverlay";
import { SoundEffectsOverlay } from "../components/video/SoundEffectsOverlay";
import { SubtitleOverlay } from "../components/video/SubtitleOverlay";
import { getTimelineForDuration, type VideoDurationMinutes } from "../data/timelinePresets";
import { ArchitectureScene } from "../scenes/ArchitectureScene";
import { MetricsScene } from "../scenes/MetricsScene";
import { SpeakerScene } from "../scenes/SpeakerScene";
import { TerminalScene } from "../scenes/TerminalScene";
import { TitleScene } from "../scenes/TitleScene";
import type { AiEditPlan } from "../types/aiEdit";
import type { KeywordCue } from "../types/callout";
import type { AspectRatio } from "../types/scene";

export interface AdaptiveVideoOverlayProps {
  durationMinutes?: VideoDurationMinutes;
  videoSrc?: string;
  customKeywordCues?: KeywordCue[];
  episodeTitle?: string;
  speakerName?: string;
  speakerTitle?: string;
  playbackRate?: number;
  trimSilenceAndFillers?: boolean;
  aiEditPlan?: AiEditPlan;
  aspectRatio?: AspectRatio;
}

const secondsToFrames = (sec: number, fps: number = 30) =>
  Math.max(0, Math.round(sec * fps));

/**
 * AdaptiveVideoOverlay coordinates broadcast motion graphics and AI-planned edits.
 * Supports both legacy duration-preset timelines and dynamic Gemini AI edit plans.
 */
export const AdaptiveVideoOverlay: React.FC<AdaptiveVideoOverlayProps> = ({
  durationMinutes = 1,
  videoSrc = "test-video.mp4",
  customKeywordCues,
  episodeTitle,
  speakerName,
  speakerTitle,
  playbackRate = 1.0,
  trimSilenceAndFillers = false,
  aiEditPlan,
  aspectRatio,
}) => {
  const fps = 30;

  // AI-Guided Edit Plan Mode
  if (aiEditPlan) {
    const totalDurationFrames = Math.max(
      90,
      secondsToFrames(aiEditPlan.videoDurationSeconds || 30, fps)
    );
    const resolvedRatio = aspectRatio || aiEditPlan.aspectRatio || "16:9";
    const resolvedPlaybackRate = aiEditPlan.playbackRate ?? playbackRate;

    const introFrom = secondsToFrames(aiEditPlan.intro.atSeconds, fps);
    const introDur = Math.min(
      Math.max(30, secondsToFrames(aiEditPlan.intro.durationSeconds, fps)),
      Math.max(30, totalDurationFrames - introFrom)
    );

    const lowerFrom = secondsToFrames(aiEditPlan.lowerThird.atSeconds, fps);
    const lowerDur = Math.min(
      Math.max(45, secondsToFrames(aiEditPlan.lowerThird.durationSeconds, fps)),
      Math.max(30, totalDurationFrames - lowerFrom)
    );

    const diagram = aiEditPlan.diagram;
    const diagramFrom = diagram ? secondsToFrames(diagram.atSeconds, fps) : 0;
    const diagramDur = diagram
      ? Math.min(
          Math.max(45, secondsToFrames(diagram.durationSeconds, fps)),
          Math.max(30, totalDurationFrames - diagramFrom)
        )
      : 0;

    const metrics = aiEditPlan.metrics;
    const metricsFrom = metrics ? secondsToFrames(metrics.atSeconds, fps) : 0;
    const metricsDur = metrics
      ? Math.min(
          Math.max(45, secondsToFrames(metrics.durationSeconds, fps)),
          Math.max(30, totalDurationFrames - metricsFrom)
        )
      : 0;

    const terminal = aiEditPlan.terminal;
    const terminalFrom = terminal ? secondsToFrames(terminal.atSeconds, fps) : 0;
    const terminalDur = terminal
      ? Math.min(
          Math.max(45, secondsToFrames(terminal.durationSeconds, fps)),
          Math.max(30, totalDurationFrames - terminalFrom)
        )
      : 0;

    const outro = aiEditPlan.outro;
    const outroFrom = outro
      ? Math.min(
          secondsToFrames(outro.atSeconds, fps),
          Math.max(0, totalDurationFrames - 30)
        )
      : 0;
    const outroDur = outro
      ? Math.min(
          Math.max(30, secondsToFrames(outro.durationSeconds, fps)),
          Math.max(30, totalDurationFrames - outroFrom)
        )
      : 0;

    const splitIntervals = aiEditPlan.splitScreenIntervals ?? [];
    const activeCuts = aiEditPlan.cuts ?? [];
    const shouldTrim = Boolean(
      (trimSilenceAndFillers || aiEditPlan.trimSilenceAndFillers) &&
        activeCuts.length > 0
    );

    const cutFramesSum = shouldTrim
      ? Math.round(
          calculateRemovedSeconds(
            activeCuts,
            (aiEditPlan.videoDurationSeconds || 30) + 600,
            fps
          ) * fps
        )
      : 0;
    const sourceTotalFrames = totalDurationFrames + cutFramesSum;

    const grade = aiEditPlan.colorGrade;
    const contrast = grade?.contrast ?? 1;
    const saturation = grade?.saturation ?? 1;
    const brightness = grade?.brightness ?? 1;
    const warmth = grade?.warmth ?? 0;
    const vignette = grade?.vignette ?? 0;
    const hasFilter =
      Math.abs(contrast - 1) > 0.01 ||
      Math.abs(saturation - 1) > 0.01 ||
      Math.abs(brightness - 1) > 0.01 ||
      warmth > 0.005;
    const videoFilter = hasFilter
      ? `brightness(${brightness}) contrast(${contrast}) saturate(${saturation})${warmth > 0.005 ? ` sepia(${warmth})` : ""}`
      : undefined;

    const baseVideoElement = shouldTrim ? (
      <SmartVideo
        src={videoSrc}
        totalDurationInFrames={sourceTotalFrames}
        cuts={activeCuts}
        playbackRate={resolvedPlaybackRate}
        punchInOnCuts={true}
        vignette={false}
        videoFilter={videoFilter}
      />
    ) : (
      <BackgroundVideo
        src={videoSrc}
        durationInFrames={totalDurationFrames}
        playbackRate={resolvedPlaybackRate}
        objectFit="cover"
        vignette={false}
        videoFilter={videoFilter}
      />
    );

    const zoomedVideoElement = (
      <SmartZoomLayer zoomCues={aiEditPlan.zoomCues}>
        {baseVideoElement}
      </SmartZoomLayer>
    );

    return (
      <AbsoluteFill>
        {/* Main User Video */}
        {splitIntervals.length > 0 ? (
          <SplitScreenContainer intervals={splitIntervals}>
            {zoomedVideoElement}
          </SplitScreenContainer>
        ) : (
          zoomedVideoElement
        )}

        {/* Studio Lens Vignette (only affects video backdrop, never text) */}
        {vignette > 0.01 && (
          <AbsoluteFill
            style={{
              background: `radial-gradient(ellipse at center, transparent 52%, rgba(0,0,0,${Math.min(0.65, vignette)}) 100%)`,
              pointerEvents: "none",
            }}
          />
        )}

        {/* Optional Teal & Orange subtle split tint (no blendMode for Android compatibility) */}
        {grade?.preset === "teal-orange" && (
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(135deg, rgba(6,182,212,0.08) 0%, transparent 48%, rgba(249,115,22,0.1) 100%)",
              pointerEvents: "none",
            }}
          />
        )}

        {/* User Picture & Video Pop-Ups */}
        <MediaPopupOverlay
          popups={aiEditPlan.mediaPopups}
          aspectRatio={resolvedRatio}
        />

        {/* High-Retention Opening Hooks & Mid-Video Re-Hooks */}
        <RetentionHookOverlay
          hooks={aiEditPlan.retentionHooks}
          aspectRatio={resolvedRatio}
        />

        {/* AI Keyword Callouts */}
        <KeywordOverlay cues={aiEditPlan.keywordCues || []} />

        {/* Burned-In Subtitles (Standard or Huge Attention Word-Highlight) */}
        <SubtitleOverlay
          subtitles={aiEditPlan.subtitles}
          enabled={aiEditPlan.subtitlesEnabled !== false}
          aspectRatio={resolvedRatio}
          styleMode={aiEditPlan.subtitleStyle || "standard"}
          accent={aiEditPlan.attentionAccent || "yellow"}
        />

        {/* Giant Slam-In Attention Word Popups */}
        <AttentionWordOverlay
          cues={aiEditPlan.attentionWords}
          enabled={aiEditPlan.attentionWordsEnabled !== false}
          aspectRatio={resolvedRatio}
          defaultAccent={aiEditPlan.attentionAccent || "yellow"}
        />

        {/* Deterministic Royalty-Free Sound Effects (impact, whoosh, pop) */}
        <SoundEffectsOverlay
          enabled={aiEditPlan.enableSfx !== false}
          volume={aiEditPlan.sfxVolume ?? 0.24}
          attentionWords={aiEditPlan.attentionWords}
          mediaPopups={aiEditPlan.mediaPopups}
          retentionHooks={aiEditPlan.retentionHooks}
        />

        {/* Subtle Looping Ambient Background Music underneath speaker voice */}
        {aiEditPlan.enableMusic !== false && (
          <Audio
            src={staticFile("sfx/bg-music.wav")}
            volume={Math.min(0.35, aiEditPlan.musicVolume ?? 0.12)}
            loop
          />
        )}

        {/* Intro Title Card (translucent scrim keeps video visible underneath) */}
        {aiEditPlan.intro.enabled && introFrom < totalDurationFrames && (
          <Sequence
            from={introFrom}
            durationInFrames={introDur}
            name="AI-TitleCard"
          >
            <TitleScene
              title={episodeTitle || aiEditPlan.intro.title}
              transparent={true}
            />
          </Sequence>
        )}

        {/* Speaker Lower Third */}
        {aiEditPlan.lowerThird.enabled && lowerFrom < totalDurationFrames && (
          <Sequence
            from={lowerFrom}
            durationInFrames={lowerDur}
            name="AI-SpeakerLowerThird"
          >
            <SpeakerScene
              name={speakerName || aiEditPlan.lowerThird.name}
              title={speakerTitle || aiEditPlan.lowerThird.role}
            />
          </Sequence>
        )}

        {/* Optional Architecture Diagram */}
        {diagram?.enabled && diagramFrom < totalDurationFrames && (
          <Sequence
            from={diagramFrom}
            durationInFrames={diagramDur}
            name="AI-ArchitectureDiagram"
          >
            <ArchitectureScene title={diagram.title} config={diagram.config} />
          </Sequence>
        )}

        {/* Optional Metrics Card */}
        {metrics?.enabled && metricsFrom < totalDurationFrames && (
          <Sequence
            from={metricsFrom}
            durationInFrames={metricsDur}
            name="AI-MetricsDashboard"
          >
            <MetricsScene title={metrics.title} subtitle={metrics.subtitle} />
          </Sequence>
        )}

        {/* Optional Animated Terminal Demo */}
        {terminal?.enabled && terminalFrom < totalDurationFrames && (
          <Sequence
            from={terminalFrom}
            durationInFrames={terminalDur}
            name="AI-TerminalDemo"
          >
            <TerminalScene
              heading={terminal.heading}
              title={terminal.title}
              commands={terminal.commands}
            />
          </Sequence>
        )}

        {/* Optional Outro Card */}
        {outro?.enabled && outroFrom < totalDurationFrames && (
          <Sequence
            from={outroFrom}
            durationInFrames={outroDur}
            name="AI-OutroCard"
          >
            <TitleScene title={outro.title} transparent={true} />
          </Sequence>
        )}
      </AbsoluteFill>
    );
  }

  // Legacy Preset Timeline Mode (preserves all baseline compositions & tests)
  const schedule = getTimelineForDuration(durationMinutes);
  const { scenes, splitScreenIntervals, keywordCues, totalDurationFrames } = schedule;

  return (
    <AbsoluteFill>
      {/* Background Video wrapped in Multi-Interval SplitScreenContainer */}
      <SplitScreenContainer intervals={splitScreenIntervals}>
        {trimSilenceAndFillers ? (
          <SmartVideo
            src={videoSrc}
            totalDurationInFrames={totalDurationFrames}
            playbackRate={playbackRate}
            punchInOnCuts={true}
          />
        ) : (
          <BackgroundVideo
            src={videoSrc}
            durationInFrames={totalDurationFrames}
            playbackRate={playbackRate}
            objectFit="cover"
          />
        )}
      </SplitScreenContainer>

      {/* Kinetic Spoken Keyword Callouts */}
      <KeywordOverlay cues={customKeywordCues ?? keywordCues} />

      {/* 1. Opening Title Scene */}
      {scenes.titleIntro && (
        <Sequence
          from={scenes.titleIntro.startFrame}
          durationInFrames={scenes.titleIntro.durationFrames}
          name="TitleCard"
        >
          <TitleScene title={episodeTitle || scenes.titleIntro.title} />
        </Sequence>
      )}

      {/* 2. Speaker Lower-Third */}
      {scenes.speakerLowerThird && (
        <Sequence
          from={scenes.speakerLowerThird.startFrame}
          durationInFrames={scenes.speakerLowerThird.durationFrames}
          name="SpeakerLowerThird"
        >
          <SpeakerScene
            name={speakerName || scenes.speakerLowerThird.name}
            title={speakerTitle || scenes.speakerLowerThird.title}
          />
        </Sequence>
      )}

      {/* 3. Primary Architecture Diagram */}
      {scenes.architecture1 && (
        <Sequence
          from={scenes.architecture1.startFrame}
          durationInFrames={scenes.architecture1.durationFrames}
          name="ArchitectureDiagram1"
        >
          <ArchitectureScene
            title={scenes.architecture1.title}
            leftNode={scenes.architecture1.leftNode}
            rightNode={scenes.architecture1.rightNode}
            config={scenes.architecture1.config}
          />
        </Sequence>
      )}

      {/* 4. Live Terminal / IaC Demo */}
      {scenes.terminalDemo && (
        <Sequence
          from={scenes.terminalDemo.startFrame}
          durationInFrames={scenes.terminalDemo.durationFrames}
          name="TerminalDemo"
        >
          <TerminalScene
            heading={scenes.terminalDemo.heading}
            title={scenes.terminalDemo.title}
          />
        </Sequence>
      )}

      {/* 5. Production Telemetry & Metrics */}
      {scenes.metricsDashboard && (
        <Sequence
          from={scenes.metricsDashboard.startFrame}
          durationInFrames={scenes.metricsDashboard.durationFrames}
          name="MetricsDashboard"
        >
          <MetricsScene
            title={scenes.metricsDashboard.title}
            subtitle={scenes.metricsDashboard.subtitle}
          />
        </Sequence>
      )}

      {/* 6. Secondary Architecture Deep-Dive */}
      {scenes.architecture2 && (
        <Sequence
          from={scenes.architecture2.startFrame}
          durationInFrames={scenes.architecture2.durationFrames}
          name="ArchitectureDiagram2"
        >
          <ArchitectureScene
            title={scenes.architecture2.title}
            config={scenes.architecture2.config}
          />
        </Sequence>
      )}

      {/* 7. Outro / Call-to-Action Card */}
      {scenes.outroCard && (
        <Sequence
          from={scenes.outroCard.startFrame}
          durationInFrames={scenes.outroCard.durationFrames}
          name="OutroCard"
        >
          <TitleScene title={episodeTitle ? `${episodeTitle} • Complete` : scenes.outroCard.title} />
        </Sequence>
      )}
    </AbsoluteFill>
  );
};
