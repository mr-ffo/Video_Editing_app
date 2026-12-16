/**
 * Browser-side direct-to-S3 uploader with live XHR progress reporting
 * and clear network/CORS error diagnostics.
 */

export interface UploadedS3Media {
  readUrl: string;
  fileKey: string;
  publicUrl: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function parseSafeJson(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      `Server returned status ${res.status} (${res.statusText || "Error"}): ${text.slice(0, 150)}`
    );
  }
}

function putBlobWithProgress(
  uploadUrl: string,
  blob: Blob,
  contentType: string,
  fileName: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", contentType);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(evt.loaded, evt.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(
          new Error(
            `S3 upload rejected "${fileName}" with HTTP ${xhr.status} (${xhr.statusText || "Error"}).`
          )
        );
      }
    };

    xhr.onerror = () => {
      const mb = (blob.size / (1024 * 1024)).toFixed(1);
      reject(
        new Error(
          `Network or S3 CORS error while uploading "${fileName}" (${mb} MB) to Amazon S3. Check connection and retry.`
        )
      );
    };

    xhr.ontimeout = () => {
      reject(new Error(`Upload timed out while sending "${fileName}" to S3.`));
    };

    xhr.send(blob);
  });
}

function readBlobWithXhr(url: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.responseType = "blob";
    xhr.onload = () => {
      if ((xhr.status === 200 || xhr.status === 0) && xhr.response instanceof Blob) {
        resolve(xhr.response);
      } else {
        reject(new Error(`XHR blob read status ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("XHR blob read failed"));
    xhr.send();
  });
}

async function readBlobFromUrl(url: string, fallbackName: string): Promise<Blob> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.blob();
  } catch (fetchErr: unknown) {
    try {
      return await readBlobWithXhr(url);
    } catch {
      throw new Error(
        `Could not read local media "${fallbackName}" (${fetchErr instanceof Error ? fetchErr.message : "blob expired"}). Please re-select the file.`
      );
    }
  }
}

/**
 * Uploads a File/Blob or blob:/data:image/* URL directly to S3 via /api/upload-url.
 * Returns { readUrl, fileKey, publicUrl }.
 */
export async function uploadFileOrBlobToS3(
  source: Blob | string,
  fallbackName: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<UploadedS3Media> {
  const blob: Blob =
    typeof source === "string"
      ? await readBlobFromUrl(source, fallbackName)
      : source;

  const contentType = blob.type || "video/mp4";
  const extFromType = contentType.split("/")[1]?.replace("quicktime", "mov") || "mp4";
  const fileName = fallbackName.includes(".")
    ? fallbackName
    : `${fallbackName}.${extFromType}`;

  let uploadRes: Response;
  try {
    uploadRes = await fetch("/api/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName, contentType }),
    });
  } catch (err: unknown) {
    throw new Error(
      `Network error reaching /api/upload-url (${err instanceof Error ? err.message : "Failed to fetch"}).`
    );
  }

  const text = await uploadRes.text();
  let uploadData: {
    error?: string;
    uploadUrl?: string;
    readUrl?: string;
    publicUrl?: string;
    fileKey?: string;
  };
  try {
    uploadData = JSON.parse(text);
  } catch {
    throw new Error(`Server returned status ${uploadRes.status}: ${text.slice(0, 150)}`);
  }

  if (!uploadRes.ok || !uploadData.uploadUrl || !uploadData.fileKey) {
    throw new Error(uploadData.error || "Failed to get S3 upload URL");
  }

  await putBlobWithProgress(
    uploadData.uploadUrl,
    blob,
    contentType,
    fileName,
    onProgress
  );

  return {
    readUrl: uploadData.readUrl || uploadData.publicUrl || "",
    fileKey: uploadData.fileKey,
    publicUrl: uploadData.publicUrl || "",
  };
}

/**
 * Refreshes presigned read URLs for saved S3 keys (uploads/*) via /api/media-url.
 */
export async function refreshS3MediaUrls(
  fileKeys: string[]
): Promise<Record<string, string>> {
  const unique = Array.from(new Set(fileKeys.filter((k) => k && k.startsWith("uploads/"))));
  if (unique.length === 0) return {};

  const res = await fetch("/api/media-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileKeys: unique }),
  });

  if (res.status === 401) {
    throw new Error("Studio session expired — please log in again.");
  }

  if (!res.ok) {
    return {};
  }

  const data = (await res.json()) as { urls?: Record<string, string> };
  return data.urls || {};
}
