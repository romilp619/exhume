/**
 * Shared manifest pipeline: turns uploaded bytes or a GitHub repository into a
 * `DependencyManifest`, or into a typed `ManifestFailure`.
 *
 * The web scan handler maps a failure to an HTTP status and the MCP server maps
 * it to a plain-text tool error, so the messages live here once. Parsing and
 * validation are pure. The only I/O is the GitHub fetch, done through an
 * injected `ClientBundle`.
 */

import type { ClientBundle } from "@/lib/clients/bundle";
import type { ManifestFetchResult } from "@/lib/clients/github";
import { parseManifest } from "@/lib/parsers/package-json";
import type { DependencyManifest, RepoRef } from "@/lib/types";
import { MAX_UPLOAD_BYTES, validateUpload } from "@/lib/validation/upload";

/**
 * Scan_Deadline in milliseconds (Req 13.1). The longest dependency chain is one
 * packument (up to 30 s), then OSV and GitHub in parallel (up to 5 s), which is
 * 35 s. The other 10 s covers queueing and parse headroom. Anything unsettled
 * at the deadline is recorded as `timeout`.
 */
export const SCAN_DEADLINE_MS = 45_000;

/** Largest Dependency_Manifest the scan accepts (Req 4.10). */
export const MAX_DEPENDENCIES = 300;

/** Failure kinds. The web handler ties each to one HTTP status. */
export type ManifestFailureKind =
  | "too_large"
  | "invalid_upload"
  | "invalid_manifest"
  | "too_many_dependencies"
  | "repo_not_found"
  | "no_package_json"
  | "github_rate_limited"
  | "too_many_redirects"
  | "unsupported_redirect"
  | "github_unreachable";

export type ManifestFailure = { kind: ManifestFailureKind; message: string };

export type ManifestResult =
  | { ok: true; manifest: DependencyManifest }
  | { ok: false; failure: ManifestFailure };

/** Kinds whose message is fixed. The other three carry the validator's own reason. */
export type FixedMessageKind = Exclude<
  ManifestFailureKind,
  "too_large" | "invalid_upload" | "invalid_manifest"
>;

/** The plain-text message for every fixed-message pipeline failure. */
export const MANIFEST_MESSAGES: Record<FixedMessageKind, string> = {
  repo_not_found: "Repository not found or not public",
  no_package_json: "No package.json found at the repository root",
  github_rate_limited:
    "GitHub rate limit reached, so the repository's package.json could not be fetched. Upload your package.json instead",
  too_many_redirects: "GitHub redirected this repository too many times",
  unsupported_redirect: "GitHub redirected this repository to an unsupported location",
  github_unreachable: "Could not reach GitHub, try again or upload your package.json instead",
  too_many_dependencies: `This package.json declares more than ${MAX_DEPENDENCIES} dependencies, which is over the ${MAX_DEPENDENCIES}-dependency limit`,
};

function failure(kind: ManifestFailureKind, message: string): ManifestResult {
  return { ok: false, failure: { kind, message } };
}

function fixedFailure(kind: FixedMessageKind): ManifestResult {
  return failure(kind, MANIFEST_MESSAGES[kind]);
}

/** The shared upload pipeline: size/UTF-8 check, parse, dependency cap (Req 3, 4.10). */
export function manifestFromBytes(bytes: Uint8Array): ManifestResult {
  const upload = validateUpload(bytes);
  if (!upload.ok) {
    const kind = bytes.byteLength > MAX_UPLOAD_BYTES ? "too_large" : "invalid_upload";
    return failure(kind, upload.reason);
  }

  const parsed = parseManifest(upload.text);
  if (!parsed.ok) return failure("invalid_manifest", parsed.reason);

  if (parsed.manifest.dependencies.length > MAX_DEPENDENCIES) {
    return fixedFailure("too_many_dependencies");
  }
  return { ok: true, manifest: parsed.manifest };
}

/** Maps a non-ok Manifest_Fetch outcome to its Req 2.x failure. */
function manifestFetchFailure(
  result: Exclude<ManifestFetchResult, { status: "ok" | "not_found" }>,
): ManifestResult {
  switch (result.status) {
    case "rate_limited":
      return fixedFailure("github_rate_limited");
    case "too_many_redirects":
      return fixedFailure("too_many_redirects");
    case "unsupported_redirect":
      return fixedFailure("unsupported_redirect");
    case "unreachable":
      return fixedFailure("github_unreachable");
  }
}

/**
 * Fetches the root package.json of `ref`. A contents 404 cannot tell a missing
 * repository from a missing file, so a Repo_Lookup on the same client decides
 * (Req 2.2, 2.3) and warms that client's alias and archive caches.
 */
export async function fetchRepoManifest(
  clients: ClientBundle,
  ref: RepoRef,
): Promise<ManifestResult> {
  const fetched = await clients.github.fetchRootManifest(ref);

  if (fetched.status === "ok") {
    // The size limit applies to the fetched text exactly as to an upload (Req 2.4).
    return manifestFromBytes(new TextEncoder().encode(fetched.text));
  }
  if (fetched.status !== "not_found") {
    return manifestFetchFailure(fetched);
  }

  const lookup = await clients.github.lookupRepo(ref);
  switch (lookup.status) {
    case "ok":
      return fixedFailure("no_package_json");
    case "not_found":
      return fixedFailure("repo_not_found");
    case "rate_limited":
      return fixedFailure("github_rate_limited");
    default:
      // timeout, error, or not_applicable: GitHub could not answer.
      return fixedFailure("github_unreachable");
  }
}
