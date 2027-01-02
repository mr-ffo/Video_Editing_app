import type { FacelessScene, FacelessSceneType, FacelessVideoPlan } from "../types/styleSheet";

export interface StoryboardIssue {
  sceneIndex: number;
  sceneId: string;
  kind: "duplicate-type" | "long-headline" | "missing-highlight" | "flat-pacing";
  message: string;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "you", "are",
  "was", "were", "have", "has", "not", "but", "can", "will", "just", "into",
  "about", "more", "than", "then", "how", "why", "what", "when", "our", "out",
  "now", "all", "get", "let", "its", "one", "two",
]);

const ALT_SCENE_CYCLE: FacelessSceneType[] = [
  "kinetic",
  "bullets",
  "chart",
  "gauge",
  "flow",
  "scramble",
  "stat",
  "quote",
];

function pickBestHighlightWord(headline: string): string | undefined {
  const words = headline
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9$%+-]/g, ""))
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
  if (words.length === 0) return undefined;
  return words.sort((a, b) => b.length - a.length)[0];
}

/**
 * Taste-Skill / Impeccable design QA audit for Faceless storyboards.
 * Catches repetitive AI-slop patterns before export.
 */
export function auditFacelessStoryboard(plan: FacelessVideoPlan): StoryboardIssue[] {
  const issues: StoryboardIssue[] = [];
  const scenes = plan.scenes || [];

  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const prev = i > 0 ? scenes[i - 1] : null;
    const words = (s.headline || "").trim().split(/\s+/).filter(Boolean);

    if (prev && prev.sceneType === s.sceneType) {
      issues.push({
        sceneIndex: i,
        sceneId: s.id,
        kind: "duplicate-type",
        message: `Scene ${i + 1} repeats "${s.sceneType}" right after Scene ${i}.`,
      });
    }

    if (words.length > 9) {
      issues.push({
        sceneIndex: i,
        sceneId: s.id,
        kind: "long-headline",
        message: `Scene ${i + 1} headline has ${words.length} words (keep ≤ 8 for punchy retention).`,
      });
    }

    if (!s.highlightWord && words.length >= 2) {
      issues.push({
        sceneIndex: i,
        sceneId: s.id,
        kind: "missing-highlight",
        message: `Scene ${i + 1} has no highlight keyword.`,
      });
    }

    if (prev && i >= 2) {
      const prev2 = scenes[i - 2];
      if (
        Math.abs(s.durationSeconds - prev.durationSeconds) < 0.05 &&
        Math.abs(prev.durationSeconds - prev2.durationSeconds) < 0.05
      ) {
        issues.push({
          sceneIndex: i,
          sceneId: s.id,
          kind: "flat-pacing",
          message: `Scenes ${i - 1}–${i + 1} all share identical duration (${s.durationSeconds}s).`,
        });
      }
    }
  }

  return issues;
}

/**
 * One-click Impeccable polish pass:
 * - Breaks up consecutive duplicate scene types
 * - Tightens overlong headlines (> 8 words) by shifting overflow into subtext
 * - Auto-assigns a punchy highlightWord where missing
 * - Adds subtle rhythmic pacing variation (hook fast, body breathable, CTA crisp)
 */
export function autoPolishFacelessStoryboard(plan: FacelessVideoPlan): {
  plan: FacelessVideoPlan;
  fixedCount: number;
} {
  let fixedCount = 0;
  const scenes: FacelessScene[] = [];

  for (let i = 0; i < (plan.scenes || []).length; i++) {
    const orig = plan.scenes[i];
    const next: FacelessScene = { ...orig };
    const prev = i > 0 ? scenes[i - 1] : null;

    // 1. Break consecutive duplicate scene types
    if (prev && prev.sceneType === next.sceneType) {
      const candidate =
        ALT_SCENE_CYCLE.find((t) => t !== prev.sceneType && t !== (plan.scenes[i + 1]?.sceneType || "")) ||
        ALT_SCENE_CYCLE[i % ALT_SCENE_CYCLE.length];
      next.sceneType = candidate;
      next.sfx = candidate === "kinetic" ? "impact" : candidate === "bullets" ? "pop" : "whoosh";
      fixedCount++;
    }

    // 2. Tighten overlong headlines for crisp broadcast legibility
    const words = (next.headline || "").trim().split(/\s+/).filter(Boolean);
    if (words.length > 9) {
      const shortHeadline = words.slice(0, 7).join(" ");
      const overflow = words.slice(7).join(" ");
      next.headline = shortHeadline;
      if (!next.subtext) {
        next.subtext = overflow;
      } else if (!next.subtext.toLowerCase().includes(overflow.toLowerCase())) {
        next.subtext = `${overflow} — ${next.subtext}`.slice(0, 160);
      }
      fixedCount++;
    }

    // 3. Ensure every headline has a deliberate highlight word
    if (!next.highlightWord) {
      const picked = pickBestHighlightWord(next.headline);
      if (picked) {
        next.highlightWord = picked;
        fixedCount++;
      }
    }

    // 4. Break flat monotonous pacing across 3+ consecutive scenes
    if (prev && i >= 2) {
      const prev2 = scenes[i - 2];
      if (
        Math.abs(next.durationSeconds - prev.durationSeconds) < 0.05 &&
        Math.abs(prev.durationSeconds - prev2.durationSeconds) < 0.05
      ) {
        const delta = next.sceneType === "hook" || next.sceneType === "kinetic" ? -0.5 : 0.6;
        next.durationSeconds = Number(Math.max(2.5, Math.min(18, next.durationSeconds + delta)).toFixed(1));
        fixedCount++;
      }
    }

    scenes.push(next);
  }

  const totalDurationSeconds = Number(
    scenes.reduce((acc, s) => acc + Math.max(1.5, Number(s.durationSeconds) || 3.5), 0).toFixed(1)
  );

  return {
    plan: { ...plan, scenes, totalDurationSeconds },
    fixedCount,
  };
}
