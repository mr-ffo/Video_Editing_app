import { NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { requireApiAuth } from "../../../src/lib/serverAuth";

export const maxDuration = 60;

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

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const githubToken = (process.env.GITHUB_TOKEN || "").trim();
    const githubRepo = (process.env.GITHUB_REPO || "mr-ffo/Video_Editing_app").trim();
    const githubRef = (process.env.GITHUB_REF || "main").trim();
    const workflowFile = (process.env.GITHUB_WORKFLOW_FILE || "render-video.yml").trim();

    if (!githubToken) {
      return NextResponse.json(
        {
          error:
            "GITHUB_TOKEN is missing from your environment variables (.env or Vercel). Add a GitHub Personal Access Token with 'repo' / 'actions:write' scope.",
        },
        { status: 400 }
      );
    }

    if (!hasAwsCredentials()) {
      return NextResponse.json(
        {
          error:
            "AWS S3 credentials are missing. Ensure REMOTION_AWS_ACCESS_KEY_ID, REMOTION_AWS_SECRET_ACCESS_KEY, and REMOTION_BUCKET_NAME are configured.",
        },
        { status: 400 }
      );
    }

    const aws = getAwsConfig();
    if (!aws.bucketName) {
      return NextResponse.json(
        { error: "REMOTION_BUCKET_NAME is required for GitHub Actions cloud rendering." },
        { status: 400 }
      );
    }

    let body: {
      compositionId?: unknown;
      durationMinutes?: unknown;
      inputProps?: unknown;
      videoS3Key?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const compositionId =
      typeof body.compositionId === "string" && ALLOWED_COMPOSITIONS.includes(body.compositionId)
        ? body.compositionId
        : "VideoOverlay";

    const inputProps =
      body.inputProps && typeof body.inputProps === "object" && !Array.isArray(body.inputProps)
        ? (body.inputProps as Record<string, unknown>)
        : {};

    const hasAiPlan = Boolean(inputProps.aiEditPlan);
    const parsedDuration = Number(body.durationMinutes || 1);
    const resolvedComposition =
      !hasAiPlan &&
      compositionId === "VideoOverlay" &&
      Number.isInteger(parsedDuration) &&
      parsedDuration > 1 &&
      parsedDuration <= 5
        ? `VideoOverlay-${parsedDuration}min`
        : compositionId;

    const jobId = `gh-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
    const propsS3Key = `renders/jobs/${jobId}/props.json`;
    const statusS3Key = `renders/jobs/${jobId}/status.json`;
    const outputFileName = `${resolvedComposition}-${jobId}.mp4`;
    const actionsUrl = `https://github.com/${githubRepo}/actions/workflows/${workflowFile}`;

    const s3 = new S3Client({
      region: aws.region,
      credentials: {
        accessKeyId: aws.accessKeyId,
        secretAccessKey: aws.secretAccessKey,
      },
    });

    await s3.send(
      new PutObjectCommand({
        Bucket: aws.bucketName,
        Key: propsS3Key,
        ContentType: "application/json",
        Body: JSON.stringify({
          jobId,
          compositionId: resolvedComposition,
          videoS3Key: typeof body.videoS3Key === "string" ? body.videoS3Key : "",
          inputProps,
        }),
      })
    );

    await s3.send(
      new PutObjectCommand({
        Bucket: aws.bucketName,
        Key: statusS3Key,
        ContentType: "application/json",
        Body: JSON.stringify({
          jobId,
          status: "queued",
          progress: 5,
          outputFileName,
          actionsUrl,
          message: "Queued on GitHub Actions...",
          updatedAt: new Date().toISOString(),
        }),
      })
    );

    const dispatchRes = await fetch(
      `https://api.github.com/repos/${githubRepo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${githubToken}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: JSON.stringify({
          ref: githubRef,
          inputs: {
            job_id: jobId,
            props_s3_key: propsS3Key,
            composition_id: resolvedComposition,
            output_file_name: outputFileName,
          },
        }),
      }
    );

    if (!dispatchRes.ok) {
      const errText = await dispatchRes.text();
      return NextResponse.json(
        {
          error: `GitHub Actions dispatch failed (${dispatchRes.status}): ${errText.slice(0, 240)}`,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      jobId,
      status: "queued",
      outputFileName,
      actionsUrl,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to start GitHub Actions render: ${message}` },
      { status: 500 }
    );
  }
}
