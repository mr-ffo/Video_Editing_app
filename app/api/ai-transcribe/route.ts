import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { getAwsConfig } from "../../../src/lib/awsConfig";
import { fetchBufferIPv4 } from "../../../src/lib/geminiHttp";
import { transcribeAudioWithGemini } from "../../../src/lib/geminiTranscriber";

const ALLOWED_AUDIO_MIME_TYPES = [
  "audio/wav",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/webm",
];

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

    if (!audioBase64 && typeof body.audioUrl === "string" && body.audioUrl.trim()) {
      const audioUrl = body.audioUrl.trim();
      const aws = getAwsConfig();
      if (!aws.bucketName || !aws.region) {
        return NextResponse.json(
          { error: "AWS S3 bucket is not configured for remote audio fetch." },
          { status: 500 }
        );
      }

      const expectedPrefix = `https://${aws.bucketName}.s3.${aws.region}.amazonaws.com/`;
      if (!audioUrl.startsWith(expectedPrefix)) {
        return NextResponse.json(
          { error: "Forbidden audioUrl host. Must reside in studio S3 bucket." },
          { status: 403 }
        );
      }

      const fetched = await fetchBufferIPv4(audioUrl, 25000, 18 * 1024 * 1024);
      if (fetched.status < 200 || fetched.status >= 300) {
        return NextResponse.json(
          { error: `Failed to fetch audio from S3 (HTTP ${fetched.status}).` },
          { status: 502 }
        );
      }
      audioBase64 = fetched.buffer.toString("base64");
    }

    if (!audioBase64) {
      return NextResponse.json(
        { error: "Either audioBase64 or audioUrl must be provided." },
        { status: 400 }
      );
    }

    // Sanity limit (~18 MB base64 ≈ 13.5 MB binary)
    if (audioBase64.length > 18 * 1024 * 1024) {
      return NextResponse.json(
        { error: "Audio payload exceeds maximum allowed size for transcription." },
        { status: 413 }
      );
    }

    const { segments, cuts, suggestedKeywords, modelUsed } =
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
