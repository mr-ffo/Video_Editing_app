import bundledAssetsData from "../data/bundledAssets.json";
import {
  pickIconForSceneText,
  type AnimatedIconName,
} from "../components/video/AnimatedIconBadge";

interface BundledAsset {
  id: string;
  title: string;
  summary?: string;
  provider: string;
  theme?: string;
  src: string;
}

const BUNDLED_ASSETS: BundledAsset[] = Array.isArray(bundledAssetsData)
  ? (bundledAssetsData as BundledAsset[])
  : [];

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "you", "are",
  "was", "were", "have", "has", "had", "not", "but", "can", "will", "just",
  "into", "about", "more", "than", "then", "them", "they", "their", "what",
  "when", "where", "which", "who", "how", "why", "all", "any", "our", "out",
  "one", "two", "now", "use", "using", "make", "get", "let", "also", "very",
  "over", "such", "like", "does", "dont", "cant", "its", "been", "being",
  "here", "there", "some", "each", "only", "both", "very", "most", "even",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

// Pre-tokenize bundled assets once at module load for instant matching
const INDEXED_ASSETS = BUNDLED_ASSETS.map((asset) => {
  const titleTokens = new Set(tokenize(asset.title || ""));
  const bodyTokens = new Set(tokenize(`${asset.summary || ""} ${asset.theme || ""}`));
  return { asset, titleTokens, bodyTokens };
});

function matchBestBundledAsset(
  text: string,
  excludeSrcs: Set<string>,
  fallbackSeed: number
): { src: string; title: string } | null {
  const tokens = tokenize(text);
  if (tokens.length === 0 || INDEXED_ASSETS.length === 0) return null;

  let bestScore = 0;
  let bestAsset: BundledAsset | null = null;

  for (const entry of INDEXED_ASSETS) {
    if (excludeSrcs.has(entry.asset.src)) continue;
    let score = 0;
    for (const tok of tokens) {
      if (entry.titleTokens.has(tok)) {
        score += 4;
      } else if (entry.bodyTokens.has(tok)) {
        score += 1.8;
      } else {
        // Lightweight prefix match for stems like "encrypt" vs "encryption"
        if (tok.length >= 4) {
          const stem = tok.slice(0, 4);
          for (const t of entry.titleTokens) {
            if (t.startsWith(stem)) {
              score += 2.2;
              break;
            }
          }
          for (const t of entry.bodyTokens) {
            if (t.startsWith(stem)) {
              score += 1.0;
              break;
            }
          }
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestAsset = entry.asset;
    }
  }

  // Only return a bundled SVG when we have a meaningful keyword match
  if (bestAsset && bestScore >= 2.0) {
    return { src: bestAsset.src, title: bestAsset.title };
  }

  // For long explanations without a literal tech keyword, avoid unrelated random diagrams
  // (fall back cleanly to the animated SVG icon badge instead).
  void fallbackSeed;
  return null;
}

export interface FacelessCaptionChunk {
  index: number;
  text: string;
  words: string[];
  startFrame: number;
  endFrame: number;
  keyWord: string;
  icon: AnimatedIconName;
  svgSrc: string | null;
  svgTitle: string | null;
}

/**
 * Breaks a scene's narration/caption into natural sentence-sized chunks,
 * times them across `durationInFrames`, and auto-matches an animated SVG icon
 * + bundled SVG illustration for every single sentence.
 */
export function buildCaptionChunks(
  rawText: string,
  durationInFrames: number,
  maxWordsPerChunk = 8,
  excludeExistingSrc?: string
): FacelessCaptionChunk[] {
  const cleaned = (rawText || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  // 1. Split into natural sentences first
  const rawSentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // 2. Break long sentences into punchy 5–maxWordsPerChunk caption lines
  const phraseList: string[] = [];
  for (const sentence of rawSentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerChunk) {
      phraseList.push(sentence);
      continue;
    }
    for (let i = 0; i < words.length; i += maxWordsPerChunk) {
      const slice = words.slice(i, i + maxWordsPerChunk);
      if (slice.length > 0) phraseList.push(slice.join(" "));
    }
  }

  if (phraseList.length === 0) return [];

  // 3. Weight duration proportionally to spoken character count
  const weights = phraseList.map((p) => Math.max(6, p.replace(/\s+/g, "").length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const usedSrcs = new Set<string>();
  if (excludeExistingSrc) usedSrcs.add(excludeExistingSrc);

  let cursor = 0;
  return phraseList.map((phrase, idx) => {
    const isLast = idx === phraseList.length - 1;
    const rawDur = (weights[idx] / totalWeight) * durationInFrames;
    const endFrame = isLast
      ? durationInFrames
      : Math.min(durationInFrames, cursor + Math.max(18, Math.round(rawDur)));
    const startFrame = cursor;
    cursor = endFrame;

    const words = phrase.split(/\s+/).filter(Boolean);
    const meaningful = words
      .map((w) => ({ raw: w, clean: w.toLowerCase().replace(/[^a-z0-9]/g, "") }))
      .filter((w) => w.clean.length >= 3 && !STOP_WORDS.has(w.clean))
      .sort((a, b) => b.clean.length - a.clean.length);
    const keyWord = meaningful[0]?.clean || (words[0] || "").toLowerCase();

    const icon = pickIconForSceneText(phrase);
    const matched = matchBestBundledAsset(phrase, usedSrcs, idx);
    if (matched) usedSrcs.add(matched.src);

    return {
      index: idx,
      text: phrase,
      words,
      startFrame,
      endFrame: Math.max(startFrame + 1, endFrame),
      keyWord,
      icon,
      svgSrc: matched?.src || null,
      svgTitle: matched?.title || null,
    };
  });
}

export function getActiveCaptionChunk(
  chunks: FacelessCaptionChunk[],
  frame: number
): FacelessCaptionChunk | null {
  if (chunks.length === 0) return null;
  for (const chunk of chunks) {
    if (frame >= chunk.startFrame && frame < chunk.endFrame) {
      return chunk;
    }
  }
  return chunks[chunks.length - 1];
}
