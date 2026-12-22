import fs from "node:fs";
import path from "node:path";
import type { MediaPopupKind } from "../types/aiEdit";

export interface AiMediaLibraryItem {
  id: string;
  keywordKey: string;
  displayLabel: string;
  kind: MediaPopupKind;
  mediaPreference?: "image" | "animated" | "video" | "auto";
  promptText: string;
  fileName: string;
  /** Inline SVG data URL, HTTPS URL, or empty when backed by s3Key */
  src: string;
  s3Key?: string;
  createdAt: string;
  updatedAt: string;
}

interface AiMediaLibraryFile {
  schemaVersion: 1;
  items: AiMediaLibraryItem[];
}

const LIBRARY_FILE_PATH = path.join(process.cwd(), "data", "ai-media-library.json");
const MAX_LIBRARY_ITEMS = 120;

export function normalizeLibraryKey(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function readMediaLibraryFromFile(): AiMediaLibraryItem[] {
  try {
    if (!fs.existsSync(LIBRARY_FILE_PATH)) {
      return [];
    }
    const raw = fs.readFileSync(LIBRARY_FILE_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<AiMediaLibraryFile>;
    if (!Array.isArray(parsed.items)) {
      return [];
    }
    return parsed.items.filter(
      (item): item is AiMediaLibraryItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        typeof item.keywordKey === "string" &&
        typeof item.fileName === "string" &&
        (Boolean(item.s3Key) || (typeof item.src === "string" && item.src.length > 0))
    );
  } catch {
    return [];
  }
}

function writeMediaLibraryToFile(items: AiMediaLibraryItem[]): boolean {
  try {
    const dir = path.dirname(LIBRARY_FILE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload: AiMediaLibraryFile = {
      schemaVersion: 1,
      items: items.slice(0, MAX_LIBRARY_ITEMS),
    };
    fs.writeFileSync(LIBRARY_FILE_PATH, JSON.stringify(payload, null, 2), "utf-8");
    return true;
  } catch {
    // Read-only filesystem (e.g. serverless Vercel runtime)
    return false;
  }
}

export function upsertMediaLibraryItem(
  input: Omit<AiMediaLibraryItem, "keywordKey" | "createdAt" | "updatedAt"> & {
    keywordKey?: string;
    createdAt?: string;
    updatedAt?: string;
  }
): { item: AiMediaLibraryItem; items: AiMediaLibraryItem[]; persistedToFile: boolean } {
  const now = new Date().toISOString();
  const label = (input.displayLabel || input.promptText || input.fileName).trim();
  const keywordKey = normalizeLibraryKey(input.keywordKey || label);

  // Keep JSON compact: store SVG inline or S3 key (skip bulky base64 rasters when s3Key is set)
  const isSvg = input.src.startsWith("data:image/svg+xml");
  const isHttps = input.src.startsWith("https://");
  const isSmallRaster =
    input.src.startsWith("data:image/") && input.src.length <= 160_000;

  let persistedSrc = "";
  if (isSvg || isHttps) {
    persistedSrc = input.src;
  } else if (!input.s3Key && isSmallRaster) {
    persistedSrc = input.src;
  }

  const existing = readMediaLibraryFromFile();
  const prevMatch = existing.find(
    (e) => e.id === input.id || (keywordKey && e.keywordKey === keywordKey)
  );

  const item: AiMediaLibraryItem = {
    id: prevMatch?.id || input.id,
    keywordKey: keywordKey || normalizeLibraryKey(input.fileName),
    displayLabel: label,
    kind: input.kind,
    mediaPreference: input.mediaPreference || prevMatch?.mediaPreference || input.kind,
    promptText: input.promptText || prevMatch?.promptText || label,
    fileName: input.fileName || prevMatch?.fileName || "asset",
    src: persistedSrc || prevMatch?.src || "",
    s3Key: input.s3Key || prevMatch?.s3Key,
    createdAt: prevMatch?.createdAt || input.createdAt || now,
    updatedAt: now,
  };

  const next = [
    item,
    ...existing.filter((e) => e.id !== item.id && e.keywordKey !== item.keywordKey),
  ].slice(0, MAX_LIBRARY_ITEMS);

  const persistedToFile = writeMediaLibraryToFile(next);
  return { item, items: next, persistedToFile };
}

export function removeMediaLibraryItem(id: string): {
  items: AiMediaLibraryItem[];
  persistedToFile: boolean;
} {
  const existing = readMediaLibraryFromFile();
  const next = existing.filter((item) => item.id !== id);
  const persistedToFile = writeMediaLibraryToFile(next);
  return { items: next, persistedToFile };
}

export function findLibraryItemForPrompt(
  promptOrKeyword: string
): AiMediaLibraryItem | null {
  const norm = normalizeLibraryKey(promptOrKeyword);
  if (!norm || norm.length < 2) return null;

  const items = readMediaLibraryFromFile();
  const exact = items.find((i) => i.keywordKey === norm);
  if (exact && (exact.src || exact.s3Key)) return exact;

  const partial = items.find(
    (i) =>
      (i.src || i.s3Key) &&
      ((norm.length >= 4 && i.keywordKey.includes(norm)) ||
        (i.keywordKey.length >= 4 && norm.includes(i.keywordKey)))
  );
  return partial || null;
}

export function formatMediaLibraryForPrompt(
  items: AiMediaLibraryItem[],
  maxItems = 25
): string {
  if (!items || items.length === 0) return "";
  return items
    .slice(0, maxItems)
    .map((item) => `- "${item.displayLabel}" (${item.mediaPreference || item.kind}, id=${item.id})`)
    .join("\n");
}
