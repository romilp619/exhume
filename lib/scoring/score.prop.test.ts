import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeDeadScore, listUnknownSignals } from "@/lib/scoring/score";
import {
  arbDeprecationToggle,
  arbRiskierPair,
  arbRiskierThan,
  arbRiskSignals,
  arbWeightSumOver100,
} from "@/lib/scoring/risk-signals.arbitraries";
import { riskierOrEqual } from "@/lib/scoring/signals";
import type { HighestSeverity, Known, RiskSignals } from "@/lib/types";

const NUM_RUNS = 100;

// Independent oracle of the design's Dead_Score weight table (W1-W10). It is written from the
// design table and Requirement 11, as plain step functions over the raw signal values, and does
// not import anything from score.ts internals.
const oracleVal = <T>(signal: Known<T>): T | undefined => (signal.known ? signal.value : undefined);

const ORACLE_SEVERITY_WEIGHT: Record<HighestSeverity, number> = {
  critical: 10,
  high: 6,
  moderate: 3,
  low: 1,
  none: 0,
};

/** Signal_Weights W1..W10, in table order. Unknown signals weigh 0. */
function oracleWeights(s: RiskSignals): number[] {
  const deprecated = oracleVal(s.deprecated);
  const versionDeprecated = oracleVal(s.versionDeprecated);
  const archived = oracleVal(s.archived);
  const noFix = oracleVal(s.vulnsNoFix);
  const withFix = oracleVal(s.vulnsWithFix);
  const severity = oracleVal(s.highestSeverity);
  const publish = oracleVal(s.daysSincePublish);
  const push = oracleVal(s.daysSincePush);
  const downloads = oracleVal(s.weeklyDownloads);
  const maintainers = oracleVal(s.maintainerCount);

  const w1 = deprecated === true ? 40 : 0;
  const w2 = versionDeprecated === true && deprecated === false ? 10 : 0;
  const w3 = archived === true ? 35 : 0;
  const w4 = noFix === undefined ? 0 : Math.min(30, 15 * noFix);
  const w5 = withFix === undefined ? 0 : Math.min(10, 5 * withFix);
  const w6 = severity === undefined ? 0 : ORACLE_SEVERITY_WEIGHT[severity];
  const w7 =
    publish === undefined ? 0 : publish >= 1460 ? 30 : publish >= 730 ? 20 : publish >= 365 ? 10 : 0;
  const w8 = push === undefined ? 0 : push >= 730 ? 10 : push >= 365 ? 5 : 0;
  const w9 = downloads === undefined ? 0 : downloads < 100 ? 5 : 0;
  const w10 = maintainers === undefined ? 0 : maintainers === 0 ? 6 : maintainers === 1 ? 3 : 0;
  return [w1, w2, w3, w4, w5, w6, w7, w8, w9, w10];
}

const oracleRawSum = (s: RiskSignals): number => oracleWeights(s).reduce((a, b) => a + b, 0);
const oracleScore = (s: RiskSignals): number => Math.min(100, oracleRawSum(s));

const knownOf = <T>(value: T): Known<T> => ({ known: true, value });
const UNKNOWN_SIGNAL: Known<never> = { known: false };

/** Every signal unknown: weighs 0 in every table entry. */
const ALL_UNKNOWN: RiskSignals = {
  deprecated: UNKNOWN_SIGNAL,
  versionDeprecated: UNKNOWN_SIGNAL,
  archived: UNKNOWN_SIGNAL,
  vulnsNoFix: UNKNOWN_SIGNAL,
  vulnsWithFix: UNKNOWN_SIGNAL,
  highestSeverity: UNKNOWN_SIGNAL,
  daysSincePublish: UNKNOWN_SIGNAL,
  daysSincePush: UNKNOWN_SIGNAL,
  weeklyDownloads: UNKNOWN_SIGNAL,
  maintainerCount: UNKNOWN_SIGNAL,
};

const arbBoundaryKnown = <T>(values: readonly T[]): fc.Arbitrary<Known<T>> =>
  fc.oneof(
    { arbitrary: fc.constantFrom(...values).map((v) => knownOf(v)), weight: 4 },
    { arbitrary: fc.constant<Known<T>>(UNKNOWN_SIGNAL), weight: 1 },
  );

/** RiskSignals drawn from values at and next to every tier boundary of W4-W10. */
const arbBoundarySignals: fc.Arbitrary<RiskSignals> = fc.record({
  deprecated: arbBoundaryKnown([true, false]),
  versionDeprecated: arbBoundaryKnown([true, false]),
  archived: arbBoundaryKnown([true, false]),
  vulnsNoFix: arbBoundaryKnown([0, 1, 2, 3, 100]),
  vulnsWithFix: arbBoundaryKnown([0, 1, 2, 3, 100]),
  highestSeverity: arbBoundaryKnown<HighestSeverity>(["none", "low", "moderate", "high", "critical"]),
  daysSincePublish: arbBoundaryKnown([0, 364, 365, 729, 730, 1459, 1460, 100_000]),
  daysSincePush: arbBoundaryKnown([0, 364, 365, 729, 730, 100_000]),
  weeklyDownloads: arbBoundaryKnown([0, 99, 100, 101, 10_000_000]),
  maintainerCount: arbBoundaryKnown([0, 1, 2, 3]),
});

describe("score properties", () => {
  // Feature: graveyard-scan, Property 28: Score is a bounded integer
  // For any RiskSignals, the Dead_Score is an integer in the inclusive range 0 to 100.
  // **Validates: Requirements 11.1**
  describe("Property 28: Score is a bounded integer", () => {
    it("is an integer in 0..100 for any RiskSignals", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          const { score } = computeDeadScore(signals);
          expect(Number.isInteger(score)).toBe(true);
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("stays at or below 100 when the raw weight sum exceeds 100", () => {
      fc.assert(
        fc.property(arbWeightSumOver100, (signals) => {
          const { score } = computeDeadScore(signals);
          expect(Number.isInteger(score)).toBe(true);
          expect(score).toBe(100);
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 29: Score determinism
  // For any RiskSignals, computing the Dead_Score and Score_Reasons twice yields identical results.
  // **Validates: Requirements 11.2**
  describe("Property 29: Score determinism", () => {
    it("yields identical score and reasons when computed twice for the same signals", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          const first = computeDeadScore(signals);
          const second = computeDeadScore(signals);
          expect(second.score).toBe(first.score);
          expect(second.reasons).toEqual(first.reasons);
          expect(second).toEqual(first);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("yields identical results for a structurally equal copy of the signals", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          const copy = structuredClone(signals);
          expect(computeDeadScore(copy)).toEqual(computeDeadScore(signals));
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 30: Score monotonicity
  // For any RiskSignals A and B where B is Riskier_Or_Equal to A, the Dead_Score of B is
  // greater than or equal to the Dead_Score of A.
  // **Validates: Requirements 11.3**
  describe("Property 30: Score monotonicity", () => {
    it("never lowers the score when signals get riskier", () => {
      fc.assert(
        fc.property(arbRiskierPair, ([a, b]) => {
          expect(riskierOrEqual(a, b)).toBe(true);
          expect(computeDeadScore(b).score).toBeGreaterThanOrEqual(computeDeadScore(a).score);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("never lowers the score when raising signals that include the deprecation flags (W1/W2 swap)", () => {
      fc.assert(
        fc.property(
          arbDeprecationToggle.chain((a) => arbRiskierThan(a).map((b): [RiskSignals, RiskSignals] => [a, b])),
          ([a, b]) => {
            expect(riskierOrEqual(a, b)).toBe(true);
            expect(computeDeadScore(b).score).toBeGreaterThanOrEqual(computeDeadScore(a).score);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 31: Dead_Score equals the capped weight-table sum
  // For any RiskSignals, the Dead_Score equals the smaller of 100 and the sum of the ten named
  // Signal_Weights (W1-W10), each computed as its step function of the corresponding signal.
  // **Validates: Requirements 11.9, 11.10, 11.13, 11.14, 11.15, 11.16, 11.17, 11.18, 11.19, 11.20, 11.21, 11.23**
  describe("Property 31: Dead_Score equals the capped weight-table sum", () => {
    it("equals min(100, sum of W1..W10) for any RiskSignals", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          expect(computeDeadScore(signals).score).toBe(oracleScore(signals));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("equals min(100, sum of W1..W10) for signals at and beside every tier boundary", () => {
      fc.assert(
        fc.property(arbBoundarySignals, (signals) => {
          expect(computeDeadScore(signals).score).toBe(oracleScore(signals));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("applies the cap last: equals 100 when the uncapped sum exceeds 100", () => {
      fc.assert(
        fc.property(arbWeightSumOver100, (signals) => {
          expect(oracleRawSum(signals)).toBeGreaterThan(100);
          expect(computeDeadScore(signals).score).toBe(100);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("equals the uncapped sum when it is at most 100", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          fc.pre(oracleRawSum(signals) <= 100);
          expect(computeDeadScore(signals).score).toBe(oracleRawSum(signals));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("gives each entry exactly its own weight when every other signal is unknown", () => {
      const single = fc.oneof(
        arbBoundaryKnown([true, false]).map((deprecated): RiskSignals => ({ ...ALL_UNKNOWN, deprecated })),
        fc
          .tuple(arbBoundaryKnown([true, false]), arbBoundaryKnown([true, false]))
          .map(([deprecated, versionDeprecated]): RiskSignals => ({
            ...ALL_UNKNOWN,
            deprecated,
            versionDeprecated,
          })),
        arbBoundaryKnown([true, false]).map((archived): RiskSignals => ({ ...ALL_UNKNOWN, archived })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, vulnsNoFix: s.vulnsNoFix })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, vulnsWithFix: s.vulnsWithFix })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, highestSeverity: s.highestSeverity })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, daysSincePublish: s.daysSincePublish })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, daysSincePush: s.daysSincePush })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, weeklyDownloads: s.weeklyDownloads })),
        arbBoundarySignals.map((s): RiskSignals => ({ ...ALL_UNKNOWN, maintainerCount: s.maintainerCount })),
      );
      fc.assert(
        fc.property(single, (signals) => {
          // With all other signals unknown, the score is that entry's weight alone (no cap reached).
          expect(computeDeadScore(signals).score).toBe(oracleScore(signals));
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 32: Version-deprecation weight does not stack with package deprecation
  // For any RiskSignals, the Version_Deprecated weight (W2) is 10 exactly when Version_Deprecated is
  // known-true and Package_Deprecated is known-false, and is 0 whenever Package_Deprecated is true or
  // unknown, so the 40-point package-deprecation weight replaces rather than adds to the 10-point one.
  // **Validates: Requirements 11.11, 11.12**
  describe("Property 32: Version-deprecation weight does not stack with package deprecation", () => {
    /** The same signals with Version_Deprecated replaced. */
    const withVersionDeprecated = (s: RiskSignals, versionDeprecated: Known<boolean>): RiskSignals => ({
      ...s,
      versionDeprecated,
    });

    it("scores 10 / 40 / 0 for known-false / known-true / unknown Package_Deprecated when only deprecation is known", () => {
      fc.assert(
        fc.property(arbDeprecationToggle, (signals) => {
          const isolated: RiskSignals = {
            ...ALL_UNKNOWN,
            deprecated: signals.deprecated,
            versionDeprecated: knownOf(true),
          };
          const expected = !signals.deprecated.known ? 0 : signals.deprecated.value ? 40 : 10;
          expect(computeDeadScore(isolated).score).toBe(expected);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("adds nothing for a known-true Version_Deprecated when Package_Deprecated is true or unknown", () => {
      fc.assert(
        fc.property(
          arbDeprecationToggle,
          fc.constantFrom<Known<boolean>>(knownOf(false), UNKNOWN_SIGNAL),
          (signals, otherVersionState) => {
            fc.pre(!signals.deprecated.known || signals.deprecated.value);
            const without = withVersionDeprecated(signals, otherVersionState);
            expect(computeDeadScore(signals)).toEqual(computeDeadScore(without));
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });

    it("adds exactly 10 (before the cap) for a known-true Version_Deprecated when Package_Deprecated is known-false", () => {
      fc.assert(
        fc.property(
          arbDeprecationToggle,
          fc.constantFrom<Known<boolean>>(knownOf(false), UNKNOWN_SIGNAL),
          (signals, otherVersionState) => {
            fc.pre(signals.deprecated.known && !signals.deprecated.value);
            const without = withVersionDeprecated(signals, otherVersionState);
            const rest = oracleRawSum(without);
            const withScore = computeDeadScore(signals).score;
            expect(withScore).toBe(Math.min(100, rest + 10));
            expect(withScore - computeDeadScore(without).score).toBe(Math.min(100, rest + 10) - Math.min(100, rest));
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });

    it("never scores package-deprecated plus version-deprecated above package-deprecated alone", () => {
      fc.assert(
        fc.property(arbDeprecationToggle, (signals) => {
          const packageDeprecated: RiskSignals = { ...signals, deprecated: knownOf(true) };
          const both = computeDeadScore(packageDeprecated).score;
          const packageOnly = computeDeadScore(withVersionDeprecated(packageDeprecated, knownOf(false))).score;
          expect(both).toBe(packageOnly);
          // The 40 replaces the 10: the W1+W2 contribution is 40, never 50.
          expect(both).toBe(oracleScore(packageDeprecated));
          expect(oracleWeights(packageDeprecated)[1]).toBe(0);
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 33: Score implies reasons
  // For any RiskSignals, when the Dead_Score is greater than 0 the list of Score_Reasons is non-empty,
  // and each risk signal that contributes to the score has a Score_Reason naming it and stating its
  // value and its Signal_Weight.
  // **Validates: Requirements 11.6, 11.5, 11.22**
  describe("Property 33: Score implies reasons", () => {
    const grouped = (n: number): string => n.toLocaleString("en-US");

    /**
     * What the reason for each contributing table entry (W1..W10) must say, written from
     * Requirement 11.22: it names the signal, states the signal's value, and states `(+weight)`.
     * Only entries with weight > 0 are returned, in table order.
     */
    type ReasonExpectation = { id: string; weight: number; name: RegExp; value: string | RegExp };
    function expectedReasons(s: RiskSignals): ReasonExpectation[] {
      const weights = oracleWeights(s);
      const severity = oracleVal(s.highestSeverity);
      const noFix = oracleVal(s.vulnsNoFix);
      const withFix = oracleVal(s.vulnsWithFix);
      const publish = oracleVal(s.daysSincePublish);
      const push = oracleVal(s.daysSincePush);
      const downloads = oracleVal(s.weeklyDownloads);
      const maintainers = oracleVal(s.maintainerCount);
      const all: ReasonExpectation[] = [
        { id: "W1", weight: weights[0], name: /deprecated/i, value: /package/i },
        { id: "W2", weight: weights[1], name: /deprecated/i, value: /version/i },
        { id: "W3", weight: weights[2], name: /archived/i, value: /archived/i },
        { id: "W4", weight: weights[3], name: /vulnerabilit/i, value: grouped(noFix ?? 0) },
        { id: "W5", weight: weights[4], name: /vulnerabilit/i, value: grouped(withFix ?? 0) },
        { id: "W6", weight: weights[5], name: /severity/i, value: severity ?? "" },
        { id: "W7", weight: weights[6], name: /published/i, value: grouped(publish ?? 0) },
        { id: "W8", weight: weights[7], name: /push/i, value: grouped(push ?? 0) },
        { id: "W9", weight: weights[8], name: /download/i, value: grouped(downloads ?? 0) },
        {
          id: "W10",
          weight: weights[9],
          name: /maintainer/i,
          value: maintainers === 0 ? /\bno maintainers\b/i : /\b1 maintainer\b/i,
        },
      ];
      return all.filter((e) => e.weight > 0);
    }

    const matches = (text: string, pattern: string | RegExp): boolean =>
      typeof pattern === "string" ? text.includes(pattern) : pattern.test(text);

    const assertReasonsImplied = (signals: RiskSignals): void => {
      const { score, reasons } = computeDeadScore(signals);
      const expected = expectedReasons(signals);

      // Req 11.6: a positive score always comes with at least one reason.
      if (score > 0) {
        expect(reasons.length).toBeGreaterThan(0);
      }

      // Req 11.5: exactly one reason per contributing signal, none for the others.
      expect(reasons).toHaveLength(expected.length);
      reasons.forEach((reason) => {
        expect(typeof reason).toBe("string");
        expect(reason.trim().length).toBeGreaterThan(0);
      });

      // Req 11.22: each reason names its signal, states its value, and states its weight.
      expected.forEach((exp, i) => {
        const reason = reasons[i];
        expect(matches(reason, exp.name), `${exp.id} reason names its signal: "${reason}"`).toBe(true);
        expect(matches(reason, exp.value), `${exp.id} reason states its value: "${reason}"`).toBe(true);
        expect(reason, `${exp.id} reason states its weight`).toMatch(new RegExp(`\\(\\+${exp.weight}\\)$`));
      });

      // The stated weights are the weights that were summed: they add up to the uncapped sum.
      const statedSum = reasons.reduce((sum, reason) => {
        const m = /\(\+(\d+)\)$/.exec(reason);
        return sum + (m ? Number(m[1]) : 0);
      }, 0);
      expect(Math.min(100, statedSum)).toBe(score);
    };

    it("gives a non-empty reason list whenever the score is above 0, one reason per contributing signal", () => {
      fc.assert(fc.property(arbRiskSignals, assertReasonsImplied), { numRuns: NUM_RUNS });
    });

    it("holds for signals at and beside every tier boundary", () => {
      fc.assert(fc.property(arbBoundarySignals, assertReasonsImplied), { numRuns: NUM_RUNS });
    });

    it("keeps one reason for every contributing signal when the score is capped at 100", () => {
      fc.assert(
        fc.property(arbWeightSumOver100, (signals) => {
          const { score, reasons } = computeDeadScore(signals);
          expect(score).toBe(100);
          expect(reasons).toHaveLength(expectedReasons(signals).length);
          assertReasonsImplied(signals);
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 34: Unknown signals are neutral to the score
  // For any risk signal, a RiskSignals set in which that signal is unknown produces the same
  // Dead_Score as the otherwise-identical set in which that signal holds its least-risky known value.
  // The one coupling is W1/W2: W2 is 10 only when Package_Deprecated is known-false, so for
  // Package_Deprecated the least-risky known value (false) re-enables W2 when Version_Deprecated is
  // known-true. That signal's contribution is therefore W1 + W2, and the property is stated for it
  // through exactly that contribution.
  // **Validates: Requirements 11.7**
  describe("Property 34: Unknown signals are neutral to the score", () => {
    type SignalName = keyof RiskSignals;

    const SIGNAL_NAMES: readonly SignalName[] = [
      "deprecated",
      "versionDeprecated",
      "archived",
      "vulnsNoFix",
      "vulnsWithFix",
      "highestSeverity",
      "daysSincePublish",
      "daysSincePush",
      "weeklyDownloads",
      "maintainerCount",
    ];

    /** The least-risky known value of every signal (weight 0 in its own table entry). */
    const LEAST_RISKY: { [K in SignalName]: RiskSignals[K] } = {
      deprecated: knownOf(false),
      versionDeprecated: knownOf(false),
      archived: knownOf(false),
      vulnsNoFix: knownOf(0),
      vulnsWithFix: knownOf(0),
      highestSeverity: knownOf<HighestSeverity>("none"),
      daysSincePublish: knownOf(0),
      daysSincePush: knownOf(0),
      weeklyDownloads: knownOf(10_000_000),
      maintainerCount: knownOf(2),
    };

    /** Indexes into oracleWeights (W1..W10) that make up each signal's contribution. */
    const CONTRIBUTION_INDEXES: Record<SignalName, readonly number[]> = {
      deprecated: [0, 1], // W1, plus the W2 it enables when known-false (the W1/W2 coupling)
      versionDeprecated: [1],
      archived: [2],
      vulnsNoFix: [3],
      vulnsWithFix: [4],
      highestSeverity: [5],
      daysSincePublish: [6],
      daysSincePush: [7],
      weeklyDownloads: [8],
      maintainerCount: [9],
    };

    const withSignal = (s: RiskSignals, name: SignalName, value: RiskSignals[SignalName]): RiskSignals =>
      ({ ...s, [name]: value }) as RiskSignals;

    const asUnknown = (s: RiskSignals, name: SignalName): RiskSignals => withSignal(s, name, UNKNOWN_SIGNAL);

    /** The uncapped weight sum the implementation reports, read from its "(+w)" reasons. */
    const reportedRawSum = (s: RiskSignals): number =>
      computeDeadScore(s).reasons.reduce((sum, reason) => {
        const m = /\(\+(\d+)\)$/.exec(reason);
        return sum + (m ? Number(m[1]) : 0);
      }, 0);

    /** The weight an oracle assigns to a signal's contribution to `s`. */
    const contribution = (s: RiskSignals, name: SignalName): number => {
      const weights = oracleWeights(s);
      return CONTRIBUTION_INDEXES[name].reduce((sum, i) => sum + weights[i], 0);
    };

    const arbSignalName = fc.constantFrom(...SIGNAL_NAMES);

    it("scores a signal set to unknown the same as that signal at its least-risky known value", () => {
      fc.assert(
        fc.property(arbRiskSignals, arbSignalName, (signals, name) => {
          // Package_Deprecated false enables W2 when Version_Deprecated is known-true; that case
          // is covered by the coupling test below.
          fc.pre(!(name === "deprecated" && oracleVal(signals.versionDeprecated) === true));
          const unknown = computeDeadScore(asUnknown(signals, name));
          const leastRisky = computeDeadScore(withSignal(signals, name, LEAST_RISKY[name]));
          expect(unknown.score).toBe(leastRisky.score);
          expect(unknown.reasons).toEqual(leastRisky.reasons);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("holds for signals at and beside every tier boundary", () => {
      fc.assert(
        fc.property(arbBoundarySignals, arbSignalName, (signals, name) => {
          fc.pre(!(name === "deprecated" && oracleVal(signals.versionDeprecated) === true));
          const unknown = computeDeadScore(asUnknown(signals, name));
          const leastRisky = computeDeadScore(withSignal(signals, name, LEAST_RISKY[name]));
          expect(unknown.score).toBe(leastRisky.score);
          expect(unknown.reasons).toEqual(leastRisky.reasons);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("accounts for the W1/W2 coupling: Package_Deprecated false enables the 10-point W2 only when Version_Deprecated is known-true", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          const unknown = asUnknown(signals, "deprecated");
          const leastRisky = withSignal(signals, "deprecated", LEAST_RISKY.deprecated);
          const versionDeprecatedTrue = oracleVal(signals.versionDeprecated) === true;
          const rest = oracleRawSum(unknown);
          const expectedDifference = versionDeprecatedTrue ? 10 : 0;
          expect(reportedRawSum(leastRisky) - reportedRawSum(unknown)).toBe(expectedDifference);
          expect(computeDeadScore(leastRisky).score).toBe(Math.min(100, rest + expectedDifference));
          expect(computeDeadScore(unknown).score).toBe(Math.min(100, rest));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("removes exactly that signal's contribution when it is set to unknown", () => {
      fc.assert(
        fc.property(arbRiskSignals, arbSignalName, (signals, name) => {
          const unknown = asUnknown(signals, name);
          // Uncapped, so the 100 cap cannot hide a difference.
          expect(reportedRawSum(signals) - reportedRawSum(unknown)).toBe(contribution(signals, name));
          // The unknown signal itself adds nothing and no reason is emitted for it.
          expect(contribution(unknown, name)).toBe(0);
          // Capped score agrees with the oracle for the unknown variant.
          expect(computeDeadScore(unknown).score).toBe(oracleScore(unknown));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("scores 0 with no reasons when every signal is unknown, one signal at a time", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          const allUnknown = SIGNAL_NAMES.reduce<RiskSignals>((acc, name) => asUnknown(acc, name), signals);
          expect(computeDeadScore(allUnknown)).toEqual({ score: 0, reasons: [] });
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 35: Unknown signals are reported
  // For any RiskSignals, the set of names listed under "Not checked" is exactly the set of signals
  // that are unknown.
  // **Validates: Requirements 11.8**
  describe("Property 35: Unknown signals are reported", () => {
    type SignalName = keyof RiskSignals;

    /** Oracle: the unknown signals read straight off the input's own fields. */
    const oracleUnknownNames = (s: RiskSignals): SignalName[] =>
      (Object.keys(s) as SignalName[]).filter((name) => !s[name].known);

    const sorted = (names: readonly string[]): string[] => [...names].sort();

    const assertReportsExactlyUnknown = (signals: RiskSignals): void => {
      const listed = listUnknownSignals(signals);
      // No name is listed twice.
      expect(new Set(listed).size).toBe(listed.length);
      // Exactly the unknown signals: none missing, none extra (so no known signal is listed).
      expect(sorted(listed)).toEqual(sorted(oracleUnknownNames(signals)));
    };

    it("lists exactly the unknown signals for any RiskSignals", () => {
      fc.assert(fc.property(arbRiskSignals, assertReportsExactlyUnknown), { numRuns: NUM_RUNS });
    });

    it("lists exactly the unknown signals for signals at and beside every tier boundary", () => {
      fc.assert(fc.property(arbBoundarySignals, assertReportsExactlyUnknown), { numRuns: NUM_RUNS });
    });

    it("lists nothing when every signal is known and every name when every signal is unknown", () => {
      fc.assert(
        fc.property(arbRiskSignals, (signals) => {
          const names = Object.keys(ALL_UNKNOWN) as SignalName[];
          expect(sorted(listUnknownSignals(ALL_UNKNOWN))).toEqual(sorted(names));

          // Make every signal known by taking the known ones from `signals` and a known
          // least-risky stand-in for the rest.
          const allKnown = {
            deprecated: signals.deprecated.known ? signals.deprecated : knownOf(false),
            versionDeprecated: signals.versionDeprecated.known ? signals.versionDeprecated : knownOf(false),
            archived: signals.archived.known ? signals.archived : knownOf(false),
            vulnsNoFix: signals.vulnsNoFix.known ? signals.vulnsNoFix : knownOf(0),
            vulnsWithFix: signals.vulnsWithFix.known ? signals.vulnsWithFix : knownOf(0),
            highestSeverity: signals.highestSeverity.known ? signals.highestSeverity : knownOf<HighestSeverity>("none"),
            daysSincePublish: signals.daysSincePublish.known ? signals.daysSincePublish : knownOf(0),
            daysSincePush: signals.daysSincePush.known ? signals.daysSincePush : knownOf(0),
            weeklyDownloads: signals.weeklyDownloads.known ? signals.weeklyDownloads : knownOf(0),
            maintainerCount: signals.maintainerCount.known ? signals.maintainerCount : knownOf(0),
          } satisfies RiskSignals;
          expect(listUnknownSignals(allKnown)).toEqual([]);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("reports a signal exactly when it is flipped from known to unknown", () => {
      fc.assert(
        fc.property(arbBoundarySignals, fc.constantFrom(...(Object.keys(ALL_UNKNOWN) as SignalName[])), (signals, name) => {
          const flipped = { ...signals, [name]: UNKNOWN_SIGNAL } as RiskSignals;
          expect(listUnknownSignals(flipped)).toContain(name);
          const others = listUnknownSignals(flipped).filter((n) => n !== name);
          expect(sorted(others)).toEqual(sorted(oracleUnknownNames(signals).filter((n) => n !== name)));
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });
});