import https from "node:https";
import type { AspectRatio } from "../types/scene";

const RASTER_IMAGE_MODELS = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-lite-image",
];

const SVG_TEXT_MODELS = [
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-flash-latest",
];

function postJsonIPv4(
  urlStr: string,
  headers: Record<string, string>,
  payload: unknown,
  timeoutMs: number = 25000
): Promise<{ status: number; bodyText: string }> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      urlStr,
      {
        method: "POST",
        family: 4,
        timeout: timeoutMs,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(body)),
          ...headers,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode || 500, bodyText: data });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Gemini request timed out after ${timeoutMs}ms`));
    });
    req.on("error", (err) => reject(err));
    req.write(body);
    req.end();
  });
}

/**
 * Strips any unsafe executable tags/attributes from AI-generated SVG markup
 * and validates that a well-formed <svg> element exists.
 */
export function sanitizeSvgMarkup(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:svg|xml|html)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const svgMatch = candidate.match(/<svg[\s\S]*<\/svg>/i);
  if (!svgMatch) {
    throw new Error("Generated output did not contain a valid <svg> element.");
  }

  let svg = svgMatch[0]
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "");

  if (!/xmlns\s*=/.test(svg)) {
    svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  return svg;
}

export interface GeneratedVisualResult {
  src: string;
  fileName: string;
  source: "gemini-image" | "gemini-svg";
  modelUsed: string;
  notice?: string;
}

/**
 * Generates a visual pop-up image for video editing.
 * 1) Attempts native Gemini raster image generation if enabled on the API key.
 * 2) Automatically falls back to generating a high-contrast 1080p SVG graphic card
 *    using Gemini text/multimodal models when raster image quota is unavailable (HTTP 429).
 */
export async function generateAiVisual(
  prompt: string,
  apiKey: string,
  aspectRatio: AspectRatio = "16:9",
  videoTopic?: string
): Promise<GeneratedVisualResult> {
  if (!apiKey || !apiKey.trim()) {
    throw new Error("GEMINI_API_KEY is missing.");
  }

  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    throw new Error("Please describe the image or graphic you want AI to create.");
  }

  let rasterQuotaNotice = "";

  // 1. Try raster image generation models first
  for (const model of RASTER_IMAGE_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await postJsonIPv4(
        endpoint,
        { "x-goog-api-key": apiKey.trim() },
        {
          contents: [
            {
              parts: [
                {
                  text: `Create a clean, modern visual graphic suitable as a video pop-up overlay: ${cleanPrompt}${
                    videoTopic ? `. Video context: ${videoTopic}` : ""
                  }`,
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ["IMAGE"],
          },
        },
        25000
      );

      if (res.status >= 200 && res.status < 300) {
        const parsed = JSON.parse(res.bodyText) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                inlineData?: { mimeType?: string; data?: string };
              }>;
            };
          }>;
        };
        const imgPart = parsed.candidates?.[0]?.content?.parts?.find(
          (p) => p.inlineData?.data
        );
        if (imgPart?.inlineData?.data) {
          const mime = imgPart.inlineData.mimeType || "image/png";
          const ext = mime.includes("jpeg") ? "jpg" : "png";
          const slug = cleanPrompt
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .slice(0, 28);
          return {
            src: `data:${mime};base64,${imgPart.inlineData.data}`,
            fileName: `ai-${slug || "visual"}.${ext}`,
            source: "gemini-image",
            modelUsed: model,
          };
        }
      } else if (res.status === 429) {
        rasterQuotaNotice =
          "Created custom AI vector graphic (photorealistic raster image generation requires paid billing on your Gemini API key).";
        break;
      }
    } catch {
      // Fall through to SVG generation
    }
  }

  // 2. High-contrast SVG vector graphic fallback via Gemini
  const dims =
    aspectRatio === "9:16"
      ? { w: 900, h: 560 }
      : { w: 1080, h: 620 };

  const svgPrompt = `Design a sleek, modern, broadcast-quality SVG graphic card (${dims.w}x${dims.h} viewBox="0 0 ${dims.w} ${dims.h}") for a video pop-up overlay.
Subject: "${cleanPrompt}"
${videoTopic ? `Video topic context: "${videoTopic}"` : ""}

DESIGN RULES:
- Dark studio aesthetic: background gradient from #0f172a to #1e293b with crisp border (#3b82f6 or #38bdf8) and rounded rect corners.
- Include clean geometric shapes, icons, cards, arrows, charts, or visual badges illustrating the concept clearly at 1080p video size.
- Use large, readable sans-serif text (font-family="Inter, Arial, sans-serif") with high contrast (#ffffff titles, #94a3b8 labels, #38bdf8 / #10b981 / #f59e0b accents).
- Self-contained pure SVG only: NO external URLs, NO <image> tags, NO <script>, NO <foreignObject>.
- Return ONLY the raw <svg ...>...</svg> markup.`;

  let lastError = "Failed to generate visual graphic.";

  for (const model of SVG_TEXT_MODELS) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await postJsonIPv4(
        endpoint,
        { "x-goog-api-key": apiKey.trim() },
        {
          contents: [{ parts: [{ text: svgPrompt }] }],
          generationConfig: {
            temperature: 0.4,
          },
        },
        25000
      );

      if (res.status < 200 || res.status >= 300) {
        lastError = `Gemini (${model}) returned ${res.status}`;
        continue;
      }

      const data = JSON.parse(res.bodyText) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const cleanSvg = sanitizeSvgMarkup(rawText);
      const b64 = Buffer.from(cleanSvg, "utf-8").toString("base64");
      const slug = cleanPrompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .slice(0, 28);

      return {
        src: `data:image/svg+xml;base64,${b64}`,
        fileName: `ai-${slug || "graphic"}.svg`,
        source: "gemini-svg",
        modelUsed: model,
        notice: rasterQuotaNotice || undefined,
      };
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(lastError);
}
