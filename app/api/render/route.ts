import { NextResponse } from "next/server";
import { renderMediaOnLambda, type AwsRegion } from "@remotion/lambda/client";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    if (!hasAwsCredentials()) {
      return NextResponse.json(
        {
          error:
            "AWS credentials not configured. Please define REMOTION_AWS_ACCESS_KEY_ID and REMOTION_AWS_SECRET_ACCESS_KEY in your .env or Vercel environment.",
        },
        { status: 400 }
      );
    }

    const config = getAwsConfig();

    if (!config.functionName || !config.serveUrl) {
      return NextResponse.json(
        {
          error:
            "Remotion Lambda deployment missing. Please set REMOTION_FUNCTION_NAME and REMOTION_SERVE_URL in your .env. Deploy using: 'npx remotion lambda functions deploy' and 'npx remotion lambda sites create src/index.ts'.",
        },
        { status: 400 }
      );
    }

    let body: {
      compositionId?: unknown;
      durationMinutes?: unknown;
      inputProps?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const {
      compositionId = "VideoOverlay",
      durationMinutes = 1,
      inputProps = {},
    } = body;

    const ALLOWED_COMPOSITIONS = [
      "DynamicProject",
      "FacelessMotionVideo",
      "VideoOverlay",
      "VideoOverlay-2min",
      "VideoOverlay-3min",
      "VideoOverlay-4min",
      "VideoOverlay-5min",
      "TechnicalExplainer",
    ];

    if (typeof compositionId !== "string" || !ALLOWED_COMPOSITIONS.includes(compositionId)) {
      return NextResponse.json(
        {
          error: `Invalid compositionId '${String(compositionId)}'. Allowed: ${ALLOWED_COMPOSITIONS.join(", ")}`,
        },
        { status: 400 }
      );
    }

    const parsedDuration = Number(durationMinutes);
    if (!Number.isFinite(parsedDuration) || parsedDuration <= 0 || parsedDuration > 30) {
      return NextResponse.json(
        { error: "durationMinutes must be a positive number up to 30" },
        { status: 400 }
      );
    }

    if (typeof inputProps !== "object" || inputProps === null || Array.isArray(inputProps)) {
      return NextResponse.json(
        { error: "inputProps must be an object" },
        { status: 400 }
      );
    }

    const hasAiPlan = Boolean((inputProps as Record<string, unknown>).aiEditPlan);

    // Select the composition matching the duration tier (or VideoOverlay for AI plans)
    const resolvedComposition =
      !hasAiPlan &&
      compositionId === "VideoOverlay" &&
      Number.isInteger(parsedDuration) &&
      parsedDuration > 1 &&
      parsedDuration <= 5
        ? `VideoOverlay-${parsedDuration}min`
        : compositionId;

    // Safe default concurrency (5 workers + 1 orchestrator = 6 total concurrent Lambdas)
    // stays safely under the default AWS Lambda account limit of 10 concurrent executions.
    // To go faster later, request a quota increase in AWS Service Quotas and set REMOTION_CONCURRENCY.
    const rawFramesPerLambda = process.env.REMOTION_FRAMES_PER_LAMBDA
      ? parseInt(process.env.REMOTION_FRAMES_PER_LAMBDA, 10)
      : NaN;
    const explicitFramesPerLambda =
      Number.isFinite(rawFramesPerLambda) && rawFramesPerLambda >= 40
        ? Math.min(rawFramesPerLambda, 2000)
        : undefined;

    const rawConcurrency = process.env.REMOTION_CONCURRENCY
      ? parseInt(process.env.REMOTION_CONCURRENCY, 10)
      : NaN;
    const concurrency =
      Number.isFinite(rawConcurrency) && rawConcurrency >= 1
        ? Math.min(rawConcurrency, 100)
        : 5;

    const rawCacheBytes = process.env.REMOTION_OFFTHREAD_VIDEO_CACHE_BYTES
      ? parseInt(process.env.REMOTION_OFFTHREAD_VIDEO_CACHE_BYTES, 10)
      : 256 * 1024 * 1024;
    const offthreadVideoCacheSizeInBytes =
      Number.isFinite(rawCacheBytes) && rawCacheBytes > 0
        ? rawCacheBytes
        : 256 * 1024 * 1024;

    const rawThreads = process.env.REMOTION_OFFTHREAD_VIDEO_THREADS
      ? parseInt(process.env.REMOTION_OFFTHREAD_VIDEO_THREADS, 10)
      : 1;
    const offthreadVideoThreads =
      Number.isFinite(rawThreads) && rawThreads >= 1 ? rawThreads : 1;

    const { renderId, bucketName } = await renderMediaOnLambda({
      region: config.region as AwsRegion,
      functionName: config.functionName,
      serveUrl: config.serveUrl,
      composition: resolvedComposition,
      inputProps: inputProps as Record<string, unknown>,
      codec: "h264",
      x264Preset: "veryfast",
      jpegQuality: 80,
      privacy: "no-acl",
      ...(explicitFramesPerLambda && !Number.isFinite(rawConcurrency)
        ? { framesPerLambda: explicitFramesPerLambda }
        : { concurrency }),
      offthreadVideoCacheSizeInBytes,
      offthreadVideoThreads,
      maxRetries: 2,
      downloadBehavior: {
        type: "download",
        fileName: `${resolvedComposition}-${Date.now()}.mp4`,
      },
    });

    return NextResponse.json({
      renderId,
      bucketName,
      composition: resolvedComposition,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Lambda render failed to start: ${message}` },
      { status: 500 }
    );
  }
}
