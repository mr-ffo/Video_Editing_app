import fs from "node:fs";
import path from "node:path";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const action = process.argv[2]; // "prepare" | "complete" | "fail" | "status"

const region = process.env.REMOTION_AWS_REGION || process.env.AWS_REGION || "af-south-1";
const bucket = process.env.REMOTION_BUCKET_NAME || "";
const accessKeyId = process.env.REMOTION_AWS_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || "";
const secretAccessKey =
  process.env.REMOTION_AWS_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || "";

const jobId = process.env.JOB_ID || "";
const propsS3Key = process.env.PROPS_S3_KEY || "";
const outputFileName = process.env.OUTPUT_FILE_NAME || "syntax-ops-final.mp4";
const localOutputPath = process.env.LOCAL_OUTPUT_PATH || "";
const runUrl = process.env.GITHUB_RUN_URL || "";

if (!bucket || !accessKeyId || !secretAccessKey || !jobId) {
  console.error("Missing required env vars: REMOTION_BUCKET_NAME, AWS credentials, JOB_ID.");
  process.exit(1);
}

const s3 = new S3Client({
  region,
  credentials: { accessKeyId, secretAccessKey },
});

const statusKey = `renders/jobs/${jobId}/status.json`;

async function writeStatus(payload) {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: statusKey,
      ContentType: "application/json",
      Body: JSON.stringify({
        jobId,
        outputFileName,
        actionsUrl: runUrl || undefined,
        updatedAt: new Date().toISOString(),
        ...payload,
      }),
    })
  );
}

async function signReadUrl(key) {
  const cmd = new GetObjectCommand({ Bucket: bucket, Key: key });
  return getSignedUrl(s3, cmd, { expiresIn: 21600 }); // 6 hours
}

async function streamToString(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

async function prepare() {
  if (!propsS3Key) {
    throw new Error("Missing PROPS_S3_KEY.");
  }
  await writeStatus({ status: "rendering", progress: 10, message: "Downloading edit plan & refreshing media URLs..." });

  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: propsS3Key }));
  const rawJson = await streamToString(obj.Body);
  const parsed = JSON.parse(rawJson);

  const inputProps = parsed.inputProps || parsed;
  const videoS3Key = parsed.videoS3Key || "";

  if (videoS3Key && videoS3Key.startsWith("uploads/")) {
    inputProps.videoSrc = await signReadUrl(videoS3Key);
  }

  if (inputProps.aiEditPlan && Array.isArray(inputProps.aiEditPlan.mediaPopups)) {
    for (const popup of inputProps.aiEditPlan.mediaPopups) {
      if (popup && typeof popup.s3Key === "string" && popup.s3Key.startsWith("uploads/")) {
        popup.src = await signReadUrl(popup.s3Key);
      }
    }
  }

  fs.mkdirSync(path.resolve("tmp-render"), { recursive: true });
  fs.writeFileSync(path.resolve("tmp-render/props.resolved.json"), JSON.stringify(inputProps), "utf-8");
  await writeStatus({ status: "rendering", progress: 25, message: "Rendering 1080p MP4 on GitHub Actions runner..." });
  console.log("Prepared tmp-render/props.resolved.json successfully.");
}

async function complete() {
  const filePath = path.resolve(localOutputPath);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Rendered MP4 not found at ${filePath}`);
  }
  const s3Key = `renders/jobs/${jobId}/${outputFileName}`;
  const fileBuffer = fs.readFileSync(filePath);
  const fileSizeMb = Number((fileBuffer.length / (1024 * 1024)).toFixed(2));

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: s3Key,
      ContentType: "video/mp4",
      Body: fileBuffer,
    })
  );

  await writeStatus({
    status: "done",
    progress: 100,
    s3Key,
    fileSizeMb,
    message: `Render complete (${fileSizeMb} MB)! Ready to download.`,
    completedAt: new Date().toISOString(),
  });
  console.log(`Uploaded rendered MP4 to s3://${bucket}/${s3Key} (${fileSizeMb} MB)`);
}

async function fail() {
  const message = process.env.ERROR_MESSAGE || "GitHub Actions render failed. Check workflow logs.";
  await writeStatus({
    status: "error",
    progress: 0,
    error: message,
  });
}

(async () => {
  try {
    if (action === "prepare") await prepare();
    else if (action === "complete") await complete();
    else if (action === "fail") await fail();
    else throw new Error(`Unknown action: ${action}`);
  } catch (err) {
    console.error(err);
    if (action !== "fail") {
      try {
        await writeStatus({
          status: "error",
          progress: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      } catch {
        // ignore secondary status error
      }
    }
    process.exit(1);
  }
})();
