import { NextResponse } from "next/server";
import { requireApiAuth } from "../../../src/lib/serverAuth";
import {
  readMediaLibraryFromFile,
  removeMediaLibraryItem,
  upsertMediaLibraryItem,
} from "../../../src/lib/aiMediaLibrary";

export async function GET(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  const items = readMediaLibraryFromFile();
  return NextResponse.json({
    success: true,
    items,
    filePath: "data/ai-media-library.json",
  });
}

export async function POST(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  try {
    const body = (await request.json()) as {
      id?: unknown;
      displayLabel?: unknown;
      promptText?: unknown;
      fileName?: unknown;
      kind?: unknown;
      mediaPreference?: unknown;
      src?: unknown;
      s3Key?: unknown;
    };

    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : `lib-${Date.now()}`;
    const displayLabel =
      typeof body.displayLabel === "string" && body.displayLabel.trim()
        ? body.displayLabel.trim()
        : "";
    const fileName =
      typeof body.fileName === "string" && body.fileName.trim()
        ? body.fileName.trim()
        : "saved-asset";
    const src = typeof body.src === "string" ? body.src : "";
    const s3Key =
      typeof body.s3Key === "string" && body.s3Key.startsWith("uploads/")
        ? body.s3Key
        : undefined;

    if (!src && !s3Key) {
      return NextResponse.json(
        { error: "Provide either a valid src or s3Key." },
        { status: 400 }
      );
    }

    const kind = body.kind === "video" ? "video" : "image";
    const mediaPreference =
      body.mediaPreference === "animated" ||
      body.mediaPreference === "video" ||
      body.mediaPreference === "image" ||
      body.mediaPreference === "auto"
        ? body.mediaPreference
        : kind;

    const { item, items, persistedToFile } = upsertMediaLibraryItem({
      id,
      displayLabel: displayLabel || fileName,
      promptText: typeof body.promptText === "string" ? body.promptText.trim() : displayLabel,
      fileName,
      kind,
      mediaPreference,
      src,
      s3Key,
    });

    return NextResponse.json({
      success: true,
      item,
      items,
      persistedToFile,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save media library item." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const authError = requireApiAuth(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing id query parameter." }, { status: 400 });
  }

  const { items, persistedToFile } = removeMediaLibraryItem(id);
  return NextResponse.json({
    success: true,
    items,
    persistedToFile,
  });
}
