import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import { generateAiEditWithGemini } from "../../../src/lib/geminiEditor";
import { sanitizeSubtitles } from "../../../src/lib/geminiTranscriber";
import type { AiEditRequest } from "../../../src/types/aiEdit";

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

    let body: Partial<AiEditRequest> & {
      assetSrcMap?: Record<string, string>;
    };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const speakerName =
      typeof body.speakerName === "string" ? body.speakerName.trim() : "";
    const speakerRole =
      typeof body.speakerRole === "string" ? body.speakerRole.trim() : "";
    const videoTopic =
      typeof body.videoTopic === "string" ? body.videoTopic.trim() : "";

    if (!speakerName || !speakerRole || !videoTopic) {
      return NextResponse.json(
        {
          error:
            "Please provide your name, what you do, and what the video is about.",
        },
        { status: 400 }
      );
    }

    const aiRequest: AiEditRequest = {
      speakerName,
      speakerRole,
      videoTopic,
      videoTitle:
        typeof body.videoTitle === "string" ? body.videoTitle.trim() : undefined,
      videoDurationSeconds:
        typeof body.videoDurationSeconds === "number" &&
        Number.isFinite(body.videoDurationSeconds) &&
        body.videoDurationSeconds >= 5
          ? body.videoDurationSeconds
          : 60,
      aspectRatio:
        body.aspectRatio === "9:16" || body.aspectRatio === "1:1"
          ? body.aspectRatio
          : "16:9",
      mediaAssets: Array.isArray(body.mediaAssets) ? body.mediaAssets : [],
      selectedKeywords: Array.isArray(body.selectedKeywords)
        ? body.selectedKeywords
        : undefined,
      openingHookText:
        typeof body.openingHookText === "string"
          ? body.openingHookText.trim()
          : undefined,
      detectedCuts: Array.isArray(body.detectedCuts) ? body.detectedCuts : undefined,
      trimSilenceAndFillers: Boolean(body.trimSilenceAndFillers),
      enableAutoZoom: body.enableAutoZoom !== false,
      enableRetentionHooks: body.enableRetentionHooks !== false,
      subtitleStyle:
        body.subtitleStyle === "attention" ? "attention" : "standard",
      attentionAccent:
        body.attentionAccent === "cyan" ||
        body.attentionAccent === "green" ||
        body.attentionAccent === "rose"
          ? body.attentionAccent
          : "yellow",
      attentionWordsEnabled: body.attentionWordsEnabled !== false,
      additionalPopupNotes:
        typeof body.additionalPopupNotes === "string"
          ? body.additionalPopupNotes.trim()
          : undefined,
      revisionInstruction:
        typeof body.revisionInstruction === "string"
          ? body.revisionInstruction.trim()
          : undefined,
      previousPlan: body.previousPlan,
      transcript: Array.isArray(body.transcript)
        ? sanitizeSubtitles(
            body.transcript,
            typeof body.videoDurationSeconds === "number" &&
              Number.isFinite(body.videoDurationSeconds) &&
              body.videoDurationSeconds >= 5
              ? body.videoDurationSeconds
              : 60
          )
        : undefined,
    };

    const { plan, modelUsed } = await generateAiEditWithGemini(
      aiRequest,
      apiKey,
      body.assetSrcMap || {}
    );

    return NextResponse.json({
      success: true,
      plan,
      modelUsed,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json(
      { error: `AI editing failed: ${message}` },
      { status: 500 }
    );
  }
}
