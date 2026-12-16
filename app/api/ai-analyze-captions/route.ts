import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import {
  analyzeCaptionsForKeywords,
  sanitizeSubtitles,
} from "../../../src/lib/geminiTranscriber";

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
      transcript?: unknown;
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

    const videoDurationSeconds =
      typeof body.videoDurationSeconds === "number" &&
      Number.isFinite(body.videoDurationSeconds) &&
      body.videoDurationSeconds >= 1
        ? body.videoDurationSeconds
        : 60;

    const segments = sanitizeSubtitles(body.transcript, videoDurationSeconds);
    if (segments.length === 0) {
      return NextResponse.json(
        { error: "Add at least one caption line first so AI can read it." },
        { status: 400 }
      );
    }

    const videoTopic =
      typeof body.videoTopic === "string" ? body.videoTopic.trim() : undefined;

    const result = await analyzeCaptionsForKeywords(
      {
        segments,
        videoDurationSeconds,
        videoTopic,
      },
      apiKey
    );

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err: unknown) {
    console.error("AI analyze captions route error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to analyze captions with AI.",
      },
      { status: 500 }
    );
  }
}
