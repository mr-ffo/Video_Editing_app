import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import {
  normalizeLibraryKey,
  type AiMediaLibraryItem,
} from "../../../src/lib/aiMediaLibrary";

export const maxDuration = 60;

const S3_LIBRARY_KEY = "library/index.json";

export interface StockMediaResult {
  id: string;
  provider: "pexels" | "pixabay";
  kind: "image" | "video";
  title: string;
  thumbUrl: string;
  mediaUrl: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
}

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

export async function GET(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "technology").trim().slice(0, 80);
  const kind = searchParams.get("kind") === "video" ? "video" : "image";
  const orientation = searchParams.get("orientation") || "portrait";

  const pexelsKey = (process.env.PEXELS_API_KEY || "").trim();
  const pixabayKey = (process.env.PIXABAY_API_KEY || "").trim();

  if (!pexelsKey && !pixabayKey) {
    return NextResponse.json({
      success: true,
      needsApiKey: true,
      results: [],
      message:
        "Add PEXELS_API_KEY (free at pexels.com/api) or PIXABAY_API_KEY (free at pixabay.com/api/docs) in Vercel/.env to search HD stock videos & photos.",
    });
  }

  const results: StockMediaResult[] = [];

  // 1. Pexels API
  if (pexelsKey) {
    try {
      const pexelsOrient =
        orientation === "landscape"
          ? "landscape"
          : orientation === "square"
            ? "square"
            : "portrait";
      const url =
        kind === "video"
          ? `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&per_page=8&orientation=${pexelsOrient}`
          : `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&per_page=8&orientation=${pexelsOrient}`;
      const res = await fetch(url, {
        headers: { Authorization: pexelsKey },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        if (kind === "video" && Array.isArray(data.videos)) {
          for (const v of data.videos as Array<Record<string, unknown>>) {
            const files = Array.isArray(v.video_files)
              ? (v.video_files as Array<{ link?: string; width?: number; height?: number; file_type?: string }>)
              : [];
            const mp4 =
              files.find((f) => f.file_type === "video/mp4" && (f.width || 0) >= 720 && (f.width || 0) <= 1920) ||
              files.find((f) => f.file_type === "video/mp4") ||
              files[0];
            if (!mp4?.link) continue;
            results.push({
              id: `pexels-vid-${String(v.id)}`,
              provider: "pexels",
              kind: "video",
              title: q,
              thumbUrl: typeof v.image === "string" ? v.image : "",
              mediaUrl: mp4.link,
              width: mp4.width,
              height: mp4.height,
              durationSeconds: typeof v.duration === "number" ? v.duration : undefined,
            });
          }
        } else if (kind === "image" && Array.isArray(data.photos)) {
          for (const p of data.photos as Array<Record<string, unknown>>) {
            const srcObj = (p.src || {}) as { large?: string; medium?: string; original?: string };
            const mediaUrl = srcObj.large || srcObj.original || srcObj.medium || "";
            if (!mediaUrl) continue;
            results.push({
              id: `pexels-img-${String(p.id)}`,
              provider: "pexels",
              kind: "image",
              title: typeof p.alt === "string" && p.alt ? p.alt : q,
              thumbUrl: srcObj.medium || mediaUrl,
              mediaUrl,
              width: typeof p.width === "number" ? p.width : undefined,
              height: typeof p.height === "number" ? p.height : undefined,
            });
          }
        }
      }
    } catch {
      // continue to Pixabay fallback
    }
  }

  // 2. Pixabay API
  if (pixabayKey) {
    try {
      const url =
        kind === "video"
          ? `https://pixabay.com/api/videos/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(q)}&per_page=8`
          : `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(q)}&image_type=photo&per_page=8`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (res.ok) {
        const data = (await res.json()) as { hits?: Array<Record<string, unknown>> };
        for (const h of data.hits || []) {
          if (kind === "video") {
            const vids = (h.videos || {}) as {
              medium?: { url?: string; width?: number; height?: number; thumbnail?: string };
              small?: { url?: string; width?: number; height?: number; thumbnail?: string };
            };
            const pick = vids.medium?.url ? vids.medium : vids.small;
            if (!pick?.url) continue;
            results.push({
              id: `pixabay-vid-${String(h.id)}`,
              provider: "pixabay",
              kind: "video",
              title: typeof h.tags === "string" ? h.tags : q,
              thumbUrl: pick.thumbnail || "",
              mediaUrl: pick.url,
              width: pick.width,
              height: pick.height,
              durationSeconds: typeof h.duration === "number" ? h.duration : undefined,
            });
          } else {
            const mediaUrl =
              (typeof h.largeImageURL === "string" && h.largeImageURL) ||
              (typeof h.webformatURL === "string" && h.webformatURL) ||
              "";
            if (!mediaUrl) continue;
            results.push({
              id: `pixabay-img-${String(h.id)}`,
              provider: "pixabay",
              kind: "image",
              title: typeof h.tags === "string" ? h.tags : q,
              thumbUrl: (typeof h.webformatURL === "string" && h.webformatURL) || mediaUrl,
              mediaUrl,
            });
          }
        }
      }
    } catch {
      // return whatever Pexels found
    }
  }

  return NextResponse.json({
    success: true,
    needsApiKey: false,
    query: q,
    kind,
    results,
  });
}

/**
 * Downloads a chosen free stock video/image into Amazon S3 (library/assets/*)
 * and registers it in library/index.json for instant cross-device AI reuse.
 */
export async function POST(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json()) as {
      mediaUrl?: unknown;
      title?: unknown;
      kind?: unknown;
      provider?: unknown;
    };

    const mediaUrl = typeof body.mediaUrl === "string" ? body.mediaUrl.trim() : "";
    if (!mediaUrl || (!mediaUrl.startsWith("https://") && !mediaUrl.startsWith("http://"))) {
      return NextResponse.json({ error: "Invalid mediaUrl." }, { status: 400 });
    }

    const kind = body.kind === "video" ? "video" : "image";
    const title =
      typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 80) : "stock-asset";
    const provider =
      body.provider === "pixabay" ? "pixabay" : "pexels";

    const handle = getS3Handle();
    if (!handle) {
      return NextResponse.json(
        { error: "AWS S3 is not configured (REMOTION_BUCKET_NAME / credentials missing)." },
        { status: 400 }
      );
    }

    const downloadRes = await fetch(mediaUrl, { signal: AbortSignal.timeout(30000) });
    if (!downloadRes.ok) {
      return NextResponse.json(
        { error: `Failed to download stock asset (HTTP ${downloadRes.status}).` },
        { status: 502 }
      );
    }

    const contentType =
      downloadRes.headers.get("content-type") ||
      (kind === "video" ? "video/mp4" : "image/jpeg");
    const ext = kind === "video" ? "mp4" : contentType.includes("png") ? "png" : "jpg";
    const slug = normalizeLibraryKey(title).replace(/\s+/g, "-").slice(0, 40) || "asset";
    const id = `stock-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    const fileName = `${provider}-${slug}.${ext}`;
    const s3Key = `library/assets/${id}-${fileName}`;

    const bytes = Buffer.from(await downloadRes.arrayBuffer());

    await handle.s3.send(
      new PutObjectCommand({
        Bucket: handle.bucket,
        Key: s3Key,
        ContentType: contentType,
        ContentLength: bytes.length,
        Body: bytes,
      })
    );

    // Update S3 library/index.json
    let existingItems: AiMediaLibraryItem[] = [];
    try {
      const obj = await handle.s3.send(
        new GetObjectCommand({ Bucket: handle.bucket, Key: S3_LIBRARY_KEY })
      );
      const parsed = JSON.parse(await streamToString(obj.Body)) as { items?: AiMediaLibraryItem[] };
      if (Array.isArray(parsed.items)) existingItems = parsed.items;
    } catch {
      // first item in S3 library
    }

    const now = new Date().toISOString();
    const item: AiMediaLibraryItem = {
      id,
      keywordKey: normalizeLibraryKey(title),
      displayLabel: title,
      kind,
      mediaPreference: kind,
      promptText: `${provider} free stock ${kind}: ${title}`,
      fileName,
      src: "",
      s3Key,
      createdAt: now,
      updatedAt: now,
    };

    const nextItems = [item, ...existingItems].slice(0, 180);
    await handle.s3.send(
      new PutObjectCommand({
        Bucket: handle.bucket,
        Key: S3_LIBRARY_KEY,
        ContentType: "application/json",
        Body: JSON.stringify({ schemaVersion: 1, updatedAt: now, items: nextItems }, null, 2),
      })
    );

    const readUrl = await getSignedUrl(
      handle.s3,
      new GetObjectCommand({ Bucket: handle.bucket, Key: s3Key }),
      { expiresIn: 21600 }
    );

    return NextResponse.json({
      success: true,
      item: { ...item, src: readUrl },
      s3Key,
      readUrl,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save stock asset to S3." },
      { status: 500 }
    );
  }
}
