import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import bundledAssets from "../../../src/data/bundledAssets.json";
import {
  normalizeLibraryKey,
  type AiMediaLibraryItem,
} from "../../../src/lib/aiMediaLibrary";

export const maxDuration = 60;

const S3_LIBRARY_KEY = "library/index.json";

export type StockProvider =
  | "pexels"
  | "pixabay"
  | "openverse"
  | "wikimedia"
  | "nasa"
  | "pollinations"
  | "illos"
  | "undraw";

export interface StockMediaResult {
  id: string;
  provider: StockProvider;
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
  const rawQ = (searchParams.get("q") || "").trim().slice(0, 80);
  const q = rawQ || "technology";
  const rawKind = searchParams.get("kind");
  const kind = rawKind === "video" ? "video" : rawKind === "bundled" ? "bundled" : "image";
  const orientation = searchParams.get("orientation") || "portrait";

  // 0. Instant local bundled SVG library (87 animated Illos + 49 unDraw = 136 assets, 0 API keys)
  if (kind === "bundled") {
    const terms = rawQ.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (bundledAssets as Array<{
      id: string;
      title: string;
      summary: string;
      provider: string;
      theme: string;
      src: string;
    }>).filter((item) => {
      if (terms.length === 0) return true;
      const hay = `${item.title} ${item.summary} ${item.theme} ${item.provider}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
    const mapped: StockMediaResult[] = list.map((item) => ({
      id: item.id,
      provider: item.provider === "undraw" ? "undraw" : "illos",
      kind: "image",
      title: item.title,
      thumbUrl: item.src,
      mediaUrl: item.src,
    }));
    return NextResponse.json({
      success: true,
      needsApiKey: false,
      usedKeylessFallback: true,
      query: rawQ,
      kind: "bundled",
      results: mapped,
    });
  }

  const pexelsKey = (process.env.PEXELS_API_KEY || "").trim();
  const pixabayKey = (process.env.PIXABAY_API_KEY || "").trim();

  const results: StockMediaResult[] = [];
  const usedKeylessFallback = !pexelsKey && !pixabayKey;

  if (kind === "image" && rawQ) {
    const terms = rawQ.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (bundledAssets as Array<{
      id: string;
      title: string;
      summary: string;
      provider: string;
      theme: string;
      src: string;
    }>).filter((item) => {
      const hay = `${item.title} ${item.summary} ${item.theme}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
    for (const m of matches.slice(0, 4)) {
      results.push({
        id: m.id,
        provider: m.provider === "undraw" ? "undraw" : "illos",
        kind: "image",
        title: m.title,
        thumbUrl: m.src,
        mediaUrl: m.src,
      });
    }
  }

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

  // 3. Zero-API-key providers (always run when no API keys are configured or fewer than 4 results found)
  if (results.length < 4) {
    if (kind === "image") {
      // 3a. Openverse API (Creative Commons images, no API key required)
      try {
        const ovUrl = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=8&mature=false`;
        const ovRes = await fetch(ovUrl, {
          headers: { "User-Agent": "SyntaxOpsVideoEditor/1.0" },
          signal: AbortSignal.timeout(10000),
        });
        if (ovRes.ok) {
          const ovData = (await ovRes.json()) as {
            results?: Array<{
              id?: string;
              title?: string;
              url?: string;
              thumbnail?: string;
              width?: number;
              height?: number;
            }>;
          };
          for (const item of ovData.results || []) {
            if (!item.url) continue;
            results.push({
              id: `openverse-${item.id || results.length}`,
              provider: "openverse",
              kind: "image",
              title: (item.title || q).slice(0, 80),
              thumbUrl: item.thumbnail || item.url,
              mediaUrl: item.url,
              width: item.width,
              height: item.height,
            });
          }
        }
      } catch {
        // continue to Wikimedia Commons
      }

      // 3b. Wikimedia Commons (free public domain & CC images, no API key required)
      if (results.length < 8) {
        try {
          const wmUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(`${q} filetype:bitmap`)}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=640`;
          const wmRes = await fetch(wmUrl, {
            headers: { "User-Agent": "SyntaxOpsVideoEditor/1.0" },
            signal: AbortSignal.timeout(10000),
          });
          if (wmRes.ok) {
            const wmData = (await wmRes.json()) as {
              query?: {
                pages?: Record<
                  string,
                  {
                    pageid?: number;
                    title?: string;
                    imageinfo?: Array<{
                      url?: string;
                      thumburl?: string;
                      width?: number;
                      height?: number;
                      mime?: string;
                    }>;
                  }
                >;
              };
            };
            for (const page of Object.values(wmData.query?.pages || {})) {
              const info = page.imageinfo?.[0];
              if (!info?.url || (info.mime && !info.mime.startsWith("image/"))) continue;
              const cleanTitle = (page.title || q).replace(/^File:/i, "").replace(/\.[^.]+$/, "");
              results.push({
                id: `wm-img-${page.pageid || results.length}`,
                provider: "wikimedia",
                kind: "image",
                title: cleanTitle.slice(0, 80),
                thumbUrl: info.thumburl || info.url,
                mediaUrl: info.url,
                width: info.width,
                height: info.height,
              });
            }
          }
        } catch {
          // continue to Pollinations
        }
      }

      // 3c. Pollinations AI instant custom scene image (no API key required)
      const pw = orientation === "landscape" ? 1280 : orientation === "square" ? 1024 : 768;
      const ph = orientation === "portrait" ? 1024 : orientation === "square" ? 1024 : 720;
      const aiPrompt = encodeURIComponent(
        `${q}, dark moody cinematic lighting, sharp focus, ultra clean editorial photography, no text, no watermark`
      );
      results.push(
        {
          id: `pollinations-1-${q.slice(0, 12)}`,
          provider: "pollinations",
          kind: "image",
          title: `AI Scene: ${q} (Style A)`,
          thumbUrl: `https://image.pollinations.ai/prompt/${aiPrompt}?width=${pw}&height=${ph}&seed=101&nologo=true`,
          mediaUrl: `https://image.pollinations.ai/prompt/${aiPrompt}?width=${pw}&height=${ph}&seed=101&nologo=true`,
          width: pw,
          height: ph,
        },
        {
          id: `pollinations-2-${q.slice(0, 12)}`,
          provider: "pollinations",
          kind: "image",
          title: `AI Scene: ${q} (Style B)`,
          thumbUrl: `https://image.pollinations.ai/prompt/${aiPrompt}?width=${pw}&height=${ph}&seed=404&nologo=true`,
          mediaUrl: `https://image.pollinations.ai/prompt/${aiPrompt}?width=${pw}&height=${ph}&seed=404&nologo=true`,
          width: pw,
          height: ph,
        }
      );
    } else {
      // 3d. Wikimedia Commons Videos (free open video clips, no API key required)
      try {
        const wmVidUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=6&gsrsearch=${encodeURIComponent(`${q} filetype:video`)}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=640`;
        const wmVidRes = await fetch(wmVidUrl, {
          headers: { "User-Agent": "SyntaxOpsVideoEditor/1.0" },
          signal: AbortSignal.timeout(10000),
        });
        if (wmVidRes.ok) {
          const wmData = (await wmVidRes.json()) as {
            query?: {
              pages?: Record<
                string,
                {
                  pageid?: number;
                  title?: string;
                  imageinfo?: Array<{
                    url?: string;
                    thumburl?: string;
                    width?: number;
                    height?: number;
                    mime?: string;
                  }>;
                }
              >;
            };
          };
          for (const page of Object.values(wmData.query?.pages || {})) {
            const info = page.imageinfo?.[0];
            if (!info?.url) continue;
            const cleanTitle = (page.title || q).replace(/^File:/i, "").replace(/\.[^.]+$/, "");
            results.push({
              id: `wm-vid-${page.pageid || results.length}`,
              provider: "wikimedia",
              kind: "video",
              title: cleanTitle.slice(0, 80),
              thumbUrl: info.thumburl || "",
              mediaUrl: info.url,
              width: info.width,
              height: info.height,
            });
          }
        }
      } catch {
        // continue to NASA
      }

      // 3e. NASA Image & Video Library (public domain B-roll, no API key required)
      try {
        const nasaUrl = `https://images-api.nasa.gov/search?q=${encodeURIComponent(q)}&media_type=video&page_size=6`;
        const nasaRes = await fetch(nasaUrl, { signal: AbortSignal.timeout(10000) });
        if (nasaRes.ok) {
          const nasaData = (await nasaRes.json()) as {
            collection?: {
              items?: Array<{
                href?: string;
                data?: Array<{ nasa_id?: string; title?: string }>;
                links?: Array<{ href?: string; rel?: string }>;
              }>;
            };
          };
          for (const item of (nasaData.collection?.items || []).slice(0, 4)) {
            const meta = item.data?.[0];
            if (!meta?.nasa_id || !item.href) continue;
            const thumb = item.links?.find((l) => l.rel === "preview")?.href || "";
            try {
              const assetRes = await fetch(item.href, { signal: AbortSignal.timeout(6000) });
              if (!assetRes.ok) continue;
              const assetList = (await assetRes.json()) as string[];
              const mp4 =
                assetList.find((u) => /~medium\.mp4$/i.test(u)) ||
                assetList.find((u) => /~mobile\.mp4$/i.test(u)) ||
                assetList.find((u) => /\.mp4$/i.test(u));
              if (!mp4) continue;
              results.push({
                id: `nasa-vid-${meta.nasa_id}`,
                provider: "nasa",
                kind: "video",
                title: (meta.title || q).slice(0, 80),
                thumbUrl: thumb,
                mediaUrl: mp4.replace(/^http:\/\//i, "https://"),
              });
            } catch {
              // skip item if asset manifest fails
            }
          }
        }
      } catch {
        // return what we have
      }
    }
  }

  return NextResponse.json({
    success: true,
    needsApiKey: false,
    usedKeylessFallback,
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
    const allowedProviders: StockProvider[] = [
      "pexels",
      "pixabay",
      "openverse",
      "wikimedia",
      "nasa",
      "pollinations",
    ];
    const provider: StockProvider = allowedProviders.includes(body.provider as StockProvider)
      ? (body.provider as StockProvider)
      : "openverse";

    const handle = getS3Handle();
    if (!handle) {
      return NextResponse.json(
        { error: "AWS S3 is not configured (REMOTION_BUCKET_NAME / credentials missing)." },
        { status: 400 }
      );
    }

    const downloadRes = await fetch(mediaUrl, {
      headers: { "User-Agent": "SyntaxOpsVideoEditor/1.0" },
      signal: AbortSignal.timeout(30000),
    });
    if (!downloadRes.ok) {
      return NextResponse.json(
        { error: `Failed to download stock asset (HTTP ${downloadRes.status}).` },
        { status: 502 }
      );
    }

    const contentType =
      downloadRes.headers.get("content-type") ||
      (kind === "video" ? "video/mp4" : "image/jpeg");
    const ext =
      kind === "video"
        ? contentType.includes("webm") || mediaUrl.toLowerCase().includes(".webm")
          ? "webm"
          : contentType.includes("ogg") || mediaUrl.toLowerCase().includes(".ogv")
            ? "ogv"
            : "mp4"
        : contentType.includes("png")
          ? "png"
          : contentType.includes("webp")
            ? "webp"
            : "jpg";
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
