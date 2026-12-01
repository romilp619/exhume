/**
 * Browser-side helper that posts a scan request to our own `/api/scan` route.
 *
 * It never throws: every failure (network error, timeout, 4xx/5xx, malformed
 * body) is returned as `{ ok: false, status, message }` with a plain-text
 * message the Scan_Form can show. It talks only to this app's route handler,
 * never to an external API.
 *
 * Request shapes (see app/api/scan/handler.ts):
 * - repo:    JSON `{ repoUrl }`
 * - example: JSON `{ example: true }`
 * - upload:  multipart/form-data with the file in the `file` field
 */

import type { ScanResult } from "@/lib/types";

export type ScanRequest =
  | { kind: "repo"; repoUrl: string }
  | { kind: "example" }
  | { kind: "upload"; file: File };

export type ScanOutcome =
  | { ok: true; result: ScanResult }
  | {
      ok: false;
      /** HTTP status, or 0 when no response was received. */
      status: number;
      /** Plain-text message for the user. */
      message: string;
    };

/** Message shown for HTTP 429 when the body carries none (Req 19.7). */
export const RATE_LIMIT_MESSAGE = "Too many scans, try again in a minute";

export const CLIENT_MESSAGES = {
  network: "Could not reach Exhume, check your connection and try again",
  timeout: "The scan took too long, please try again",
  badResponse: "Exhume sent an unexpected response, please try again",
  generic: "Something went wrong while scanning, please try again",
} as const;

/** Client-side ceiling. The server's own deadline is 10 s, so this is a backstop. */
const CLIENT_TIMEOUT_MS = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksLikeScanResult(value: unknown): value is ScanResult {
  return (
    isRecord(value) &&
    typeof value.scanTime === "string" &&
    Array.isArray(value.certificates)
  );
}

function buildInit(request: ScanRequest): RequestInit {
  switch (request.kind) {
    case "repo":
      return {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoUrl: request.repoUrl }),
      };
    case "example":
      return {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ example: true }),
      };
    case "upload": {
      // No Content-Type header: the browser adds the multipart boundary.
      const form = new FormData();
      form.append("file", request.file);
      return { method: "POST", body: form };
    }
  }
}

async function readErrorMessage(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === "string" && body.error.trim() !== "") {
      return body.error;
    }
  } catch {
    // Not JSON: fall through to the status-based message.
  }
  return null;
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

export type PostScanOptions = {
  /** Replaces the global `fetch`, for tests. */
  fetchImpl?: typeof fetch;
  /** Replaces the default 30 s client timeout. */
  timeoutMs?: number;
};

export async function postScan(
  request: ScanRequest,
  options: PostScanOptions = {},
): Promise<ScanOutcome> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? CLIENT_TIMEOUT_MS;

  try {
    const init = buildInit(request);
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      init.signal = AbortSignal.timeout(timeoutMs);
    }

    const response = await doFetch("/api/scan", init);

    if (response.ok) {
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { ok: false, status: response.status, message: CLIENT_MESSAGES.badResponse };
      }
      if (!looksLikeScanResult(body)) {
        return { ok: false, status: response.status, message: CLIENT_MESSAGES.badResponse };
      }
      return { ok: true, result: body };
    }

    const serverMessage = await readErrorMessage(response);
    if (serverMessage !== null) {
      return { ok: false, status: response.status, message: serverMessage };
    }
    return {
      ok: false,
      status: response.status,
      message: response.status === 429 ? RATE_LIMIT_MESSAGE : CLIENT_MESSAGES.generic,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: isAbortError(error) ? CLIENT_MESSAGES.timeout : CLIENT_MESSAGES.network,
    };
  }
}
