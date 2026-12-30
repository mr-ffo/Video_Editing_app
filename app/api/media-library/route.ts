import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import {
  normalizeLibraryKey,
  readMediaLibraryFromFile,
  removeMediaLibraryItem,
  upsertMediaLibraryItem,
  type AiMediaLibraryItem,
} from "../../../src/lib/aiMediaLibrary";

const S3_LIBRARY_KEY = "library/index.json";
const MAX_LIBRARY_ITEMS = 180;

async function streamToString(stream: unknown): Promise<string> {
  if (!stream) return "";
  const maybeWeb = stream as { transformToString?: () => Promise<string> };
  if (typeof maybeWeb.transformToString === "function") {
    return maybeWeb.transformToString();
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Uint8Array | string>) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function getS3Handle() {
  if (!hasAwsCredentials()) return null;
  const aws = getAwsConfig();
  if (!aws.bucketName) return null;
  return {
    bucket: aws.bucketName,
    s3: new S3Client({
      region: aws.region,
      credentials: {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
      },
    }),
  };
}

async function readLibraryFromS3(): Promise<AiMediaLibraryItem[] | null> {
  const handle = getS3Handle();
  if (!handle) return null;
  try {
    const obj = await handle.s3.send(
      new GetObjectCommand({ Bucket: handle.bucket, Key: S3_LIBRARY_KEY })
    );
    const raw = await streamToString(obj.Body);
    const parsed = JSON.parse(raw) as { items?: unknown };
    return Array.isArray(parsed.items) ? (parsed.items as AiMediaLibraryItem[]) : [];
  } catch {
    return [];
  }
}

async function writeLibraryToS3(items: AiMediaLibraryItem[]): Promise<boolean> {
  const handle = getS3Handle();
  if (!handle) return false;
  try {
    await handle.s3.send(
      new PutObjectCommand({
        Bucket: handle.bucket,
        Key: S3_LIBRARY_KEY,
        ContentType: "application/json",
        Body: JSON.stringify(
          { schemaVersion: 1, updatedAt: new Date().toISOString(), items: items.slice(0, MAX_LIBRARY_ITEMS) },
          null,
          2
        ),
      })
    );
    return true;
  } catch {
    return false;
  }
}

async function hydrateSignedUrls(items: AiMediaLibraryItem[]): Promise<AiMediaLibraryItem[]> {
  const handle = getS3Handle();
  if (!handle) return items;
  return Promise.all(
    items.map(async (item) => {
      if (item.s3Key && (item.s3Key.startsWith("uploads/") || item.s3Key.startsWith("library/"))) {
        try {
          const signed = await getSignedUrl(
            handle.s3,
            new GetObjectCommand({ Bucket: handle.bucket, Key: item.s3Key }),
            { expiresIn: 21600 }
          );
          return { ...item, src: signed };
        } catch {
          return item;
        }
      }
      return item;
    })
  );
}

export async function GET(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  const s3Items = await readLibraryFromS3();
  const localItems = readMediaLibraryFromFile();

  // Merge S3 (authoritative across devices) + local seed file
  const mergedMap = new Map<string, AiMediaLibraryItem>();
  for (const item of [...localItems, ...(s3Items || [])]) {
    if (item?.id) mergedMap.set(item.id, item);
  }
  const merged = Array.from(mergedMap.values()).sort((a, b) =>
    (b.updatedAt || "").localeCompare(a.updatedAt || "")
  );

  const hydrated = await hydrateSignedUrls(merged);

  return NextResponse.json({
    success: true,
    items: hydrated,
    storage: s3Items !== null ? "s3" : "local-file",
    filePath: s3Items !== null ? `s3://${S3_LIBRARY_KEY}` : "data/ai-media-library.json",
  });
}

export async function POST(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json()) as {
      id?: unknown;
      displayLabel?: unknown;
      promptText?: unknown;
      fileName?: unknown;
      kind?: unknown;
      mediaPreference?: unknown;
      src?: unknown;
      s3Key?: unknown;
    };

    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : `lib-${Date.now()}`;
    const displayLabel =
      typeof body.displayLabel === "string" && body.displayLabel.trim()
        ? body.displayLabel.trim()
        : "";
    const fileName =
      typeof body.fileName === "string" && body.fileName.trim()
        ? body.fileName.trim()
        : "saved-asset";
    const src = typeof body.src === "string" ? body.src : "";
    const s3Key =
      typeof body.s3Key === "string" &&
      (body.s3Key.startsWith("uploads/") || body.s3Key.startsWith("library/"))
        ? body.s3Key
        : undefined;

    if (!src && !s3Key) {
      return NextResponse.json(
        { error: "Provide either a valid src or s3Key." },
        { status: 400 }
      );
    }

    const kind = body.kind === "video" ? "video" : "image";
    const mediaPreference =
      body.mediaPreference === "animated" ||
      body.mediaPreference === "video" ||
      body.mediaPreference === "image" ||
      body.mediaPreference === "auto"
        ? body.mediaPreference
        : kind;

    const now = new Date().toISOString();
    const label = displayLabel || fileName;
    const keywordKey = normalizeLibraryKey(label);

    // Compact persisted src: avoid storing bulky base64 rasters when s3Key is present
    const isSvg = src.startsWith("data:image/svg+xml");
    const isHttps = src.startsWith("https://");
    const isSmallRaster = src.startsWith("data:image/") && src.length <= 160_000;
    const persistedSrc =
      isSvg || isHttps ? src : !s3Key && isSmallRaster ? src : "";

    const newItem: AiMediaLibraryItem = {
      id,
      keywordKey: keywordKey || normalizeLibraryKey(fileName),
      displayLabel: label,
      kind,
      mediaPreference,
      promptText: typeof body.promptText === "string" ? body.promptText.trim() : label,
      fileName,
      src: persistedSrc,
      s3Key,
      createdAt: now,
      updatedAt: now,
    };

    // 1. Save to S3 (cross-device authoritative knowledge base)
    const s3Existing = await readLibraryFromS3();
    let persistedToS3 = false;
    let finalItems: AiMediaLibraryItem[] = [];

    if (s3Existing !== null) {
      const filtered = s3Existing.filter(
        (e) => e.id !== newItem.id && (!keywordKey || e.keywordKey !== keywordKey)
      );
      finalItems = [newItem, ...filtered].slice(0, MAX_LIBRARY_ITEMS);
      persistedToS3 = await writeLibraryToS3(finalItems);
    }

    // 2. Also attempt local file save (works on dev laptop, gracefully skipped on Vercel)
    const localResult = upsertMediaLibraryItem({
      id: newItem.id,
      displayLabel: newItem.displayLabel,
      promptText: newItem.promptText,
      fileName: newItem.fileName,
      kind: newItem.kind,
      mediaPreference: newItem.mediaPreference,
      src: newItem.src,
      s3Key: newItem.s3Key,
    });

    const itemsOut = persistedToS3 ? await hydrateSignedUrls(finalItems) : localResult.items;

    return NextResponse.json({
      success: true,
      item: newItem,
      items: itemsOut,
      persistedToS3,
      persistedToFile: localResult.persistedToFile,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save media library item." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing id query parameter." }, { status: 400 });
  }

  let persistedToS3 = false;
  let s3ItemsOut: AiMediaLibraryItem[] | null = null;
  const s3Existing = await readLibraryFromS3();
  if (s3Existing !== null) {
    const next = s3Existing.filter((item) => item.id !== id);
    persistedToS3 = await writeLibraryToS3(next);
    s3ItemsOut = await hydrateSignedUrls(next);
  }

  const localResult = removeMediaLibraryItem(id);

  return NextResponse.json({
    success: true,
    items: s3ItemsOut || localResult.items,
    persistedToS3,
    persistedToFile: localResult.persistedToFile,
  });
}
