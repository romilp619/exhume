import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { classify } from "@/lib/scoring/classify";
import { arbRiskierPair, arbRiskSignals } from "@/lib/scoring/risk-signals.arbitraries";
import { computeDeadScore } from "@/lib/scoring/score";
import { riskierOrEqual } from "@/lib/scoring/signals";
import { VERDICT_RANK } from "@/lib/types";
import type { RiskSignals, Verdict } from "@/lib/types";

const NUM_RUNS = 100;

// ---------------------------------------------------------------------------
// Shared arbitraries (module level, reused by Properties 37-43)
// ---------------------------------------------------------------------------

/** Dead_Score is an integer in [0, 100]. */
export const arbDeadScore: fc.Arbitrary<number> = fc.integer({ min: 0, max: 100 });

/** The classifier takes an optional latestVersion that never affects the verdict. */
export const arbLatestVersion: fc.Arbitrary<string | null | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.string({ maxLength: 20 }),
);

const VERDICTS: readonly Verdict[] = ["dead", "at-risk", "healthy"];

/** Text that each verdict's reason must contain to name its condition. */
const REASON_CONDITIONS: Record<Verdict, RegExp> = {
  dead: /deprecated|archived|Dead score|Unfixed vulnerability/,
  "at-risk": /deprecated, upgrade to|Dead score|vulnerabilit/,
  unknown: /npm registry/,
  healthy: /No abandonment signals/,
};

describe("classifier properties", () => {
  // Feature: graveyard-scan, Property 36: Classifier totality and reason
  it("Property 36: Classifier totality and reason", () => {
    // **Validates: Requirements 12.1, 12.8**
    fc.assert(
      fc.property(arbRiskSignals, arbDeadScore, arbLatestVersion, (signals, score, latest) => {
        const result = classify(signals, score, latest);

        // Exactly one verdict, from the closed set
        expect(VERDICTS).toContain(result.verdict);

        // Non-empty plain-text reason that names the condition for that verdict
        expect(typeof result.reason).toBe("string");
        expect(result.reason.trim().length).toBeGreaterThan(0);
        // latestVersion is caller-supplied text that the reason embeds verbatim; React escapes it on render.
        // Check that the classifier itself adds no markup around it.
        const withoutLatest = latest ? result.reason.split(latest).join("") : result.reason;
        expect(withoutLatest).not.toMatch(/[<>]/);
        expect(result.reason).toMatch(REASON_CONDITIONS[result.verdict]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 37: Dead by package deprecation, archive, or high score
  it("Property 37: Dead by package deprecation, archive, or high score", () => {
    // **Validates: Requirements 12.2**
    const known = (value: boolean) => ({ known: true as const, value });

    // Each trigger forces one dead condition and leaves every other input arbitrary.
    const arbTriggered = fc.oneof(
      // Known Package_Deprecated, any Dead_Score
      fc
        .tuple(arbRiskSignals, arbDeadScore)
        .map(([signals, score]) => ({ signals: { ...signals, deprecated: known(true) }, score })),
      // Known archived, any Dead_Score
      fc
        .tuple(arbRiskSignals, arbDeadScore)
        .map(([signals, score]) => ({ signals: { ...signals, archived: known(true) }, score })),
      // Dead_Score of 70 or higher, any signals
      fc
        .tuple(arbRiskSignals, fc.integer({ min: 70, max: 100 }))
        .map(([signals, score]) => ({ signals, score })),
    );

    fc.assert(
      fc.property(arbTriggered, arbLatestVersion, ({ signals, score }, latest) => {
        expect(classify(signals, score, latest).verdict).toBe("dead");
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 38: Dead by unfixed vulnerability on a stale package
  it("Property 38: Dead by unfixed vulnerability on a stale package", () => {
    // **Validates: Requirements 12.3**
    const STALE_PUBLISH_THRESHOLD_DAYS = 730;
    const known = <T>(value: T) => ({ known: true as const, value });

    // Force at least one unfixed vulnerability and a known publish age at or above
    // the threshold (including exactly 730). Every other signal, and the Dead_Score
    // (including values below 70), stays arbitrary so that only this condition
    // can be responsible for the dead verdict.
    const arbStaleUnfixed = fc
      .tuple(
        arbRiskSignals,
        fc.integer({ min: 1, max: 50 }),
        fc.oneof(
          fc.constant(STALE_PUBLISH_THRESHOLD_DAYS),
          fc.integer({ min: STALE_PUBLISH_THRESHOLD_DAYS, max: 20_000 }),
        ),
      )
      .map(([signals, unfixed, days]) => ({
        ...signals,
        vulnsNoFix: known(unfixed),
        daysSincePublish: known(days),
      }));

    fc.assert(
      fc.property(arbStaleUnfixed, arbDeadScore, arbLatestVersion, (signals, score, latest) => {
        expect(classify(signals, score, latest).verdict).toBe("dead");
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 39: At-risk and healthy partition
  it("Property 39: At-risk and healthy partition", () => {
    // **Validates: Requirements 12.4, 12.5**
    const STALE_PUBLISH_THRESHOLD_DAYS = 730;
    const known = <T>(value: T) => ({ known: true as const, value });
    const isTrue = (s: { known: true; value: boolean } | { known: false }) => s.known && s.value;
    const isFalse = (s: { known: true; value: boolean } | { known: false }) => s.known && !s.value;
    const count = (s: { known: true; value: number } | { known: false }) => (s.known ? s.value : 0);

    // Independent oracle for the dead conditions of Requirements 12.2 and 12.3.
    const meetsDeadCondition = (signals: RiskSignals, score: number): boolean =>
      isTrue(signals.deprecated) ||
      isTrue(signals.archived) ||
      score >= 70 ||
      (count(signals.vulnsNoFix) > 0 &&
        signals.daysSincePublish.known &&
        signals.daysSincePublish.value >= STALE_PUBLISH_THRESHOLD_DAYS);

    // Half of the signals are "quiet" (no vulnerabilities, version not deprecated) so the
    // healthy branch is reached often; the other half are arbitrary so at-risk is too.
    const arbSignals = fc.oneof(
      arbRiskSignals,
      fc
        .tuple(
          arbRiskSignals,
          fc.constantFrom(known(0), { known: false as const }),
          fc.constantFrom(known(0), { known: false as const }),
          fc.constantFrom(known(false), { known: false as const }),
        )
        .map(([signals, vulnsNoFix, vulnsWithFix, versionDeprecated]) => ({
          ...signals,
          vulnsNoFix,
          vulnsWithFix,
          versionDeprecated,
        })),
    );

    // Scores concentrated around the 30 and 70 boundaries as well as the full range.
    const arbScore = fc.oneof(
      arbDeadScore,
      fc.integer({ min: 0, max: 29 }),
      fc.integer({ min: 30, max: 69 }),
    );

    const arbNotDead = fc
      .tuple(arbSignals, arbScore)
      .filter(([signals, score]) => !meetsDeadCondition(signals, score));

    const seen = new Set<Verdict>();

    fc.assert(
      fc.property(arbNotDead, arbLatestVersion, ([signals, score], latest) => {
        // Requirement 12.4: at-risk conditions
        const atRisk =
          (score >= 30 && score <= 69) ||
          count(signals.vulnsNoFix) + count(signals.vulnsWithFix) > 0 ||
          (isTrue(signals.versionDeprecated) && isFalse(signals.deprecated));

        const { verdict } = classify(signals, score, latest);
        seen.add(verdict);

        // Requirement 12.5: otherwise healthy. Never dead, since no dead condition holds.
        expect(verdict).toBe(atRisk ? "at-risk" : "healthy");
      }),
      { numRuns: NUM_RUNS },
    );

    // Both sides of the partition were exercised.
    expect(seen.has("at-risk")).toBe(true);
    expect(seen.has("healthy")).toBe(true);
  });

  // Feature: graveyard-scan, Property 40: At-risk on version-only deprecation with upgrade reason
  it("Property 40: At-risk on version-only deprecation with upgrade reason", () => {
    // **Validates: Requirements 12.4, 12.9**
    const STALE_PUBLISH_THRESHOLD_DAYS = 730;
    const known = <T>(value: T) => ({ known: true as const, value });

    // Version_Deprecated known-true, Package_Deprecated known-false, and no dead condition:
    // archived is not known-true, the Dead_Score is below 70, and an unfixed vulnerability
    // is never paired with a known publish age at or above the stale threshold.
    // Vulnerabilities, other signals, and scores of 0-69 stay arbitrary.
    const arbVersionOnly = fc
      .tuple(arbRiskSignals, fc.integer({ min: 0, max: 69 }), fc.boolean())
      .map(([signals, score, archivedKnownFalse]) => {
        const base: RiskSignals = {
          ...signals,
          versionDeprecated: known(true),
          deprecated: known(false),
          archived: archivedKnownFalse ? known(false) : { known: false },
        };
        const unfixed = base.vulnsNoFix.known && base.vulnsNoFix.value > 0;
        const stale =
          base.daysSincePublish.known && base.daysSincePublish.value >= STALE_PUBLISH_THRESHOLD_DAYS;
        const safe: RiskSignals =
          unfixed && stale ? { ...base, daysSincePublish: known(STALE_PUBLISH_THRESHOLD_DAYS - 1) } : base;
        return { signals: safe, score };
      });

    // A usable latest version (non-empty), or one that is omitted, null, or empty.
    const arbNamedLatest = fc.string({ minLength: 1, maxLength: 20 });
    const arbMissingLatest = fc.constantFrom<string | null | undefined>(undefined, null, "");

    fc.assert(
      fc.property(
        arbVersionOnly,
        fc.oneof(arbNamedLatest, arbMissingLatest),
        ({ signals, score }, latest) => {
          const result = classify(signals, score, latest);

          expect(result.verdict).toBe("at-risk");
          const target = latest ? latest : "the latest version";
          expect(result.reason).toBe(`This version is deprecated, upgrade to ${target}`);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 41: Dead takes precedence over version-only deprecation
  it("Property 41: Dead takes precedence over version-only deprecation", () => {
    // **Validates: Requirements 12.10**
    const STALE_PUBLISH_THRESHOLD_DAYS = 730;
    const known = <T>(value: T) => ({ known: true as const, value });

    // Version-only deprecation: Version_Deprecated known-true, Package_Deprecated known-false.
    const versionOnly = (signals: RiskSignals): RiskSignals => ({
      ...signals,
      versionDeprecated: known(true),
      deprecated: known(false),
    });

    // Each branch forces one dead condition from 12.2 or 12.3 (other than package
    // deprecation, which is excluded by the version-only precondition).
    const arbDeadVersionOnly = fc.oneof(
      // Archived known-true, any Dead_Score
      fc
        .tuple(arbRiskSignals, arbDeadScore)
        .map(([signals, score]) => ({
          signals: { ...versionOnly(signals), archived: known(true) },
          score,
        })),
      // Dead_Score of 70 or higher
      fc
        .tuple(arbRiskSignals, fc.integer({ min: 70, max: 100 }))
        .map(([signals, score]) => ({ signals: versionOnly(signals), score })),
      // Unfixed vulnerability with a known publish age at or above the stale threshold
      fc
        .tuple(
          arbRiskSignals,
          arbDeadScore,
          fc.integer({ min: 1, max: 50 }),
          fc.oneof(
            fc.constant(STALE_PUBLISH_THRESHOLD_DAYS),
            fc.integer({ min: STALE_PUBLISH_THRESHOLD_DAYS, max: 20_000 }),
          ),
        )
        .map(([signals, score, unfixed, days]) => ({
          signals: {
            ...versionOnly(signals),
            vulnsNoFix: known(unfixed),
            daysSincePublish: known(days),
          },
          score,
        })),
    );

    fc.assert(
      fc.property(arbDeadVersionOnly, arbLatestVersion, ({ signals, score }, latest) => {
        expect(classify(signals, score, latest).verdict).toBe("dead");
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 42: Unknown signals satisfy no condition
  it("Property 42: Unknown signals satisfy no condition", () => {
    // **Validates: Requirements 12.6**
    const known = <T>(value: T) => ({ known: true as const, value });
    const unknown = { known: false as const };
    const STALE = 730;

    type Patch = Partial<RiskSignals>;
    type Scenario = {
      /** Signal(s) known, so the condition fires. */
      withKnown: Patch;
      expectedKnown: Verdict;
      /** The signal the condition depends on is unknown, the other inputs unchanged. */
      withUnknown: Patch;
      expectedUnknown: Verdict;
    };

    // One scenario per classification condition that depends on a signal. The Dead_Score
    // is a separate input kept below 30, so only the signal under test can raise the verdict.
    const scenarios: readonly Scenario[] = [
      // Package_Deprecated (Req 12.2), with a version-only deprecation that needs deprecated known-false
      {
        withKnown: { deprecated: known(true), versionDeprecated: known(true) },
        expectedKnown: "dead",
        withUnknown: { deprecated: unknown, versionDeprecated: known(true) },
        expectedUnknown: "healthy",
      },
      // Archived (Req 12.2)
      {
        withKnown: { archived: known(true) },
        expectedKnown: "dead",
        withUnknown: { archived: unknown },
        expectedUnknown: "healthy",
      },
      // Unfixed vulnerability count on a stale package (Req 12.3): the count is unknown
      {
        withKnown: { vulnsNoFix: known(1), daysSincePublish: known(STALE) },
        expectedKnown: "dead",
        withUnknown: { vulnsNoFix: unknown, daysSincePublish: known(STALE) },
        expectedUnknown: "healthy",
      },
      // Unfixed vulnerability on a stale package (Req 12.3): the publish age is unknown.
      // The vulnerability still makes the package at-risk, but not dead.
      {
        withKnown: { vulnsNoFix: known(1), daysSincePublish: known(STALE) },
        expectedKnown: "dead",
        withUnknown: { vulnsNoFix: known(1), daysSincePublish: unknown },
        expectedUnknown: "at-risk",
      },
      // Version-only deprecation (Req 12.4): Version_Deprecated unknown
      {
        withKnown: { versionDeprecated: known(true), deprecated: known(false) },
        expectedKnown: "at-risk",
        withUnknown: { versionDeprecated: unknown, deprecated: known(false) },
        expectedUnknown: "healthy",
      },
      // Any vulnerability (Req 12.4): fixable count unknown
      {
        withKnown: { vulnsWithFix: known(1) },
        expectedKnown: "at-risk",
        withUnknown: { vulnsWithFix: unknown },
        expectedUnknown: "healthy",
      },
    ];

    // Signals that no condition reacts to unless a scenario patches them: not deprecated,
    // not archived, no vulnerabilities (known zero or unknown), never version-deprecated.
    const arbQuietSignals = fc
      .tuple(
        arbRiskSignals,
        fc.constantFrom(known(false), unknown),
        fc.constantFrom(known(false), unknown),
        fc.constantFrom(known(false), unknown),
        fc.constantFrom(known(0), unknown),
        fc.constantFrom(known(0), unknown),
      )
      .map(
        ([signals, deprecated, archived, versionDeprecated, vulnsNoFix, vulnsWithFix]): RiskSignals => ({
          ...signals,
          deprecated,
          archived,
          versionDeprecated,
          vulnsNoFix,
          vulnsWithFix,
        }),
      );

    const arbQuietScore = fc.integer({ min: 0, max: 29 });

    fc.assert(
      fc.property(
        arbQuietSignals,
        arbQuietScore,
        fc.constantFrom(...scenarios),
        arbLatestVersion,
        (quiet, score, scenario, latest) => {
          // Control: with the signal known, the condition fires (the property is not vacuous).
          const fired = classify({ ...quiet, ...scenario.withKnown }, score, latest);
          expect(fired.verdict).toBe(scenario.expectedKnown);

          // With the signal unknown, the condition does not fire on account of that signal.
          const result = classify({ ...quiet, ...scenario.withUnknown }, score, latest);
          expect(result.verdict).toBe(scenario.expectedUnknown);
          expect(VERDICT_RANK[result.verdict]).toBeLessThan(VERDICT_RANK[fired.verdict]);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 43: Classifier monotonicity
  it("Property 43: Classifier monotonicity", () => {
    // **Validates: Requirements 12.7**
    fc.assert(
      fc.property(arbRiskierPair, arbLatestVersion, ([a, b], latest) => {
        // Generator sanity: b is Riskier_Or_Equal to a.
        expect(riskierOrEqual(a, b)).toBe(true);

        // Each Dead_Score is computed from its own signals by the Scoring_Engine.
        const verdictA = classify(a, computeDeadScore(a).score, latest).verdict;
        const verdictB = classify(b, computeDeadScore(b).score, latest).verdict;

        expect(VERDICT_RANK[verdictB]).toBeGreaterThanOrEqual(VERDICT_RANK[verdictA]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
