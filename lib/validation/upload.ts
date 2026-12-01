export const MAX_UPLOAD_BYTES = 512 * 1024;

export type UploadResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

/**
 * Checks size (<=512 KiB), non-empty, valid UTF-8 before parsing (Req 3).
 * Pure and total: never throws. A leading UTF-8 BOM is stripped from the text.
 */
export function validateUpload(bytes: Uint8Array): UploadResult {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      reason: "The uploaded file is larger than the 512 KiB limit",
    };
  }
  if (bytes.byteLength === 0) {
    return { ok: false, reason: "The uploaded file is empty" };
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { ok: true, text };
  } catch {
    return {
      ok: false,
      reason: "The uploaded file is not valid UTF-8 text",
    };
  }
}
