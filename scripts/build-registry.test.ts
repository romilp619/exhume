// Integration tests for the Registry_Builder script (Req 12.2, 12.4, 12.5).
// The script runs against an in-memory filesystem; nothing touches the disk.

import path from "node:path";
import { describe, expect, it } from "vitest";

import { printCertificate } from "@/lib/revived/certificate";
import { buildRegistry, parseRegistryResult, printRegistry } from "@/lib/revived/registry";
import type { EquivalenceCertificate } from "@/lib/revived/types";

import {
  REGISTRY_RELATIVE_PATH,
  runBuildRegistry,
  type BuildRegistryDeps,
  type BuildRegistryFileSystem,
} from "./build-registry";

const ROOT = path.resolve("fake-root");

function certificate(overrides: Partial<EquivalenceCertificate> = {}): EquivalenceCertificate {
  return {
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
    crew: [
      { agent: "Archaeologist", firstEntryDate: "2026-11-28" },
      { agent: "Surgeon", firstEntryDate: "2026-11-29" },
    ],
    failureReasons: [],
    ...overrides,
  };
}

const PASSING = certificate();
const FAILING = certificate({
  package: "left-padded",
  passed: false,
  failureReasons: [{ code: "property-failed", detail: "property failed: pad matches original" }],
});
const DUPLICATE_A = certificate({ package: "twice" });
const DUPLICATE_B = certificate({ package: "twice", revivedVersion: "9.9.9" });

type Harness = {
  deps: BuildRegistryDeps;
  files: Map<string, string>;
  out: string[];
  err: string[];
};

/** Keys are root-relative with forward slashes, so the tests do not depend on the OS separator. */
function harness(options: {
  folders: string[] | null;
  certificates: Record<string, string>;
  writeError?: Error;
}): Harness {
  const files = new Map<string, string>();
  const out: string[] = [];
  const err: string[] = [];
  const key = (p: string): string => path.relative(ROOT, p).split(path.sep).join("/");

  const fs: BuildRegistryFileSystem = {
    listDirectories: (dir) => (key(dir) === "revived" ? options.folders : null),
    readText: (file) => options.certificates[key(file)] ?? null,
    writeText: (file, text) => {
      if (options.writeError !== undefined) throw options.writeError;
      files.set(key(file), text);
    },
  };
  return {
    deps: { rootDir: ROOT, fs, out: (l) => out.push(l), err: (l) => err.push(l) },
    files,
    out,
    err,
  };
}

function certPath(folder: string): string {
  return `revived/${folder}/certificate.json`;
}

function mixedHarness(): Harness {
  return harness({
    folders: ["twice-b", "passing", "broken", "failing", "twice-a", "uncertified"],
    certificates: {
      [certPath("passing")]: printCertificate(PASSING),
      [certPath("failing")]: printCertificate(FAILING),
      [certPath("broken")]: "{ this is not json",
      [certPath("twice-a")]: printCertificate(DUPLICATE_A),
      [certPath("twice-b")]: printCertificate(DUPLICATE_B),
    },
  });
}

describe("runBuildRegistry with a passing, a failing, an unparseable, and a duplicate certificate", () => {
  it("exits 0 and writes only the passing certificate to the registry file (Req 12.2)", () => {
    const h = mixedHarness();

    expect(runBuildRegistry(h.deps)).toBe(0);

    expect([...h.files.keys()]).toEqual([REGISTRY_RELATIVE_PATH]);
    const written = h.files.get(REGISTRY_RELATIVE_PATH) ?? "";
    expect(written).toBe(printRegistry(buildRegistry([PASSING])));

    const parsed = parseRegistryResult(written);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.registry.entries.map((e) => e.package)).toEqual(["ip"]);
      expect(parsed.registry.entries[0]?.originalVersion).toBe("2.0.1");
    }
  });

  it("names the failing certificate's folder and reason (Req 12.4)", () => {
    const h = mixedHarness();
    runBuildRegistry(h.deps);

    expect(h.err).toContain(
      "Excluded revived/failing: certificate has passed false (property-failed).",
    );
  });

  it("names the unparseable certificate's folder and the parse error (Req 12.4)", () => {
    const h = mixedHarness();
    runBuildRegistry(h.deps);

    expect(h.err).toContain(
      "Excluded revived/broken: certificate.json does not parse ($: certificate is not valid JSON).",
    );
  });

  it("names the duplicate package and its folders, and keeps neither certificate (Req 12.5)", () => {
    const h = mixedHarness();
    runBuildRegistry(h.deps);

    expect(h.err).toContain(
      'Duplicate package name "twice" in revived/twice-a, revived/twice-b; none of these certificates was kept.',
    );
    expect(h.files.get(REGISTRY_RELATIVE_PATH)).not.toContain("twice");
  });

  it("notes a folder without a certificate on stdout and reports the entry count", () => {
    const h = mixedHarness();
    runBuildRegistry(h.deps);

    expect(h.out).toEqual([
      "Skipped revived/uncertified: no readable certificate.json (not certified yet).",
      `Wrote ${REGISTRY_RELATIVE_PATH} with 1 entry.`,
    ]);
    expect(h.err).toHaveLength(3);
  });

  it("gives the same output whatever order the folders are listed in", () => {
    const a = mixedHarness();
    const b = mixedHarness();
    b.deps.fs = {
      ...b.deps.fs,
      listDirectories: (dir) => {
        const listed = a.deps.fs.listDirectories(dir);
        return listed === null ? null : [...listed].reverse();
      },
    };

    runBuildRegistry(a.deps);
    runBuildRegistry(b.deps);

    expect(b.files).toEqual(a.files);
    expect(b.out).toEqual(a.out);
    expect(b.err).toEqual(a.err);
  });
});

describe("runBuildRegistry edge cases", () => {
  it("writes an empty registry and exits 0 when no certificate passes", () => {
    const h = harness({
      folders: ["failing"],
      certificates: { [certPath("failing")]: printCertificate(FAILING) },
    });

    expect(runBuildRegistry(h.deps)).toBe(0);
    expect(h.files.get(REGISTRY_RELATIVE_PATH)).toBe(printRegistry({ entries: [] }));
    expect(h.out).toEqual([`Wrote ${REGISTRY_RELATIVE_PATH} with 0 entries.`]);
  });

  it("exits 1 and writes nothing when revived/ cannot be listed", () => {
    const h = harness({ folders: null, certificates: {} });

    expect(runBuildRegistry(h.deps)).toBe(1);
    expect(h.files.size).toBe(0);
    expect(h.err).toEqual(["Registry_Builder: cannot list revived/. No file was written."]);
  });

  it("exits 1 with the reason when the registry cannot be written", () => {
    const h = harness({
      folders: ["passing"],
      certificates: { [certPath("passing")]: printCertificate(PASSING) },
      writeError: new Error("disk full"),
    });

    expect(runBuildRegistry(h.deps)).toBe(1);
    expect(h.err).toEqual([
      `Registry_Builder: could not write ${REGISTRY_RELATIVE_PATH}: disk full`,
    ]);
    expect(h.out).toEqual([]);
  });
});
