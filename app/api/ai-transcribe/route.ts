import { NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { getAwsConfig, hasAwsCredentials } from "../../../src/lib/awsConfig";
import { transcribeAudioWithGemini } from "../../../src/lib/geminiTranscriber";

const ALLOWED_AUDIO_MIME_TYPES = [
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/webm",
];

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const apiKey = process.env.GEMINI_API_KEY || "";
    if (!apiKey.trim()) {
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY is missing from server environment variables (.env).",
        },
        { status: 500 }
      );
    }

    let body: {
      audioBase64?: unknown;
      audioKey?: unknown;
      audioUrl?: unknown;
      mimeType?: unknown;
      videoDurationSeconds?: unknown;
      videoTopic?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const mimeType =
      typeof body.mimeType === "string" &&
      ALLOWED_AUDIO_MIME_TYPES.includes(body.mimeType.toLowerCase())
        ? body.mimeType.toLowerCase()
        : "audio/wav";

    const videoDurationSeconds =
      typeof body.videoDurationSeconds === "number" &&
      Number.isFinite(body.videoDurationSeconds) &&
      body.videoDurationSeconds >= 1
        ? body.videoDurationSeconds
        : 60;

    const videoTopic =
      typeof body.videoTopic === "string" ? body.videoTopic.trim() : undefined;

    let audioBase64 =
      typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";

    const rawAudioKey =
      typeof body.audioKey === "string" ? body.audioKey.trim() : "";
    const rawAudioUrl =
      typeof body.audioUrl === "string" ? body.audioUrl.trim() : "";

    if (!audioBase64 && (rawAudioKey || rawAudioUrl)) {
      const aws = getAwsConfig();
      if (!aws.bucketName || !aws.region || !hasAwsCredentials()) {
        return NextResponse.json(
          { error: "AWS S3 credentials/bucket are not configured for remote audio fetch." },
          { status: 500 }
        );
      }

      let resolvedKey = rawAudioKey;
      if (!resolvedKey && rawAudioUrl) {
        const expectedVirtualPrefix = `https://${aws.bucketName}.s3.${aws.region}.amazonaws.com/`;
        const expectedPathPrefix = `https://s3.${aws.region}.amazonaws.com/${aws.bucketName}/`;

        if (rawAudioUrl.startsWith(expectedVirtualPrefix)) {
          resolvedKey = decodeURIComponent(
            rawAudioUrl.slice(expectedVirtualPrefix.length).split("?")[0]
          );
        } else if (rawAudioUrl.startsWith(expectedPathPrefix)) {
          resolvedKey = decodeURIComponent(
            rawAudioUrl.slice(expectedPathPrefix.length).split("?")[0]
          );
        } else {
          return NextResponse.json(
            { error: "Forbidden audioUrl host. Must reside in studio S3 bucket." },
            { status: 403 }
          );
        }
      }

      if (!resolvedKey.startsWith("uploads/") || resolvedKey.includes("..")) {
        return NextResponse.json(
          { error: "Invalid audio key. Must reside under uploads/." },
          { status: 403 }
        );
      }

      const s3 = new S3Client({
        region: aws.region,
        credentials: {
          accessKeyId: aws.accessKeyId,
          secretAccessKey: aws.secretAccessKey,
        },
      });

      const s3Obj = await s3.send(
        new GetObjectCommand({
          Bucket: aws.bucketName,
          Key: resolvedKey,
        })
      );

      if (!s3Obj.Body) {
        return NextResponse.json(
          { error: "S3 audio object body was empty." },
          { status: 502 }
        );
      }

      const byteArray = await s3Obj.Body.transformToByteArray();
      if (byteArray.byteLength > 24 * 1024 * 1024) {
        return NextResponse.json(
          { error: "Audio payload exceeds maximum allowed size for transcription." },
          { status: 413 }
        );
      }

      audioBase64 = Buffer.from(byteArray).toString("base64");
    }

    if (!audioBase64) {
      return NextResponse.json(
        { error: "Either audioBase64, audioKey, or audioUrl must be provided." },
        { status: 400 }
      );
    }

    // Sanity limit (~32 MB base64 ≈ 24 MB binary ≈ ~25 min 8 kHz WAV)
    if (audioBase64.length > 32 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Audio payload exceeds maximum allowed size for transcription." },
        { status: 413 }
      );
    }

    const { segments, cuts, suggestedKeywords, inferredTopic, modelUsed } =
      await transcribeAudioWithGemini(
        {
          audioBase64,
          mimeType,
          videoDurationSeconds,
          videoTopic,
        },
        apiKey
      );

    return NextResponse.json({
      success: true,
      segments,
      cuts,
      suggestedKeywords,
      inferredTopic,
      modelUsed,
    });
  } catch (err: unknown) {
    console.error("AI transcribe route error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to transcribe video audio.",
      },
      { status: 500 }
    );
  }
}
