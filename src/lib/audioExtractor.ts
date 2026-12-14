/**
 * Browser-side audio extractor for speech transcription.
 * Downsamples video audio to 8 kHz mono 16-bit PCM WAV (~16 KB/sec)
 * so spoken dialogue fits well under serverless payload limits.
 */

export interface ExtractedAudioResult {
  wavBytes: Uint8Array;
  durationSeconds: number;
  sampleRate: number;
}

/**
 * Encodes mono float32 samples (-1..1) into a standard RIFF 16-bit PCM WAV byte array.
 */
export function encodeMonoWav(
  samples: Float32Array,
  sampleRate = 8000
): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const intSample = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(offset, intSample, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Converts a Uint8Array into a base64 string without exceeding call stack limits.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(""));
}

/**
 * Extracts and downsamples the audio track from a browser video URL/blob into 8 kHz mono WAV.
 * Returns null gracefully if the video is silent or Web Audio cannot decode the container.
 */
export async function extractAudioWavForAi(
  videoUrl: string,
  targetSampleRate = 8000
): Promise<ExtractedAudioResult | null> {
  if (typeof window === "undefined") {
    return null;
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext;

  if (!AudioCtx || !OfflineCtx) {
    return null;
  }

  let audioCtx: AudioContext | null = null;
  try {
    const fetchUrl =
      videoUrl.startsWith("http") ||
      videoUrl.startsWith("blob:") ||
      videoUrl.startsWith("data:") ||
      videoUrl.startsWith("/")
        ? videoUrl
        : `/${videoUrl}`;
    const res = await fetch(fetchUrl);
    if (!res.ok) {
      return null;
    }
    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return null;
    }

    audioCtx = new AudioCtx();
    const decoded = await audioCtx.decodeAudioData(arrayBuffer);
    if (!decoded || decoded.length === 0 || decoded.duration <= 0) {
      return null;
    }

    const frameCount = Math.max(
      1,
      Math.ceil(decoded.duration * targetSampleRate)
    );
    const offlineCtx = new OfflineCtx(1, frameCount, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);

    const rendered = await offlineCtx.startRendering();
    const monoSamples = rendered.getChannelData(0);

    // Check if audio is completely silent
    let peak = 0;
    for (let i = 0; i < monoSamples.length; i += 16) {
      const abs = Math.abs(monoSamples[i]);
      if (abs > peak) {
        peak = abs;
      }
    }
    if (peak < 1e-4) {
      return null;
    }

    const wavBytes = encodeMonoWav(monoSamples, targetSampleRate);
    return {
      wavBytes,
      durationSeconds: rendered.duration,
      sampleRate: targetSampleRate,
    };
  } catch {
    // Video might have no audio stream or an unsupported browser codec
    return null;
  } finally {
    if (audioCtx) {
      try {
        await audioCtx.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}
