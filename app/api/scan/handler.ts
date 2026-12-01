/**
 * Scan_API request handler: the trust boundary of the graveyard scan.
 *
 * `createScanHandler(deps)` returns `(request: Request) => Promise<Response>`.
 * Everything with side effects (rate limiter, network transport, token, clock,
 * haunted-manifest loader) is injected, so integration tests run without a
 * network. `route.ts` wires the real dependencies. This file imports nothing
 * from Next.js.
 *
 * Request kinds (chosen by `Content-Type`):
 * - `application/json` with `{ "example": true }`: the Haunted_Example. Any
 *   other field in the body is ignored (Req 18.5).
 * - `application/json` with `{ "repoUrl": "<url>" }`: scan a GitHub repository.
 * - `multipart/form-data` with a `file` field: scan an uploaded package.json.
 *
 * Order (Req 19.1): rate limit, then input validation, then any external call.
 * Every rejection is JSON `{ "error": "<plain text>" }`. A successful scan is
 * the `ScanResult` as JSON. Nothing is kept after the response is built
 * (Req 3.6, 13.6), nothing is logged, and no secret, stack, or upstream detail
 * reaches a response (tech.md rule 3).
 */

import { readFile } from "node:fs/promises";
import path from "node:path";

import { createClientBundle, type ClientBundle } from "@/lib/clients/bundle";
import type { ManifestFetchResult } from "@/lib/clients/github";
import type { Transport } from "@/lib/clients/http";
import { getGithubToken } from "@/lib/env";
import { parseManifest } from "@/lib/parsers/package-json";
import { validateRepoUrl } from "@/lib/parsers/repo-url";
import { clientKeyFromHeaders, type RateLimiter } from "@/lib/rate-limit";
import { runScan } from "@/lib/scan";
import type { DependencyManifest, RepoRef } from "@/lib/types";
import { MAX_UPLOAD_BYTES, validateUpload } from "@/lib/validation/upload";

/** Scan_Deadline in milliseconds (Req 13.1). */
export const SCAN_DEADLINE_MS = 10_000;

/** Largest Dependency_Manifest the scan accepts (Req 4.10). */
export const MAX_DEPENDENCIES = 300;

/** Largest JSON request body read. A repo URL is at most 200 characters. */
const MAX_JSON_BODY_BYTES = 16 * 1024;

/** Allowance for multipart boundaries and headers around a 512 KiB file. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

export const MESSAGES = {
  rateLimited: "Too many scans, try again in a minute",
  repoNotFound: "Repository not found or not public",
  noPackageJson: "No package.json found at the repository root",
  githubRateLimited:
    "GitHub rate limit reached, so the repository's package.json could not be fetched. Upload your package.json instead",
  tooManyRedirects: "GitHub redirected this repository too many times",
  unsupportedRedirect: "GitHub redirected this repository to an unsupported location",
  githubUnreachable: "Could not reach GitHub, try again or upload your package.json instead",
  tooLarge: "The request is larger than the 512 KiB limit for a package.json",
  unsupportedRequest:
    "Unsupported request. Send a repository URL as JSON, upload a package.json file, or use the haunted example",
  invalidBody: "The request body is not valid JSON",
  missingRepoUrl: "A repository URL is required",
  missingFile: "No package.json file was uploaded",
  tooManyDependencies: `This package.json declares more than ${MAX_DEPENDENCIES} dependencies, which is over the ${MAX_DEPENDENCIES}-dependency limit`,
  unexpected: "Something went wrong while scanning, please try again",
} as const;

export type CreateClientsOptions = {
  /** `GITHUB_TOKEN`, or undefined for unauthenticated GitHub requests. */
  token: string | undefined;
  /** Aborted when the scan deadline passes or the scan ends. */
  signal: AbortSignal;
};

export type ScanHandlerDeps = {
  /** Scan_Rate_Limiter, shared across requests by `route.ts`. */
  rateLimiter: RateLimiter;
  /** Replaces the network for the default client factory. Ignored when `createClients` is given. */
  transport?: Transport;
  /**
   * Builds the per-scan client bundle. Called at most once per request, and
   * only after the input has been validated. Defaults to `createClientBundle`
   * with `transport`.
   */
  createClients?: (options: CreateClientsOptions) => ClientBundle;
  /** Reads `GITHUB_TOKEN`. Defaults to `getGithubToken` from `lib/env.ts`. */
  getToken?: () => string | undefined;
  /** Clock for Scan_Time. Defaults to `new Date()`. */
  now?: () => Date;
  /** Scan_Deadline in milliseconds. Defaults to {@link SCAN_DEADLINE_MS}. */
  deadlineMs?: number;
  /** Returns the text of the bundled Haunted_Example_Manifest. Defaults to reading `lib/haunted-example.json`. */
  loadHauntedManifest?: () => Promise<string>;
};

// ---------------------------------------------------------------------------
// Responses

function json(status: number, body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function fail(status: number, error: string): Response {
  return json(status, { error });
}

// ---------------------------------------------------------------------------
// Input reading

/**
 * Reads at most `limit` bytes of the request body. Returns null when the body
 * is larger, checking `Content-Length` first and then counting streamed bytes
 * so a missing or false `Content-Length` cannot exhaust memory.
 */
async function readBodyCapped(request: Request, limit: number): Promise<Uint8Array | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > limit) return null;
  }

  const body = request.body;
  if (body === null) return new Uint8Array(0);

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ScanInput =
  | { kind: "example" }
  | { kind: "repo"; repoUrl: string }
  | { kind: "upload"; bytes: Uint8Array }
  | { kind: "reject"; response: Response };

function reject(status: number, error: string): ScanInput {
  return { kind: "reject", response: fail(status, error) };
}

async function readJsonInput(request: Request): Promise<ScanInput> {
  const bytes = await readBodyCapped(request, MAX_JSON_BODY_BYTES);
  if (bytes === null) return reject(413, MESSAGES.tooLarge);

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8").decode(bytes));
  } catch {
    return reject(400, MESSAGES.invalidBody);
  }
  if (!isRecord(parsed)) return reject(400, MESSAGES.invalidBody);

  // The example flag wins and every other field is ignored (Req 18.5).
  if (Object.hasOwn(parsed, "example") && parsed.example === true) return { kind: "example" };

  const repoUrl = Object.hasOwn(parsed, "repoUrl") ? parsed.repoUrl : undefined;
  if (typeof repoUrl !== "string") return reject(400, MESSAGES.missingRepoUrl);
  return { kind: "repo", repoUrl };
}

async function readUploadInput(request: Request): Promise<ScanInput> {
  const bytes = await readBodyCapped(request, MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES);
  if (bytes === null) return reject(413, MESSAGES.tooLarge);

  let form: FormData;
  try {
    // Re-wrapping the capped bytes lets the platform parse the multipart body.
    form = await new Response(bytes as BodyInit, {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData();
  } catch {
    return reject(400, MESSAGES.unsupportedRequest);
  }

  const file = form.get("file");
  if (!(file instanceof Blob)) return reject(400, MESSAGES.missingFile);
  return { kind: "upload", bytes: new Uint8Array(await file.arrayBuffer()) };
}

async function readInput(request: Request): Promise<ScanInput> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.startsWith("application/json")) return readJsonInput(request);
  if (contentType.startsWith("multipart/form-data")) return readUploadInput(request);
  return reject(415, MESSAGES.unsupportedRequest);
}

// ---------------------------------------------------------------------------
// Manifest pipeline

type ManifestOutcome =
  | { ok: true; manifest: DependencyManifest }
  | { ok: false; response: Response };

/** The shared upload pipeline: size/UTF-8 check, parse, dependency cap (Req 3, 4.10). */
function manifestFromBytes(bytes: Uint8Array): ManifestOutcome {
  const upload = validateUpload(bytes);
  if (!upload.ok) {
    const status = bytes.byteLength > MAX_UPLOAD_BYTES ? 413 : 400;
    return { ok: false, response: fail(status, upload.reason) };
  }

  const parsed = parseManifest(upload.text);
  if (!parsed.ok) return { ok: false, response: fail(422, parsed.reason) };

  if (parsed.manifest.dependencies.length > MAX_DEPENDENCIES) {
    return { ok: false, response: fail(422, MESSAGES.tooManyDependencies) };
  }
  return { ok: true, manifest: parsed.manifest };
}

/** Maps a non-ok Manifest_Fetch outcome to its Req 2.x message. */
function manifestFetchFailure(result: Exclude<ManifestFetchResult, { status: "ok" | "not_found" }>): Response {
  switch (result.status) {
    case "rate_limited":
      return fail(429, MESSAGES.githubRateLimited);
    case "too_many_redirects":
      return fail(502, MESSAGES.tooManyRedirects);
    case "unsupported_redirect":
      return fail(502, MESSAGES.unsupportedRedirect);
    case "unreachable":
      return fail(502, MESSAGES.githubUnreachable);
  }
}

/**
 * Fetches the root package.json of `ref`. A contents 404 cannot tell a missing
 * repository from a missing file, so a Repo_Lookup on the same client decides
 * (Req 2.2, 2.3) and warms that client's alias and archive caches.
 */
async function fetchRepoManifest(clients: ClientBundle, ref: RepoRef): Promise<ManifestOutcome> {
  const fetched = await clients.github.fetchRootManifest(ref);

  if (fetched.status === "ok") {
    // The size limit applies to the fetched text exactly as to an upload (Req 2.4).
    return manifestFromBytes(new TextEncoder().encode(fetched.text));
  }
  if (fetched.status !== "not_found") {
    return { ok: false, response: manifestFetchFailure(fetched) };
  }

  const lookup = await clients.github.lookupRepo(ref);
  switch (lookup.status) {
    case "ok":
      return { ok: false, response: fail(404, MESSAGES.noPackageJson) };
    case "not_found":
      return { ok: false, response: fail(404, MESSAGES.repoNotFound) };
    case "rate_limited":
      return { ok: false, response: fail(429, MESSAGES.githubRateLimited) };
    default:
      // timeout, error, or not_applicable: GitHub could not answer.
      return { ok: false, response: fail(502, MESSAGES.githubUnreachable) };
  }
}

// ---------------------------------------------------------------------------
// Defaults

/** Fixed location of the bundled Haunted_Example_Manifest. Never user-supplied (Req 18.5). */
function defaultLoadHauntedManifest(): Promise<string> {
  return readFile(path.join(process.cwd(), "lib", "haunted-example.json"), "utf-8");
}

// ---------------------------------------------------------------------------
// Handler

export function createScanHandler(deps: ScanHandlerDeps): (request: Request) => Promise<Response> {
  const getToken = deps.getToken ?? getGithubToken;
  const now = deps.now ?? ((): Date => new Date());
  const deadlineMs = deps.deadlineMs ?? SCAN_DEADLINE_MS;
  const loadHauntedManifest = deps.loadHauntedManifest ?? defaultLoadHauntedManifest;
  const createClients =
    deps.createClients ??
    ((options: CreateClientsOptions): ClientBundle =>
      createClientBundle({
        ...(deps.transport !== undefined ? { transport: deps.transport } : {}),
        token: options.token,
        signal: options.signal,
      }));

  async function handle(request: Request): Promise<Response> {
    // 1. Rate limit before anything else (Req 19.1, 19.2).
    if (!deps.rateLimiter.check(clientKeyFromHeaders(request.headers))) {
      return fail(429, MESSAGES.rateLimited);
    }

    // 2. Read the request and branch on its kind. No external request yet.
    const input = await readInput(request);
    if (input.kind === "reject") return input.response;

    // Aborted when the scan deadline passes and again when the scan ends.
    const scanAbort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      // 3. Validate and obtain a manifest.
      let repoRef: RepoRef | null = null;
      if (input.kind === "repo") {
        const validated = validateRepoUrl(input.repoUrl);
        if (!validated.ok) return fail(400, validated.reason);
        repoRef = validated.ref;
      }

      let outcome: ManifestOutcome;
      let clients: ClientBundle | null = null;
      const getClients = (): ClientBundle => {
        clients ??= createClients({ token: getToken(), signal: scanAbort.signal });
        return clients;
      };

      if (input.kind === "example") {
        const text = await loadHauntedManifest();
        outcome = manifestFromBytes(new TextEncoder().encode(text));
      } else if (input.kind === "upload") {
        outcome = manifestFromBytes(input.bytes);
      } else if (repoRef !== null) {
        outcome = await fetchRepoManifest(getClients(), repoRef);
      } else {
        return fail(400, MESSAGES.unsupportedRequest);
      }
      if (!outcome.ok) return outcome.response;

      // 4. Scan with the same per-scan client that fetched the manifest (Req 9.2).
      timer = setTimeout(() => scanAbort.abort(), deadlineMs);
      const result = await runScan(outcome.manifest, {
        deadlineMs,
        scanTime: now(),
        clients: getClients(),
      });
      return json(200, result);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      scanAbort.abort();
    }
  }

  return async (request: Request): Promise<Response> => {
    try {
      return await handle(request);
    } catch {
      // No stack, message, or upstream detail leaves the server (Req 14.7).
      return fail(500, MESSAGES.unexpected);
    }
  };
}
