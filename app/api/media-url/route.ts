import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";

export const maxDuration = 30;

/**
 * Generates fresh 6-hour presigned GET URLs for previously uploaded S3 media keys (uploads/*)
 * so saved projects immediately restore videos and pop-up images across reloads and deployments.
 */
export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    if (!hasAwsCredentials()) {
      return NextResponse.json(
        { error: "AWS credentials not configured." },
        { status: 400 }
      );
    }

    let body: { fileKeys?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const rawKeys = Array.isArray(body.fileKeys) ? body.fileKeys : [];
    const validKeys = Array.from(
      new Set(
        rawKeys
          .filter((k): k is string => typeof k === "string")
          .map((k) => k.trim())
          .filter((k) => k.startsWith("uploads/") && !k.includes("..") && k.length <= 512)
      )
    ).slice(0, 40);

    if (validKeys.length === 0) {
      return NextResponse.json({ urls: {} });
    }

    const config = getAwsConfig();
    const bucketName = config.bucketName || "remotion-assets";

    const s3 = new S3Client({
      region: config.region,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });

    const urls: Record<string, string> = {};
    await Promise.all(
      validKeys.map(async (key) => {
        const cmd = new GetObjectCommand({ Bucket: bucketName, Key: key });
        urls[key] = await getSignedUrl(s3, cmd, { expiresIn: 21600 }); // 6 hours
      })
    );

    return NextResponse.json({ urls });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Failed to sign media URLs.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
