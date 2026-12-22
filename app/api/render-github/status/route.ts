import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getAwsConfig, hasAwsCredentials } from "../../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../../src/lib/serverAuth";

export const maxDuration = 30;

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

export async function GET(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const { searchParams } = new URL(request.url);
    const jobId = (searchParams.get("jobId") || "").trim();

    if (!jobId || !/^gh-[a-zA-Z0-9-]+$/.test(jobId)) {
      return NextResponse.json({ error: "Invalid jobId." }, { status: 400 });
    }

    if (!hasAwsCredentials()) {
      return NextResponse.json({ error: "AWS credentials not configured." }, { status: 400 });
    }

    const aws = getAwsConfig();
    if (!aws.bucketName) {
      return NextResponse.json({ error: "REMOTION_BUCKET_NAME not configured." }, { status: 400 });
    }

    const s3 = new S3Client({
      region: aws.region,
      credentials: {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
      },
    });

    const statusKey = `renders/jobs/${jobId}/status.json`;
    let rawJson = "";
    try {
      const obj = await s3.send(new GetObjectCommand({ Bucket: aws.bucketName, Key: statusKey }));
      rawJson = await streamToString(obj.Body);
    } catch {
      return NextResponse.json({
        jobId,
        status: "queued",
        progress: 5,
        message: "Waiting for GitHub Actions runner to start...",
      });
    }

    const statusData = JSON.parse(rawJson) as {
      status?: string;
      progress?: number;
      message?: string;
      error?: string;
      s3Key?: string;
      outputFileName?: string;
      actionsUrl?: string;
      fileSizeMb?: number;
    };

    let downloadUrl: string | undefined;
    let outputUrl: string | undefined;
    if (statusData.status === "done" && statusData.s3Key) {
      const fileName = statusData.outputFileName || "syntax-ops-final.mp4";
      downloadUrl = await getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: aws.bucketName,
          Key: statusData.s3Key,
          ResponseContentDisposition: `attachment; filename="${fileName.replace(/"/g, "")}"`,
          ResponseContentType: "video/mp4",
        }),
        { expiresIn: 86400 } // 24 hours
      );
      outputUrl = await getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: aws.bucketName,
          Key: statusData.s3Key,
          ResponseContentType: "video/mp4",
        }),
        { expiresIn: 86400 }
      );
    }

    return NextResponse.json({
      jobId,
      status: statusData.status || "queued",
      progress: statusData.progress ?? 10,
      message: statusData.message || "",
      error: statusData.error,
      actionsUrl: statusData.actionsUrl,
      fileSizeMb: statusData.fileSizeMb,
      downloadUrl,
      outputUrl,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to check GitHub render status: ${message}` },
      { status: 500 }
    );
  }
}
