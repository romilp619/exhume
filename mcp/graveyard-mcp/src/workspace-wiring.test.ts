import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Wiring tests for task 10.5 (Requirements 10.6, 11.1, 11.2, 11.3, 12.1, 12.3 to 12.8).
//
// They read committed files only: `.kiro/settings/mcp.json`, the hook files, the Exorcist
// definition, `.gitignore`, and the files of `mcp/graveyard-mcp/`. They never read `.env.local`.
// The workspace root comes from this file's URL (src -> graveyard-mcp -> mcp -> root), never
// from the current directory.
//
// "No token strings" is checked in two ways, because test files in this package legitimately
// contain strings such as `ghp_` as inputs and patterns:
//
// 1. Token-like VALUES are forbidden in every file of `mcp/graveyard-mcp/` (node_modules
//    excluded) and in the three `.kiro` files: `ghp_` or `gho_` plus 36 alphanumerics,
//    `github_pat_` plus 20 or more word characters, and `GITHUB_TOKEN=` followed by a
//    non-empty value that is not a placeholder (`<your token>`, `${TOKEN}`, `...`, and so on).
// 2. The bare prefixes `ghp_`, `gho_`, `github_pat_` and `GITHUB_TOKEN=<value>` are forbidden
//    only in the committed config, agent, hook, and README files (see BARE_PREFIX_FILES). The
//    README may name `GITHUB_TOKEN` or show `GITHUB_TOKEN=<your token>`; it may not carry a prefix.
//
// The scanner self-tests build their fixtures by string concatenation, so this file's own
// source holds no token-like value and passes the scan it defines.

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PACKAGE_DIR = path.join(ROOT, "mcp", "graveyard-mcp");

const MCP_JSON = path.join(ROOT, ".kiro", "settings", "mcp.json");
const HOOKS_DIR = path.join(ROOT, ".kiro", "hooks");
const WATCHDOG = path.join(HOOKS_DIR, "dependency-watchdog.json");
const EXORCIST = path.join(ROOT, ".kiro", "agents", "exorcist.md");
const README = path.join(PACKAGE_DIR, "README.md");
const GITIGNORE = path.join(ROOT, ".gitignore");

function readText(file: string): string {
  return readFileSync(file, "utf8");
}

function readJson(file: string): unknown {
  return JSON.parse(readText(file)) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`${what} is not an object`);
  }
  return value;
}

// ---------------------------------------------------------------------------
// Token scanning (pure helpers)
// ---------------------------------------------------------------------------

const TOKEN_VALUE_PATTERNS: readonly RegExp[] = [
  /ghp_[A-Za-z0-9]{36,}/g,
  /gho_[A-Za-z0-9]{36,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
];

// A value after `GITHUB_TOKEN=` counts as a placeholder when it is a template, an angle or
// brace marker, an ellipsis, a run of x or *, or a word such as "your", "changeme", "example".
const PLACEHOLDER = /^(?:<|\$|\{|%|\.{3}|x+$|\*+$|your|changeme|placeholder|token|example|secret|value|redacted)/i;

const BARE_PREFIXES: readonly string[] = ["ghp_", "gho_", "github_pat_"];

// The assignment pattern is built from parts so that this file's own source does not hold the
// text `GITHUB_TOKEN=` followed by a non-placeholder character, which the scan would flag.
function assignmentPattern(): RegExp {
  return new RegExp("GITHUB_TOKEN" + "=[\"']?([^\\s\"'`]+)", "g");
}

/** Token-like values found in `text`, as the matched strings. Placeholders are not reported. */
export function findTokenValues(text: string): string[] {
  const found: string[] = [];
  for (const pattern of TOKEN_VALUE_PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      found.push(m[0]);
    }
  }
  for (const m of text.matchAll(assignmentPattern())) {
    const value = m[1];
    if (value !== undefined && !PLACEHOLDER.test(value)) {
      found.push(m[0]);
    }
  }
  return found;
}

/** Bare token prefixes and `GITHUB_TOKEN=<non-placeholder>` found in `text`. */
export function findBarePrefixes(text: string): string[] {
  const found = BARE_PREFIXES.filter((p) => text.includes(p));
  for (const m of text.matchAll(assignmentPattern())) {
    const value = m[1];
    if (value !== undefined && !PLACEHOLDER.test(value)) {
      found.push(m[0]);
    }
  }
  return found;
}

/** Every file below `dir`, skipping any directory named `node_modules`. */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out.sort();
}

function rel(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

// ---------------------------------------------------------------------------
// .gitignore matching (small subset of the gitignore rules, enough for this file)
// ---------------------------------------------------------------------------

function globToRegExp(glob: string): RegExp {
  let source = "";
  for (const ch of glob) {
    if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

function patternMatches(pattern: string, relPath: string): boolean {
  let p = pattern;
  let anchored = false;
  if (p.startsWith("/")) {
    anchored = true;
    p = p.slice(1);
  }
  if (p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  while (p.startsWith("**/")) {
    p = p.slice(3);
  }
  if (p.includes("/")) {
    anchored = true;
  }
  const re = globToRegExp(p);
  const parts = relPath.split("/");
  if (anchored) {
    return re.test(relPath);
  }
  return parts.some((part) => re.test(part));
}

/** True when `.gitignore` text ignores `relPath` or any of its parent directories. */
export function isGitIgnored(gitignore: string, relPath: string): boolean {
  const rules = gitignore
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  const parts = relPath.split("/");
  for (let i = 1; i <= parts.length; i += 1) {
    const prefix = parts.slice(0, i).join("/");
    let ignored = false;
    for (const rule of rules) {
      const negated = rule.startsWith("!");
      const pattern = negated ? rule.slice(1) : rule;
      if (patternMatches(pattern, prefix)) {
        ignored = !negated;
      }
    }
    if (ignored) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Workspace MCP config (Req 11.1, 11.2, 11.3)
// ---------------------------------------------------------------------------

describe("Workspace_MCP_Config .kiro/settings/mcp.json", () => {
  const config = asRecord(readJson(MCP_JSON), "mcp.json");
  const servers = asRecord(config.mcpServers, "mcpServers");

  it("registers a graveyard-mcp server that starts the tsx entry point from the workspace", () => {
    const server = asRecord(servers["graveyard-mcp"], "graveyard-mcp");
    expect(server.command).toBe("npx");
    expect(server.args).toEqual(["-y", "tsx", "mcp/graveyard-mcp/src/index.ts"]);
    expect(server.disabled).toBe(false);
  });

  it("declares no environment variable values for the server", () => {
    const server = asRecord(servers["graveyard-mcp"], "graveyard-mcp");
    expect(server.env).toEqual({});
  });

  it("points at an entry point that exists", () => {
    expect(existsSync(path.join(ROOT, "mcp", "graveyard-mcp", "src", "index.ts"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Dependency watchdog hook (Req 12.1, 12.3 to 12.8, 12.9)
// ---------------------------------------------------------------------------

describe("Dependency_Watchdog .kiro/hooks/dependency-watchdog.json", () => {
  const file = asRecord(readJson(WATCHDOG), "dependency-watchdog.json");
  const hooks = file.hooks;
  const hook = Array.isArray(hooks) ? asRecord(hooks[0], "hook") : asRecord(undefined, "hook");
  const action = asRecord(hook.action, "action");
  const prompt = typeof action.prompt === "string" ? action.prompt : "";

  it("uses the v1 format with one hook named Dependency watchdog", () => {
    expect(file.version).toBe("v1");
    expect(Array.isArray(hooks) ? hooks.length : 0).toBe(1);
    expect(hook.name).toBe("Dependency watchdog");
  });

  it("fires on PostFileSave with an agent action", () => {
    expect(hook.trigger).toBe("PostFileSave");
    expect(action.type).toBe("agent");
    expect(prompt.length).toBeGreaterThan(0);
  });

  it("keeps the dual-form matcher: workspace-relative or absolute root package.json", () => {
    expect(typeof hook.matcher).toBe("string");
    const matcher = String(hook.matcher);
    const alternatives = matcher.split("|");
    expect(alternatives.length).toBeGreaterThanOrEqual(2);
    // Relative form, anchored on both ends.
    expect(matcher).toContain("^package\\.json$");
    // Absolute form: ends in the workspace folder name followed by package.json.
    expect(matcher).toContain("exhume");
    const re = new RegExp(matcher);
    expect(re.test("package.json")).toBe(true);
    expect(re.test("C:\\dev\\exhume\\package.json")).toBe(true);
    expect(re.test("/home/dev/exhume/package.json")).toBe(true);
    expect(re.test("revived/ip/package.json")).toBe(false);
    expect(re.test("mcp/graveyard-mcp/package.json")).toBe(false);
  });

  it("tells the agent to call graveyard-mcp scan_manifest with the root package.json text (Req 12.3)", () => {
    expect(prompt).toContain("graveyard-mcp");
    expect(prompt).toContain("`scan_manifest`");
    expect(prompt).toMatch(/root package\.json/);
  });

  it("lists the dead and at-risk report fields (Req 12.4)", () => {
    expect(prompt).toContain("`dead`");
    expect(prompt).toContain("`at-risk`");
    for (const field of [
      "name",
      "resolved version",
      "verdict",
      "verdict reason",
      "score reasons",
      "vulnerability ids",
      "`graveState`",
      "`revived`",
    ]) {
      expect(prompt, `prompt names "${field}"`).toContain(field);
    }
  });

  it("has a one-line reply for the no-findings case (Req 12.5)", () => {
    expect(prompt).toMatch(/one line/);
    expect(prompt).toMatch(/no dead or at-risk dependency was found/);
  });

  it("states which data was incomplete for data gaps and notices (Req 12.6)", () => {
    expect(prompt).toMatch(/data gaps/);
    expect(prompt).toMatch(/notices/);
    expect(prompt).toMatch(/which data was incomplete/);
  });

  it("reports a Tool_Error message and stops (Req 12.7)", () => {
    expect(prompt).toContain("Tool_Error");
    expect(prompt).toMatch(/Tool_Error message/);
    expect(prompt).toMatch(/\bstop\b/);
  });

  it("reports findings only and changes zero files (Req 12.8)", () => {
    expect(prompt).toMatch(/findings only/);
    expect(prompt).toMatch(/Change zero files/i);
  });

  it("leaves the existing hooks test-guard.json and security-reviewer.json in place (Req 12.9)", () => {
    for (const name of ["test-guard.json", "security-reviewer.json"]) {
      const file = path.join(HOOKS_DIR, name);
      expect(existsSync(file), `${name} exists`).toBe(true);
      const parsed = asRecord(readJson(file), name);
      expect(Array.isArray(parsed.hooks), `${name} has a hooks array`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// No Github_Token values (Req 10.6)
// ---------------------------------------------------------------------------

describe("no GitHub token strings", () => {
  const KIRO_FILES = [MCP_JSON, WATCHDOG, EXORCIST];
  const PACKAGE_FILES = listFiles(PACKAGE_DIR);

  // Committed config, agent, hook, and README files: the bare prefixes are forbidden too.
  const BARE_PREFIX_FILES = [
    ...KIRO_FILES,
    README,
    path.join(PACKAGE_DIR, "package.json"),
    path.join(PACKAGE_DIR, "tsconfig.json"),
    path.join(PACKAGE_DIR, "vitest.config.ts"),
  ];

  it("scans the expected files", () => {
    for (const file of KIRO_FILES) {
      expect(existsSync(file), `${rel(file)} exists`).toBe(true);
    }
    expect(PACKAGE_FILES).toContain(README);
    expect(PACKAGE_FILES.some((f) => rel(f).endsWith("src/index.ts"))).toBe(true);
    expect(PACKAGE_FILES.some((f) => rel(f).includes("node_modules"))).toBe(false);
  });

  it("holds no token-like value in .kiro config, hook, agent, or any mcp/graveyard-mcp file", () => {
    const hits: string[] = [];
    for (const file of [...KIRO_FILES, ...PACKAGE_FILES]) {
      for (const hit of findTokenValues(readText(file))) {
        hits.push(`${rel(file)}: ${hit.slice(0, 12)}...`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("holds no bare token prefix in the committed config, agent, hook, and README files", () => {
    const hits: string[] = [];
    for (const file of BARE_PREFIX_FILES) {
      for (const hit of findBarePrefixes(readText(file))) {
        hits.push(`${rel(file)}: ${hit.slice(0, 12)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("allows the README to name GITHUB_TOKEN without a value", () => {
    const text = readText(README);
    expect(text).toContain("GITHUB_TOKEN");
    expect(findBarePrefixes(text)).toEqual([]);
  });
});

describe("token scanner self-tests", () => {
  const alnum36 = "a1B2".repeat(9);

  it.each([
    ["ghp_ token", "ghp_" + alnum36],
    ["gho_ token", "gho_" + alnum36],
    ["fine-grained token", "github_pat_" + "A_b1".repeat(8)],
    ["assignment with a value", "GITHUB_TOKEN=" + "abc123" + "def456"],
    ["quoted assignment", 'GITHUB_TOKEN="' + "abc123" + 'def456"'],
  ])("flags %s", (_label, text) => {
    expect(findTokenValues(`line before\n${text}\nline after`)).not.toEqual([]);
  });

  it.each([
    ["short ghp_ prefix in a test input", "ghp_" + "testtokenvalue"],
    ["a bare prefix", "ghp" + "_"],
    ["a regex source", "/ghp_[A-Za-z0-9]{36}/"],
    ["empty assignment", "GITHUB_TOKEN" + "= "],
    ["angle placeholder", "GITHUB_TOKEN=<your token>"],
    ["template placeholder", "GITHUB_TOKEN=${TOKEN}"],
    ["name without a value", "the token comes from GITHUB_TOKEN"],
  ])("does not flag %s", (_label, text) => {
    expect(findTokenValues(text)).toEqual([]);
  });

  it("flags bare prefixes in the stricter check", () => {
    expect(findBarePrefixes("ghp_" + "testtokenvalue")).toEqual(["ghp_"]);
    expect(findBarePrefixes("gho_")).toEqual(["gho_"]);
    expect(findBarePrefixes("github_pat_")).toEqual(["github_pat_"]);
    expect(findBarePrefixes("GITHUB_TOKEN=<your token>")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// .gitignore (Req 10.6, 11.3). Only .gitignore is read, never .env.local.
// ---------------------------------------------------------------------------

describe(".gitignore", () => {
  it("ignores .env.local and does not ignore .kiro", () => {
    if (!existsSync(GITIGNORE)) {
      return;
    }
    const text = readText(GITIGNORE);
    expect(isGitIgnored(text, ".env.local")).toBe(true);
    expect(isGitIgnored(text, ".env.example")).toBe(false);
    expect(isGitIgnored(text, ".kiro")).toBe(false);
    expect(isGitIgnored(text, ".kiro/settings/mcp.json")).toBe(false);
    expect(isGitIgnored(text, ".kiro/hooks/dependency-watchdog.json")).toBe(false);
    expect(isGitIgnored(text, ".kiro/agents/exorcist.md")).toBe(false);
    for (const line of text.split(/\r?\n/)) {
      expect(line.trim().replace(/^[!/]+|\/+$/g, "")).not.toBe(".kiro");
    }
  });

  it("matcher self-tests", () => {
    const sample = ".env\n.env.*\n!.env.example\nnode_modules/\n/dist\n# .kiro\n";
    expect(isGitIgnored(sample, ".env.local")).toBe(true);
    expect(isGitIgnored(sample, ".env.example")).toBe(false);
    expect(isGitIgnored(sample, "mcp/graveyard-mcp/node_modules/x/index.js")).toBe(true);
    expect(isGitIgnored(sample, "dist/a.js")).toBe(true);
    expect(isGitIgnored(sample, "src/dist/a.js")).toBe(false);
    expect(isGitIgnored(sample, ".kiro/settings/mcp.json")).toBe(false);
    expect(isGitIgnored(".kiro/\n", ".kiro/settings/mcp.json")).toBe(true);
    expect(isGitIgnored(".*\n", ".kiro")).toBe(true);
  });
});
