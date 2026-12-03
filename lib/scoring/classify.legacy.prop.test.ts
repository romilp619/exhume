/**
 * Preservation property test: `classify` still gives the results of the frozen
 * pre-fix copy (`classify.legacy.fixture.ts`) for every input outside the bug
 * condition.
 *
 * Property 10 (Preservation): for any RiskSignals, score and latestVersion where
 * the metadata gap is absent or `null`, `classify` deep-equals the legacy copy.
 *
 * Observation first: on the unfixed code `classify` and the legacy copy are the
 * same function, so this passes trivially now. After the fix the existing
 * branches must stay as they are.
 *
 * The gap argument comes from `arbGap`: absent, `null`, or one of the four
 * causes, restricted to inputs whose legacy verdict is not `healthy`: a gap of
 * any cause on a legacy `healthy` input is the bug condition (the verdict
 * becomes `unknown`) and is not a preservation case.
 *
 * Validates: Requirements 3.1, 3.2, 3.3
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { RiskSignals } from "@/lib/types";

import { classify, type MetadataGap } from "./classify";
import { classifyLegacy } from "./classify.legacy.fixture";
import { computeDeadScore } from "./score";
import { arbRiskSignals } from "./risk-signals.arbitraries";

type Gap = MetadataGap;

const GAP_CAUSES: readonly Gap["cause"][] = ["not_found", "timeout", "rate_limited", "error"];

/** A gap value: absent, `null`, or one of the four causes. */
const arbGap: fc.Arbitrary<Gap | null | undefined> = fc.oneof(
  fc.constant<undefined>(undefined),
  fc.constant<null>(null),
  fc.constantFrom(...GAP_CAUSES).map((cause): Gap => ({ cause })),
);

/** Scores 0..100 with the classification edges weighted in. */
const arbScore: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.constantFrom(0, 29, 30, 69, 70, 100), weight: 2 },
  { arbitrary: fc.integer({ min: 0, max: 100 }), weight: 3 },
);

const arbLatestVersion: fc.Arbitrary<string | null | undefined> = fc.oneof(
  fc.constant<undefined>(undefined),
  fc.constant<null>(null),
  fc.constantFrom("", "1.2.3", "2.0.0-beta.1", "10.0.0"),
  fc.string({ maxLength: 12 }),
);

describe("Property 10: classify matches the frozen legacy copy outside the bug condition", () => {
  it("returns the legacy classification for arbitrary signals, scores and latest versions", () => {
    fc.assert(
      fc.property(
        arbRiskSignals,
        arbScore,
        arbLatestVersion,
        arbGap,
        (signals, score, latestVersion, gap) => {
          const legacy = classifyLegacy(signals, score, latestVersion);
          // A gap on a legacy `healthy` input is the bug condition, not a preservation case.
          fc.pre(gap === undefined || gap === null || legacy.verdict !== "healthy");

          const actual =
            gap === undefined
              ? classify(signals, score, latestVersion)
              : classify(signals, score, latestVersion, gap);
          expect(actual).toEqual(legacy);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("returns the legacy classification for the score computed from the signals", () => {
    fc.assert(
      fc.property(arbRiskSignals, arbLatestVersion, (signals, latestVersion) => {
        const { score } = computeDeadScore(signals);
        expect(classify(signals, score, latestVersion)).toEqual(
          classifyLegacy(signals, score, latestVersion),
        );
      }),
      { numRuns: 300 },
    );
  });

  it("covers every legacy verdict, so the comparison is not vacuous", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(arbRiskSignals, arbScore, (signals, score) => {
        seen.add(classifyLegacy(signals, score).verdict);
      }),
      { numRuns: 500 },
    );
    expect([...seen].sort()).toEqual(["at-risk", "dead", "healthy"]);
  });
});

describe("classify observed on the unfixed code", () => {
  const NOTHING_KNOWN: RiskSignals = {
    deprecated: { known: false },
    versionDeprecated: { known: false },
    archived: { known: false },
    vulnsNoFix: { known: false },
    vulnsWithFix: { known: false },
    highestSeverity: { known: false },
    daysSincePublish: { known: false },
    daysSincePush: { known: false },
    weeklyDownloads: { known: false },
    maintainerCount: { known: false },
  };

  it("a deprecated package is dead", () => {
    expect(classify({ ...NOTHING_KNOWN, deprecated: { known: true, value: true } }, 0)).toEqual({
      verdict: "dead",
      reason: "Package is deprecated on npm",
    });
  });

  it("an archived repository is dead", () => {
    expect(classify({ ...NOTHING_KNOWN, archived: { known: true, value: true } }, 0)).toEqual({
      verdict: "dead",
      reason: "Source repository is archived",
    });
  });

  it("a score of 70 is dead and a score of 30 is at-risk", () => {
    expect(classify(NOTHING_KNOWN, 70)).toEqual({
      verdict: "dead",
      reason: "Dead score is 70 (70 or higher)",
    });
    expect(classify(NOTHING_KNOWN, 30)).toEqual({
      verdict: "at-risk",
      reason: "Dead score is 30 (30 to 69)",
    });
  });

  it("a deprecated version names the latest version", () => {
    const signals: RiskSignals = {
      ...NOTHING_KNOWN,
      deprecated: { known: true, value: false },
      versionDeprecated: { known: true, value: true },
    };
    expect(classify(signals, 0, "4.5.6")).toEqual({
      verdict: "at-risk",
      reason: "This version is deprecated, upgrade to 4.5.6",
    });
  });

  it("known clean signals are healthy with the fixed reason", () => {
    const signals: RiskSignals = {
      ...NOTHING_KNOWN,
      deprecated: { known: true, value: false },
      archived: { known: true, value: false },
      vulnsNoFix: { known: true, value: 0 },
      vulnsWithFix: { known: true, value: 0 },
    };
    expect(classify(signals, 0)).toEqual({ verdict: "healthy", reason: "No abandonment signals" });
  });
});
