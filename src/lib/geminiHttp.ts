import https from "node:https";

/**
 * Sends an HTTPS POST JSON request forced over IPv4 to avoid Node 22 undici IPv6 stalls.
 */
export function postJsonIPv4(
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
    req.on("error", (err) => {
      reject(err);
    });
    req.write(body);
    req.end();
  });
}

/**
 * Fetches binary bytes over HTTPS IPv4 (used for S3-hosted audio files) with a byte size limit.
 */
export function fetchBufferIPv4(
  urlStr: string,
  timeoutMs: number = 25000,
  maxBytes: number = 20 * 1024 * 1024
): Promise<{ status: number; buffer: Buffer; contentType: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      urlStr,
      {
        method: "GET",
        family: 4,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;

        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            settled = true;
            req.destroy(
              new Error(`Downloaded audio exceeded ${maxBytes} byte safety limit.`)
            );
            return;
          }
          chunks.push(chunk);
        });

        res.on("end", () => {
          if (settled) return;
          resolve({
            status: res.statusCode || 500,
            buffer: Buffer.concat(chunks),
            contentType: String(res.headers["content-type"] || "audio/wav"),
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Audio download timed out after ${timeoutMs}ms`));
    });
    req.on("error", (err) => {
      reject(err);
    });
    req.end();
  });
}

/**
 * Extracts raw JSON from Gemini response text (handles optional markdown fences).
 */
export function extractJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonText = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Gemini output was not a JSON object.");
  }
  return parsed as Record<string, unknown>;
}
