/**
 * Shared JSON fetch wrapper for every external API call (Req 10).
 *
 * - Every request is bounded by `AbortSignal.timeout(5000)`, optionally
 *   combined with a caller signal such as the Scan_Deadline (Req 10.1, 10.2).
 * - Every failure becomes a typed `Fetched` result; nothing is thrown
 *   (Req 10.3, 10.4).
 * - The TTL cache is consulted before the network, and only `ok` and
 *   `not_found` results are written back (Req 10.6, 10.7).
 * - The cache key is supplied by the caller and is the only identifier used for
 *   the cache. It must be built from the request (source, name, version), never
 *   from headers or tokens. `fetchJson` never logs, and never puts request
 *   headers or the URL into a result (Req 10.8).
 */

import type { Fetched, SourceStatus } from "@/lib/types";
import { cacheGet, cacheSet } from "@/lib/clients/cache";

export type { Fetched, SourceStatus };

/** The network seam: global `fetch` in production, a test double in tests. */
export type Transport = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Per-request time limit (Req 10.1). */
export const REQUEST_TIMEOUT_MS = 5000;

export type FetchJsonOptions<T = unknown> = {
  /** Replaces the network. Defaults to the global `fetch`. */
  transport?: Transport;
  /** Caller deadline (for example the Scan_Deadline), combined with the 5 s limit. */
  signal?: AbortSignal;
  /** Cache lifetime override in milliseconds. Defaults to Cache_TTL. */
  ttlMs?: number;
  /** Per-request limit override in milliseconds. Defaults to 5000. */
  timeoutMs?: number;
  /**
   * Optional reducer applied to the parsed body before it is cached. Its return
   * value is what `fetchJson` returns and caches, so a large raw document can be
   * garbage collected after reduction. A `null` result, or a throw, becomes
   * `{ status: "error" }`. Without it the parsed body is returned as is.
   */
  reduce?: (data: unknown) => T | null;
};

const defaultTransport: Transport = (input, init) => fetch(input, init);

/** Pure mapping from an HTTP status (and rate-limit header) to a failure status. */
export function classifyHttpFailure(
  status: number,
  rateLimitRemaining: string | null,
): Exclude<SourceStatus, "ok" | "not_applicable"> {
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 403 && rateLimitRemaining !== null && rateLimitRemaining.trim() === "0") {
    return "rate_limited";
  }
  return "error";
}

/**
 * Fetches `url` as JSON and returns a typed result. Never throws.
 *
 * `key` identifies the request in the cache. It must not contain secrets.
 */
export async function fetchJson<T>(
  key: string,
  url: string,
  init?: RequestInit,
  options: FetchJsonOptions<T> = {},
): Promise<Fetched<T>> {
  try {
    const cached = cacheGet<T>(key);
    if (cached !== undefined) return cached;

    const callerSignal = options.signal;
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    const signal =
      callerSignal === undefined ? timeoutSignal : AbortSignal.any([timeoutSignal, callerSignal]);

    const result = await requestJson<T>(
      url,
      init,
      signal,
      options.transport ?? defaultTransport,
      options.reduce,
    );

    if (result.status === "ok" || result.status === "not_found") {
      cacheSet(key, result, options.ttlMs);
    }
    return result;
  } catch {
    return { status: "error" };
  }
}

async function requestJson<T>(
  url: string,
  init: RequestInit | undefined,
  signal: AbortSignal,
  transport: Transport,
  reduce?: (data: unknown) => T | null,
): Promise<Fetched<T>> {
  if (signal.aborted) return { status: "timeout" };

  try {
    const response = await transport(url, { ...init, signal });

    if (!response.ok) {
      const status = classifyHttpFailure(
        response.status,
        response.headers.get("x-ratelimit-remaining"),
      );
      return { status };
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      // An abort while reading the body is a timeout; anything else is bad JSON.
      return signal.aborted ? { status: "timeout" } : { status: "error" };
    }
    if (reduce === undefined) return { status: "ok", data: data as T };

    let reduced: T | null;
    try {
      reduced = reduce(data);
    } catch {
      return { status: "error" };
    }
    return reduced === null ? { status: "error" } : { status: "ok", data: reduced };
  } catch (err) {
    return signal.aborted || isAbortError(err) ? { status: "timeout" } : { status: "error" };
  }
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    ((err as { name: unknown }).name === "AbortError" ||
      (err as { name: unknown }).name === "TimeoutError")
  );
}
