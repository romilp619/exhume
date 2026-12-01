import type { RepoRef } from "@/lib/types";
import { canonicalRepoUrl, validateRepoUrl } from "@/lib/parsers/repo-url";

const MAX_REPOSITORY_LENGTH = 200;
// eslint-disable-next-line no-control-regex
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

/**
 * Forms that carry a `<owner>/<repo>` path after a fixed GitHub prefix.
 * Scheme and host match case-insensitively; owner and repo keep their case.
 */
const PREFIXED_FORMS: readonly RegExp[] = [
  /^(?:git\+)?https:\/\/github\.com\/(.+)$/i,
  /^git:\/\/github\.com\/(.+)$/i,
  /^(?:git\+)?ssh:\/\/git@github\.com\/(.+)$/i,
  /^git@github\.com:(.+)$/i,
  /^github:(.+)$/i,
];

/** `owner/repo` shorthand: no scheme, no colon, no credentials. */
const SHORTHAND = /^[^/:@\s]+\/[^/:@\s]+$/;

/** Reads the URL text out of the npm `repository` field (string or `{ type, url }`). */
function repositoryText(repository: unknown): string | null {
  if (typeof repository === "string") {
    return repository;
  }
  if (typeof repository === "object" && repository !== null && !Array.isArray(repository)) {
    const url = (repository as { url?: unknown }).url;
    return typeof url === "string" ? url : null;
  }
  return null;
}

/** Extracts the raw `owner/repo[.git][/]` path from a supported GitHub form. */
function githubPath(text: string): string | null {
  for (const form of PREFIXED_FORMS) {
    const match = form.exec(text);
    if (match !== null) {
      return match[1] as string;
    }
  }
  return SHORTHAND.test(text) ? text : null;
}

/**
 * Pure and total: never throws. Reads the npm `repository` field (a string or
 * `{ type, url }`) and returns the GitHub owner and repo, or `null` when the
 * field is absent, malformed, or not on `github.com`.
 *
 * Supported forms: `https://`, `git+https://`, `git://`, `git+ssh://git@github.com/`,
 * `ssh://git@github.com/`, `git@github.com:`, `github:owner/repo`, and `owner/repo`,
 * each with an optional `.git` suffix, one trailing `/`, and a `#fragment`
 * (for example `#v1.0.0`), which is ignored.
 *
 * The result is revalidated with `validateRepoUrl(canonicalRepoUrl(ref))`, so only
 * refs that pass the Repo_URL_Validator rules are returned (Req 7.5, 7.6).
 */
export function extractGithubRepo(repository: unknown): RepoRef | null {
  try {
    const raw = repositoryText(repository);
    if (raw === null) {
      return null;
    }

    let text = raw.trim();
    if (text.length === 0 || text.length > MAX_REPOSITORY_LENGTH) {
      return null;
    }

    const fragmentStart = text.indexOf("#");
    if (fragmentStart !== -1) {
      text = text.slice(0, fragmentStart);
    }
    if (WHITESPACE_OR_CONTROL.test(text)) {
      return null;
    }

    let path = githubPath(text);
    if (path === null) {
      return null;
    }
    if (path.endsWith("/")) {
      path = path.slice(0, -1);
    }
    if (path.endsWith(".git")) {
      path = path.slice(0, -".git".length);
    }

    const segments = path.split("/");
    if (segments.length !== 2) {
      return null;
    }
    const [owner, repo] = segments as [string, string];

    const validated = validateRepoUrl(canonicalRepoUrl({ owner, repo }));
    return validated.ok ? validated.ref : null;
  } catch {
    return null;
  }
}
