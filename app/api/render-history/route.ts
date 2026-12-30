import { NextResponse } from "next/server";
import {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";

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

function getS3Client() {
  const aws = getAwsConfig();
  return {
    aws,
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
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    if (!hasAwsCredentials()) {
      return NextResponse.json(
        { error: "AWS S3 credentials are not configured." },
        { status: 400 }
      );
    }

    const { aws, s3 } = getS3Client();
    const bucket = aws.bucketName;
    if (!bucket) {
      return NextResponse.json(
        { error: "REMOTION_BUCKET_NAME is not configured." },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const singleJobId = (searchParams.get("jobId") || "").trim();
    const includeProps = searchParams.get("includeProps") === "true";

    // Single-job fetch for "Open & Edit" on any device
    if (singleJobId && includeProps) {
      if (!/^gh-[a-zA-Z0-9-]+$/.test(singleJobId)) {
        return NextResponse.json({ error: "Invalid jobId." }, { status: 400 });
      }
      const propsKey = `renders/jobs/${singleJobId}/props.json`;
      const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: propsKey }));
      const raw = await streamToString(obj.Body);
      const parsed = JSON.parse(raw) as {
        jobId?: string;
        compositionId?: string;
        videoS3Key?: string;
        inputProps?: Record<string, unknown>;
      };

      const inputProps = (parsed.inputProps || {}) as Record<string, unknown>;
      const videoS3Key = typeof parsed.videoS3Key === "string" ? parsed.videoS3Key : "";

      // Refresh presigned video & popup URLs so editing works seamlessly across devices
      if (videoS3Key && videoS3Key.startsWith("uploads/")) {
        inputProps.videoSrc = await getSignedUrl(
          s3,
          new GetObjectCommand({ Bucket: bucket, Key: videoS3Key }),
          { expiresIn: 21600 }
        );
      }

      const aiPlan = inputProps.aiEditPlan as { mediaPopups?: Array<{ s3Key?: string; src?: string }> } | undefined;
      if (aiPlan && Array.isArray(aiPlan.mediaPopups)) {
        await Promise.all(
          aiPlan.mediaPopups.map(async (popup) => {
            if (popup?.s3Key && popup.s3Key.startsWith("uploads/")) {
              popup.src = await getSignedUrl(
                s3,
                new GetObjectCommand({ Bucket: bucket, Key: popup.s3Key }),
                { expiresIn: 21600 }
              );
            }
          })
        );
      }

      return NextResponse.json({
        success: true,
        jobId: singleJobId,
        compositionId: parsed.compositionId || "VideoOverlay",
        videoS3Key,
        inputProps,
      });
    }

    // List all cloud render jobs from S3
    const listed = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: "renders/jobs/",
        MaxKeys: 500,
      })
    );

    const jobMap = new Map<
      string,
      { hasStatus: boolean; hasProps: boolean; lastModified: number }
    >();

    for (const obj of listed.Contents || []) {
      const key = obj.Key || "";
      const m = key.match(/^renders\/jobs\/(gh-[a-zA-Z0-9-]+)\/([^/]+)$/);
      if (!m) continue;
      const [, jobId, file] = m;
      const entry = jobMap.get(jobId) || { hasStatus: false, hasProps: false, lastModified: 0 };
      if (file === "status.json") entry.hasStatus = true;
      if (file === "props.json") entry.hasProps = true;
      const ts = obj.LastModified ? obj.LastModified.getTime() : 0;
      if (ts > entry.lastModified) entry.lastModified = ts;
      jobMap.set(jobId, entry);
    }

    const sortedJobs = Array.from(jobMap.entries())
      .sort((a, b) => b[1].lastModified - a[1].lastModified)
      .slice(0, 25);

    const items = await Promise.all(
      sortedJobs.map(async ([jobId, meta]) => {
        let status = "unknown";
        let outputFileName = `${jobId}.mp4`;
        let s3Key: string | undefined;
        let fileSizeMb: number | undefined;
        let actionsUrl: string | undefined;
        let updatedAt = meta.lastModified ? new Date(meta.lastModified).toISOString() : new Date().toISOString();
        let error: string | undefined;
        let compositionId = outputFileName.includes("Faceless") ? "FacelessMotionVideo" : "VideoOverlay";

        if (meta.hasStatus) {
          try {
            const stObj = await s3.send(
              new GetObjectCommand({ Bucket: bucket, Key: `renders/jobs/${jobId}/status.json` })
            );
            const parsed = JSON.parse(await streamToString(stObj.Body)) as {
              status?: string;
              outputFileName?: string;
              s3Key?: string;
              fileSizeMb?: number;
              actionsUrl?: string;
              updatedAt?: string;
              error?: string;
            };
            status = parsed.status || status;
            outputFileName = parsed.outputFileName || outputFileName;
            s3Key = parsed.s3Key;
            fileSizeMb = parsed.fileSizeMb;
            actionsUrl = parsed.actionsUrl;
            updatedAt = parsed.updatedAt || updatedAt;
            error = parsed.error;
            if (outputFileName.startsWith("FacelessMotionVideo")) {
              compositionId = "FacelessMotionVideo";
            } else if (outputFileName.startsWith("VideoOverlay")) {
              compositionId = "VideoOverlay";
            }
          } catch {
            // leave default fallback metadata
          }
        }

        let downloadUrl: string | undefined;
        let previewUrl: string | undefined;
        if (status === "done" && s3Key) {
          downloadUrl = await getSignedUrl(
            s3,
            new GetObjectCommand({
              Bucket: bucket,
              Key: s3Key,
              ResponseContentDisposition: `attachment; filename="${outputFileName.replace(/"/g, "")}"`,
              ResponseContentType: "video/mp4",
            }),
            { expiresIn: 86400 } // 24 hours
          );
          previewUrl = await getSignedUrl(
            s3,
            new GetObjectCommand({
              Bucket: bucket,
              Key: s3Key,
              ResponseContentDisposition: "inline",
              ResponseContentType: "video/mp4",
            }),
            { expiresIn: 86400 } // 24 hours
          );
        }

        return {
          jobId,
          compositionId,
          status,
          outputFileName,
          fileSizeMb,
          updatedAt,
          actionsUrl,
          error,
          hasProps: meta.hasProps,
          downloadUrl,
          previewUrl,
        };
      })
    );

    return NextResponse.json({ success: true, items });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to load render history.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const { searchParams } = new URL(request.url);
    const jobId = (searchParams.get("jobId") || "").trim();
    if (!jobId || !/^gh-[a-zA-Z0-9-]+$/.test(jobId)) {
      return NextResponse.json({ error: "Invalid jobId." }, { status: 400 });
    }

    const { aws, s3 } = getS3Client();
    const bucket = aws.bucketName;
    if (!bucket) {
      return NextResponse.json({ error: "REMOTION_BUCKET_NAME is not configured." }, { status: 400 });
    }

    const listed = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `renders/jobs/${jobId}/`,
      })
    );

    const toDelete = (listed.Contents || [])
      .map((o) => o.Key)
      .filter((k): k is string => Boolean(k))
      .map((Key) => ({ Key }));

    if (toDelete.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: toDelete },
        })
      );
    }

    return NextResponse.json({ success: true, deletedCount: toDelete.length });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to delete job.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
