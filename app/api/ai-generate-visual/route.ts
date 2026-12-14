import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { generateAiVisual } from "../../../src/lib/geminiVisualGenerator";
import type { AspectRatio } from "../../../src/types/scene";

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    const apiKey = process.env.GEMINI_API_KEY || "";
    if (!apiKey.trim()) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured in .env." },
        { status: 500 }
      );
    }

    let body: {
      prompt?: unknown;
      aspectRatio?: unknown;
      videoTopic?: unknown;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      return NextResponse.json(
        { error: "Please describe the image or graphic you want AI to create." },
        { status: 400 }
      );
    }

    const aspectRatio: AspectRatio =
      body.aspectRatio === "9:16" || body.aspectRatio === "1:1"
        ? body.aspectRatio
        : "16:9";

    const videoTopic =
      typeof body.videoTopic === "string" ? body.videoTopic.trim() : undefined;

    const result = await generateAiVisual(prompt, apiKey, aspectRatio, videoTopic);

    return NextResponse.json({
      success: true,
      asset: {
        id: `ai-vis-${Date.now()}`,
        kind: "image" as const,
        src: result.src,
        fileName: result.fileName,
        userNote: prompt,
      },
      source: result.source,
      modelUsed: result.modelUsed,
      notice: result.notice,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `Failed to generate AI visual: ${message}` },
      { status: 500 }
    );
  }
}
