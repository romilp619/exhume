/**
 * GitHub_Client.
 *
 * `isAllowedGithubUrl` is the pure allowlist of the GitHub_Redirect_Policy.
 * `followGithubRequest` is the single helper that applies the whole policy to
 * a GitHub_Request_Chain, and both `lookupRepo` and `fetchRootManifest` call it
 * so the two chains cannot drift apart (Req 9.15):
 *
 * - `redirect: "manual"`; only 301/302/307 with a `Location` are followed.
 * - A `Location` is followed only when `isAllowedGithubUrl` accepts it; a
 *   rejected `Location` is never requested (Req 9.12, 2.10).
 * - At most 3 redirects per chain (Req 9.11, 2.8).
 * - One `AbortSignal.timeout(5000)` covers the first request and every hop
 *   (Req 9.13, 10.1), optionally combined with the scan deadline.
 * - `Authorization: Bearer <token>` is computed per hop and attached only when
 *   that hop's URL passes `isAllowedGithubUrl` (Req 9.16).
 *
 * The token is passed in by the caller (`getGithubToken()`); this module never
 * reads `process.env`, never logs, and never puts the token in a cache key or
 * a result (Req 10.8).
 *
 * Manifest size (Req 2.4): `fetchRootManifest` reads at most
 * `MAX_UPLOAD_BYTES + 1` bytes of the body so a huge file cannot exhaust
 * memory. When the file is larger, the `ok` text is the truncated prefix, which
 * is still over the limit once re-encoded, so the route handler's
 * `validateUpload(new TextEncoder().encode(text))` rejects it with the 512 KiB
 * message. The limit message itself lives in `validateUpload`.
 */

import { cacheGet, cacheSet } from "@/lib/clients/cache";
import { classifyHttpFailure, REQUEST_TIMEOUT_MS } from "@/lib/clients/http";
import type { Transport } from "@/lib/clients/http";
import { encodePathSegment, isDotSegment } from "@/lib/clients/url-encode";
import type { Fetched, GithubRepo, RepoRef } from "@/lib/types";
import { MAX_UPLOAD_BYTES } from "@/lib/validation/upload";

const ALLOWED_PROTOCOL = "https:";
const ALLOWED_HOST = "api.github.com";
const API_ORIGIN = "https://api.github.com";

/** Redirects followed per GitHub_Request_Chain (GitHub_Redirect_Policy rule c). */
export const MAX_REDIRECTS = 3;

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 307]);

/**
 * Pure. True only for an `https` URL on host `api.github.com`, on the default
 * port, with no username or password. Never throws: unparseable input is false.
 *
 * `URL` drops an explicit default port (`:443`), so `port` is empty exactly
 * when the default port is in use.
 */
export function isAllowedGithubUrl(url: string): boolean {
  if (typeof url !== "string") {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === ALLOWED_PROTOCOL &&
    parsed.hostname === ALLOWED_HOST &&
    parsed.port === "" &&
    parsed.username === "" &&
    parsed.password === ""
  );
}

// ---------------------------------------------------------------------------
// followGithubRequest: the single GitHub_Redirect_Policy helper
// ---------------------------------------------------------------------------

export type FollowGithubOptions = {
  /** `GITHUB_TOKEN` from the caller, or undefined for unauthenticated requests. */
  token?: string | undefined;
  /** Replaces the network. Defaults to the global `fetch`. */
  transport?: Transport;
  /** Caller deadline (for example the Scan_Deadline), combined with the 5 s limit. */
  signal?: AbortSignal;
  /** Chain time limit override in milliseconds. Defaults to 5000. */
  timeoutMs?: number;
};

/** Outcome of one GitHub_Request_Chain. Never thrown. */
export type FollowGithubOutcome =
  /** The final, non-followed response. `signal` is the chain's shared deadline. */
  | { kind: "response"; response: Response; signal: AbortSignal }
  | { kind: "too_many_redirects" }
  | { kind: "unsupported_redirect" }
  | { kind: "timeout" }
  | { kind: "error" };

const defaultTransport: Transport = (input, init) => fetch(input, init);

function isAbortError(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("name" in err)) return false;
  const name = (err as { name: unknown }).name;
  return name === "AbortError" || name === "TimeoutError";
}

/** Releases the body of a response we are not going to read. Never throws. */
function discardBody(response: Response): void {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // Nothing to release.
  }
}

/**
 * Runs one GitHub_Request_Chain under the GitHub_Redirect_Policy. Never throws.
 *
 * The caller owns `init.method` and non-auth headers; `redirect`, `signal`, and
 * `Authorization` are always set by this helper.
 */
export async function followGithubRequest(
  url: string,
  init: RequestInit | undefined,
  options: FollowGithubOptions = {},
): Promise<FollowGithubOutcome> {
  let signal: AbortSignal;
  try {
    const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS);
    signal =
      options.signal === undefined
        ? timeoutSignal
        : AbortSignal.any([timeoutSignal, options.signal]);
  } catch {
    return { kind: "error" };
  }

  const transport = options.transport ?? defaultTransport;
  const token = options.token;

  try {
    let current = url;
    let redirects = 0;

    for (;;) {
      if (signal.aborted) return { kind: "timeout" };

      const headers = new Headers(init?.headers);
      headers.delete("authorization");
      if (token !== undefined && token !== "" && isAllowedGithubUrl(current)) {
        headers.set("Authorization", `Bearer ${token}`);
      }

      const response = await transport(current, {
        ...init,
        headers,
        redirect: "manual",
        signal,
      });

      const location = REDIRECT_STATUSES.has(response.status)
        ? response.headers.get("location")
        : null;
      if (location === null || location.trim() === "") {
        return { kind: "response", response, signal };
      }
      discardBody(response);

      let next: string;
      try {
        next = new URL(location, current).href;
      } catch {
        return { kind: "unsupported_redirect" };
      }
      // The allowlist is checked before the hop budget: a disallowed Location
      // is unsupported however many redirects came before it.
      if (!isAllowedGithubUrl(next)) return { kind: "unsupported_redirect" };
      if (redirects >= MAX_REDIRECTS) return { kind: "too_many_redirects" };

      redirects += 1;
      current = next;
    }
  } catch (err) {
    return signal.aborted || isAbortError(err) ? { kind: "timeout" } : { kind: "error" };
  }
}

// ---------------------------------------------------------------------------
// GithubClient
// ---------------------------------------------------------------------------

export type ManifestFetchResult =
  | { status: "ok"; text: string } // raw package.json text
  | { status: "not_found" } // contents endpoint 404 (repo missing OR file missing)
  | { status: "rate_limited" } // Req 2.5
  | { status: "too_many_redirects" } // Req 2.9
  | { status: "unsupported_redirect" } // Req 2.11
  | { status: "unreachable" }; // timeout / network / 5xx / other failure (Req 2.13)

export interface GithubClient {
  /** One Repo_Lookup per repository per scan. Never throws. */
  lookupRepo(ref: RepoRef): Promise<Fetched<GithubRepo>>;
  /** One Manifest_Fetch of the root package.json. Never throws. */
  fetchRootManifest(ref: RepoRef): Promise<ManifestFetchResult>;
}

export type GithubClientOptions = {
  /** Replaces the network. Defaults to the global `fetch`. */
  transport?: Transport;
  /** Scan deadline, combined with each chain's own 5 s limit. */
  signal?: AbortSignal;
  /** Chain time limit override in milliseconds. Defaults to 5000. */
  timeoutMs?: number;
  /**
   * Use the process-wide TTL cache for `ok` and `not_found` Repo_Lookups
   * (Req 10.6, 10.7). Defaults to true. Tests that count requests should pass
   * false or call `clearCache()` so earlier tests cannot satisfy a lookup.
   */
  cache?: boolean;
};

function repoKey(ref: RepoRef): string {
  return `${ref.owner}/${ref.repo}`.toLowerCase();
}

function repoCacheKey(key: string): string {
  return `github:repo:${key}`;
}

function repoApiUrl(ref: RepoRef): string {
  return `${API_ORIGIN}/repos/${encodePathSegment(ref.owner)}/${encodePathSegment(ref.repo)}`;
}

/** "." and ".." are never valid owners or repos, and a URL parser would
 *  collapse them out of the path, so no request is sent for them. */
function hasDotSegment(ref: RepoRef): boolean {
  return isDotSegment(ref.owner) || isDotSegment(ref.repo);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Narrows the GitHub `GET /repos/{owner}/{repo}` body to the fields we use. */
function parseRepoBody(body: unknown): GithubRepo | null {
  if (!isRecord(body)) return null;
  const { archived, pushed_at: pushedAt, full_name: fullName } = body;
  if (typeof archived !== "boolean") return null;
  if (typeof pushedAt !== "string" || pushedAt === "") return null;
  if (typeof fullName !== "string" || fullName === "") return null;
  return { archived, pushedAt, fullName };
}

/** Reads at most `limit` bytes of a body and decodes them as UTF-8 (lossy). */
async function readCappedText(response: Response, limit: number): Promise<string> {
  const body = response.body;
  if (body === null) return "";

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }

  const bytes = new Uint8Array(Math.min(total, limit));
  let offset = 0;
  for (const chunk of chunks) {
    const room = bytes.byteLength - offset;
    if (room <= 0) break;
    const part = chunk.byteLength > room ? chunk.subarray(0, room) : chunk;
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/**
 * Creates a GitHub_Client bound to one scan. It owns the per-scan lookup memo,
 * so every dependency that resolves to the same repository, directly or after
 * a rename, shares one Repo_Lookup (Req 9.2, 9.14). Create a new client per
 * scan; nothing is shared between clients except the TTL cache.
 */
export function createGithubClient(
  token: string | undefined,
  options: GithubClientOptions = {},
): GithubClient {
  const useCache = options.cache ?? true;
  /** Lower-cased `owner/repo` (requested key or a final `full_name`) -> lookup. */
  const lookups = new Map<string, Promise<Fetched<GithubRepo>>>();
  let rateLimited = false;

  const follow = (url: string, init: RequestInit): Promise<FollowGithubOutcome> =>
    followGithubRequest(url, init, {
      token,
      ...(options.transport !== undefined ? { transport: options.transport } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });

  /** Registers a successful result under its final `full_name` alias too. */
  const recordAlias = (data: GithubRepo): void => {
    const alias = data.fullName.toLowerCase();
    if (!lookups.has(alias)) {
      lookups.set(alias, Promise.resolve<Fetched<GithubRepo>>({ status: "ok", data }));
    }
  };

  const performLookup = async (ref: RepoRef, key: string): Promise<Fetched<GithubRepo>> => {
    if (hasDotSegment(ref)) return { status: "not_found" };
    if (useCache) {
      const cached = cacheGet<GithubRepo>(repoCacheKey(key));
      if (cached !== undefined) return cached;
    }
    if (rateLimited) return { status: "rate_limited" };

    const outcome = await follow(repoApiUrl(ref), {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
    });

    switch (outcome.kind) {
      case "timeout":
        return { status: "timeout" };
      case "too_many_redirects":
      case "unsupported_redirect":
      case "error":
        return { status: "error" };
      case "response":
        break;
    }

    const { response, signal } = outcome;
    if (!response.ok) {
      discardBody(response);
      const status = classifyHttpFailure(
        response.status,
        response.headers.get("x-ratelimit-remaining"),
      );
      if (status === "rate_limited") rateLimited = true;
      const failed: Fetched<GithubRepo> = { status };
      if (useCache) cacheSet(repoCacheKey(key), failed);
      return failed;
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return signal.aborted ? { status: "timeout" } : { status: "error" };
    }
    const data = parseRepoBody(body);
    if (data === null) return { status: "error" };

    const result: Fetched<GithubRepo> = { status: "ok", data };
    if (useCache) cacheSet(repoCacheKey(key), result);
    return result;
  };

  const lookupRepo = (ref: RepoRef): Promise<Fetched<GithubRepo>> => {
    const key = repoKey(ref);
    const existing = lookups.get(key);
    if (existing !== undefined) return existing;

    const pending = performLookup(ref, key).then(
      (result) => {
        if (result.status === "ok") recordAlias(result.data);
        return result;
      },
      (): Fetched<GithubRepo> => ({ status: "error" }),
    );
    lookups.set(key, pending);
    return pending;
  };

  const fetchRootManifest = async (ref: RepoRef): Promise<ManifestFetchResult> => {
    if (hasDotSegment(ref)) return { status: "not_found" };
    if (rateLimited) return { status: "rate_limited" };

    const outcome = await follow(`${repoApiUrl(ref)}/contents/package.json`, {
      method: "GET",
      headers: { Accept: "application/vnd.github.raw+json" },
    });

    switch (outcome.kind) {
      case "too_many_redirects":
        return { status: "too_many_redirects" };
      case "unsupported_redirect":
        return { status: "unsupported_redirect" };
      case "timeout":
      case "error":
        return { status: "unreachable" };
      case "response":
        break;
    }

    const { response } = outcome;
    if (!response.ok) {
      discardBody(response);
      const status = classifyHttpFailure(
        response.status,
        response.headers.get("x-ratelimit-remaining"),
      );
      if (status === "not_found") return { status: "not_found" };
      if (status === "rate_limited") {
        rateLimited = true;
        return { status: "rate_limited" };
      }
      return { status: "unreachable" };
    }

    try {
      const text = await readCappedText(response, MAX_UPLOAD_BYTES + 1);
      return { status: "ok", text };
    } catch {
      return { status: "unreachable" };
    }
  };

  return { lookupRepo, fetchRootManifest };
}
