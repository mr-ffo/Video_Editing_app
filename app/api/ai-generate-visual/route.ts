import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { generateAiVisual } from "../../../src/lib/geminiVisualGenerator";
import {
  findLibraryItemForPrompt,
  upsertMediaLibraryItem,
} from "../../../src/lib/aiMediaLibrary";
import type { AspectRatio } from "../../../src/types/scene";

export async function POST(request: Request) {
  try {
    const authError = requireApiAuth(request);
    if (authError) return authError;

    let body: {
      prompt?: unknown;
      aspectRatio?: unknown;
      videoTopic?: unknown;
      sourceKeyword?: unknown;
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

    const lookupLabel =
      typeof body.sourceKeyword === "string" && body.sourceKeyword.trim()
        ? body.sourceKeyword.trim()
        : prompt;

    // 1. Check persistent AI media knowledge base first to avoid spending tokens twice
    const existingItem = findLibraryItemForPrompt(lookupLabel);
    if (existingItem) {
      return NextResponse.json({
        success: true,
        reusedFromLibrary: true,
        asset: {
          id: existingItem.id,
          kind: existingItem.kind,
          src: existingItem.src,
          s3Key: existingItem.s3Key,
          fileName: existingItem.fileName,
          userNote: existingItem.promptText,
          sourceKeyword: existingItem.displayLabel,
          aiGenerated: true,
        },
        source: "knowledge-base",
        modelUsed: "reused-library",
        notice: `Reused saved visual for "${existingItem.displayLabel}" (0 Gemini tokens used).`,
      });
    }

    const apiKey = process.env.GEMINI_API_KEY || "";
    if (!apiKey.trim()) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is not configured in .env." },
        { status: 500 }
      );
    }

    const aspectRatio: AspectRatio =
      body.aspectRatio === "9:16" || body.aspectRatio === "1:1"
        ? body.aspectRatio
        : "16:9";

    const videoTopic =
      typeof body.videoTopic === "string" ? body.videoTopic.trim() : undefined;

    const result = await generateAiVisual(prompt, apiKey, aspectRatio, videoTopic);
    const assetId = `ai-vis-${Date.now()}`;

    // 2. Save newly generated visual into data/ai-media-library.json
    upsertMediaLibraryItem({
      id: assetId,
      displayLabel: lookupLabel,
      promptText: prompt,
      fileName: result.fileName,
      kind: "image",
      mediaPreference: prompt.toLowerCase().includes("animated") ? "animated" : "image",
      src: result.src,
    });

    return NextResponse.json({
      success: true,
      reusedFromLibrary: false,
      asset: {
        id: assetId,
        kind: "image" as const,
        src: result.src,
        fileName: result.fileName,
        userNote: prompt,
        sourceKeyword: lookupLabel,
        aiGenerated: true,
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
