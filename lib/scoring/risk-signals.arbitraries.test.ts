import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  arbDeprecationToggle,
  arbKnown,
  arbRiskierPair,
  arbRiskierThan,
  arbRiskSignals,
  arbWeightSumOver100,
} from "./risk-signals.arbitraries";
import { computeDeadScore } from "./score";
import { riskierOrEqual } from "./signals";

/** Sum of the "(+w)" weights in the Score_Reasons: the raw sum before the 100 cap. */
function rawWeightSum(reasons: string[]): number {
  return reasons.reduce((sum, reason) => {
    const match = /\(\+(\d+)\)$/.exec(reason);
    return sum + (match ? Number(match[1]) : 0);
  }, 0);
}

describe("risk-signals arbitraries", () => {
  it("arbKnown produces both known and unknown values", () => {
    const samples = fc.sample(arbKnown(fc.boolean()), { numRuns: 200, seed: 1 });
    expect(samples.some((s) => s.known)).toBe(true);
    expect(samples.some((s) => !s.known)).toBe(true);
  });

  it("every arbRiskierThan(a) result satisfies riskierOrEqual(a, b)", () => {
    fc.assert(
      fc.property(
        arbRiskSignals.chain((a) => arbRiskierThan(a).map((b) => ({ a, b }))),
        ({ a, b }) => riskierOrEqual(a, b),
      ),
    );
  });

  it("arbRiskierPair pairs satisfy riskierOrEqual and differ strictly when raised", () => {
    fc.assert(
      fc.property(arbRiskierPair, ([a, b]) => {
        expect(riskierOrEqual(a, b)).toBe(true);
        if (JSON.stringify(a) !== JSON.stringify(b)) {
          expect(riskierOrEqual(b, a)).toBe(false);
        }
      }),
    );
  });

  it("arbWeightSumOver100 yields a raw weight sum above 100 and a capped score of 100", () => {
    fc.assert(
      fc.property(arbWeightSumOver100, (signals) => {
        const { score, reasons } = computeDeadScore(signals);
        expect(rawWeightSum(reasons)).toBeGreaterThan(100);
        expect(score).toBe(100);
      }),
    );
  });

  it("arbDeprecationToggle fixes versionDeprecated true and covers all deprecated states", () => {
    const samples = fc.sample(arbDeprecationToggle, { numRuns: 200, seed: 1 });
    expect(samples.every((s) => s.versionDeprecated.known && s.versionDeprecated.value)).toBe(true);
    expect(samples.some((s) => s.deprecated.known && s.deprecated.value)).toBe(true);
    expect(samples.some((s) => s.deprecated.known && !s.deprecated.value)).toBe(true);
    expect(samples.some((s) => !s.deprecated.known)).toBe(true);
  });
});
