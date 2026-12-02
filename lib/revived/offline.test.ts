// Offline and secret-safety tests for the resurrection feature.
//
// Requirements: 1.8 (no paid AI/LLM call in the deployed app), 19.1 (revival
// data renders from the bundled registry with no external call), 19.3 (no
// secret in committed resurrection artifacts), 19.4 (no environment value is
// written to a generated file), 19.5 (the build needs no GITHUB_TOKEN).
//
// The checks read source and artifact files with node:fs. Scanned source files
// are the non-test `.ts` files in `lib/revived/` (`*.test.ts` and
// `*.prop.test.ts` are excluded because they legitimately contain the very
// patterns searched for, such as sample tokens). `revived.arbitraries.ts` is
// scanned: it is test support, but it is plain source and holds no such text.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { printCertificate } from "@/lib/revived/certificate";
import type { EquivalenceCertificate } from "@/lib/revived/types";

import { runBuildRegistry, type BuildRegistryDeps } from "../../scripts/build-registry";

const ROOT = path.resolve(import.meta.dirname, "../..");

function rel(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join("/");
}

function read(file: string): string {
  return readFileSync(file, "utf8");
}

function isTestFile(name: string): boolean {
  return /\.(test|prop\.test)\.tsx?$/.test(name);
}

/** Non-test source files directly inside `dir`, with the given extensions. */
function sourceFiles(dir: string, extensions: readonly string[]): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && extensions.includes(path.extname(e.name)) && !isTestFile(e.name))
    .map((e) => path.join(dir, e.name))
    .sort();
}

/** Removes block comments and whole-line or trailing `//` comments (not `://`). */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

const LIB_REVIVED = path.join(ROOT, "lib", "revived");
const LIB_REVIVED_SOURCES = sourceFiles(LIB_REVIVED, [".ts", ".tsx"]);
const CERTIFY = path.join(ROOT, "scripts", "certify.ts");
const BUILD_REGISTRY = path.join(ROOT, "scripts", "build-registry.ts");

// ---------------------------------------------------------------------------
// Token-like pattern detector
// ---------------------------------------------------------------------------

type TokenFinding = { kind: string; match: string };

const TOKEN_PATTERNS: ReadonlyArray<{ kind: string; pattern: RegExp }> = [
  { kind: "GitHub personal access token (ghp_)", pattern: /\bghp_[A-Za-z0-9]{20,}/g },
  { kind: "GitHub fine-grained token (github_pat_)", pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { kind: "GitHub OAuth/server/user/refresh token", pattern: /\bgh[osur]_[A-Za-z0-9]{20,}/g },
  { kind: "API key (sk-)", pattern: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { kind: "Bearer token", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
  { kind: "AWS access key id", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "npm token (npm_)", pattern: /\bnpm_[A-Za-z0-9]{30,}/g },
  { kind: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: "private key block", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

/** Hex runs of 32+ characters. A 40-hex run is a git commit and is allowed. */
const LONG_HEX = /(?<![0-9A-Za-z])[0-9a-fA-F]{32,}(?![0-9A-Za-z])/g;

/** Pure: every token-like string in `text`. */
function findTokenLikeStrings(text: string): TokenFinding[] {
  const findings: TokenFinding[] = [];
  for (const { kind, pattern } of TOKEN_PATTERNS) {
    for (const m of text.matchAll(pattern)) findings.push({ kind, match: m[0] });
  }
  for (const m of text.matchAll(LONG_HEX)) {
    // `0b1111...` is a binary literal (the `ip` record quotes bit patterns), not a secret.
    if (/^0b[01]+$/i.test(m[0])) continue;
    if (m[0].length !== 40) findings.push({ kind: "long hex secret (not a 40-hex git commit)", match: m[0] });
  }
  return findings;
}

describe("token-like pattern detector", () => {
  it.each([
    ["ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"],
    ["github_pat_" + "11ABCDEFG0abcdefghij_klmnopqrstuvwxyz0123456789"],
    ["gho_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"],
    ["ghs_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"],
    ["sk-" + "proj-abcdefghijklmnopqrstuvwxyz012345"],
    ["Authorization: Bearer " + "eyJhbGciOiJIUzI1NiJ9.abcdefghij"],
    ["AKIA" + "IOSFODNN7EXAMPLE"],
    ["0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"],
  ])("flags %s", (sample) => {
    expect(findTokenLikeStrings(`value: ${sample}\n`).length).toBeGreaterThan(0);
  });

  it("allows a binary literal", () => {
    expect(findTokenLikeStrings("mask 0b1111111000000000000000000000001 here")).toEqual([]);
  });

  it("allows a 40-hex git commit and ordinary prose", () => {
    const text = `"gitCommit": "${"a1b2c3d4e5".repeat(4)}"\nBearer tokens are never stored. Use sk-learn style names? no.\n`;
    expect(findTokenLikeStrings(text)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Req 1.8, 19.1: no fetch and no external URL in lib/revived/
// ---------------------------------------------------------------------------

describe("lib/revived is offline (Req 1.8, 19.1)", () => {
  it("scans at least the known non-test source files", () => {
    const names = LIB_REVIVED_SOURCES.map((f) => path.basename(f));
    expect(names).toEqual(expect.arrayContaining(["certificate.ts", "registry.ts", "config.ts", "types.ts"]));
    expect(names.some((n) => isTestFile(n))).toBe(false);
  });

  it("uses no network API", () => {
    const network = /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|sendBeacon|node:https?\b|from\s+["'](?:https?|undici|axios|node-fetch|got)["']/;
    const offenders = LIB_REVIVED_SOURCES.filter((f) => network.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("contains no external URL", () => {
    const url = /\b(?:https?|wss?|ftp):\/\/[^\s"'`)]+/i;
    const offenders = LIB_REVIVED_SOURCES.filter((f) => url.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("imports no AI or LLM SDK", () => {
    const ai = /from\s+["'](?:openai|@anthropic-ai\/[^"']+|@google\/generative-ai|ai|cohere-ai|@aws-sdk\/client-bedrock[^"']*)["']|api\.openai\.com|api\.anthropic\.com/;
    const offenders = LIB_REVIVED_SOURCES.filter((f) => ai.test(read(f))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("limits the revival components to osv.dev link text and no network call", () => {
    const dir = path.join(ROOT, "components", "graveyard");
    const files = sourceFiles(dir, [".ts", ".tsx"]);
    expect(files.map((f) => path.basename(f))).toEqual(
      expect.arrayContaining(["ResurrectionSection.tsx", "DeathCertificateDrawer.tsx"]),
    );
    for (const file of files) {
      const source = read(file);
      expect(source, rel(file)).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
      for (const m of source.matchAll(/\b(?:https?|wss?):\/\/[^\s"'`)]+/gi)) {
        expect(m[0], `${rel(file)}: ${m[0]}`).toMatch(/^https:\/\/osv\.dev\/vulnerability\//);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Req 19.4: scripts read no environment value they write to a file
// ---------------------------------------------------------------------------

describe("scripts write no environment value (Req 19.4)", () => {
  it("scripts/build-registry.ts does not touch process.env or import.meta.env", () => {
    const code = stripComments(read(BUILD_REGISTRY));
    expect(code).not.toMatch(/process\.env|import\.meta\.env|\bgetenv\b/);
  });

  it("scripts/certify.ts only forwards process.env to npm lookup and child processes", () => {
    const code = stripComments(read(CERTIFY));
    const uses = [...code.matchAll(/process\.env\b[^\n]*/g)].map((m) => m[0].trim());
    expect(uses).toEqual(["process.env, process.execPath, existsSync),", "process.env,"].map((s) => expect.stringContaining(s)));
    expect(code).not.toMatch(/process\.env\s*(?:\.|\[)/); // no single value read directly
  });

  it("scripts/certify.ts reads only npm_execpath from an environment object", () => {
    const code = stripComments(read(CERTIFY));
    const props = new Set([...code.matchAll(/\b(?:env|childEnv|options\.env)\.([A-Za-z_]\w*)/g)].map((m) => m[1]));
    expect([...props]).toEqual(["npm_execpath"]);
  });

  it("scripts/certify.ts sets only the run-report path variable on the test child", () => {
    const code = stripComments(read(CERTIFY));
    expect(code).toContain('RUN_REPORT_ENV = "RESURRECTION_RUN_REPORT"');
    // The only environment object built for a child besides the forwarded one.
    const extended = [...code.matchAll(/\{\s*\.\.\.deps\.childEnv\s*,([^}]*)\}/g)].map((m) => m[1]?.trim());
    expect(extended).toEqual(["[RUN_REPORT_ENV]: reportPath"]);
  });

  it("scripts/certify.ts passes no environment-derived text to a file write", () => {
    const code = stripComments(read(CERTIFY));
    const writes = [...code.matchAll(/\b(?:writeText|writeFileSync|appendFileSync)\s*\(([^;]*?)\);/g)].map((m) => m[1] ?? "");
    expect(writes.length).toBeGreaterThan(0);
    for (const args of writes) expect(args).not.toMatch(/\benv\b|childEnv|process\./i);
  });
});

// ---------------------------------------------------------------------------
// Req 19.3: no secret in committed resurrection artifacts
// ---------------------------------------------------------------------------

function artifactFiles(): string[] {
  const files: string[] = [];
  const revivedDir = path.join(ROOT, "revived");
  if (existsSync(revivedDir)) {
    for (const entry of readdirSync(revivedDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      for (const name of ["certificate.json", "behavior-changes.json", "RESURRECTION.md", "CREW-LOG.md"]) {
        const file = path.join(revivedDir, entry.name, name);
        if (existsSync(file)) files.push(file);
      }
    }
  }
  const agentsDir = path.join(ROOT, ".kiro", "agents");
  if (existsSync(agentsDir)) {
    for (const entry of readdirSync(agentsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md")) files.push(path.join(agentsDir, entry.name));
    }
  }
  return files.sort();
}

describe("no secret in resurrection artifacts (Req 19.3)", () => {
  const files = artifactFiles();

  it("finds the four Agent_Definitions and the artifacts of a revived package", () => {
    const names = files.map(rel);
    for (const agent of ["archaeologist", "surgeon", "exorcist", "witness"]) {
      expect(names).toContain(`.kiro/agents/${agent}.md`);
    }
    expect(names.some((n) => n.endsWith("/certificate.json"))).toBe(true);
    expect(names.some((n) => n.endsWith("/RESURRECTION.md"))).toBe(true);
    expect(names.some((n) => n.endsWith("/CREW-LOG.md"))).toBe(true);
  });

  it.each(files.map((f) => [rel(f), f] as const))("%s has no token-like string", (_name, file) => {
    expect(findTokenLikeStrings(read(file))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Req 19.5: build-registry succeeds with no GITHUB_TOKEN
// ---------------------------------------------------------------------------

describe("build-registry without GITHUB_TOKEN (Req 19.5)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const certificate: EquivalenceCertificate = {
    schemaVersion: 1,
    package: "ip",
    originalVersion: "2.0.1",
    revivedVersion: "2.0.2",
    properties: 3,
    totalInputs: 3000,
    passed: true,
    cvesFixed: [{ id: "CVE-2024-29415", summary: "isPublic misclassifies some addresses" }],
    behaviorChanges: [
      {
        cve: "CVE-2024-29415",
        function: "isPublic",
        exampleInputs: ["127.1"],
        originalOutput: true,
        revivedOutput: false,
      },
    ],
    testedAt: "2026-12-01T10:00:00.000Z",
    gitCommit: "a".repeat(40),
    workingTreeClean: true,
    crew: [{ agent: "Archaeologist", firstEntryDate: "2026-11-28" }],
    failureReasons: [],
  };

  it("exits 0 and writes the registry with the token unset and no network", () => {
    vi.stubEnv("GITHUB_TOKEN", undefined);
    expect(process.env.GITHUB_TOKEN).toBeUndefined();

    const root = path.resolve("fake-root");
    const written = new Map<string, string>();
    const out: string[] = [];
    const err: string[] = [];
    const deps: BuildRegistryDeps = {
      rootDir: root,
      fs: {
        listDirectories: (dir) => (dir === path.join(root, "revived") ? ["ip"] : null),
        readText: (file) =>
          file === path.join(root, "revived", "ip", "certificate.json") ? printCertificate(certificate) : null,
        writeText: (file, text) => {
          written.set(rel2(root, file), text);
        },
      },
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    };

    // Any network attempt during the run fails the test.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("build-registry must not use the network");
    });
    try {
      expect(runBuildRegistry(deps)).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(err).toEqual([]);
    expect([...written.keys()]).toEqual(["lib/revived/registry.generated.json"]);
    expect(out.join("\n")).toContain("1 entry");
    const registry: unknown = JSON.parse(written.get("lib/revived/registry.generated.json") ?? "null");
    expect(JSON.stringify(registry)).toContain('"ip"');
    expect(findTokenLikeStrings(written.get("lib/revived/registry.generated.json") ?? "")).toEqual([]);
  });
});

function rel2(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}
