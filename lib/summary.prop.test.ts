import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { buildSummary, collectDataGaps, sortCertificates } from "@/lib/summary";
import { VERDICT_RANK } from "@/lib/types";
import type {
  DataGap,
  DeathCertificate,
  DependencyKind,
  SourceName,
  SourceStatus,
  UnscannedDependency,
  Verdict,
  VulnerabilityRecord,
} from "@/lib/types";

const NUM_RUNS = 100;

// ---------------------------------------------------------------------------
// Shared certificate arbitraries (module level, reused by Properties 45-48)
// ---------------------------------------------------------------------------

export const SOURCE_NAMES: readonly SourceName[] = ["npm", "downloads", "osv", "github"];

export const arbSourceStatus: fc.Arbitrary<SourceStatus> = fc.constantFrom<SourceStatus>(
  "ok",
  "not_found",
  "not_applicable",
  "rate_limited",
  "timeout",
  "error",
);

export const arbSources: fc.Arbitrary<Record<SourceName, SourceStatus>> = fc.record({
  npm: arbSourceStatus,
  downloads: arbSourceStatus,
  osv: arbSourceStatus,
  github: arbSourceStatus,
});

const arbVerdict: fc.Arbitrary<Verdict> = fc.constantFrom<Verdict>(
  "dead",
  "at-risk",
  "unknown",
  "healthy",
);

const arbVulnerability: fc.Arbitrary<VulnerabilityRecord> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 12 }),
  severity: fc.constantFrom("critical", "high", "moderate", "low", "unknown" as const),
  summary: fc.string({ maxLength: 40 }),
  fixedVersion: fc.option(fc.constantFrom("1.0.1", "2.3.4", "0.0.1"), { nil: null }),
});

const arbKinds: fc.Arbitrary<DependencyKind[]> = fc.constantFrom<DependencyKind[]>(
  ["runtime"],
  ["dev"],
  ["runtime", "dev"],
);

const arbDateString: fc.Arbitrary<string | null> = fc.option(
  fc
    .date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2030-01-01T00:00:00Z"), noInvalidDate: true })
    .map((d) => d.toISOString()),
  { nil: null },
);

/** A Death_Certificate with arbitrary content; names are not guaranteed unique. */
export const arbCertificate: fc.Arbitrary<DeathCertificate> = fc.record({
  name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
  kinds: arbKinds,
  specifiers: fc.constant({}),
  resolvedVersion: fc.option(fc.constantFrom("1.0.0", "2.1.3", "0.4.0"), { nil: null }),
  latestVersion: fc.option(fc.constantFrom("1.0.0", "2.1.3", "3.0.0"), { nil: null }),
  lastPublish: arbDateString,
  lastPushDate: arbDateString,
  vulnerabilities: fc.array(arbVulnerability, { maxLength: 4 }),
  packageDeprecated: fc.option(fc.boolean(), { nil: null }),
  packageDeprecationMessage: fc.option(fc.string({ maxLength: 30 }), { nil: null }),
  versionDeprecated: fc.option(fc.boolean(), { nil: null }),
  versionDeprecationMessage: fc.option(fc.string({ maxLength: 30 }), { nil: null }),
  archived: fc.option(fc.boolean(), { nil: null }),
  weeklyDownloads: fc.option(fc.nat({ max: 10_000_000 }), { nil: null }),
  maintainerCount: fc.option(fc.nat({ max: 20 }), { nil: null }),
  deadScore: fc.integer({ min: 0, max: 100 }),
  scoreReasons: fc.array(fc.string({ maxLength: 30 }), { maxLength: 3 }),
  unknownSignals: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
  verdict: arbVerdict,
  verdictReason: fc.string({ minLength: 1, maxLength: 30 }),
  sources: arbSources,
});

export const arbCertificates: fc.Arbitrary<DeathCertificate[]> = fc.array(arbCertificate, {
  maxLength: 30,
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("summary properties", () => {
  // Feature: graveyard-scan, Property 45: Data gaps produce notices
  it("Property 45: Data gaps produce notices", () => {
    // **Validates: Requirements 14.1**
    fc.assert(
      fc.property(arbCertificates, (certificates) => {
        const gaps = collectDataGaps(certificates);

        // Expected counts, computed independently: certificates per (source, cause).
        const expected = new Map<string, number>();
        for (const certificate of certificates) {
          for (const source of SOURCE_NAMES) {
            const status = certificate.sources[source];
            if (status === "ok" || status === "not_applicable") continue;
            const key = `${source}|${status}`;
            expected.set(key, (expected.get(key) ?? 0) + 1);
          }
        }

        // Exactly one notice per distinct affected (source, cause): no duplicates, none missing.
        const keys = gaps.map((gap: DataGap) => `${gap.source}|${gap.cause}`);
        expect(new Set(keys).size).toBe(keys.length);
        expect(new Set(keys)).toEqual(new Set(expected.keys()));

        // Each notice reports the number of affected dependencies, always at least one.
        for (const gap of gaps) {
          expect(gap.affectedCount).toBe(expected.get(`${gap.source}|${gap.cause}`));
          expect(gap.affectedCount).toBeGreaterThanOrEqual(1);
          expect(gap.affectedCount).toBeLessThanOrEqual(certificates.length);
          // "ok" and "not_applicable" never produce a notice.
          expect(gap.cause).not.toBe("ok");
          expect(gap.cause).not.toBe("not_applicable");
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 46: Verdict counts partition the certificates
  it("Property 46: Verdict counts partition the certificates", () => {
    // **Validates: Requirements 16.2**
    const arbUnscanned: fc.Arbitrary<UnscannedDependency[]> = fc.array(
      fc.record({
        name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
        kinds: arbKinds,
        reason: fc.string({ minLength: 1, maxLength: 30 }),
      }),
      { maxLength: 10 },
    );

    fc.assert(
      fc.property(arbCertificates, arbUnscanned, (certificates, unscanned) => {
        const summary = buildSummary(certificates, unscanned);

        // The four verdict counts sum to the number of certificates.
        expect(summary.dead + summary.atRisk + summary.unknown + summary.healthy).toBe(
          certificates.length,
        );

        // Each count matches an independent tally of its verdict.
        expect(summary.dead).toBe(certificates.filter((c) => c.verdict === "dead").length);
        expect(summary.atRisk).toBe(certificates.filter((c) => c.verdict === "at-risk").length);
        expect(summary.unknown).toBe(certificates.filter((c) => c.verdict === "unknown").length);
        expect(summary.healthy).toBe(certificates.filter((c) => c.verdict === "healthy").length);

        // Unscanned dependencies never leak into the verdict counts.
        expect(summary.totalDependencies).toBe(certificates.length + unscanned.length);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 47: Total dependency count invariant
  it("Property 47: Total dependency count invariant", () => {
    // **Validates: Requirements 16.3**
    const arbUnscanned: fc.Arbitrary<UnscannedDependency[]> = fc.array(
      fc.record({
        name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
        kinds: arbKinds,
        reason: fc.string({ minLength: 1, maxLength: 30 }),
      }),
      { maxLength: 10 },
    );

    fc.assert(
      fc.property(arbCertificates, arbUnscanned, (certificates, unscanned) => {
        const summary = buildSummary(certificates, unscanned);

        // Total Dependencies = Death_Certificates + Unscanned_Dependencies.
        expect(summary.totalDependencies).toBe(certificates.length + unscanned.length);

        // The unscanned figure reported by the summary matches the input.
        expect(summary.unscanned).toBe(unscanned.length);

        // Equivalent partition form: scanned verdicts plus unscanned make up the total.
        expect(
          summary.dead + summary.atRisk + summary.unknown + summary.healthy + summary.unscanned,
        ).toBe(summary.totalDependencies);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 48: Summary totals are correct
  it("Property 48: Summary totals are correct", () => {
    // **Validates: Requirements 16.1, 16.5**
    const arbUnscanned: fc.Arbitrary<UnscannedDependency[]> = fc.array(
      fc.record({
        name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
        kinds: arbKinds,
        reason: fc.string({ minLength: 1, maxLength: 30 }),
      }),
      { maxLength: 10 },
    );

    fc.assert(
      fc.property(arbCertificates, arbUnscanned, (certificates, unscanned) => {
        const summary = buildSummary(certificates, unscanned);

        // Aggregates computed independently of the implementation.
        let expectedVulnerabilities = 0;
        for (const certificate of certificates) {
          expectedVulnerabilities += certificate.vulnerabilities.length;
        }

        expect(summary.totalDependencies).toBe(certificates.length + unscanned.length);
        expect(summary.dead).toBe(certificates.filter((c) => c.verdict === "dead").length);
        expect(summary.atRisk).toBe(certificates.filter((c) => c.verdict === "at-risk").length);

        // The vulnerability total is the sum of every certificate's vulnerability records.
        expect(summary.vulnerabilityTotal).toBe(expectedVulnerabilities);

        // The total is labelled a minimum exactly when some OSV source is not "ok".
        expect(summary.vulnerabilityTotalIsMinimum).toBe(
          certificates.some((c) => c.sources.osv !== "ok"),
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: unknown-verdict-and-client-timeout, Property 6: The summary counts unknown separately
  it("Property 6: each certificate lands in exactly one count and sorting follows the verdict rank", () => {
    // **Validates: Requirements 2.4, 2.5, 2.10, 3.4**
    const arbUnscanned: fc.Arbitrary<UnscannedDependency[]> = fc.array(
      fc.record({
        name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
        kinds: arbKinds,
        reason: fc.string({ minLength: 1, maxLength: 30 }),
      }),
      { maxLength: 10 },
    );
    let unknownSeen = 0;

    fc.assert(
      fc.property(arbCertificates, arbUnscanned, (certificates, unscanned) => {
        const summary = buildSummary(certificates, unscanned);
        const unknownCount = certificates.filter((c) => c.verdict === "unknown").length;
        unknownSeen += unknownCount;

        // summary.unknown is exactly the number of unknown certificates.
        expect(summary.unknown).toBe(unknownCount);
        // Counts plus unscanned equal the total, so no certificate is counted twice or dropped.
        expect(
          summary.dead + summary.atRisk + summary.unknown + summary.healthy + summary.unscanned,
        ).toBe(summary.totalDependencies);
        expect(summary.totalDependencies).toBe(certificates.length + unscanned.length);

        // sortCertificates returns a permutation of its input without mutating it.
        const before = [...certificates];
        const sorted = sortCertificates(certificates);
        expect(certificates).toEqual(before);
        expect(sorted).toHaveLength(certificates.length);
        const key = (c: DeathCertificate): string => JSON.stringify(c);
        expect(sorted.map(key).sort()).toEqual(certificates.map(key).sort());

        // Adjacent pairs never go against the verdict rank (dead, at-risk, unknown, healthy),
        // then Dead_Score descending.
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1];
          const next = sorted[i];
          if (prev === undefined || next === undefined) continue;
          expect(VERDICT_RANK[prev.verdict]).toBeGreaterThanOrEqual(VERDICT_RANK[next.verdict]);
          if (prev.verdict === next.verdict) {
            expect(prev.deadScore).toBeGreaterThanOrEqual(next.deadScore);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // The unknown verdict was exercised.
    expect(unknownSeen).toBeGreaterThan(0);
  });});
