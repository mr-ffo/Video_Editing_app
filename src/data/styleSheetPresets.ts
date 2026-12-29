import type { VideoStyleSheet } from "../types/styleSheet";

export const STYLE_SHEET_PRESETS: VideoStyleSheet[] = [
  {
    id: "keynote-blue",
    name: "Keynote Dark",
    emoji: "💎",
    description: "Obsidian black, floating UI cards, flip-counters & blue selection-box highlights.",
    pacing: "Clean & brisk — 3s to 4s per beat with spotlight focus on one UI object.",
    openingStyle: "Spotlight floor halo + bold statement with selection-box anchor word.",
    transitions: "Crisp spring lift & soft scale fade (0.25s).",
    movement: "Apple-keynote smooth spring (damping 15, stiffness 210).",
    backgroundHex: "#05060a",
    primaryHex: "#f8fafc",
    accentHex: "#3b82f6",
    attentionAccent: "cyan",
    subtitleStyle: "attention",
    wordsPerChunk: 3,
    sfxVolume: 0.24,
    enableSfx: true,
    highlightMode: "selection-box",
    rules: [
      "Keep obsidian background clean with subtle blue floor halo.",
      "Frame the single key word inside a #3b82f6 selection box with corner dots.",
      "Use mechanical split flip-counter tiles for prices and big numbers.",
      "Show 1 crisp elevated UI card or 3 compact preview tiles per beat.",
      "Pair key transitions with subtle whoosh or UI pop SFX.",
    ],
  },
  {
    id: "neon-lime",
    name: "Neon Explainer",
    emoji: "🟢",
    description: "Matte grid background, neon lime gauges, flow nodes & selection-box callouts.",
    pacing: "Punchy — 2.5s to 4s per beat with radial gauges and step diagrams.",
    openingStyle: "Muted gray + bold white hook with neon lime selection-box highlight.",
    transitions: "Rapid pop-in with glowing border accents (0.2s).",
    movement: "Elastic crisp snap (damping 13, stiffness 240).",
    backgroundHex: "#0b0d0e",
    primaryHex: "#f8fafc",
    accentHex: "#bef264",
    attentionAccent: "green",
    subtitleStyle: "attention",
    wordsPerChunk: 3,
    sfxVolume: 0.26,
    enableSfx: true,
    highlightMode: "selection-box",
    rules: [
      "Keep matte dark grid (#0b0d0e) behind clean neon-lime UI cards.",
      "Highlight 1 action word per headline inside a #bef264 selection box.",
      "Use radial score gauges (e.g. 58/100) for audits, scores, or progress.",
      "Connect nodes cleanly with glowing arrows and numbered steps.",
      "Leave safe space at bottom-right when the 2D presenter avatar is on.",
    ],
  },
  {
    id: "editorial-light",
    name: "Light Editorial",
    emoji: "📰",
    description: "Warm cream paper grid, crisp black ink & sharp vermilion selection highlights.",
    pacing: "Editorial — 3s to 4.5s per beat with confident staggered headlines.",
    openingStyle: "High-contrast black headline on warm off-white with red accent box.",
    transitions: "Crisp spring lift & clean slide reveal (0.25s).",
    movement: "Refined damped spring (damping 16, stiffness 210).",
    backgroundHex: "#f7f5ef",
    primaryHex: "#0f172a",
    accentHex: "#e11d48",
    attentionAccent: "rose",
    subtitleStyle: "attention",
    wordsPerChunk: 3,
    sfxVolume: 0.22,
    enableSfx: true,
    highlightMode: "selection-box",
    rules: [
      "Use warm paper off-white background (#f7f5ef) with dark ink text.",
      "Highlight the single punch word with a #e11d48 selection box.",
      "Pair stats and growth charts with crisp editorial cards.",
      "Maintain wide breathing margins on every frame.",
      "Keep SFX light, tactile, and modern.",
    ],
  },
  {
    id: "hormozi-bold",
    name: "Hormozi Bold",
    emoji: "🔥",
    description: "High-retention bold uppercase pops, snappy zooms & electric yellow highlights.",
    pacing: "Fast — 2.2s to 3.5s per beat; quick punch-ins on numbers and warnings.",
    openingStyle: "Immediate giant hook text in the first 0.5s with sub-impact SFX.",
    transitions: "Hard cuts & instant spring pops (0.15–0.25s).",
    movement: "Snappy spring overshoot (damping 11, stiffness 300).",
    backgroundHex: "#06080f",
    primaryHex: "#f8fafc",
    accentHex: "#facc15",
    attentionAccent: "yellow",
    subtitleStyle: "attention",
    wordsPerChunk: 3,
    sfxVolume: 0.28,
    enableSfx: true,
    rules: [
      "Keep every headline under 6 punchy words.",
      "Highlight 1 key number or power word per scene in #facc15.",
      "Hit viewers with an impact hook inside the first 2 seconds.",
      "Use fast 2.5–3.5s visual changes to keep retention high.",
      "Pair big word slams with a subtle sub-impact sound effect.",
    ],
  },
  {
    id: "tech-minimalist",
    name: "Tech Minimalist",
    emoji: "⚡",
    description: "Clean dark slate engineering aesthetic with crisp cyan accents and calm motion.",
    pacing: "Steady — 3.5s to 5s per beat with deliberate pauses on diagrams/code.",
    openingStyle: "Sleek eyebrow badge + crisp title slide-in over subtle grid.",
    transitions: "Smooth directional slide & fade (0.3s).",
    movement: "Clean eased entrance (damping 18, stiffness 200).",
    backgroundHex: "#020617",
    primaryHex: "#f1f5f9",
    accentHex: "#22d3ee",
    attentionAccent: "cyan",
    subtitleStyle: "attention",
    wordsPerChunk: 4,
    sfxVolume: 0.2,
    enableSfx: true,
    rules: [
      "Prioritize clarity and generous negative space.",
      "Highlight technical terms and metrics in #22d3ee.",
      "Show 1 clear concept, step, or code snippet per scene.",
      "Use clean glassmorphism cards with subtle 1px borders.",
      "Keep SFX light and modern (soft pops & whooshes).",
    ],
  },
  {
    id: "cinematic-doc",
    name: "Cinematic Doc",
    emoji: "🎬",
    description: "Moody editorial feel with warm gold/rose accents, smooth reveals & lower-thirds.",
    pacing: "Deliberate — 4s to 6s per beat for storytelling weight.",
    openingStyle: "Atmospheric fade-in with centered statement headline.",
    transitions: "Smooth cross-fade & gentle scale drift (0.45s).",
    movement: "Weighted, unhurried glide with subtle drift.",
    backgroundHex: "#09090b",
    primaryHex: "#fafafa",
    accentHex: "#fb7185",
    attentionAccent: "rose",
    subtitleStyle: "standard",
    wordsPerChunk: 5,
    sfxVolume: 0.16,
    enableSfx: true,
    rules: [
      "Let key quotes and statements breathe on screen.",
      "Use restrained rose/gold accents (#fb7185) sparingly.",
      "Build curiosity with story-driven mid-video re-hooks.",
      "Avoid visual clutter — max 2 text layers per scene.",
      "Keep audio cues atmospheric and never jarring.",
    ],
  },
  {
    id: "viral-explainer",
    name: "Viral Explainer",
    emoji: "🚀",
    description: "Bright emerald-accented educational reels with step flows & punchy KPI cards.",
    pacing: "Energetic — 2.5s to 4s per beat with visual variety every scene.",
    openingStyle: "Bold question or promise + animated accent bar.",
    transitions: "Zoom pop & rapid whoosh sweeps (0.2s).",
    movement: "Bouncy elastic pop for icons, steps, and metrics.",
    backgroundHex: "#041016",
    primaryHex: "#f8fafc",
    accentHex: "#4ade80",
    attentionAccent: "green",
    subtitleStyle: "attention",
    wordsPerChunk: 3,
    sfxVolume: 0.25,
    enableSfx: true,
    rules: [
      "Alternate between stats, bullet steps, and flow scenes.",
      "Use numbers and outcomes early to earn watch time.",
      "End every video with a clear, punchy CTA scene.",
      "Highlight wins and metrics in emerald green (#4ade80).",
      "Keep every text element easily readable on a phone screen.",
    ],
  },
];

export const DEFAULT_STYLE_SHEET = STYLE_SHEET_PRESETS[0];

export function getStyleSheetById(id?: string): VideoStyleSheet {
  return (
    STYLE_SHEET_PRESETS.find((p) => p.id === id) || DEFAULT_STYLE_SHEET
  );
}

export function formatStyleSheetForPrompt(
  styleSheet?: VideoStyleSheet | null,
  customNotes?: string
): string {
  if (!styleSheet && !customNotes?.trim()) return "(Use default high-retention technical style)";
  const base = styleSheet
    ? `STYLE SHEET — "${styleSheet.name}":
- Pacing: ${styleSheet.pacing}
- Opening: ${styleSheet.openingStyle}
- Transitions: ${styleSheet.transitions}
- Movement: ${styleSheet.movement}
- Colors: bg=${styleSheet.backgroundHex}, primary=${styleSheet.primaryHex}, accent=${styleSheet.accentHex}
- Words per caption chunk: ${styleSheet.wordsPerChunk}
- Top 5 rules:
${styleSheet.rules.map((r, i) => `  ${i + 1}. ${r}`).join("\n")}`
    : "";

  const extra = customNotes?.trim()
    ? `\nCUSTOM USER STYLE SHEET NOTES:\n${customNotes.trim().slice(0, 1500)}`
    : "";

  return `${base}${extra}`.trim();
}
