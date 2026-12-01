import type { RepoRef } from "@/lib/types";

export type { RepoRef };

export type RepoUrlResult =
  | { ok: true; ref: RepoRef }
  | { ok: false; reason: string };

const MAX_URL_LENGTH = 200;
const MAX_OWNER_LENGTH = 39;
const MAX_REPO_LENGTH = 100;
const GITHUB_HOST = "github.com";

/** ASCII letters, digits, and single hyphens that neither start nor end the name. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9]))*$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]+$/;
const SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//;
// eslint-disable-next-line no-control-regex
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

function reject(reason: string): RepoUrlResult {
  return { ok: false, reason };
}

/**
 * Total: never throws. Accepts `https://github.com/<owner>/<repo>` with an
 * optional trailing `.git`, a single trailing `/`, or both. Everything else is
 * rejected with a plain-text reason.
 *
 * A repository name that still ends in `.git` after the optional suffix is
 * removed (for example `repo.git.git`) is rejected. Otherwise the canonical URL
 * built from that name would be read back with a different repository name.
 */
export function validateRepoUrl(input: string): RepoUrlResult {
  if (typeof input !== "string") {
    return reject("The repository URL must be text");
  }
  if (input.length > MAX_URL_LENGTH) {
    return reject(`The repository URL is longer than ${MAX_URL_LENGTH} characters`);
  }
  if (input.length === 0) {
    return reject("The repository URL is empty");
  }
  if (WHITESPACE_OR_CONTROL.test(input)) {
    return reject("The repository URL must not contain whitespace or control characters");
  }

  const schemeMatch = SCHEME_PATTERN.exec(input);
  if (schemeMatch === null) {
    return reject("The repository URL must start with https://github.com/");
  }
  if (schemeMatch[1] !== "https") {
    return reject("Only https URLs are accepted");
  }

  // Everything after "https://": authority, then path/query/fragment.
  const afterScheme = input.slice(schemeMatch[0].length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  const remainder = authorityEnd === -1 ? "" : afterScheme.slice(authorityEnd);

  if (authority.includes("@")) {
    return reject("URLs with user credentials are not accepted");
  }
  if (authority.includes(":")) {
    const hostPart = authority.slice(0, authority.indexOf(":"));
    return reject(
      hostPart === GITHUB_HOST
        ? "URLs with a port are not accepted"
        : "Only github.com repositories are accepted",
    );
  }
  if (authority !== GITHUB_HOST) {
    return reject("Only github.com repositories are accepted");
  }

  if (remainder.includes("?")) {
    return reject("URLs with a query string are not accepted");
  }
  if (remainder.includes("#")) {
    return reject("URLs with a fragment are not accepted");
  }
  if (remainder.includes("%")) {
    return reject("URLs with percent-encoded characters are not accepted");
  }
  if (!remainder.startsWith("/")) {
    return reject("The repository URL must include an owner and a repository name");
  }

  let path = remainder.slice(1);
  if (path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  if (path.endsWith(".git")) {
    path = path.slice(0, -".git".length);
  }

  const segments = path.split("/");
  if (segments.length > 2) {
    return reject("The repository URL must not have path segments beyond owner and repository");
  }
  if (segments.length < 2) {
    return reject("The repository URL must include an owner and a repository name");
  }

  const [owner, repo] = segments as [string, string];

  if (owner.length === 0 || owner.length > MAX_OWNER_LENGTH || !OWNER_PATTERN.test(owner)) {
    return reject(
      `The owner must be 1 to ${MAX_OWNER_LENGTH} characters of letters, digits, and single hyphens, and must not start or end with a hyphen`,
    );
  }
  if (repo.length === 0 || repo.length > MAX_REPO_LENGTH || !REPO_PATTERN.test(repo)) {
    return reject(
      `The repository name must be 1 to ${MAX_REPO_LENGTH} characters of letters, digits, ".", "_", and "-"`,
    );
  }
  if (repo === "." || repo === "..") {
    return reject('The repository name must not be "." or ".."');
  }
  if (repo.endsWith(".git")) {
    return reject('The repository name must not end in ".git" after the optional ".git" suffix');
  }

  return { ok: true, ref: { owner, repo } };
}

/** Builds the canonical URL `https://github.com/<owner>/<repo>` for a ref. */
export function canonicalRepoUrl(ref: RepoRef): string {
  return `https://${GITHUB_HOST}/${ref.owner}/${ref.repo}`;
}
