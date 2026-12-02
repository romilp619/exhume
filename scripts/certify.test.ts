// Integration tests for the Certifier (Requirements 8.5–8.11, 23.7, 23.8).
//
// `runCertify` is driven with fake dependencies: an in-memory filesystem, a
// process runner that simulates the vitest child by writing JSONL lines into
// the file named by RESURRECTION_RUN_REPORT in the env it receives, a fake git
// reader, and a fixed clock. Written certificates are read back with
// `parseCertificate`, so the assertions check the real printed output.
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseCertificate } from "@/lib/revived/certificate";
import { formatCrewLog } from "@/lib/revived/crew-log";
import type { CrewLogEntry, EquivalenceCertificate } from "@/lib/revived/types";

import { RUN_REPORT_ENV as TEMPLATE_RUN_REPORT_ENV } from "./templates/differential-report";
import {
  RUN_REPORT_ENV,
  runCertify,
  type CertifyDeps,
  type CertifyFileSystem,
  type Env,
  type GitReadResult,
  type ProcessResult,
} from "./certify";

const ROOT = path.resolve("/fake/exhume");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const NOW = new Date("2026-12-01T12:00:00.000Z");
const NPM = { command: "/usr/bin/node", prefixArgs: ["/usr/lib/npm/bin/npm-cli.js"] } as const;
const CHILD_ENV: Env = { PATH: "/usr/bin", HOME: "/home/dev" };

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

type FakeFs = CertifyFileSystem & {
  files: Map<string, string>;
  writes: string[];
  removedTemps: string[];
  /** Appends to a file as the simulated child would; not recorded in `writes`. */
  appendRaw(filePath: string, text: string): void;
};

/**
 * In-memory filesystem keyed by resolved path. With `caseInsensitive`, keys
 * are compared lowercased, like NTFS on Windows.
 */
function fakeFs(initial: Record<string, string>, dirs: string[], caseInsensitive = false): FakeFs {
  const key = (p: string) => (caseInsensitive ? path.resolve(p).toLowerCase() : path.resolve(p));
  const files = new Map<string, string>();
  for (const [p, text] of Object.entries(initial)) files.set(key(path.join(ROOT, p)), text);
  const dirSet = new Set(dirs.map((d) => key(path.join(ROOT, d))));
  let tempCounter = 0;
  const fs: FakeFs = {
    files,
    writes: [],
    removedTemps: [],
    appendRaw: (p, text) => {
      files.set(key(p), (files.get(key(p)) ?? "") + text);
    },
    readText: (p) => files.get(key(p)) ?? null,
    isDirectory: (p) => dirSet.has(key(p)),
    writeText: (p, text) => {
      fs.writes.push(path.resolve(p));
      files.set(key(p), text);
    },
    createTempFile: () => {
      tempCounter += 1;
      const p = path.resolve("/fake/tmp", `run-report-${tempCounter}.jsonl`);
      files.set(key(p), "");
      return p;
    },
    removeTempFile: (p) => {
      fs.removedTemps.push(p);
      files.delete(key(p));
    },
  };
  return fs;
}

type RunCall = { command: string; args: readonly string[]; options: Record<string, unknown> };

type RunnerScript = {
  build?: ProcessResult;
  test?: ProcessResult;
  /** JSONL lines the simulated vitest child appends to the run-report file. */
  reportLines?: readonly object[];
};

function fakeRunner(fs: FakeFs, script: RunnerScript) {
  const calls: RunCall[] = [];
  const run: CertifyDeps["run"] = (command, args, options) => {
    calls.push({ command, args: [...args], options: { ...options } });
    if (args.includes("build")) return script.build ?? { status: 0, error: null };
    const reportPath = options.env[RUN_REPORT_ENV];
    if (reportPath !== undefined) {
      const lines = (script.reportLines ?? []).map((l) => `${JSON.stringify(l)}\n`).join("");
      fs.appendRaw(reportPath, lines);
    }
    return script.test ?? { status: 0, error: null };
  };
  return { run, calls };
}

// ---------------------------------------------------------------------------
// Package fixture
// ---------------------------------------------------------------------------

const MANIFEST = {
  cvesFixed: [{ id: "CVE-2024-29415", summary: "isPublic misclassifies non-canonical addresses" }],
  behaviorChanges: [
    {
      cve: "CVE-2024-29415",
      function: "isLoopback",
      exampleInputs: ["127.1"],
      originalOutput: false,
      revivedOutput: true,
    },
  ],
};

const RECORD = [
  "# Resurrection of ip",
  "",
  "Fixes CVE-2024-29415.",
  "",
  "## Behavior changes",
  "",
  '- `isLoopback` for CVE-2024-29415: `["127.1"]` now returns true.',
  "",
].join("\n");

function entry(agent: CrewLogEntry["agent"], date: string): CrewLogEntry {
  return { agent, date, inputs: ["revived/ip/README.md"], outputs: ["revived/ip/src/index.ts"], summary: `${agent} run` };
}

const CREW_IN_ORDER = [
  entry("Archaeologist", "2026-11-20"),
  entry("Surgeon", "2026-11-21"),
  entry("Exorcist", "2026-11-22"),
  entry("Witness", "2026-11-23"),
  entry("Exorcist", "2026-11-24"),
];

const PASSING_REPORT = [
  { name: "isLoopback matches", runs: 1000, passed: true },
  { name: "toLong matches", runs: 1500, passed: true },
];

type Overrides = {
  files?: Record<string, string | null>;
  dirs?: string[];
  runner?: RunnerScript;
  git?: GitReadResult;
  caseInsensitive?: boolean;
};

function setup(overrides: Overrides = {}) {
  const base: Record<string, string | null> = {
    "revived/ip/package.json": JSON.stringify({ name: "@exhume/ip", version: "1.0.0" }),
    "revived/ip/node_modules/original-ip/package.json": JSON.stringify({ name: "ip", version: "2.0.1" }),
    "revived/ip/behavior-changes.json": JSON.stringify(MANIFEST),
    "revived/ip/RESURRECTION.md": RECORD,
    "revived/ip/CREW-LOG.md": formatCrewLog(CREW_IN_ORDER),
    ...overrides.files,
  };
  const initial: Record<string, string> = {};
  for (const [p, text] of Object.entries(base)) if (text !== null) initial[p] = text;

  const fs = fakeFs(initial, overrides.dirs ?? ["revived", "revived/ip"], overrides.caseInsensitive);
  const runner = fakeRunner(fs, overrides.runner ?? { reportLines: PASSING_REPORT });
  let gitCalls = 0;
  const out: string[] = [];
  const err: string[] = [];
  const deps: CertifyDeps = {
    rootDir: ROOT,
    npm: NPM,
    childEnv: CHILD_ENV,
    run: runner.run,
    git: () => {
      gitCalls += 1;
      return overrides.git ?? { ok: true, state: { commit: COMMIT, workingTreeClean: true } };
    },
    fs,
    now: () => NOW,
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  };
  return { deps, fs, runner, out, err, gitCalls: () => gitCalls };
}

function writtenCertificate(fs: FakeFs, folder = "ip"): EquivalenceCertificate {
  const certPath = path.resolve(ROOT, "revived", folder, "certificate.json");
  expect(fs.writes).toEqual([certPath]);
  const text = fs.readText(certPath);
  expect(text).not.toBeNull();
  const parsed = parseCertificate(text ?? "");
  if (!parsed.ok) throw new Error(`certificate did not parse: ${JSON.stringify(parsed.error)}`);
  return parsed.certificate;
}

const codes = (c: EquivalenceCertificate) => c.failureReasons.map((r) => r.code);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("RUN_REPORT_ENV", () => {
  it("equals the variable the differential-report template writes to", () => {
    expect(RUN_REPORT_ENV).toBe(TEMPLATE_RUN_REPORT_ENV);
  });
});

describe("runCertify: passing run (Req 8.6)", () => {
  it("writes a passing certificate from the run report, git, and clock, and exits 0", () => {
    const { deps, fs, err } = setup();
    expect(runCertify(deps, ["ip"])).toBe(0);

    const cert = writtenCertificate(fs);
    expect(cert.passed).toBe(true);
    expect(cert.failureReasons).toEqual([]);
    expect(cert.package).toBe("ip");
    expect(cert.originalVersion).toBe("2.0.1");
    expect(cert.revivedVersion).toBe("1.0.0");
    expect(cert.properties).toBe(2);
    expect(cert.totalInputs).toBe(2500);
    expect(cert.gitCommit).toBe(COMMIT);
    expect(cert.workingTreeClean).toBe(true);
    expect(cert.testedAt).toBe("2026-12-01T12:00:00.000Z");
    expect(cert.cvesFixed).toEqual(MANIFEST.cvesFixed);
    expect(cert.behaviorChanges).toEqual(MANIFEST.behaviorChanges);
    expect(cert.crew).toEqual([
      { agent: "Archaeologist", firstEntryDate: "2026-11-20" },
      { agent: "Surgeon", firstEntryDate: "2026-11-21" },
      { agent: "Exorcist", firstEntryDate: "2026-11-22" },
      { agent: "Witness", firstEntryDate: "2026-11-23" },
    ]);
    expect(err).toEqual([]);
    expect(fs.removedTemps).toHaveLength(1);
  });

  it("finds the Original_Alias in the root node_modules when the package has none", () => {
    const { deps, fs } = setup({
      files: {
        "revived/ip/node_modules/original-ip/package.json": null,
        "node_modules/original-ip/package.json": JSON.stringify({ name: "ip", version: "2.0.1" }),
      },
    });
    expect(runCertify(deps, ["ip"])).toBe(0);
    expect(writtenCertificate(fs).originalVersion).toBe("2.0.1");
  });
});

describe("runCertify: child processes (Req 8.2, 8.11)", () => {
  it("starts build then test with fixed commands and argument lists, no shell, name only as a path segment", () => {
    const { deps, runner } = setup();
    runCertify(deps, ["ip"]);

    expect(runner.calls.map((c) => [c.command, c.args])).toEqual([
      [NPM.command, [...NPM.prefixArgs, "run", "build", "-w", "revived/ip"]],
      [NPM.command, [...NPM.prefixArgs, "test", "-w", "revived/ip"]],
    ]);
    for (const call of runner.calls) {
      expect(Object.keys(call.options).sort()).toEqual(["cwd", "env"]);
      expect(call.options.cwd).toBe(ROOT);
    }
  });

  it("passes a scoped name only as the revived/<scope>__<name> path segment", () => {
    const { deps, runner } = setup({
      dirs: ["revived", "revived/foo__bar"],
      files: {
        "revived/foo__bar/package.json": JSON.stringify({ name: "@exhume/foo__bar", version: "1.0.0" }),
        "revived/foo__bar/node_modules/original-foo__bar/package.json": JSON.stringify({
          name: "@foo/bar",
          version: "3.1.4",
        }),
        "revived/foo__bar/behavior-changes.json": JSON.stringify({ cvesFixed: [], behaviorChanges: [] }),
        "revived/foo__bar/RESURRECTION.md": "# Resurrection of @foo/bar\n",
        "revived/foo__bar/CREW-LOG.md": formatCrewLog(CREW_IN_ORDER),
      },
    });
    expect(runCertify(deps, ["@foo/bar"])).toBe(0);
    expect(runner.calls).toHaveLength(2);
    for (const call of runner.calls) {
      expect(call.args).toContain("revived/foo__bar");
      expect(call.args.some((a) => a.includes("@foo/bar"))).toBe(false);
    }
  });

  it("gives the run-report variable only to the test child, on top of the forwarded env", () => {
    const { deps, runner } = setup();
    runCertify(deps, ["ip"]);

    const [build, test] = runner.calls;
    expect(build?.options.env).toEqual(CHILD_ENV);
    const testEnv = test?.options.env as Env;
    expect(testEnv).toEqual({ ...CHILD_ENV, [RUN_REPORT_ENV]: testEnv[RUN_REPORT_ENV] });
    expect(testEnv[RUN_REPORT_ENV]).toMatch(/run-report-1\.jsonl$/);
  });
});

describe("runCertify: failing certificates (Req 8.5, 8.7, 8.8, 23.7, 23.8)", () => {
  it("writes property-failed for a failing property, prints its name, and exits non-zero", () => {
    const { deps, fs, err } = setup({
      runner: {
        test: { status: 1, error: null },
        reportLines: [
          { name: "isLoopback matches", runs: 1000, passed: true },
          { name: "toLong matches", runs: 42, passed: false },
        ],
      },
    });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    const cert = writtenCertificate(fs);
    expect(cert.passed).toBe(false);
    expect(codes(cert)).toEqual(["run-incomplete", "property-failed"]);
    expect(cert.failureReasons[1]?.detail).toContain("toLong matches");
    expect(cert.properties).toBe(2);
    expect(cert.totalInputs).toBe(1042);
    expect(err).toContain("  - toLong matches");
  });

  it("writes run-incomplete and no-properties for an empty run report", () => {
    const { deps, fs } = setup({ runner: { reportLines: [] } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    const cert = writtenCertificate(fs);
    expect(cert.passed).toBe(false);
    expect(codes(cert)).toEqual(["run-incomplete", "no-properties", "no-inputs"]);
    expect(cert.properties).toBe(0);
    expect(cert.totalInputs).toBe(0);
  });

  it("skips the tests and writes run-incomplete when the build fails", () => {
    const { deps, fs, runner } = setup({ runner: { build: { status: 2, error: null }, reportLines: PASSING_REPORT } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    expect(runner.calls).toHaveLength(1);
    expect(codes(writtenCertificate(fs))).toEqual(["run-incomplete", "no-properties", "no-inputs"]);
  });

  it("treats a run report the builder rejects as an incomplete run", () => {
    const { deps, fs, err } = setup({ runner: { reportLines: [{ name: "bad count", runs: -1, passed: true }] } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    const cert = writtenCertificate(fs);
    expect(codes(cert)).toEqual(["run-incomplete", "no-properties", "no-inputs"]);
    expect(err.some((l) => l.includes("bad count"))).toBe(true);
  });

  it("writes record-mismatch naming the CVE that RESURRECTION.md does not mention", () => {
    const { deps, fs, err } = setup({
      files: { "revived/ip/RESURRECTION.md": '# ip\n\n- `isLoopback`: `["127.1"]` now returns true.\n' },
    });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    const cert = writtenCertificate(fs);
    expect(cert.passed).toBe(false);
    expect(codes(cert).length).toBeGreaterThan(0);
    expect(codes(cert).every((c) => c === "record-mismatch")).toBe(true);
    expect(cert.failureReasons[0]?.detail).toContain("CVE-2024-29415");
    expect(err.some((l) => l.includes("record-mismatch") && l.includes("CVE-2024-29415"))).toBe(true);
  });

  it("writes record-mismatch when RESURRECTION.md is missing", () => {
    const { deps, fs } = setup({ files: { "revived/ip/RESURRECTION.md": null } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);
    expect(codes(writtenCertificate(fs))).toEqual(["record-mismatch"]);
  });

  it("writes only crew-log-missing and an empty crew when CREW-LOG.md is missing", () => {
    const { deps, fs, err } = setup({ files: { "revived/ip/CREW-LOG.md": null } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    const cert = writtenCertificate(fs);
    expect(cert.passed).toBe(false);
    expect(codes(cert)).toEqual(["crew-log-missing"]);
    expect(cert.crew).toEqual([]);
    expect(cert.properties).toBe(2);
    expect(err.some((l) => l.includes("CREW-LOG.md"))).toBe(true);
  });

  it("writes crew-log-out-of-order naming both agents, and still records the crew", () => {
    const outOfOrder = [
      entry("Surgeon", "2026-11-20"),
      entry("Archaeologist", "2026-11-21"),
      entry("Exorcist", "2026-11-22"),
      entry("Witness", "2026-11-23"),
    ];
    const { deps, fs, err } = setup({ files: { "revived/ip/CREW-LOG.md": formatCrewLog(outOfOrder) } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);

    const cert = writtenCertificate(fs);
    expect(cert.passed).toBe(false);
    expect(codes(cert)).toEqual(["crew-log-out-of-order"]);
    expect(cert.failureReasons[0]?.detail).toContain("Archaeologist");
    expect(cert.failureReasons[0]?.detail).toContain("Surgeon");
    expect(cert.crew).toEqual([
      { agent: "Archaeologist", firstEntryDate: "2026-11-21" },
      { agent: "Surgeon", firstEntryDate: "2026-11-20" },
      { agent: "Exorcist", firstEntryDate: "2026-11-22" },
      { agent: "Witness", firstEntryDate: "2026-11-23" },
    ]);
    expect(err.some((l) => l.startsWith("  - crew-log-out-of-order"))).toBe(true);
  });
});

describe("runCertify: no file written (Req 8.9, 8.10)", () => {
  it.each([
    ["a missing name", []],
    ["two names", ["ip", "querystring"]],
    ["a name with shell metacharacters", ["ip; rm -rf /"]],
    ["a path-traversal name", ["../etc"]],
    ["an empty name", [""]],
  ])("rejects %s without running anything", (_label, argv) => {
    const { deps, fs, runner, err, gitCalls } = setup();
    expect(runCertify(deps, argv)).not.toBe(0);
    expect(fs.writes).toEqual([]);
    expect(runner.calls).toEqual([]);
    expect(gitCalls()).toBe(0);
    expect(err.join("\n")).toContain("No file was written");
  });

  it("rejects a valid name with no folder in revived/", () => {
    const { deps, fs, runner, err } = setup();
    expect(runCertify(deps, ["left-pad"])).not.toBe(0);
    expect(fs.writes).toEqual([]);
    expect(runner.calls).toEqual([]);
    expect(err.join("\n")).toContain("revived/left-pad");
  });

  it("writes nothing when git is unavailable or has no commit", () => {
    const cause = "git is unavailable (spawn git ENOENT)";
    const { deps, fs, runner, err } = setup({ git: { ok: false, cause } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);
    expect(fs.writes).toEqual([]);
    expect(runner.calls).toEqual([]);
    expect(err.join("\n")).toContain(cause);
  });

  it("writes nothing when the Original_Alias is not installed", () => {
    const { deps, fs, runner } = setup({ files: { "revived/ip/node_modules/original-ip/package.json": null } });
    expect(runCertify(deps, ["ip"])).not.toBe(0);
    expect(fs.writes).toEqual([]);
    expect(runner.calls).toEqual([]);
  });

  it("writes nothing when the installed alias names a different package", () => {
    const { deps, fs } = setup({
      files: {
        "revived/ip/node_modules/original-ip/package.json": JSON.stringify({ name: "ipaddr.js", version: "2.0.1" }),
      },
    });
    expect(runCertify(deps, ["ip"])).not.toBe(0);
    expect(fs.writes).toEqual([]);
  });

  it("writes nothing for a differently cased name on a case-insensitive filesystem", () => {
    // On Windows `revived/IP` resolves to the `ip` folder and `original-IP` to
    // `original-ip`; the alias `name` check is what rejects it.
    const { deps, fs, runner, err } = setup({ caseInsensitive: true });
    expect(runCertify(deps, ["IP"])).not.toBe(0);
    expect(fs.writes).toEqual([]);
    expect(runner.calls).toEqual([]);
    expect(err.join("\n")).toContain('not "IP"');
  });
});
