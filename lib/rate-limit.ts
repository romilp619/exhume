/**
 * Scan_Rate_Limiter: a best-effort, in-memory sliding-window counter keyed by
 * Client_IP. Counts live in the memory of one server instance only.
 */

export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 10;

/** Key shared by every request whose Client_IP cannot be determined. */
export const UNDETERMINED_CLIENT_KEY = "undetermined-client";

export interface RateLimiter {
  /**
   * Counts one scan request for `key`. Returns true and records the request
   * when fewer than 10 requests from `key` fall within the last 60 seconds;
   * returns false (and records nothing) otherwise.
   */
  check(key: string): boolean;
}

/**
 * Creates a limiter over a `Map<string, number[]>` of request timestamps.
 * `now` is the injected clock (milliseconds); it defaults to `Date.now`.
 */
export function createRateLimiter(now: () => number = Date.now): RateLimiter {
  const requests = new Map<string, number[]>();

  return {
    check(key: string): boolean {
      const current = now();
      const cutoff = current - RATE_LIMIT_WINDOW_MS;

      // Keep only requests strictly newer than 60 s; a request exactly 60 s old is evicted.
      const recent = (requests.get(key) ?? []).filter((t) => t > cutoff);

      if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
        requests.set(key, recent);
        return false;
      }

      recent.push(current);
      requests.set(key, recent);
      return true;
    },
  };
}

/**
 * Derives the rate-limit key from request headers: the trimmed first
 * `x-forwarded-for` entry, or one shared key when it is absent or empty.
 */
export function clientKeyFromHeaders(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded === null) return UNDETERMINED_CLIENT_KEY;

  const first = forwarded.split(",")[0]?.trim() ?? "";
  return first === "" ? UNDETERMINED_CLIENT_KEY : first;
}
