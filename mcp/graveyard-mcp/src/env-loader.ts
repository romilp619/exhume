// Env_Loader: reads `<workspaceRoot>/.env.local` into the process environment
// at startup, so the server can pick up GITHUB_TOKEN without Kiro passing it.
//
// Rules:
// - Variables already set in the environment always win (Req 10.2).
// - A missing or unreadable file is ignored (Req 10.3).
// - Nothing is written to stdout or stderr here, so no value can leak (Req 10.5).
//   The token itself is only ever read later through `getGithubToken`.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type EnvMap = Record<string, string>;

const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** Assigns without ever triggering the `__proto__` setter. */
function setOwn(target: EnvMap, key: string, value: string): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function hasOwn(target: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

/** Strips matching surrounding quotes, or a trailing ` # comment` when unquoted. */
function parseValue(raw: string): string {
  const value = raw.trim();
  const first = value.charAt(0);
  if (first === '"' || first === "'") {
    const close = value.indexOf(first, 1);
    if (close !== -1) return value.slice(1, close);
    return value; // unterminated quote: keep the text as written
  }
  const comment = value.search(/\s#/);
  return (comment === -1 ? value : value.slice(0, comment)).trim();
}

/**
 * Parses `.env` text into a map. Understands `KEY=value` lines, `export KEY=value`,
 * `#` comment lines, blank lines, and single or double quotes around a value.
 * Lines that do not fit are skipped. Never throws.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const result: EnvMap = {};
  if (typeof text !== "string") return result;
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const body = line.replace(/^export\s+/, "");
    const eq = body.indexOf("=");
    if (eq === -1) continue;
    const key = body.slice(0, eq).trim();
    if (!KEY_PATTERN.test(key)) continue;
    setOwn(result, key, parseValue(body.slice(eq + 1)));
  }
  return result;
}

/**
 * Returns a new map holding every defined existing value unchanged, plus each
 * parsed key the existing map does not have. Existing values are never replaced.
 */
export function mergeEnv(
  existing: Readonly<Record<string, string | undefined>>,
  parsed: Readonly<Record<string, string>>,
): Record<string, string> {
  const merged: EnvMap = {};
  for (const key of Object.keys(existing)) {
    const value = existing[key];
    if (value !== undefined) setOwn(merged, key, value);
  }
  for (const key of Object.keys(parsed)) {
    if (!hasOwn(merged, key)) setOwn(merged, key, parsed[key] as string);
  }
  return merged;
}

/**
 * Reads `<workspaceRoot>/.env.local` and adds each variable that `env` does not
 * already have. A missing or unreadable file changes nothing. Writes no output.
 */
export function loadEnvLocal(
  workspaceRoot: string,
  env: Record<string, string | undefined> = process.env,
): void {
  let text: string;
  try {
    text = readFileSync(path.join(workspaceRoot, ".env.local"), "utf8");
  } catch {
    return;
  }
  const merged = mergeEnv(env, parseEnvFile(text));
  for (const key of Object.keys(merged)) {
    if (env[key] === undefined) env[key] = merged[key];
  }
}

/**
 * The workspace root, two levels above `mcp/graveyard-mcp/`. Resolved from this
 * file's location (`mcp/graveyard-mcp/src/`), not from the current directory.
 */
export function resolveWorkspaceRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "..", "..", "..");
}
