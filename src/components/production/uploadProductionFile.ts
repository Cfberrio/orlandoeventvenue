import { supabase } from "@/integrations/supabase/client";
import { MAX_FILE_BYTES, resolveFileType, type MomentFile } from "@/lib/productionSchedule";

export const TOO_LARGE_MESSAGE =
  "That file is too large to upload here. Please compress it, or paste a YouTube or Google Drive link instead.";

/** True when Storage rejected the upload for its size. */
export function isTooLargeResponse(status: number, body: string): boolean {
  if (status === 413) return true;
  if (status < 400) return false;
  return /"statusCode"\s*:\s*"?413|payload too large|exceeded the maximum allowed size|entity too large/i.test(body || "");
}

/**
 * Uploads one file for the Production Schedule page:
 *   1. production-media-upload registers the path and returns a signed upload URL;
 *   2. the browser PUTs the file straight to Storage (XHR, so we get progress).
 * Resolves with the file reference to store in the moment.
 */
export async function uploadProductionFile(
  token: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<MomentFile> {
  const type = resolveFileType(file);
  if (!type) {
    throw new Error("That file type isn't supported. Use MP4/MOV video, PDF or PowerPoint slides, PNG/JPG images, or MP3/WAV audio.");
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("That file is over 500 MB. Please compress it, or paste a YouTube or Google Drive link instead.");
  }

  const { data, error } = await supabase.functions.invoke("production-media-upload", {
    body: { token, file_name: file.name, content_type: type, size: file.size },
  });
  if (error || !data?.ok) {
    let message = (data as { error?: string } | null)?.error;
    const ctx = (error as { context?: Response } | null)?.context;
    if (!message && ctx && typeof ctx.json === "function") {
      try {
        message = (await ctx.json())?.error;
      } catch {
        // ignore
      }
    }
    throw new Error(message || "We couldn't start the upload. Please try again.");
  }

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", data.signed_url as string);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      // Storage can answer an over-limit file with HTTP 413 or with HTTP 400
      // and "statusCode":"413" / "Payload too large" in the body.
      else if (isTooLargeResponse(xhr.status, xhr.responseText)) reject(new Error(TOO_LARGE_MESSAGE));
      else reject(new Error("The upload failed. Please check your connection and try again."));
    };
    xhr.onerror = () => reject(new Error("The upload failed. Please check your connection and try again."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", new File([file], file.name, { type }));
    xhr.send(form);
  });

  onProgress(1);
  return data.file as MomentFile;
}
