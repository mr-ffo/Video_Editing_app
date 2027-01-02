import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

const action = process.argv[2]; // "prepare" | "complete" | "fail"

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

async function streamToString(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function sanitizeAssetName(key, fallback) {
  const base = path.basename(key || fallback).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base || fallback;
}

async function downloadS3ToLocalFile(s3Key, localAbsPath) {
  fs.mkdirSync(path.dirname(localAbsPath), { recursive: true });
  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: s3Key }));
  await pipeline(obj.Body, fs.createWriteStream(localAbsPath));
  const stats = fs.statSync(localAbsPath);
  const mb = (stats.size / (1024 * 1024)).toFixed(2);
  console.log(`Downloaded s3://${bucket}/${s3Key} -> ${localAbsPath} (${mb} MB)`);
}

async function prepare() {
  if (!propsS3Key) {
    throw new Error("Missing PROPS_S3_KEY.");
  }
  await writeStatus({
    status: "rendering",
    progress: 10,
    message: "Downloading video & edit assets from S3 to runner disk...",
  });

  const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: propsS3Key }));
  const rawJson = await streamToString(obj.Body);
  const parsed = JSON.parse(rawJson);

  const inputProps = parsed.inputProps || parsed;
  const videoS3Key = parsed.videoS3Key || "";
  const assetsDir = path.resolve("public/gh-assets");
  fs.mkdirSync(assetsDir, { recursive: true });

  // Download main video locally once so Remotion reads from disk (0ms latency, no proxy timeout)
  if (videoS3Key && videoS3Key.startsWith("uploads/")) {
    const fileName = sanitizeAssetName(videoS3Key, "main-video.mp4");
    const localPath = path.join(assetsDir, fileName);
    await downloadS3ToLocalFile(videoS3Key, localPath);
    inputProps.videoSrc = `gh-assets/${fileName}`;
  } else if (
    typeof inputProps.videoSrc === "string" &&
    inputProps.videoSrc.includes(".amazonaws.com/uploads/")
  ) {
    // Fallback: extract key from presigned S3 URL if videoS3Key wasn't passed
    const match = inputProps.videoSrc.match(/\.amazonaws\.com\/([^?]+)/);
    if (match && match[1]) {
      const extractedKey = decodeURIComponent(match[1]);
      if (extractedKey.startsWith("uploads/")) {
        const fileName = sanitizeAssetName(extractedKey, "main-video.mp4");
        const localPath = path.join(assetsDir, fileName);
        await downloadS3ToLocalFile(extractedKey, localPath);
        inputProps.videoSrc = `gh-assets/${fileName}`;
      }
    }
  }

  // Download all popup media assets locally once & sanitize any inline SVG data URIs
  if (inputProps.aiEditPlan && Array.isArray(inputProps.aiEditPlan.mediaPopups)) {
    const downloadedKeys = new Map();
    for (let i = 0; i < inputProps.aiEditPlan.mediaPopups.length; i++) {
      const popup = inputProps.aiEditPlan.mediaPopups[i];
      if (!popup || popup.enabled === false) continue;

      if (typeof popup.s3Key === "string" && popup.s3Key.startsWith("uploads/")) {
        if (downloadedKeys.has(popup.s3Key)) {
          popup.src = downloadedKeys.get(popup.s3Key);
          continue;
        }
        const fileName = `popup-${i}-${sanitizeAssetName(popup.s3Key, `asset-${i}`)}`;
        const localPath = path.join(assetsDir, fileName);
        await downloadS3ToLocalFile(popup.s3Key, localPath);
        const localRel = `gh-assets/${fileName}`;
        downloadedKeys.set(popup.s3Key, localRel);
        popup.src = localRel;
        continue;
      }

      // Sanitize inline AI-generated SVG data URIs so Chromium never fails with EncodingError
      if (typeof popup.src === "string" && popup.src.startsWith("data:image/svg+xml")) {
        try {
          let svgText = "";
          if (popup.src.includes(";base64,")) {
            const b64 = popup.src.split(";base64,")[1] || "";
            svgText = Buffer.from(b64, "base64").toString("utf-8");
          } else if (popup.src.includes(",")) {
            svgText = decodeURIComponent(popup.src.split(",").slice(1).join(","));
          }

          // Clean common AI XML mistakes: bare '&', missing xmlns, stray control chars
          svgText = svgText
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
            .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
            .trim();

          if (!svgText.toLowerCase().includes("<svg") || !svgText.toLowerCase().includes("</svg>")) {
            console.warn(`Disabling malformed SVG popup[${i}] (${popup.fileName || popup.id}): missing <svg> root.`);
            popup.enabled = false;
            continue;
          }

          if (!/\bxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(svgText)) {
            svgText = svgText.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
          }

          // Verify balanced tags heuristically: reject obvious raw HTML/markdown leak
          if (svgText.includes("```")) {
            console.warn(`Disabling malformed SVG popup[${i}] (${popup.fileName || popup.id}): contains markdown fence.`);
            popup.enabled = false;
            continue;
          }

          const fileName = `popup-svg-${i}.svg`;
          const localPath = path.join(assetsDir, fileName);
          fs.writeFileSync(localPath, svgText, "utf-8");

          // Strict XML validation via built-in python3 ElementTree (catches unclosed tags, duplicate attrs, bad entities)
          try {
            const { execFileSync } = await import("node:child_process");
            execFileSync("python3", ["-c", "import xml.etree.ElementTree as ET, sys; ET.parse(sys.argv[1])", localPath], {
              stdio: "pipe",
            });
          } catch (xmlErr) {
            const detail =
              xmlErr && typeof xmlErr === "object" && "stderr" in xmlErr
                ? String(xmlErr.stderr || "").trim()
                : String(xmlErr);
            console.warn(`Disabling invalid XML SVG popup[${i}] (${popup.fileName || popup.id}): ${detail}`);
            fs.rmSync(localPath, { force: true });
            popup.enabled = false;
            continue;
          }

          popup.src = `gh-assets/${fileName}`;
          console.log(`Validated inline SVG popup[${i}] -> ${localPath} (${svgText.length} chars)`);
        } catch (svgErr) {
          console.warn(`Disabling unreadable SVG popup[${i}]:`, svgErr instanceof Error ? svgErr.message : String(svgErr));
          popup.enabled = false;
        }
      }
    }
  }

  // Prepare FacelessMotionVideo assets: cache scene images locally & generate free neural voiceover (edge-tts)
  if (inputProps.plan && Array.isArray(inputProps.plan.scenes)) {
    const { execFileSync } = await import("node:child_process");
    const plan = inputProps.plan;
    const voiceName = typeof plan.voiceName === "string" && plan.voiceName.trim()
      ? plan.voiceName.trim()
      : "en-US-AndrewNeural";
    const wantVoiceover = plan.enableVoiceover !== false;

    for (let i = 0; i < plan.scenes.length; i++) {
      const scene = plan.scenes[i];
      if (!scene) continue;

      // 1. Download remote scene image locally (avoids frame render latency/timeouts)
      if (typeof scene.imageSrc === "string" && scene.imageSrc.startsWith("http")) {
        try {
          const imgRes = await fetch(scene.imageSrc, { signal: AbortSignal.timeout(25000) });
          if (imgRes.ok) {
            const arr = await imgRes.arrayBuffer();
            if (arr.byteLength > 2000) {
              const imgFile = `scene-img-${i}.jpg`;
              fs.writeFileSync(path.join(assetsDir, imgFile), Buffer.from(arr));
              scene.imageSrc = `gh-assets/${imgFile}`;
              console.log(`Cached scene image[${i}] (${(arr.byteLength / 1024).toFixed(1)} KB)`);
            }
          } else {
            scene.imageSrc = undefined;
          }
        } catch (imgErr) {
          console.warn(`Skipping scene image[${i}]:`, imgErr instanceof Error ? imgErr.message : String(imgErr));
          scene.imageSrc = undefined;
        }
      }

    }

    // 2. Generate ONE unbroken continuous neural voiceover MP3 (zero breaks or tone resets between scenes!)
    if (wantVoiceover) {
      const narrationParts = plan.scenes.map((s) => {
        const raw = typeof s?.narration === "string" ? s.narration.trim() : "";
        if (!raw) return "";
        return /[.!?]$/.test(raw) ? raw : `${raw}.`;
      });
      const fullScript = narrationParts.filter(Boolean).join(" ");
      if (fullScript.length > 0) {
        const fullVoFile = "full-voiceover.mp3";
        const fullVoPath = path.join(assetsDir, fullVoFile);
        try {
          execFileSync(
            "python3",
            ["-m", "edge_tts", "--voice", voiceName, "--text", fullScript, "--write-media", fullVoPath],
            { stdio: "pipe", timeout: 90000 }
          );
          if (fs.existsSync(fullVoPath) && fs.statSync(fullVoPath).size > 1000) {
            plan.fullVoiceoverSrc = `gh-assets/${fullVoFile}`;
            // Measure real audio duration and align scene cuts proportionally by speaking length
            try {
              const durOut = execFileSync(
                "ffprobe",
                ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", fullVoPath],
                { encoding: "utf-8", stdio: "pipe" }
              ).trim();
              const totalAudioSec = parseFloat(durOut);
              if (Number.isFinite(totalAudioSec) && totalAudioSec > 1) {
                // Apply crisp 30ms fade-in/fade-out (video-use audio boundary mastering)
                const fadedVoPath = path.join(assetsDir, "full-voiceover-faded.mp3");
                const fadeOutStart = Math.max(0.05, totalAudioSec - 0.04).toFixed(3);
                try {
                  execFileSync(
                    "ffmpeg",
                    [
                      "-y", "-v", "error",
                      "-i", fullVoPath,
                      "-af", `afade=t=in:st=0:d=0.03,afade=t=out:st=${fadeOutStart}:d=0.03`,
                      "-c:a", "libmp3lame", "-q:a", "2",
                      fadedVoPath,
                    ],
                    { stdio: "pipe", timeout: 30000 }
                  );
                  if (fs.existsSync(fadedVoPath) && fs.statSync(fadedVoPath).size > 1000) {
                    fs.renameSync(fadedVoPath, fullVoPath);
                  }
                } catch {
                  // keep original mp3 if ffmpeg fade fails
                }

                const weights = narrationParts.map((txt, idx) =>
                  Math.max(8, txt.length || Math.round((Number(plan.scenes[idx]?.durationSeconds) || 3) * 14))
                );
                const weightSum = weights.reduce((a, b) => a + b, 0);
                const targetTotal = totalAudioSec + 0.35;
                for (let i = 0; i < plan.scenes.length; i++) {
                  const share = (weights[i] / Math.max(1, weightSum)) * targetTotal;
                  plan.scenes[i].durationSeconds = Number(Math.max(1.8, share).toFixed(2));
                }
                console.log(
                  `Generated continuous voiceover (${voiceName}) -> ${totalAudioSec.toFixed(1)}s across ${plan.scenes.length} scenes (30ms afade)`
                );
              }
            } catch {
              console.log(`Generated continuous voiceover (${voiceName}) (ffprobe unavailable, keeping planned durations)`);
            }
          }
        } catch (fullErr) {
          console.warn(
            "Continuous voiceover failed, falling back to per-scene:",
            fullErr instanceof Error ? fullErr.message : String(fullErr)
          );
          for (let i = 0; i < plan.scenes.length; i++) {
            const scene = plan.scenes[i];
            if (!scene || typeof scene.narration !== "string" || !scene.narration.trim()) continue;
            const voFile = `scene-vo-${i}.mp3`;
            const voPath = path.join(assetsDir, voFile);
            try {
              execFileSync(
                "python3",
                ["-m", "edge_tts", "--voice", voiceName, "--text", scene.narration.trim(), "--write-media", voPath],
                { stdio: "pipe", timeout: 30000 }
              );
              if (fs.existsSync(voPath) && fs.statSync(voPath).size > 500) {
                scene.voiceoverSrc = `gh-assets/${voFile}`;
              }
            } catch {
              // skip scene voiceover on error
            }
          }
        }
      }
    }

    plan.totalDurationSeconds = Number(
      plan.scenes.reduce((acc, s) => acc + Math.max(1.5, Number(s.durationSeconds) || 3.5), 0).toFixed(1)
    );
  }

  // Optional Smart AI Background Removal / Replacement (MediaPipe Selfie Segmentation)
  const bgCfg = inputProps.aiEditPlan?.backgroundRemoval;
  if (
    bgCfg &&
    bgCfg.enabled &&
    typeof inputProps.videoSrc === "string" &&
    inputProps.videoSrc.startsWith("gh-assets/")
  ) {
    const mode = String(bgCfg.mode || "blur");
    const srcAbs = path.resolve("public", inputProps.videoSrc);
    const outRel = `gh-assets/bg-replaced-${Date.now()}.mp4`;
    const outAbs = path.resolve("public", outRel);
    const rawOutAbs = path.resolve("tmp-render-bg-raw.mp4");
    const { execFileSync } = await import("node:child_process");

    if (fs.existsSync(srcAbs)) {
      console.log(`Running Smart Background (${mode}) via MediaPipe Selfie Segmentation...`);
      try {
        // Install lightweight CPU packages only when the user actually enables Smart Background
        execFileSync(
          "python3",
          ["-m", "pip", "install", "-q", "mediapipe", "opencv-python-headless", "numpy"],
          { stdio: "pipe", timeout: 180000 }
        );
        const pyScript = `
import sys, cv2, numpy as np, mediapipe as mp
src, dst, mode = sys.argv[1], sys.argv[2], sys.argv[3]
cap = cv2.VideoCapture(src)
fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
fourcc = cv2.VideoWriter_fourcc(*"mp4v")
out = cv2.VideoWriter(dst, fourcc, fps, (w, h))
seg = mp.solutions.selfie_segmentation.SelfieSegmentation(model_selection=1)

# Pre-build static studio background if needed
bg_static = None
if mode == "dark-studio":
    bg_static = np.full((h, w, 3), (20, 18, 16), dtype=np.uint8)
    cv2.circle(bg_static, (w // 2, int(h * 0.38)), int(min(w, h) * 0.55), (48, 36, 28), -1)
    bg_static = cv2.GaussianBlur(bg_static, (0, 0), sigmaX=max(25, w // 12))
elif mode == "editorial-grid":
    bg_static = np.full((h, w, 3), (245, 249, 250), dtype=np.uint8)
    for x in range(0, w, 42):
        cv2.line(bg_static, (x, 0), (x, h), (225, 229, 232), 1)
    for y in range(0, h, 42):
        cv2.line(bg_static, (0, y), (w, y), (225, 229, 232), 1)
elif mode == "green-screen":
    bg_static = np.full((h, w, 3), (64, 177, 0), dtype=np.uint8)

while True:
    ok, frame = cap.read()
    if not ok:
        break
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    mask = seg.process(rgb).segmentation_mask
    mask = cv2.GaussianBlur(mask, (9, 9), 0)
    alpha = np.clip((mask - 0.35) / 0.35, 0.0, 1.0)[..., None]
    if bg_static is not None:
        bg = bg_static
    else:
        bg = cv2.GaussianBlur(frame, (0, 0), sigmaX=24)
    comp = (frame * alpha + bg * (1.0 - alpha)).astype(np.uint8)
    out.write(comp)

cap.release()
out.release()
`;
        execFileSync("python3", ["-c", pyScript, srcAbs, rawOutAbs, mode], {
          stdio: "pipe",
          timeout: 600000,
        });
        // Re-mux with original audio track & H.264 yuv420p for crisp Remotion decoding
        execFileSync(
          "ffmpeg",
          [
            "-y",
            "-v",
            "error",
            "-i",
            rawOutAbs,
            "-i",
            srcAbs,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0?",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-shortest",
            outAbs,
          ],
          { stdio: "pipe", timeout: 300000 }
        );
        fs.rmSync(rawOutAbs, { force: true });
        if (fs.existsSync(outAbs) && fs.statSync(outAbs).size > 5000) {
          inputProps.videoSrc = outRel;
          console.log(`Smart Background (${mode}) applied -> ${outRel}`);
        }
      } catch (bgErr) {
        console.warn(
          "Smart Background skipped (falling back to original video):",
          bgErr instanceof Error ? bgErr.message : String(bgErr)
        );
        fs.rmSync(rawOutAbs, { force: true });
      }
    }
  }

  fs.mkdirSync(path.resolve("tmp-render"), { recursive: true });
  fs.writeFileSync(
    path.resolve("tmp-render/props.resolved.json"),
    JSON.stringify(inputProps),
    "utf-8"
  );
  await writeStatus({
    status: "rendering",
    progress: 25,
    message: "Rendering 1080p MP4 from local runner disk...",
  });
  console.log("Prepared tmp-render/props.resolved.json with local assets.");
}

async function complete() {
  const filePath = path.resolve(localOutputPath);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Rendered MP4 not found at ${filePath}`);
  }
  const s3Key = `renders/jobs/${jobId}/${outputFileName}`;
  const stats = fs.statSync(filePath);
  const fileSizeMb = Number((stats.size / (1024 * 1024)).toFixed(2));

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: s3Key,
      ContentType: "video/mp4",
      ContentLength: stats.size,
      Body: fs.createReadStream(filePath),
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
