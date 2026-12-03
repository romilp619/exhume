import { describe, expect, it } from "vitest";

import { buildSummary, sortCertificates } from "@/lib/summary";
import type {
  DeathCertificate,
  SourceName,
  SourceStatus,
  UnscannedDependency,
  Verdict,
  VulnerabilityRecord,
} from "@/lib/types";

const ALL_OK: Record<SourceName, SourceStatus> = {
  npm: "ok",
  downloads: "ok",
  osv: "ok",
  github: "ok",
};

function cert(overrides: Partial<DeathCertificate> & { name: string }): DeathCertificate {
  return {
    kinds: ["runtime"],
    specifiers: {},
    resolvedVersion: "1.0.0",
    latestVersion: "1.0.0",
    lastPublish: null,
    lastPushDate: null,
    vulnerabilities: [],
    packageDeprecated: false,
    packageDeprecationMessage: null,
    versionDeprecated: false,
    versionDeprecationMessage: null,
    archived: false,
    weeklyDownloads: 1000,
    maintainerCount: 2,
    deadScore: 0,
    scoreReasons: [],
    unknownSignals: [],
    verdict: "healthy",
    verdictReason: "No risk signals",
    sources: { ...ALL_OK },
    ...overrides,
  };
}

function vuln(id: string): VulnerabilityRecord {
  return { id, severity: "high", summary: "x", fixedVersion: null };
}

function certOf(name: string, verdict: Verdict, deadScore: number): DeathCertificate {
  return cert({ name, verdict, deadScore });
}

describe("sortCertificates", () => {
  it("orders by verdict (dead, at-risk, unknown, healthy), then score descending, then name ascending", () => {
    const input = [
      certOf("healthy-b", "healthy", 5),
      certOf("unknown-low", "unknown", 0),
      certOf("risk-low", "at-risk", 35),
      certOf("dead-low", "dead", 70),
      certOf("risk-high", "at-risk", 60),
      certOf("unknown-b", "unknown", 10),
      certOf("dead-high", "dead", 95),
      certOf("healthy-a", "healthy", 5),
      certOf("risk-tie-b", "at-risk", 40),
      certOf("unknown-a", "unknown", 10),
      certOf("risk-tie-a", "at-risk", 40),
    ];

    expect(sortCertificates(input).map((c) => c.name)).toEqual([
      "dead-high",
      "dead-low",
      "risk-high",
      "risk-tie-a",
      "risk-tie-b",
      "risk-low",
      "unknown-a",
      "unknown-b",
      "unknown-low",
      "healthy-a",
      "healthy-b",
    ]);
  });

  it("places an unknown package after at-risk and before healthy whatever the scores", () => {
    const input = [
      certOf("healthy-high", "healthy", 29),
      certOf("unknown-zero", "unknown", 0),
      certOf("risk-low", "at-risk", 30),
    ];

    expect(sortCertificates(input).map((c) => c.name)).toEqual([
      "risk-low",
      "unknown-zero",
      "healthy-high",
    ]);
  });

  it("breaks ties on score by name ascending within the same verdict", () => {
    const input = [
      certOf("zeta", "dead", 80),
      certOf("alpha", "dead", 80),
      certOf("mid", "dead", 80),
    ];

    expect(sortCertificates(input).map((c) => c.name)).toEqual(["alpha", "mid", "zeta"]);
  });

  it("ranks verdict above score: a low-score dead package precedes a high-score at-risk one", () => {
    const input = [certOf("risky", "at-risk", 69), certOf("dead-by-deprecation", "dead", 0)];

    expect(sortCertificates(input).map((c) => c.name)).toEqual(["dead-by-deprecation", "risky"]);
  });

  it("uses a code-point name order that is independent of input order", () => {
    const names = ["b", "a", "B", "A"];
    const forward = sortCertificates(names.map((n) => certOf(n, "healthy", 0))).map((c) => c.name);
    const backward = sortCertificates([...names].reverse().map((n) => certOf(n, "healthy", 0))).map(
      (c) => c.name,
    );

    expect(forward).toEqual(["A", "B", "a", "b"]);
    expect(backward).toEqual(forward);
  });

  it("returns an empty array for an empty result", () => {
    expect(sortCertificates([])).toEqual([]);
  });

  it("returns a new array and does not mutate the input", () => {
    const input = [certOf("b", "healthy", 1), certOf("a", "dead", 90)];
    const snapshot = [...input];

    const sorted = sortCertificates(input);

    expect(sorted).not.toBe(input);
    expect(input).toEqual(snapshot);
    expect(input.map((c) => c.name)).toEqual(["b", "a"]);
  });
});

describe("buildSummary", () => {
  it("returns all zeros and a non-minimum total for an empty result", () => {
    expect(buildSummary([], [])).toEqual({
      totalDependencies: 0,
      dead: 0,
      atRisk: 0,
      unknown: 0,
      healthy: 0,
      unscanned: 0,
      vulnerabilityTotal: 0,
      vulnerabilityTotalIsMinimum: false,
    });
  });

  it("counts verdicts, unscanned entries, and vulnerabilities", () => {
    const certificates = [
      cert({ name: "a", verdict: "dead", vulnerabilities: [vuln("1"), vuln("2")] }),
      cert({ name: "b", verdict: "at-risk", vulnerabilities: [vuln("3")] }),
      cert({ name: "c", verdict: "healthy" }),
    ];
    const unscanned: UnscannedDependency[] = [
      { name: "git-dep", kinds: ["runtime"], reason: "git specifier" },
    ];

    expect(buildSummary(certificates, unscanned)).toEqual({
      totalDependencies: 4,
      dead: 1,
      atRisk: 1,
      unknown: 0,
      healthy: 1,
      unscanned: 1,
      vulnerabilityTotal: 3,
      vulnerabilityTotalIsMinimum: false,
    });
  });

  it("counts unknown apart from every other verdict", () => {
    const certificates = [
      cert({ name: "a", verdict: "dead" }),
      cert({ name: "b", verdict: "at-risk" }),
      cert({ name: "c", verdict: "unknown", sources: { ...ALL_OK, npm: "timeout" } }),
      cert({ name: "d", verdict: "unknown", sources: { ...ALL_OK, npm: "not_found" } }),
      cert({ name: "e", verdict: "healthy" }),
    ];
    const unscanned: UnscannedDependency[] = [
      { name: "git-dep", kinds: ["runtime"], reason: "git specifier" },
    ];

    expect(buildSummary(certificates, unscanned)).toEqual({
      totalDependencies: 6,
      dead: 1,
      atRisk: 1,
      unknown: 2,
      healthy: 1,
      unscanned: 1,
      vulnerabilityTotal: 0,
      vulnerabilityTotalIsMinimum: false,
    });
  });

  it("does not count an unknown certificate as healthy", () => {
    const summary = buildSummary([cert({ name: "a", verdict: "unknown" })], []);

    expect(summary.unknown).toBe(1);
    expect(summary.healthy).toBe(0);
    expect(summary.dead).toBe(0);
    expect(summary.atRisk).toBe(0);
  });

  describe("vulnerabilityTotalIsMinimum", () => {
    it("is false when every certificate has OSV status ok", () => {
      const certificates = [cert({ name: "a" }), cert({ name: "b" })];

      expect(buildSummary(certificates, []).vulnerabilityTotalIsMinimum).toBe(false);
    });

    it.each<SourceStatus>(["not_found", "rate_limited", "timeout", "error"])(
      "is true when one certificate has OSV status %s",
      (status) => {
        const certificates = [
          cert({ name: "a", vulnerabilities: [vuln("1")] }),
          cert({ name: "b", sources: { ...ALL_OK, osv: status } }),
        ];

        const summary = buildSummary(certificates, []);

        expect(summary.vulnerabilityTotalIsMinimum).toBe(true);
        expect(summary.vulnerabilityTotal).toBe(1);
      },
    );

    it("is not affected by non-OSV source failures", () => {
      const certificates = [
        cert({ name: "a", sources: { ...ALL_OK, npm: "error", downloads: "timeout", github: "rate_limited" } }),
      ];

      expect(buildSummary(certificates, []).vulnerabilityTotalIsMinimum).toBe(false);
    });

    it("is false when only unscanned dependencies exist", () => {
      const unscanned: UnscannedDependency[] = [
        { name: "x", kinds: ["dev"], reason: "file specifier" },
      ];

      expect(buildSummary([], unscanned).vulnerabilityTotalIsMinimum).toBe(false);
    });
  });
});
