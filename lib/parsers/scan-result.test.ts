/**
 * Unit tests for `isScanResult`, the strict client-side check of a scan response.
 *
 * It must accept every real result, including certificates with the verdict
 * `unknown`, and reject a response whose certificate has a verdict outside
 * `dead`, `at-risk`, `unknown`, `healthy`, so a newer server is never rendered
 * as healthy ground by an older client.
 *
 * Validates: Requirements 1.5, 2.6
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { createHauntedFixtureTransport } from "@/lib/__fixtures__/haunted-example/transport";
import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { runScan } from "@/lib/scan";
import type { ScanResult } from "@/lib/types";

import { parseManifest } from "./package-json";
import { isScanResult } from "./scan-result";

/** A certificate that is valid in every field, so only the field under test can cause a rejection. */
function certificateWith(verdict: string): Record<string, unknown> {
  return {
    name: "next",
    kinds: ["runtime"],
    specifiers: { runtime: "^15.0.0" },
    resolvedVersion: null,
    latestVersion: null,
    lastPublish: null,
    lastPushDate: null,
    vulnerabilities: [
      { id: "GHSA-aaaa-bbbb-cccc", severity: "high", summary: "x", fixedVersion: null },
    ],
    packageDeprecated: null,
    packageDeprecationMessage: null,
    versionDeprecated: null,
    versionDeprecationMessage: null,
    archived: null,
    weeklyDownloads: null,
    maintainerCount: null,
    deadScore: 0,
    scoreReasons: [],
    unknownSignals: ["deprecated"],
    verdict,
    verdictReason: "reason",
    sources: { npm: "timeout", downloads: "ok", osv: "error", github: "error" },
  };
}

function resultWith(verdict: string): Record<string, unknown> {
  return {
    scanTime: "2026-01-01T00:00:00.000Z",
    certificates: [certificateWith(verdict)],
    unscanned: [{ name: "local", kinds: ["dev"], reason: "file: specifier" }],
    rejected: [{ name: "Bad Name", reason: "invalid" }],
    summary: {
      totalDependencies: 2,
      dead: 0,
      atRisk: 0,
      unknown: 1,
      healthy: 0,
      unscanned: 1,
      vulnerabilityTotal: 1,
      vulnerabilityTotalIsMinimum: true,
    },
    dataGaps: [{ source: "npm", cause: "timeout", affectedCount: 1 }],
  };
}

/** A deep copy of a valid result with one change applied through `mutate`. */
function withChange(mutate: (result: Record<string, unknown>, cert: Record<string, unknown>) => void): unknown {
  const result = structuredClone(resultWith("unknown"));
  const certificate = (result.certificates as Record<string, unknown>[])[0];
  if (certificate === undefined) throw new Error("no certificate");
  mutate(result, certificate);
  return result;
}

describe("isScanResult: accepted values", () => {
  it("accepts a valid result with an unknown certificate after a JSON round trip", () => {
    const roundTripped: unknown = JSON.parse(JSON.stringify(resultWith("unknown")));
    expect(isScanResult(roundTripped)).toBe(true);
  });

  it.each(["dead", "at-risk", "unknown", "healthy"])("accepts the verdict %s", (verdict) => {
    expect(isScanResult(resultWith(verdict))).toBe(true);
  });

  it("accepts an empty result and does not require counts inside summary", () => {
    expect(
      isScanResult({
        scanTime: "2026-01-01T00:00:00.000Z",
        certificates: [],
        unscanned: [],
        rejected: [],
        summary: {},
        dataGaps: [],
      }),
    ).toBe(true);
  });

  describe("the haunted example result", () => {
    let result: ScanResult;

    beforeAll(async () => {
      clearCache();
      const parsed = parseManifest(
        readFileSync(join(__dirname, "..", "haunted-example.json"), "utf8"),
      );
      if (!parsed.ok) throw new Error(`haunted-example.json failed to parse: ${parsed.reason}`);
      const fixture = createHauntedFixtureTransport();
      result = await runScan(parsed.manifest, {
        deadlineMs: 10_000,
        scanTime: new Date(fixture.fixture.captureTime),
        clients: createClientBundle({ transport: fixture.transport }),
      });
    });

    it("is accepted, also after a JSON round trip", () => {
      expect(result.certificates.length).toBeGreaterThan(0);
      expect(isScanResult(result)).toBe(true);
      const roundTripped: unknown = JSON.parse(JSON.stringify(result));
      expect(isScanResult(roundTripped)).toBe(true);
    });
  });
});

describe("isScanResult: rejected values", () => {
  it("rejects a response with verdict: \"mystery\"", () => {
    expect(isScanResult(resultWith("mystery"))).toBe(false);
  });

  it.each([null, undefined, 42, "text", true, [], [resultWith("healthy")]])(
    "rejects the non-object root %j",
    (value) => {
      expect(isScanResult(value)).toBe(false);
    },
  );

  const rootCases: Array<[string, (result: Record<string, unknown>) => void]> = [
    ["scanTime missing", (r) => delete r.scanTime],
    ["scanTime not a string", (r) => (r.scanTime = 1)],
    ["certificates missing", (r) => delete r.certificates],
    ["certificates not an array", (r) => (r.certificates = {})],
    ["unscanned missing", (r) => delete r.unscanned],
    ["rejected missing", (r) => delete r.rejected],
    ["dataGaps missing", (r) => delete r.dataGaps],
    ["summary missing", (r) => delete r.summary],
    ["summary not an object", (r) => (r.summary = [])],
    ["unscanned entry without reason", (r) => (r.unscanned = [{ name: "a", kinds: ["dev"] }])],
    ["unscanned entry with a bad kind", (r) => (r.unscanned = [{ name: "a", kinds: ["peer"], reason: "x" }])],
    ["rejected entry without name", (r) => (r.rejected = [{ reason: "x" }])],
    ["dataGap with an unknown source", (r) => (r.dataGaps = [{ source: "pypi", cause: "timeout", affectedCount: 1 }])],
    ["dataGap with an unknown cause", (r) => (r.dataGaps = [{ source: "npm", cause: "ok", affectedCount: 1 }])],
    ["dataGap with a non-numeric affectedCount", (r) => (r.dataGaps = [{ source: "npm", cause: "timeout", affectedCount: "1" }])],
  ];

  it.each(rootCases)("rejects a result with %s", (_label, mutate) => {
    expect(isScanResult(withChange((result) => mutate(result)))).toBe(false);
  });

  const certificateCases: Array<[string, (cert: Record<string, unknown>) => void]> = [
    ["name missing", (c) => delete c.name],
    ["name not a string", (c) => (c.name = 5)],
    ["verdict missing", (c) => delete c.verdict],
    ["verdict of the wrong type", (c) => (c.verdict = 1)],
    ["verdictReason missing", (c) => delete c.verdictReason],
    ["deadScore not a number", (c) => (c.deadScore = "0")],
    ["deadScore not finite", (c) => (c.deadScore = Number.POSITIVE_INFINITY)],
    ["scoreReasons not a string array", (c) => (c.scoreReasons = [1])],
    ["unknownSignals missing", (c) => delete c.unknownSignals],
    ["kinds missing", (c) => delete c.kinds],
    ["kinds with a bad entry", (c) => (c.kinds = ["optional"])],
    ["specifiers not an object", (c) => (c.specifiers = "^1.0.0")],
    ["specifiers with a non-string value", (c) => (c.specifiers = { runtime: 1 })],
    ["resolvedVersion undefined", (c) => delete c.resolvedVersion],
    ["lastPublish a number", (c) => (c.lastPublish = 1)],
    ["archived a string", (c) => (c.archived = "no")],
    ["weeklyDownloads a string", (c) => (c.weeklyDownloads = "5")],
    ["maintainerCount NaN", (c) => (c.maintainerCount = Number.NaN)],
    ["vulnerabilities not an array", (c) => (c.vulnerabilities = {})],
    ["vulnerability without id", (c) => (c.vulnerabilities = [{ severity: "low", summary: "", fixedVersion: null }])],
    ["vulnerability with an unknown severity", (c) => (c.vulnerabilities = [{ id: "a", severity: "extreme", summary: "", fixedVersion: null }])],
    ["vulnerability with a numeric fixedVersion", (c) => (c.vulnerabilities = [{ id: "a", severity: "low", summary: "", fixedVersion: 1 }])],
    ["sources missing", (c) => delete c.sources],
    ["sources missing one source", (c) => (c.sources = { npm: "ok", downloads: "ok", osv: "ok" })],
    ["sources with an invalid status", (c) => (c.sources = { npm: "ok", downloads: "ok", osv: "ok", github: "maybe" })],
  ];

  it.each(certificateCases)("rejects a certificate with %s", (_label, mutate) => {
    expect(isScanResult(withChange((_result, cert) => mutate(cert)))).toBe(false);
  });

  it("rejects the whole result when only the second certificate is invalid", () => {
    const result = resultWith("healthy");
    result.certificates = [certificateWith("healthy"), certificateWith("mystery")];
    expect(isScanResult(result)).toBe(false);
  });

  it("does not throw on a hostile object whose getters throw", () => {
    const hostile = {
      get scanTime(): string {
        throw new Error("boom");
      },
    };
    expect(isScanResult(hostile)).toBe(false);
  });
});
