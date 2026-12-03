import { describe, expect, it } from "vitest";
import { buildSummary } from "../summary";
import type {
  DeathCertificate,
  UnscannedDependency,
  Verdict,
  VulnerabilityRecord,
} from "../types";
import { buildGraveSummary } from "./summary";
import type { RevivalEntry, RevivedRegistry } from "./types";

function vuln(id: string): VulnerabilityRecord {
  return { id, severity: "high", summary: `${id} summary`, fixedVersion: null };
}

function certificate(
  name: string,
  verdict: Verdict,
  resolvedVersion: string | null,
  vulnerabilities: VulnerabilityRecord[] = [],
  osv: DeathCertificate["sources"]["osv"] = "ok",
): DeathCertificate {
  return {
    name,
    kinds: ["runtime"],
    specifiers: { runtime: resolvedVersion ?? "^1.0.0" },
    resolvedVersion,
    latestVersion: resolvedVersion,
    lastPublish: "2020-01-01T00:00:00.000Z",
    lastPushDate: null,
    vulnerabilities,
    packageDeprecated: false,
    packageDeprecationMessage: null,
    versionDeprecated: false,
    versionDeprecationMessage: null,
    archived: false,
    weeklyDownloads: 1000,
    maintainerCount: 1,
    deadScore: verdict === "dead" ? 80 : verdict === "at-risk" ? 40 : 0,
    scoreReasons: [`${name} reason`],
    unknownSignals: [],
    verdict,
    verdictReason: `${name} is ${verdict}`,
    sources: { npm: "ok", downloads: "ok", osv, github: "not_applicable" },
  };
}

function revivalEntry(pkg: string, originalVersion: string): RevivalEntry {
  return {
    package: pkg,
    originalVersion,
    revivedVersion: "1.0.0",
    publishedName: `@exhume/${pkg}`,
    properties: 3,
    totalInputs: 3000,
    cvesFixed: [],
    behaviorChanges: [],
    crew: [],
    testedAt: "2026-12-01T10:00:00.000Z",
    gitCommit: "a".repeat(40),
  };
}

const certificates: DeathCertificate[] = [
  certificate("ip", "dead", "2.0.1", [vuln("GHSA-ip-1"), vuln("GHSA-ip-2")]),
  certificate("request", "dead", "2.88.2", [vuln("GHSA-req-1")]),
  certificate("lodash", "at-risk", "4.17.20", [vuln("GHSA-lo-1")], "timeout"),
  certificate("react", "healthy", "18.2.0"),
];

const unscanned: UnscannedDependency[] = [
  { name: "local-lib", kinds: ["runtime"], reason: "file: specifier" },
  { name: "git-lib", kinds: ["dev"], reason: "git specifier" },
];

const emptyRegistry: RevivedRegistry = { entries: [] };

describe("buildGraveSummary", () => {
  it("reproduces buildSummary with revived 0 for an empty registry", () => {
    const base = buildSummary(certificates, unscanned);
    expect(buildGraveSummary(certificates, unscanned, emptyRegistry)).toEqual({ ...base, revived: 0 });
    expect(base).toEqual({
      totalDependencies: 6,
      dead: 2,
      atRisk: 1,
      unknown: 0,
      healthy: 1,
      unscanned: 2,
      vulnerabilityTotal: 4,
      vulnerabilityTotalIsMinimum: true,
    });
  });

  it("moves a matched dead certificate to revived and keeps the vulnerability total", () => {
    const base = buildSummary(certificates, unscanned);
    const registry: RevivedRegistry = { entries: [revivalEntry("ip", "2.0.1")] };
    const summary = buildGraveSummary(certificates, unscanned, registry);

    expect(summary).toEqual({
      totalDependencies: 6,
      dead: 1,
      atRisk: 1,
      unknown: 0,
      healthy: 1,
      revived: 1,
      unscanned: 2,
      vulnerabilityTotal: base.vulnerabilityTotal,
      vulnerabilityTotalIsMinimum: base.vulnerabilityTotalIsMinimum,
    });
    expect(summary.vulnerabilityTotal).toBe(4);
  });

  it("keeps a matched healthy certificate healthy", () => {
    const registry: RevivedRegistry = { entries: [revivalEntry("react", "18.2.0")] };
    const summary = buildGraveSummary(certificates, unscanned, registry);
    expect(summary.healthy).toBe(1);
    expect(summary.revived).toBe(0);
    expect(summary).toEqual({ ...buildSummary(certificates, unscanned), revived: 0 });
  });

  it("does not revive a certificate whose resolved version differs from the original version", () => {
    const registry: RevivedRegistry = { entries: [revivalEntry("ip", "2.0.0")] };
    const summary = buildGraveSummary(certificates, unscanned, registry);
    expect(summary.dead).toBe(2);
    expect(summary.revived).toBe(0);
  });

  it("counts an unknown certificate with a registry match as unknown, not revived", () => {
    const unknownIp = certificate("ip", "unknown", "2.0.1");
    const registry: RevivedRegistry = { entries: [revivalEntry("ip", "2.0.1")] };

    const summary = buildGraveSummary([unknownIp, ...certificates.slice(1)], unscanned, registry);

    expect(summary.unknown).toBe(1);
    expect(summary.revived).toBe(0);
    expect(summary.dead).toBe(1);
    expect(summary.atRisk).toBe(1);
    expect(summary.healthy).toBe(1);
    expect(summary.dead + summary.atRisk + summary.unknown + summary.healthy + summary.revived).toBe(4);
    expect(summary.totalDependencies).toBe(6);
  });

  it("counts unknown the same with or without a registry entry for the package", () => {
    const unknownCerts = [certificate("ip", "unknown", "2.0.1"), certificate("tmp", "unknown", null)];
    const withEntry = buildGraveSummary(unknownCerts, [], { entries: [revivalEntry("ip", "2.0.1")] });
    const without = buildGraveSummary(unknownCerts, [], emptyRegistry);

    expect(withEntry).toEqual(without);
    expect(without.unknown).toBe(2);
    expect(without.revived).toBe(0);
  });});
