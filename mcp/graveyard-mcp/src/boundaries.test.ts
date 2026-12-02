// Feature: graveyard-mcp, boundary tests (Requirements 1.3, 1.7, 1.8, 10.4).
//
// These tests read the source text of every file under `mcp/graveyard-mcp/src/`
// and check three static rules:
//
// 1. Nothing imports from `app/` or `components/` (Req 1.8). This covers the
//    `@/app` and `@/components` aliases, bare `app/...` and `components/...`
//    specifiers, and relative or absolute paths that resolve into those two
//    folders (for example `../../../app/api/scan/handler`).
// 2. Non-test code never writes to stdout and never opens a listening socket
//    (Req 1.3, 1.7): no `console.log`, `console.info`, `process.stdout.write`,
//    `createServer`, or `.listen(`.
// 3. The GitHub token is read only through `getGithubToken` (Req 10.4): no
//    `process.env.GITHUB_TOKEN` anywhere in `src/`, `index.ts` never names the
//    variable, and `server.ts` wires `getGithubToken` from `@/lib/env`.
//
// Comments are stripped before every pattern check, so explanatory comments
// that mention these names do not trip a rule.
//
// This file is excluded from the content scans. Its own source has to contain
// the forbidden patterns as strings (the synthetic samples below), and a text
// scan cannot tell a string sample from a real use. The helpers are checked on
// synthetic input instead, and an end-to-end case scans a temporary tree that
// contains violations, so the real scan is shown to fail when a rule is broken.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SELF = "boundaries.test.ts";
const FORBIDDEN_FOLDERS = ["app", "components"];
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

interface Violation {
  file: string;
  rule: string;
  detail: string;
}

/**
 * Replaces `//` and block comments with whitespace (newlines are kept) and
 * leaves string and template literals untouched, so `"https://x"` survives.
 * Known limit: a regex literal that contains a quote character can start a
 * false string state, which ends at the next newline for `'` and `"`.
 */
export function stripComments(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      out += `${source.slice(i, stop).replace(/[^\n]/g, "")} `;
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const multiline = c === "`";
      let j = i + 1;
      while (j < n) {
        const ch = source[j];
        if (ch === "\\") {
          j += 2;
          continue;
        }
        if (ch === c) {
          j++;
          break;
        }
        if (ch === "\n" && !multiline) break;
        j++;
      }
      const stop = Math.min(j, n);
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Module specifiers named by import, export-from, dynamic import, require, and `vi.mock`-style calls. */
export function extractSpecifiers(code: string): string[] {
  const found: string[] = [];
  const patterns = [
    // import x from "m", import type { x } from "m", export * from "m", multi-line forms
    /\b(?:import|export)\b[^;"'`]*?(?<![.\w$])from\s*(["'])([^"'\n]+)\1/g,
    // import "m"
    /\bimport\s*(["'])([^"'\n]+)\1/g,
    // import("m"), require("m"), vi.mock("m"), vi.importActual("m"), ...
    /(?:\bimport|\brequire|\bvi\s*\.\s*(?:mock|doMock|unmock|importActual|importMock))\s*\(\s*(["'`])([^"'`\n]+)\1/g,
  ];
  for (const re of patterns) {
    for (const match of code.matchAll(re)) {
      const spec = match[2];
      if (spec !== undefined) found.push(spec);
    }
  }
  return found;
}

/** True when `spec`, imported from a file in `fileDir`, reaches `app/` or `components/`. */
export function isForbiddenSpecifier(spec: string, fileDir: string, workspaceRoot: string): boolean {
  if (spec.startsWith("@/")) {
    const first = spec.slice(2).split("/")[0] ?? "";
    return FORBIDDEN_FOLDERS.includes(first);
  }
  if (spec.startsWith(".") || path.isAbsolute(spec)) {
    const relative = path.relative(workspaceRoot, path.resolve(fileDir, spec));
    if (relative.startsWith("..") || path.isAbsolute(relative)) return false;
    const first = relative.split(path.sep)[0] ?? "";
    return FORBIDDEN_FOLDERS.includes(first);
  }
  // Bare specifier: `app/x` or `components/x` would resolve through a baseUrl.
  const first = spec.split("/")[0] ?? "";
  return FORBIDDEN_FOLDERS.includes(first);
}

const OUTPUT_PATTERNS: ReadonlyArray<{ label: string; re: RegExp }> = [
  { label: "console.log", re: /\bconsole\s*\.\s*log\b/ },
  { label: "console.info", re: /\bconsole\s*\.\s*info\b/ },
  { label: "process.stdout.write", re: /\bprocess\s*\.\s*stdout\s*\.\s*write\b/ },
  { label: "createServer", re: /\bcreateServer\b/ },
  { label: ".listen(", re: /\.\s*listen\s*\(/ },
];

/** Labels of the stdout and listening-socket patterns found in comment-free code. */
export function findOutputPatterns(code: string): string[] {
  return OUTPUT_PATTERNS.filter(({ re }) => re.test(code)).map(({ label }) => label);
}

const TOKEN_ENV_PATTERNS: readonly RegExp[] = [
  /\bprocess\s*\.\s*env\s*\.\s*GITHUB_TOKEN\b/,
  /\bprocess\s*\.\s*env\s*\[\s*(["'`])GITHUB_TOKEN\1\s*\]/,
  /\{[^{}]*\bGITHUB_TOKEN\b[^{}]*\}\s*=\s*process\s*\.\s*env\b/,
];

/** True when comment-free code reads `GITHUB_TOKEN` directly from `process.env`. */
export function readsTokenFromProcessEnv(code: string): boolean {
  return TOKEN_ENV_PATTERNS.some((re) => re.test(code));
}

/** True when comment-free code imports `getGithubToken` from `@/lib/env`. */
export function importsGetGithubToken(code: string): boolean {
  return /\bimport\s*(?:type\s+)?\{[^}]*\bgetGithubToken\b[^}]*\}\s*from\s*(["'])@\/lib\/env\1/.test(code);
}

/** Every source file under `dir`, recursively, as sorted absolute paths. */
export function listSourceFiles(dir: string): string[] {
  const files: string[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listSourceFiles(full));
    else if (SOURCE_FILE.test(entry.name)) files.push(full);
  }
  return files;
}

/** Applies every rule to one file's raw text. `rel` is the path relative to `src/`, with `/` separators. */
export function checkFile(rel: string, content: string, fileDir: string, workspaceRoot: string): Violation[] {
  const code = stripComments(content);
  const violations: Violation[] = [];

  for (const spec of extractSpecifiers(code)) {
    if (isForbiddenSpecifier(spec, fileDir, workspaceRoot)) {
      violations.push({ file: rel, rule: "forbidden-import", detail: spec });
    }
  }
  if (readsTokenFromProcessEnv(code)) {
    violations.push({ file: rel, rule: "token-from-process-env", detail: "process.env.GITHUB_TOKEN" });
  }
  if (!TEST_FILE.test(rel)) {
    for (const label of findOutputPatterns(code)) {
      violations.push({ file: rel, rule: "stdout-or-socket", detail: label });
    }
  }
  if (rel === "index.ts" && /\bGITHUB_TOKEN\b/.test(code)) {
    violations.push({ file: rel, rule: "index-names-token", detail: "GITHUB_TOKEN" });
  }
  return violations;
}

/** Scans every file under `srcDir` except this test file. */
export function collectViolations(srcDir: string, workspaceRoot: string): Violation[] {
  const violations: Violation[] = [];
  for (const abs of listSourceFiles(srcDir)) {
    const rel = path.relative(srcDir, abs).split(path.sep).join("/");
    if (rel === SELF) continue;
    violations.push(...checkFile(rel, readFileSync(abs, "utf8"), path.dirname(abs), workspaceRoot));
  }
  return violations;
}

function format(violations: Violation[]): string[] {
  return violations.map((v) => `${v.file}: ${v.rule}: ${v.detail}`);
}

// ---------------------------------------------------------------------------
// Unit tests for the scanning helpers, on synthetic strings
// ---------------------------------------------------------------------------

// A fake workspace: root/mcp/graveyard-mcp/src/**
const FAKE_ROOT = path.resolve(path.sep, "ws");
const FAKE_SRC = path.join(FAKE_ROOT, "mcp", "graveyard-mcp", "src");
const FAKE_TOOLS = path.join(FAKE_SRC, "tools");

describe("stripComments", () => {
  it("removes line and block comments", () => {
    const code = stripComments("a(); // console.log(1)\n/* process.stdout.write(2) */ b();\n");
    expect(code).not.toContain("console");
    expect(code).not.toContain("stdout");
    expect(code).toContain("a();");
    expect(code).toContain("b();");
  });

  it("keeps comment markers inside string and template literals", () => {
    const code = stripComments('const u = "https://example.com"; const t = `a // b`; // gone\n');
    expect(code).toContain("https://example.com");
    expect(code).toContain("a // b");
    expect(code).not.toContain("gone");
  });

  it("keeps an apostrophe inside a double-quoted string from opening a string", () => {
    const code = stripComments(`const s = "it's"; console.log(1); // tail\n`);
    expect(code).toContain("console.log(1)");
    expect(code).not.toContain("tail");
  });

  it("removes a multi-line block comment and keeps the line count", () => {
    const code = stripComments("x\n/* a\nb\nc */\ny");
    expect(code.split("\n")).toHaveLength("x\n/* a\nb\nc */\ny".split("\n").length);
    expect(code).not.toMatch(/[abc]/);
  });
});

describe("extractSpecifiers", () => {
  it("finds every import form", () => {
    const code = [
      'import a from "m1";',
      'import type { B } from "m2";',
      'import * as c from "m3";',
      'import "m4";',
      'export * from "m5";',
      'export { d } from "m6";',
      'const e = await import("m7");',
      'const f = require("m8");',
      'vi.mock("m9", () => ({}));',
      'import {\n  g,\n  h,\n} from "m10";',
    ].join("\n");
    expect(extractSpecifiers(code).sort()).toEqual(
      ["m1", "m10", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9"].sort(),
    );
  });

  it("ignores a `.from(` call that is not an import", () => {
    expect(extractSpecifiers('export const xs = Array.from("components/x");')).toEqual([]);
  });
});

describe("isForbiddenSpecifier", () => {
  const forbidden = (spec: string, dir = FAKE_SRC) => isForbiddenSpecifier(spec, dir, FAKE_ROOT);

  it("rejects the alias forms", () => {
    expect(forbidden("@/app")).toBe(true);
    expect(forbidden("@/app/api/scan/handler")).toBe(true);
    expect(forbidden("@/components")).toBe(true);
    expect(forbidden("@/components/graveyard/Graveyard")).toBe(true);
  });

  it("rejects relative paths that escape into app/ or components/", () => {
    expect(forbidden("../../../app/api/scan/handler", FAKE_SRC)).toBe(true);
    expect(forbidden("../../../../app/page", FAKE_TOOLS)).toBe(true);
    expect(forbidden("../../../components/ui/Button", FAKE_SRC)).toBe(true);
  });

  it("rejects bare app/ and components/ specifiers", () => {
    expect(forbidden("app/page")).toBe(true);
    expect(forbidden("components/ui/Button")).toBe(true);
  });

  it("accepts lib, sibling, and package imports", () => {
    expect(forbidden("@/lib/scan")).toBe(false);
    expect(forbidden("@/mcp/graveyard-mcp/src/server")).toBe(false);
    expect(forbidden("./server")).toBe(false);
    expect(forbidden("../tool-context", FAKE_TOOLS)).toBe(false);
    expect(forbidden("../../../lib/scan", FAKE_SRC)).toBe(false);
    expect(forbidden("node:fs")).toBe(false);
    expect(forbidden("@modelcontextprotocol/sdk/server/mcp.js")).toBe(false);
    expect(forbidden("application")).toBe(false);
    expect(forbidden("@/application/x")).toBe(false);
  });
});

describe("findOutputPatterns", () => {
  it.each([
    ["console.log", "console.log('x');"],
    ["console.info", "console . info('x');"],
    ["process.stdout.write", "process.stdout.write('x');"],
    ["createServer", "const s = createServer(handler);"],
    [".listen(", "server.listen(3000);"],
  ])("detects %s", (label, code) => {
    expect(findOutputPatterns(code)).toContain(label);
  });

  it("accepts stderr writes and unrelated names", () => {
    const code = "process.stderr.write('x'); console.error('y'); createGraveyardServer(deps); const listener = 1;";
    expect(findOutputPatterns(code)).toEqual([]);
  });

  it("does not see a pattern that only appears in a comment", () => {
    expect(findOutputPatterns(stripComments("// console.log(1)\n/* createServer */"))).toEqual([]);
  });
});

describe("token helpers", () => {
  it.each([
    "const t = process.env.GITHUB_TOKEN;",
    'const t = process.env["GITHUB_TOKEN"];',
    "const t = process . env . GITHUB_TOKEN;",
    "const { GITHUB_TOKEN } = process.env;",
    "const { A, GITHUB_TOKEN: t } = process.env;",
  ])("flags a direct read: %s", (code) => {
    expect(readsTokenFromProcessEnv(code)).toBe(true);
  });

  it("accepts reads that are not the token variable on process.env", () => {
    expect(readsTokenFromProcessEnv("const t = getGithubToken();")).toBe(false);
    expect(readsTokenFromProcessEnv("const v = process.env[key];")).toBe(false);
    expect(readsTokenFromProcessEnv("expect(env.GITHUB_TOKEN).toBe(x);")).toBe(false);
    expect(readsTokenFromProcessEnv("const { PATH } = process.env;")).toBe(false);
  });

  it("recognizes the getGithubToken import from @/lib/env", () => {
    expect(importsGetGithubToken('import { getGithubToken } from "@/lib/env";')).toBe(true);
    expect(importsGetGithubToken('import { a, getGithubToken } from "@/lib/env";')).toBe(true);
    expect(importsGetGithubToken('import { getGithubToken } from "./env";')).toBe(false);
    expect(importsGetGithubToken('import { other } from "@/lib/env";')).toBe(false);
  });
});

describe("checkFile", () => {
  it("reports a forbidden import in a test file too", () => {
    const v = checkFile("tools/x.test.ts", 'import { h } from "../../../../app/api/scan/handler";', FAKE_TOOLS, FAKE_ROOT);
    expect(format(v)).toEqual(["tools/x.test.ts: forbidden-import: ../../../../app/api/scan/handler"]);
  });

  it("applies the stdout rule to source files only", () => {
    const code = "console.log('x');";
    expect(format(checkFile("server.ts", code, FAKE_SRC, FAKE_ROOT))).toEqual([
      "server.ts: stdout-or-socket: console.log",
    ]);
    expect(checkFile("server.test.ts", code, FAKE_SRC, FAKE_ROOT)).toEqual([]);
  });

  it("applies the process.env token rule to test files too", () => {
    const code = "const t = process.env.GITHUB_TOKEN;";
    expect(checkFile("a.ts", code, FAKE_SRC, FAKE_ROOT)).toHaveLength(1);
    expect(checkFile("a.test.ts", code, FAKE_SRC, FAKE_ROOT)).toHaveLength(1);
  });

  it("flags index.ts when it names GITHUB_TOKEN in code but not in a comment", () => {
    expect(format(checkFile("index.ts", 'const k = "GITHUB_TOKEN";', FAKE_SRC, FAKE_ROOT))).toEqual([
      "index.ts: index-names-token: GITHUB_TOKEN",
    ]);
    expect(checkFile("index.ts", "// the token comes from GITHUB_TOKEN\nmain();", FAKE_SRC, FAKE_ROOT)).toEqual([]);
  });

  it("ignores forbidden patterns inside comments", () => {
    const code = [
      '// import { h } from "@/app/x";',
      "/* process.stdout.write('x'); server.listen(1); */",
      "export const ok = 1;",
    ].join("\n");
    expect(checkFile("a.ts", code, FAKE_SRC, FAKE_ROOT)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// End-to-end: the directory scan fails on a tree that breaks the rules
// ---------------------------------------------------------------------------

describe("collectViolations on a temporary tree", () => {
  let tmp: string | undefined;

  afterEach(() => {
    if (tmp !== undefined) rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
  });

  function write(root: string, rel: string, text: string): void {
    const abs = path.join(root, ...rel.split("/"));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }

  it("reports every planted violation, skips boundaries.test.ts and node_modules, and passes a clean tree", () => {
    tmp = mkdtempSync(path.join(tmpdir(), "exhume-boundaries-"));
    const src = path.join(tmp, "mcp", "graveyard-mcp", "src");
    write(src, "index.ts", 'const t = process.env.GITHUB_TOKEN;\nprocess.stdout.write("x");\n');
    write(src, "tools/deep.ts", 'import { h } from "../../../../app/api/scan/handler";\n');
    write(src, "tools/deep.test.ts", 'import { G } from "@/components/graveyard/Graveyard";\n');
    write(src, "server.ts", "const s = createServer(h);\ns.listen(80);\nconsole.info(1);\n");
    // Skipped on purpose: the boundaries test and installed packages.
    write(src, "boundaries.test.ts", 'import x from "@/app/page"; console.log(1);\n');
    write(src, "node_modules/pkg/index.ts", "console.log(1);\n");

    const found = format(collectViolations(src, tmp)).sort();

    expect(found).toEqual(
      [
        "index.ts: index-names-token: GITHUB_TOKEN",
        "index.ts: stdout-or-socket: process.stdout.write",
        "index.ts: token-from-process-env: process.env.GITHUB_TOKEN",
        "server.ts: stdout-or-socket: console.info",
        "server.ts: stdout-or-socket: createServer",
        "server.ts: stdout-or-socket: .listen(",
        "tools/deep.test.ts: forbidden-import: @/components/graveyard/Graveyard",
        "tools/deep.ts: forbidden-import: ../../../../app/api/scan/handler",
      ].sort(),
    );

    const clean = mkdtempSync(path.join(tmpdir(), "exhume-boundaries-clean-"));
    try {
      const cleanSrc = path.join(clean, "mcp", "graveyard-mcp", "src");
      write(cleanSrc, "index.ts", "// console.log is not used\nmain();\n");
      write(cleanSrc, "server.ts", 'import { getGithubToken } from "@/lib/env";\n');
      expect(collectViolations(cleanSrc, clean)).toEqual([]);
    } finally {
      rmSync(clean, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// The real boundaries of mcp/graveyard-mcp/src
// ---------------------------------------------------------------------------

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(SRC_DIR, "..", "..", "..");

describe("graveyard-mcp source boundaries", () => {
  const files = listSourceFiles(SRC_DIR).map((abs) => path.relative(SRC_DIR, abs).split(path.sep).join("/"));

  it("scans a non-trivial set of files, including the entry point, the server, and nested tools", () => {
    expect(files).toEqual(expect.arrayContaining(["index.ts", "server.ts", SELF]));
    expect(files.some((f) => f.startsWith("tools/") && !TEST_FILE.test(f))).toBe(true);
    expect(files.some((f) => TEST_FILE.test(f))).toBe(true);
  });

  it("imports nothing from app/ or components/, tests included (Req 1.8)", () => {
    const found = collectViolations(SRC_DIR, WORKSPACE_ROOT).filter((v) => v.rule === "forbidden-import");
    expect(format(found)).toEqual([]);
  });

  it("writes nothing to stdout and opens no listening socket outside tests (Req 1.3, 1.7)", () => {
    const found = collectViolations(SRC_DIR, WORKSPACE_ROOT).filter((v) => v.rule === "stdout-or-socket");
    expect(format(found)).toEqual([]);
  });

  it("never reads GITHUB_TOKEN from process.env anywhere in src/ (Req 10.4)", () => {
    const found = collectViolations(SRC_DIR, WORKSPACE_ROOT).filter((v) => v.rule === "token-from-process-env");
    expect(format(found)).toEqual([]);
  });

  it("keeps index.ts from naming the token variable (Req 10.4)", () => {
    const found = collectViolations(SRC_DIR, WORKSPACE_ROOT).filter((v) => v.rule === "index-names-token");
    expect(format(found)).toEqual([]);
  });

  it("defaults the server's token source to getGithubToken from @/lib/env (Req 10.4)", () => {
    const code = stripComments(readFileSync(path.join(SRC_DIR, "server.ts"), "utf8"));
    expect(importsGetGithubToken(code)).toBe(true);
    expect(code).toMatch(/\?\?\s*getGithubToken\b/);
  });
});
