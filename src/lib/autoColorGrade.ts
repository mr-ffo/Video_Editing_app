import type { AiEditPlan } from "../types/aiEdit";

export type ColorGradeValue = NonNullable<AiEditPlan["colorGrade"]>;

export interface AutoGradeResult {
  colorGrade: ColorGradeValue;
  reason: string;
}

/**
 * Samples frames from the loaded video on a tiny 64x36 canvas to measure
 * brightness, contrast spread, saturation, and warmth, then computes the best
 * pro studio color grade preset + fine-tuned values with zero server/AI cost.
 */
export async function analyzeVideoColorGrade(
  videoUrl: string
): Promise<AutoGradeResult> {
  const fallback: AutoGradeResult = {
    colorGrade: {
      preset: "studio-crisp",
      contrast: 1.14,
      saturation: 1.12,
      brightness: 1.03,
      vignette: 0.22,
      warmth: 0,
    },
    reason: "Applied Studio Crisp (balanced contrast, clarity & subtle vignette).",
  };

  if (typeof window === "undefined" || !videoUrl) return fallback;

  return new Promise<AutoGradeResult>((resolve) => {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    let done = false;
    const finish = (res: AutoGradeResult) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      video.src = "";
      video.remove();
      resolve(res);
    };

    const timeout = setTimeout(() => finish(fallback), 4000);

    const sampleMetrics = () => {
      try {
        const w = 64;
        const h = 36;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish(fallback);

        ctx.drawImage(video, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        const count = data.length / 4;
        let sumLum = 0;
        let sumLumSq = 0;
        let sumSat = 0;
        let sumR = 0;
        let sumB = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          sumLum += lum;
          sumLumSq += lum * lum;
          sumSat += sat;
          sumR += r;
          sumB += b;
        }

        const avgLum = sumLum / count; // 0..1
        const variance = Math.max(0, sumLumSq / count - avgLum * avgLum);
        const stdLum = Math.sqrt(variance); // contrast spread (~0.12 flat, ~0.28 punchy)
        const avgSat = sumSat / count; // 0..1
        const warmthBias = (sumR - sumB) / count; // >0 warm, <0 cool

        // Compute tailored adjustments
        let brightness = 1.0;
        let contrast = 1.12;
        let saturation = 1.1;
        let vignette = 0.22;
        let warmth = 0;
        let preset: ColorGradeValue["preset"] = "studio-crisp";
        const notes: string[] = [];

        if (avgLum < 0.34) {
          brightness = Math.min(1.18, Number((1.0 + (0.42 - avgLum) * 0.55).toFixed(2)));
          notes.push("dark lighting lifted");
        } else if (avgLum > 0.68) {
          brightness = Math.max(0.88, Number((1.0 - (avgLum - 0.62) * 0.45).toFixed(2)));
          notes.push("bright highlights tamed");
        }

        if (stdLum < 0.17) {
          contrast = 1.22;
          vignette = 0.3;
          preset = "cinema-film";
          notes.push("flat contrast boosted");
        } else if (stdLum > 0.28) {
          contrast = 1.06;
          notes.push("already high contrast");
        }

        if (avgSat < 0.22) {
          saturation = 1.24;
          preset = warmthBias < -0.03 ? "teal-orange" : "cinema-film";
          notes.push("muted colors enriched");
        } else if (avgSat > 0.52) {
          saturation = 0.96;
          preset = "natural";
          notes.push("high saturation balanced");
        }

        if (warmthBias < -0.05) {
          warmth = 0.08;
          if (preset === "studio-crisp") preset = "warm-glow";
          notes.push("cool cast warmed");
        }

        if (notes.length === 0) {
          preset = "studio-crisp";
          notes.push("well-lit footage polished for studio clarity");
        }

        finish({
          colorGrade: {
            preset,
            contrast: Number(contrast.toFixed(2)),
            saturation: Number(saturation.toFixed(2)),
            brightness: Number(brightness.toFixed(2)),
            vignette: Number(vignette.toFixed(2)),
            warmth: Number(warmth.toFixed(2)),
          },
          reason: `Auto-graded (${preset}): ${notes.join(", ")}.`,
        });
      } catch {
        // Likely tainted canvas (CORS) — fall back cleanly
        finish(fallback);
      }
    };

    video.onloadedmetadata = () => {
      const target =
        Number.isFinite(video.duration) && video.duration > 2
          ? Math.min(video.duration * 0.35, 12)
          : 0.5;
      try {
        video.currentTime = target;
      } catch {
        sampleMetrics();
      }
    };
    video.onseeked = sampleMetrics;
    video.onerror = () => finish(fallback);
    video.src = videoUrl;
  });
}
