import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { analyzeHooksAndEditsWithGemini } from "../../../src/lib/geminiHooks";
import { sanitizeSubtitles } from "../../../src/lib/geminiTranscriber";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const apiKey = process.env.GEMINI_API_KEY || "";
    if (!apiKey.trim()) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing from server environment." },
        { status: 500 }
      );
    }

    let body: {
      speakerName?: unknown;
      speakerRole?: unknown;
      videoTopic?: unknown;
      videoDurationSeconds?: unknown;
      transcript?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const videoTopic =
      typeof body.videoTopic === "string" ? body.videoTopic.trim() : "";
    const durationSec =
      typeof body.videoDurationSeconds === "number" &&
      Number.isFinite(body.videoDurationSeconds) &&
      body.videoDurationSeconds >= 5
        ? body.videoDurationSeconds
        : 60;

    const transcript = Array.isArray(body.transcript)
      ? sanitizeSubtitles(body.transcript, durationSec)
      : [];

    if (!videoTopic && transcript.length === 0) {
      return NextResponse.json(
        { error: "Provide video topic or captions to generate hooks." },
        { status: 400 }
      );
    }

    const analysis = await analyzeHooksAndEditsWithGemini(
      {
        speakerName:
          typeof body.speakerName === "string" ? body.speakerName.trim() : undefined,
        speakerRole:
          typeof body.speakerRole === "string" ? body.speakerRole.trim() : undefined,
        videoTopic:
          videoTopic ||
          transcript
            .slice(0, 8)
            .map((t) => t.text)
            .join(" "),
        videoDurationSeconds: durationSec,
        transcript,
      },
      apiKey
    );

    return NextResponse.json({
      success: true,
      ...analysis,
    });
  } catch (err: unknown) {
    console.error("AI hooks route error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to generate retention hooks.",
      },
      { status: 500 }
    );
  }
}
