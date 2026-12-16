import path from "node:path";
import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getRenderProgress, type AwsRegion } from "@remotion/lambda/client";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";

function extractS3KeyFromOutputUrl(outputUrl: string, bucketName: string): string | null {
  try {
    const parsed = new URL(outputUrl);
    const cleanPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
    if (!cleanPath) return null;
    if (cleanPath.startsWith(`${bucketName}/`)) {
      return cleanPath.slice(bucketName.length + 1);
    }
    return cleanPath;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    if (!hasAwsCredentials()) {
      return NextResponse.json(
        { error: "AWS credentials not configured." },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const renderId = searchParams.get("renderId");
    const bucketName = searchParams.get("bucketName");

    if (!renderId || typeof renderId !== "string" || !/^[a-zA-Z0-9_-]+$/.test(renderId)) {
      return NextResponse.json(
        { error: "Valid renderId query parameter is required." },
        { status: 400 }
      );
    }

    const config = getAwsConfig();

    // Verify bucket against server configuration
    const resolvedBucket = config.bucketName || bucketName;
    if (!resolvedBucket) {
      return NextResponse.json(
        { error: "bucketName is required." },
        { status: 400 }
      );
    }

    if (config.bucketName && bucketName && bucketName !== config.bucketName) {
      return NextResponse.json(
        { error: "Unauthorized bucketName parameter. Bucket must match server configuration." },
        { status: 403 }
      );
    }

    // Remotion Lambda bucket format check
    if (!/^remotionlambda-[a-z0-9-]+$/.test(resolvedBucket) && !/^[a-z0-9.-]+$/.test(resolvedBucket)) {
      return NextResponse.json(
        { error: "Invalid bucketName format." },
        { status: 400 }
      );
    }

    if (!config.functionName) {
      return NextResponse.json(
        { error: "REMOTION_FUNCTION_NAME is not configured." },
        { status: 400 }
      );
    }

    const progress = await getRenderProgress({
      renderId,
      bucketName: resolvedBucket,
      functionName: config.functionName,
      region: config.region as AwsRegion,
      skipLambdaInvocation: true,
    });

    const formattedErrors = progress.errors?.map((e) =>
      typeof e === "string" ? e : (e as { message?: string })?.message || JSON.stringify(e)
    );

    let publicOutputUrl = progress.outputFile;
    let downloadUrl = progress.outputFile;
    if (progress.done && progress.outputFile) {
      const objectKey =
        (typeof progress.outKey === "string" && progress.outKey.trim()
          ? progress.outKey.trim()
          : null) || extractS3KeyFromOutputUrl(progress.outputFile, resolvedBucket);

      if (objectKey) {
        publicOutputUrl = `https://${resolvedBucket}.s3.${config.region}.amazonaws.com/${objectKey}`;
        downloadUrl = publicOutputUrl;
        try {
          const s3 = new S3Client({
            region: config.region,
            credentials: {
              accessKeyId: config.accessKeyId,
              secretAccessKey: config.secretAccessKey,
            },
          });
          const rawBaseName = path.posix.basename(objectKey) || `render-${renderId}.mp4`;
          const safeFileName = rawBaseName.replace(/[^a-zA-Z0-9._-]/g, "_");
          const getCmd = new GetObjectCommand({
            Bucket: resolvedBucket,
            Key: objectKey,
            ResponseContentDisposition: `attachment; filename="${safeFileName}"`,
          });
          downloadUrl = await getSignedUrl(s3, getCmd, { expiresIn: 3600 });
        } catch {
          // Fallback to public URL if presigning fails
        }
      }
    }

    return NextResponse.json({
      done: progress.done,
      overallProgress: progress.overallProgress,
      outputFile: publicOutputUrl,
      downloadUrl,
      fatalErrorEncountered: progress.fatalErrorEncountered,
      errors: formattedErrors,
      chunks: progress.chunks,
      timeToFinish: progress.timeToFinish,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to fetch render progress: ${message}` },
      { status: 500 }
    );
  }
}
