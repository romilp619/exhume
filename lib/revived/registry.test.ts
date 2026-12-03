import { describe, expect, it } from "vitest";
import { REVIVED_PACKAGE_SCOPE } from "./config";
import {
  buildRegistry,
  buildRegistryWithReport,
  compareCodePoints,
  matchRevival,
  parseRegistry,
  parseRegistryResult,
  printRegistry,
  resolveGraveState,
} from "./registry";
import type { EquivalenceCertificate } from "./types";

function cert(overrides: Partial<EquivalenceCertificate> = {}): EquivalenceCertificate {
  return {
    schemaVersion: 1,
    package: "ip",
    originalVersion: "2.0.1",
    revivedVersion: "1.0.0",
    properties: 3,
    totalInputs: 3000,
    passed: true,
    cvesFixed: [{ id: "CVE-2024-29415", summary: "Non-canonical addresses miscategorized" }],
    behaviorChanges: [
      {
        cve: "CVE-2024-29415",
        function: "isLoopback",
        exampleInputs: ["127.1"],
        originalOutput: false,
        revivedOutput: true,
      },
    ],
    testedAt: "2026-12-01T10:00:00.000Z",
    gitCommit: "a".repeat(40),
    workingTreeClean: true,
    crew: [
      { agent: "Archaeologist", firstEntryDate: "2026-12-01" },
      { agent: "Witness", firstEntryDate: "2026-12-01" },
    ],
    failureReasons: [],
    ...overrides,
  };
}

describe("buildRegistryWithReport", () => {
  it("returns an empty registry for an empty list (Req 12.11)", () => {
    expect(buildRegistryWithReport([])).toEqual({ registry: { entries: [] }, excluded: [], duplicates: [] });
  });

  it("builds an entry from a passed certificate with the default scope", () => {
    const [entry] = buildRegistry([cert()]).entries;
    expect(entry).toEqual({
      package: "ip",
      originalVersion: "2.0.1",
      revivedVersion: "1.0.0",
      publishedName: `${REVIVED_PACKAGE_SCOPE}/ip`,
      properties: 3,
      totalInputs: 3000,
      cvesFixed: cert().cvesFixed,
      behaviorChanges: cert().behaviorChanges,
      crew: cert().crew,
      testedAt: "2026-12-01T10:00:00.000Z",
      gitCommit: "a".repeat(40),
    });
  });

  it("uses a passed scope and the scoped-name folder rule", () => {
    const { entries } = buildRegistry([cert({ package: "@foo/bar" })], "@acme");
    expect(entries[0]?.publishedName).toBe("@acme/foo__bar");
  });

  it("excludes failing certificates and drops duplicated packages, reporting both", () => {
    const failing = cert({
      package: "querystring",
      passed: false,
      failureReasons: [{ code: "property-failed", detail: "parse matches original" }],
    });
    const report = buildRegistryWithReport([cert({ package: "zz" }), failing, cert(), cert({ revivedVersion: "1.0.1" })]);
    expect(report.registry.entries.map((e) => e.package)).toEqual(["zz"]);
    expect(report.duplicates).toEqual(["ip"]);
    expect(report.excluded).toEqual([
      { package: "querystring", reason: "certificate has passed false (property-failed)" },
    ]);
  });

  it("excludes a failing certificate and reports its package and reason (Req 12.4)", () => {
    const failing = cert({
      package: "querystring",
      originalVersion: "0.2.1",
      passed: false,
      failureReasons: [{ code: "crew-log-missing", detail: "CREW-LOG.md not found" }],
    });
    const report = buildRegistryWithReport([cert(), failing]);
    expect(report.registry.entries.map((e) => e.package)).toEqual(["ip"]);
    expect(report.excluded).toEqual([
      { package: "querystring", reason: "certificate has passed false (crew-log-missing)" },
    ]);
    expect(report.duplicates).toEqual([]);
  });

  it("drops both certificates of a duplicate pair and reports the package name (Req 12.5)", () => {
    const report = buildRegistryWithReport([cert(), cert({ revivedVersion: "1.0.1" })]);
    expect(report.registry.entries).toEqual([]);
    expect(report.duplicates).toEqual(["ip"]);
    expect(report.excluded).toEqual([]);
  });

  it("orders entries by code point and does not depend on input order", () => {
    const certs = [cert({ package: "b" }), cert({ package: "A" }), cert({ package: "a" })];
    const forward = buildRegistry(certs);
    expect(forward.entries.map((e) => e.package)).toEqual(["A", "a", "b"]);
    expect(buildRegistry([...certs].reverse())).toEqual(forward);
  });
});

describe("compareCodePoints", () => {
  it("orders astral characters after high BMP characters", () => {
    // U+FFFF is a single code unit 0xFFFF; U+1F600 starts with 0xD83D, which
    // sorts lower by code unit but higher by code point.
    expect(compareCodePoints("\u{1F600}", "\uFFFF")).toBeGreaterThan(0);
    expect(compareCodePoints("ab", "ab")).toBe(0);
    expect(compareCodePoints("a", "ab")).toBeLessThan(0);
  });
});

describe("printRegistry and parseRegistry", () => {
  it("round-trips and prints deterministically with a trailing newline", () => {
    const registry = buildRegistry([cert(), cert({ package: "querystring" })]);
    const text = printRegistry(registry);
    expect(text.endsWith("}\n")).toBe(true);
    expect(parseRegistry(text)).toEqual(registry);
    expect(printRegistry(parseRegistry(text))).toBe(text);
  });

  it("keeps a __proto__ key in a behavior-change value as an own key", () => {
    const text = printRegistry(
      buildRegistry([
        cert({
          behaviorChanges: [
            { cve: "X", function: "parse", exampleInputs: [], originalOutput: JSON.parse('{"__proto__":{"p":1}}'), revivedOutput: {} },
          ],
        }),
      ]),
    );
    const out = parseRegistry(text).entries[0]?.behaviorChanges[0]?.originalOutput;
    expect(Object.hasOwn(out as object, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>)["p"]).toBeUndefined();
  });

  it.each([
    ["not json", "{", "$"],
    ["missing entries", "{}", "$.entries"],
    ["wrong type", '{"entries":[{"package":1}]}', "$.entries[0].package"],
  ])("returns a typed error for %s and an empty registry from parseRegistry", (_label, text, path) => {
    const result = parseRegistryResult(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.path).toBe(path);
    expect(parseRegistry(text)).toEqual({ entries: [] });
  });

  it("rejects entries out of code-point order or duplicated", () => {
    const one = buildRegistry([cert()]);
    const duplicated = { entries: [...one.entries, ...one.entries] };
    const result = parseRegistryResult(printRegistry(duplicated));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.path).toBe("$.entries[1].package");
  });
});

describe("matchRevival", () => {
  const registry = buildRegistry([cert(), cert({ package: "querystring", originalVersion: "0.2.1" })]);

  it("returns the entry on an exact name and original-version match", () => {
    expect(matchRevival(registry, "ip", "2.0.1")).toBe(registry.entries[0]);
    expect(matchRevival(registry, "querystring", "0.2.1")?.package).toBe("querystring");
  });

  it.each([
    ["null resolved version", "ip", null],
    ["different version", "ip", "2.0.0"],
    ["unknown package", "left-pad", "2.0.1"],
    ["case-different name", "IP", "2.0.1"],
    ["version with prefix", "ip", "v2.0.1"],
  ])("returns null for a %s", (_label, name, version) => {
    expect(matchRevival(registry, name, version)).toBeNull();
  });

  it("does not match IP against an ip entry, or ip against an IP entry (Req 13.3)", () => {
    expect(matchRevival(registry, "IP", "2.0.1")).toBeNull();
    const upper = buildRegistry([cert({ package: "IP" })]);
    expect(matchRevival(upper, "ip", "2.0.1")).toBeNull();
    expect(matchRevival(upper, "IP", "2.0.1")?.package).toBe("IP");
  });

  it("returns null for an empty registry", () => {
    expect(matchRevival({ entries: [] }, "ip", "2.0.1")).toBeNull();
  });
});

describe("resolveGraveState", () => {
  const entry = buildRegistry([cert()]).entries[0] ?? null;

  it("returns revived for dead or at-risk with a match", () => {
    expect(resolveGraveState("dead", entry)).toBe("revived");
    expect(resolveGraveState("at-risk", entry)).toBe("revived");
  });

  it("returns healthy for a healthy verdict even with a match (Req 13.5)", () => {
    expect(resolveGraveState("healthy", entry)).toBe("healthy");
  });

  it("returns unknown for an unknown verdict even with a match", () => {
    expect(entry).not.toBeNull();
    expect(resolveGraveState("unknown", entry)).toBe("unknown");
  });

  it("returns the verdict unchanged without a match", () => {
    expect(resolveGraveState("dead", null)).toBe("dead");
    expect(resolveGraveState("at-risk", null)).toBe("at-risk");
    expect(resolveGraveState("unknown", null)).toBe("unknown");
    expect(resolveGraveState("healthy", null)).toBe("healthy");
  });
});
