/**
 * Process-wide TTL cache for external API responses (Req 10.6, 10.7, 10.8).
 *
 * Only `ok` and `not_found` results are stored. Transient failures
 * (`rate_limited`, `timeout`, `error`) and `not_applicable` are never cached,
 * so a later scan retries them. Callers must build keys from the request
 * (source, package name, version), never from secrets such as the GitHub token.
 */

import type { Fetched } from "@/lib/types";

/** Cache_TTL: how long a cached response is reused across scans (1 hour). */
export const CACHE_TTL_MS = 60 * 60 * 1000;

type Entry = { value: Fetched<unknown>; expiresAt: number };

const entries = new Map<string, Entry>();

let now: () => number = Date.now;

function isCacheable(value: Fetched<unknown>): boolean {
  return value.status === "ok" || value.status === "not_found";
}

/**
 * Returns the cached result for `key`, or `undefined` when there is none or it
 * has expired (an expired entry is removed). An entry written with `ttlMs` is
 * valid while `clock() < writeTime + ttlMs`.
 */
export function cacheGet<T>(key: string): Fetched<T> | undefined {
  const entry = entries.get(key);
  if (entry === undefined) return undefined;

  if (now() >= entry.expiresAt) {
    entries.delete(key);
    return undefined;
  }
  return entry.value as Fetched<T>;
}

/**
 * Stores `value` under `key` for `ttlMs` milliseconds. Results whose status is
 * not `ok` or `not_found` are ignored, as is a non-positive or non-finite TTL.
 */
export function cacheSet<T>(key: string, value: Fetched<T>, ttlMs: number = CACHE_TTL_MS): void {
  if (!isCacheable(value)) return;
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) return;

  entries.set(key, { value, expiresAt: now() + ttlMs });
}

/** Test hook: replaces the clock (milliseconds). Call with no argument to restore `Date.now`. */
export function setCacheClock(clock: () => number = Date.now): void {
  now = clock;
}

/** Test hook: removes every entry. */
export function clearCache(): void {
  entries.clear();
}
