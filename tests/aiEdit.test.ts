import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import path from "node:path";
import { extractJsonObject, sanitizeAiEditPlan } from "../src/lib/geminiEditor";
import { encodeMonoWav } from "../src/lib/audioExtractor";
import {
  formatTranscriptForPrompt,
  sanitizeCuts,
  sanitizeSubtitles,
  sanitizeSuggestedKeywords,
} from "../src/lib/geminiTranscriber";
import {
  calculateRemovedSeconds,
  remapSecondsForCuts,
} from "../src/components/video/cutOptimizer";
import { sanitizeSvgMarkup } from "../src/lib/geminiVisualGenerator";
import { getTimelineForDuration } from "../src/data/timelinePresets";
import { AdaptiveVideoOverlay } from "../src/compositions/AdaptiveVideoOverlay";
import type { AiEditRequest } from "../src/types/aiEdit";
import {
  createGuidedProject,
  findReusableVisualForKeyword,
  GUIDED_PROJECTS_STORAGE_KEY,
  loadGuidedProjectsFromStorage,
  sanitizeGuidedProjectForStorage,
  saveAiVisualToCache,
  saveGuidedProjectsToStorage,
  upsertGuidedProject,
} from "../src/lib/guidedProjectStorage";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ReactDOMServer = require("react-dom/server");
const remotionDir = path.join(process.cwd(), "node_modules/remotion/dist/cjs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CanUseRemotionHooks } = require(path.join(remotionDir, "CanUseRemotionHooks.js"));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { VideoContext } = require(path.join(remotionDir, "use-video.js"));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { TimelineContext, PlaybackRateContext, SetTimelineContext } = require(path.join(remotionDir, "TimelineContext.js"));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SharedAudioContext, SharedAudioTagsContext } = require(path.join(remotionDir, "audio/shared-audio-tags.js"));

const dummyAudioContext = {
  audioContextPending: false,
  sampleRate: 44100,
  audioContext: null,
  getAudioContextState: () => null,
  gainNode: null,
  audioSyncAnchor: { value: 0 },
  audioSyncAnchorEmitter: { on: () => {}, off: () => {} },
  scheduleAudioNode: () => ({}),
  resume: async () => {},
  resumeAsAutoPlay: async () => {},
  suspend: async () => {},
  getIsResumingAudioContext: () => null,
  unscheduleAudioNode: () => false,
  _experimentalKeepAudioContextAlive: false,
};

const dummyAudioTags = {
  registerAudio: () => ({ audio: null, id: 0 }),
  unregisterAudio: () => {},
};

const dummySetTimelineContext = {
  seek: null,
  setFrameWithoutSeek: () => {},
  setPlaying: () => {},
  setBuffering: () => {},
  subscribePlaying: () => () => {},
  subscribeBuffering: () => () => {},
  isPlaying: () => false,
  isBuffering: () => false,
  frameRef: { current: {} },
  audioAndVideoTags: { current: [] },
};

const renderRemotion = (
  component: React.ReactElement,
  compId: string,
  frame: number,
  durationInFrames: number
): string => {
  const tree = React.createElement(
    CanUseRemotionHooks.Provider,
    { value: true },
    React.createElement(
      SharedAudioContext.Provider,
      { value: dummyAudioContext },
      React.createElement(
        SharedAudioTagsContext.Provider,
        { value: dummyAudioTags },
        React.createElement(
          PlaybackRateContext.Provider,
          { value: { playbackRate: 1, setPlaybackRate: () => {} } },
          React.createElement(
            SetTimelineContext.Provider,
            { value: dummySetTimelineContext },
            React.createElement(
              VideoContext.Provider,
              {
                value: {
                  id: compId,
                  width: 1920,
                  height: 1080,
                  fps: 30,
                  durationInFrames,
                },
              },
              React.createElement(
                TimelineContext.Provider,
                {
                  value: {
                    frame: { [compId]: frame },
                    isPlaying: () => false,
                    isInsideFreeze: false,
                  },
                },
                component
              )
            )
          )
        )
      )
    )
  );
  return ReactDOMServer.renderToStaticMarkup(tree);
};

test("AI Edit: extractJsonObject parses plain and markdown-fenced JSON", () => {
  const plain = extractJsonObject('{"episodeTitle":"Cloud 101"}');
  assert.equal(plain.episodeTitle, "Cloud 101");

  const fenced = extractJsonObject('```json\n{"episodeTitle":"Serverless Guide"}\n```');
  assert.equal(fenced.episodeTitle, "Serverless Guide");
});

test("AI Edit: sanitizeAiEditPlan clamps timestamps and preserves all uploaded popup assets", () => {
  const req: AiEditRequest = {
    speakerName: "Favour",
    speakerRole: "Cloud Architect",
    videoTopic: "Saving money on S3 backups",
    videoDurationSeconds: 45,
    aspectRatio: "16:9",
    mediaAssets: [
      { id: "img-1", kind: "image", fileName: "pricing.png", userNote: "Show pricing" },
      { id: "vid-2", kind: "video", fileName: "demo.mp4", userNote: "Terminal clip" },
    ],
  };

  const rawFromGemini = {
    summary: "Added intro, speaker badge, and two popups.",
    episodeTitle: "Cut S3 Costs Fast",
    intro: { enabled: true, title: "Cut S3 Costs Fast", atSeconds: -5, durationSeconds: 3 },
    lowerThird: { enabled: true, name: "Favour", role: "Cloud Architect", atSeconds: 3, durationSeconds: 4 },
    mediaPopups: [
      {
        assetId: "img-1",
        caption: "S3 Glacier Pricing",
        atSeconds: 999, // exceeds 45s -> should clamp!
        durationSeconds: 10,
        layout: "invalid-layout", // invalid -> should fallback!
        animation: "pop",
      },
      // Note: vid-2 intentionally omitted to test automatic fallback scheduling!
    ],
    keywordCues: [
      { keyword: "s3 glacier", atSeconds: 15, durationSeconds: 3 },
    ],
    diagram: { enabled: false },
    metrics: { enabled: false },
    outro: { enabled: true, title: "Thanks!", atSeconds: 42, durationSeconds: 3 },
  };

  const plan = sanitizeAiEditPlan(rawFromGemini, req, {
    "img-1": "blob:http://localhost/img-1",
    "vid-2": "blob:http://localhost/vid-2",
  });

  assert.equal(plan.episodeTitle, "Cut S3 Costs Fast");
  assert.equal(plan.intro.atSeconds, 0);
  assert.equal(plan.mediaPopups.length, 2);

  const imgPopup = plan.mediaPopups.find((p) => p.assetId === "img-1");
  const vidPopup = plan.mediaPopups.find((p) => p.assetId === "vid-2");
  assert.ok(imgPopup);
  assert.ok(vidPopup);
  assert.equal(imgPopup.src, "blob:http://localhost/img-1");
  assert.ok(imgPopup.atSeconds <= 43.5, "atSeconds should be clamped within video duration");
  assert.equal(imgPopup.layout, "card-top-right", "Invalid layout falls back safely");
  assert.equal(vidPopup.src, "blob:http://localhost/vid-2");
  assert.equal(vidPopup.muted, true, "Video pop-up defaults to muted to protect speaker audio");
  assert.equal(plan.splitScreenIntervals?.length, 0);
});

test("AI Edit: AdaptiveVideoOverlay renders AI plan popups and custom speaker details", () => {
  const req: AiEditRequest = {
    speakerName: "Ada Lovelace",
    speakerRole: "Systems Engineer",
    videoTopic: "Building clean APIs",
    videoDurationSeconds: 30,
    aspectRatio: "16:9",
    mediaAssets: [
      { id: "a1", kind: "image", fileName: "diagram.png", userNote: "API flow" },
    ],
  };

  const plan = sanitizeAiEditPlan(
    {
      summary: "Edited your API tutorial.",
      episodeTitle: "Clean API Design",
      intro: { enabled: true, title: "Clean API Design", atSeconds: 0, durationSeconds: 3 },
      lowerThird: { enabled: true, name: "Ada Lovelace", role: "Systems Engineer", atSeconds: 2, durationSeconds: 5 },
      mediaPopups: [
        {
          assetId: "a1",
          caption: "API Gateway Flow",
          atSeconds: 10,
          durationSeconds: 5,
          layout: "center-spotlight",
          animation: "zoom",
        },
      ],
      keywordCues: [],
      diagram: { enabled: false },
    },
    req,
    { a1: "https://example.com/diagram.png" }
  );

  // At frame 330 (11 seconds): mediaPopup "a1" should be actively rendered
  const htmlAt11s = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: plan,
    }),
    "AiOverlayTest",
    330,
    900
  );

  assert.ok(htmlAt11s.includes("<img"), "Remotion <Img> element must render at 11s");
  assert.ok(htmlAt11s.includes("API Gateway Flow"), "Popup caption must render at 11s");

  // At frame 30 (1 second): popup at 10s must NOT be active yet
  const htmlAt1s = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: plan,
    }),
    "AiOverlayTestEarly",
    30,
    900
  );
  assert.ok(!htmlAt1s.includes("API Gateway Flow"), "Popup caption must not appear before its timestamp");
});

test("AI Edit: sanitizeSvgMarkup strips scripts/handlers and injects xmlns", () => {
  const dirty = '```svg\n<svg viewBox="0 0 100 100" onclick="alert(1)"><script>bad()</script><rect width="100" height="100" /></svg>\n```';
  const clean = sanitizeSvgMarkup(dirty);
  assert.ok(clean.startsWith("<svg"), "Must extract root <svg> element");
  assert.ok(clean.includes('xmlns="http://www.w3.org/2000/svg"'), "Must inject SVG xmlns");
  assert.ok(!clean.includes("<script"), "Must strip <script> tags");
  assert.ok(!clean.includes("onclick"), "Must strip inline event handlers");
});

test("AI Edit: sanitizeAiEditPlan preserves terminal commands and split-screen timing", () => {
  const req: AiEditRequest = {
    speakerName: "Favour",
    speakerRole: "DevOps Engineer",
    videoTopic: "Deploying CDK stack",
    videoDurationSeconds: 40,
    aspectRatio: "16:9",
    mediaAssets: [],
  };
  const plan = sanitizeAiEditPlan(
    {
      summary: "Added terminal demo.",
      episodeTitle: "CDK Deploy",
      terminal: {
        enabled: true,
        title: "bash",
        heading: "Deploying Stack",
        atSeconds: 12,
        durationSeconds: 6,
        commands: [{ command: "cdk deploy", output: ["Stack deployed"] }],
      },
    },
    req
  );
  assert.ok(plan.terminal?.enabled);
  assert.equal(plan.terminal?.commands[0].command, "cdk deploy");
  assert.equal(plan.splitScreenIntervals?.length, 1);
});

test("Subtitles: encodeMonoWav produces valid 8 kHz 16-bit PCM RIFF header", () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
  const wav = encodeMonoWav(samples, 8000);
  assert.equal(wav.byteLength, 44 + samples.length * 2);

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const riff = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
  const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
  assert.equal(riff, "RIFF");
  assert.equal(wave, "WAVE");
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 8000); // sampleRate
  assert.equal(view.getUint16(34, true), 16); // bitsPerSample
});

test("Subtitles: sanitizeSubtitles clamps, sorts, de-overlaps, and drops empty lines", () => {
  const sanitized = sanitizeSubtitles(
    {
      segments: [
        { startSeconds: 12, endSeconds: 20, text: "Second spoken sentence   here" },
        { startSeconds: -2, endSeconds: 15, text: "First spoken line" },
        { startSeconds: 3, endSeconds: 5, text: "   " },
        { startSeconds: 55, endSeconds: 99, text: "Final segment clamped" },
      ],
    },
    60
  );

  assert.equal(sanitized.length, 3);
  assert.equal(sanitized[0].id, "sub-1");
  assert.equal(sanitized[0].startSeconds, 0);
  assert.equal(sanitized[0].endSeconds, 12); // trimmed cleanly so it doesn't overlap sub-2
  assert.equal(sanitized[1].text, "Second spoken sentence here");
  assert.equal(sanitized[2].endSeconds, 60);
});

test("Subtitles: formatTranscriptForPrompt formats timestamped transcript lines", () => {
  const formatted = formatTranscriptForPrompt([
    { id: "sub-1", startSeconds: 1.5, endSeconds: 4.0, text: "Today we cover IAM" },
    { id: "sub-2", startSeconds: 10.0, endSeconds: 14.5, text: "And Amazon S3 buckets" },
  ]);
  assert.ok(formatted.includes("[1.5s - 4.0s] Today we cover IAM"));
  assert.ok(formatted.includes("[10.0s - 14.5s] And Amazon S3 buckets"));
  assert.ok(formatTranscriptForPrompt([]).includes("No speech transcript"));
});

test("Subtitles: sanitizeAiEditPlan propagates transcript and renders SubtitleOverlay deterministically", () => {
  const req: AiEditRequest = {
    speakerName: "Frank Balogun",
    speakerRole: "Cloud Engineer",
    videoTopic: "AWS IAM and S3 Glacier",
    videoDurationSeconds: 60,
    aspectRatio: "16:9",
    mediaAssets: [],
    transcript: [
      { id: "sub-1", startSeconds: 2, endSeconds: 5, text: "Hi, I am Frank Balogun" },
      { id: "sub-2", startSeconds: 18, endSeconds: 23, text: "We use S3 Glacier to cut storage cost" },
    ],
  };

  const plan = sanitizeAiEditPlan(
    {
      summary: "Planned edits from spoken transcript.",
      episodeTitle: "AWS Storage Guide",
      subtitlesEnabled: true,
    },
    req
  );

  assert.equal(plan.subtitlesEnabled, true);
  assert.equal(plan.subtitles?.length, 2);

  // Frame 90 = 3.0s -> first subtitle active
  const htmlAt3s = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: plan,
    }),
    "SubtitlesTest3s",
    90,
    1800
  );
  assert.ok(htmlAt3s.includes("Hi, I am Frank Balogun"));
  assert.ok(!htmlAt3s.includes("We use S3 Glacier to cut storage cost"));

  // Frame 600 = 20.0s -> second subtitle active
  const htmlAt20s = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: plan,
    }),
    "SubtitlesTest20s",
    600,
    1800
  );
  assert.ok(htmlAt20s.includes("We use S3 Glacier to cut storage cost"));

  // Disabled subtitles -> nothing rendered
  const htmlDisabled = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: { ...plan, subtitlesEnabled: false },
    }),
    "SubtitlesTestDisabled",
    600,
    1800
  );
  assert.ok(!htmlDisabled.includes("We use S3 Glacier to cut storage cost"));
});

test("Retention: sanitizeCuts, calculateRemovedSeconds, and remapSecondsForCuts keep timeline synced", () => {
  const cuts = sanitizeCuts(
    [
      { startSeconds: 10, endSeconds: 12, reason: "silence" },
      { startSeconds: 20, endSeconds: 21.5, reason: "filler_um" },
      { startSeconds: 5, endSeconds: 5.1, reason: "too_short" }, // < 0.25s gets clamped to 0.25s
    ],
    60
  );
  assert.equal(cuts.length, 3);
  const removed = calculateRemovedSeconds(
    [
      { startSeconds: 10, endSeconds: 12, reason: "silence" },
      { startSeconds: 20, endSeconds: 21.5, reason: "filler_um" },
    ],
    60,
    30
  );
  assert.equal(removed, 3.5);
  assert.equal(
    remapSecondsForCuts(
      15,
      [
        { startSeconds: 10, endSeconds: 12, reason: "silence" },
        { startSeconds: 20, endSeconds: 21.5, reason: "filler_um" },
      ],
      60,
      30
    ),
    13
  );
  assert.equal(
    remapSecondsForCuts(
      25,
      [
        { startSeconds: 10, endSeconds: 12, reason: "silence" },
        { startSeconds: 20, endSeconds: 21.5, reason: "filler_um" },
      ],
      60,
      30
    ),
    21.5
  );
});

test("Retention: sanitizeAiEditPlan wires zoomCues, retentionHooks, cuts, and transparent intro scrim", () => {
  const req: AiEditRequest = {
    speakerName: "Folarin",
    speakerRole: "Cloud Engineer",
    videoTopic: "AWS S3 Cost Cuts",
    openingHookText: "Stop overpaying for cold S3 storage!",
    videoDurationSeconds: 60,
    aspectRatio: "16:9",
    mediaAssets: [],
    enableAutoZoom: true,
    enableRetentionHooks: true,
    trimSilenceAndFillers: true,
    detectedCuts: [{ startSeconds: 8, endSeconds: 10, reason: "silence" }],
    transcript: [
      { id: "sub-1", startSeconds: 14, endSeconds: 18, text: "Use S3 Glacier today" },
    ],
  };

  const plan = sanitizeAiEditPlan(
    {
      summary: "Added zoom, opening hook, and silence cuts.",
      episodeTitle: "S3 Glacier Savings",
      zoomCues: [{ atSeconds: 14, durationSeconds: 3, scale: 1.18 }],
      retentionHooks: [
        {
          kind: "re-hook",
          headline: "70% Cheaper Storage",
          atSeconds: 22,
          durationSeconds: 3.5,
          style: "alert",
        },
      ],
    },
    req
  );

  // Duration reduced from 60s by 2s cut -> 58s
  assert.equal(plan.videoDurationSeconds, 58);
  assert.equal(plan.trimSilenceAndFillers, true);
  assert.equal(plan.cuts?.length, 1);
  // Subtitle at 14s shifted by 2s -> 12s
  assert.equal(plan.subtitles?.[0].startSeconds, 12);
  // Zoom cue shifted from 14s -> 12s
  assert.equal(plan.zoomCues?.[0].atSeconds, 12);
  // Opening hook injected cleanly
  assert.ok(
    plan.retentionHooks?.some(
      (h) => h.headline === "Stop overpaying for cold S3 storage!"
    )
  );

  // Frame 30 (1.0s): Opening hook + translucent TitleCard scrim render over video
  const htmlFrame30 = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: plan,
    }),
    "RetentionTest30",
    30,
    1740
  );
  assert.ok(htmlFrame30.includes("Stop overpaying for cold S3 storage!"));
  assert.ok(htmlFrame30.includes("rgba(8, 13, 26, 0.56)"));
  // Frame 420 (14s -> zoom cue active at 12s..15s): scale transform present
  const htmlFrame420 = renderRemotion(
    React.createElement(AdaptiveVideoOverlay, {
      videoSrc: "test-video.mp4",
      aiEditPlan: plan,
    }),
    "RetentionTest420",
    420,
    1740
  );
  assert.ok(htmlFrame420.includes("scale("));
});

test("Long Videos: 12-minute (720s) AI plan and timeline presets preserve full duration without 5-minute truncation", () => {
  const plan = sanitizeAiEditPlan(
    {
      summary: "Long 12-minute tutorial edit.",
      episodeTitle: "Full AWS Production Guide",
      outro: { enabled: true, title: "Thanks for watching", atSeconds: 716, durationSeconds: 4 },
    },
    {
      speakerName: "Folarin",
      speakerRole: "Cloud Architect",
      videoTopic: "12-minute deep dive",
      videoDurationSeconds: 720,
      aspectRatio: "16:9",
      mediaAssets: [],
    }
  );
  assert.equal(plan.videoDurationSeconds, 720);
  assert.equal(plan.outro?.atSeconds, 716);

  const schedule12m = getTimelineForDuration(12);
  assert.equal(schedule12m.durationMinutes, 12);
  assert.equal(schedule12m.totalDurationFrames, 12 * 1800);
});

test("sanitizeGuidedProjectForStorage strips blob URLs and bulky synced rasters while preserving s3Key & SVGs", () => {
  const proj = createGuidedProject("AWS Glacier Deep Dive", {
    speakerName: "Favour",
    speakerRole: "Cloud Engineer",
  });
  proj.videoUrl = "blob:https://example.com/main-video-123";
  proj.videoS3Key = "uploads/1700000000-glacier.mp4";
  proj.mediaAssets = [
    {
      id: "a1",
      kind: "image",
      src: "blob:https://example.com/photo-1",
      s3Key: "uploads/1700000001-arch.png",
      fileName: "arch.png",
    },
    {
      id: "a2",
      kind: "image",
      src: "data:image/png;base64,AAAABBBBCCCC",
      s3Key: "uploads/1700000002-ai.png",
      fileName: "ai.png",
    },
    {
      id: "a3",
      kind: "image",
      src: "data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E",
      fileName: "diagram.svg",
    },
  ];

  const sanitized = sanitizeGuidedProjectForStorage(proj);
  assert.equal(sanitized.name, "AWS Glacier Deep Dive");
  assert.equal(sanitized.videoUrl, "");
  assert.equal(sanitized.videoS3Key, "uploads/1700000000-glacier.mp4");
  assert.equal(sanitized.mediaAssets[0].src, "");
  assert.equal(sanitized.mediaAssets[0].s3Key, "uploads/1700000001-arch.png");
  assert.equal(sanitized.mediaAssets[1].src, "");
  assert.equal(sanitized.mediaAssets[1].s3Key, "uploads/1700000002-ai.png");
  assert.equal(sanitized.mediaAssets[2].src, "data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E");
});

test("saveGuidedProjectsToStorage and loadGuidedProjectsFromStorage persist multiple projects and recover cleanly", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();

  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };

  try {
    const p1 = createGuidedProject("Episode 1 - S3");
    p1.videoS3Key = "uploads/ep1.mp4";
    p1.transcript = [{ id: "s1", text: "Hello S3", startSeconds: 0, endSeconds: 2 }];

    const p2 = createGuidedProject("Episode 2 - Lambda");
    const list = upsertGuidedProject([p1], p2);
    assert.equal(saveGuidedProjectsToStorage(list, p1.id), true);

    const restored = loadGuidedProjectsFromStorage();
    assert.equal(restored.projects.length, 2);
    assert.equal(restored.activeProjectId, p1.id);
    const restoredP1 = restored.projects.find((p) => p.id === p1.id);
    assert.ok(restoredP1);
    assert.equal(restoredP1.name, "Episode 1 - S3");
    assert.equal(restoredP1.videoS3Key, "uploads/ep1.mp4");
    assert.equal(restoredP1.transcript[0]?.text, "Hello S3");

    // Corrupt storage falls back cleanly without throwing
    store.set(GUIDED_PROJECTS_STORAGE_KEY, "{broken json");
    const recovered = loadGuidedProjectsFromStorage();
    assert.equal(recovered.projects.length, 1);
    assert.ok(recovered.activeProjectId);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window: unknown }).window = originalWindow;
    }
  }
});

test("sanitizeSuggestedKeywords clamps timestamps, deduplicates close repeats, and supports animated sentences", () => {
  const cleaned = sanitizeSuggestedKeywords(
    [
      { keyword: "  S3 Glacier ", atSeconds: 12.44, mediaPreference: "image", reason: "Cold storage visual" },
      { keyword: "S3 Glacier", atSeconds: 13.1, mediaPreference: "image" },
      { keyword: "Moving data into Glacier cuts storage bills by 80 percent", atSeconds: 28.5, mediaPreference: "animated" },
      { keyword: "AWS Lambda", atSeconds: 999, mediaPreference: "unknown" },
    ],
    60
  );

  assert.equal(cleaned.length, 3);
  assert.equal(cleaned[0].keyword, "S3 Glacier");
  assert.equal(cleaned[0].atSeconds, 12.4);
  assert.equal(cleaned[0].reason, "Cold storage visual");
  assert.equal(cleaned[1].keyword, "Moving data into Glacier cuts storage bills by 80 percent");
  assert.equal(cleaned[1].mediaPreference, "animated");
  assert.equal(cleaned[2].keyword, "AWS Lambda");
  assert.equal(cleaned[2].atSeconds, 59);
  assert.equal(cleaned[2].mediaPreference, "image");
});

test("saveAiVisualToCache & findReusableVisualForKeyword reuse project and cached visuals without regenerating", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const store = new Map<string, string>();

  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };

  try {
    const svgAsset = {
      id: "ai-svg-1",
      kind: "image" as const,
      src: "data:image/svg+xml;utf8,%3Csvg%3E%3C/svg%3E",
      fileName: "s3-glacier.svg",
      sourceKeyword: "S3 Glacier",
      aiGenerated: true,
    };

    // Reuses from project assets first
    const matchInProj = findReusableVisualForKeyword("s3 glacier", [svgAsset]);
    assert.ok(matchInProj);
    assert.equal(matchInProj.source, "project");
    assert.equal(matchInProj.asset.id, "ai-svg-1");

    // Save to global AI visual cache and look up cleanly from an empty project
    saveAiVisualToCache(svgAsset, "S3 Glacier");
    const matchInCache = findReusableVisualForKeyword("S3 Glacier", []);
    assert.ok(matchInCache);
    assert.equal(matchInCache.source, "cache");
    assert.equal(matchInCache.asset.src, svgAsset.src);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window: unknown }).window = originalWindow;
    }
  }
});

test("sanitizeAiEditPlan allows reusing a saved asset at distinct timestamps >= 8s apart", () => {
  const plan = sanitizeAiEditPlan(
    {
      episodeTitle: "S3 Storage Classes",
      mediaPopups: [
        { assetId: "asset-glacier", atSeconds: 8, durationSeconds: 4 },
        { assetId: "asset-glacier", atSeconds: 42, durationSeconds: 4 },
      ],
    },
    {
      speakerName: "Favour",
      speakerRole: "Cloud Engineer",
      videoTopic: "S3 Storage",
      videoDurationSeconds: 90,
      aspectRatio: "16:9",
      mediaAssets: [
        {
          id: "asset-glacier",
          kind: "image",
          s3Key: "uploads/glacier.svg",
          fileName: "glacier.svg",
        },
      ],
    },
    { "asset-glacier": "https://cdn.example.com/glacier.svg" }
  );

  assert.equal(plan.mediaPopups.length, 2);
  assert.equal(plan.mediaPopups[0].atSeconds, 8);
  assert.equal(plan.mediaPopups[1].atSeconds, 42);
  assert.equal(plan.mediaPopups[1].s3Key, "uploads/glacier.svg");
});



