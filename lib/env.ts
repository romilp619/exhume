// Server-only environment access. Never import this module from a client
// component, and never expose its values through a NEXT_PUBLIC_ variable.

/**
 * Reads `process.env.GITHUB_TOKEN`.
 *
 * Returns `undefined` when the variable is unset, empty, or only whitespace,
 * so callers can treat "no token" as a single case. Surrounding whitespace
 * (such as a trailing newline from a `.env` file) is trimmed. The value is
 * never logged.
 */
export function getGithubToken(): string | undefined {
  const raw = process.env.GITHUB_TOKEN;
  if (raw === undefined) return undefined;
  const token = raw.trim();
  return token === "" ? undefined : token;
}
