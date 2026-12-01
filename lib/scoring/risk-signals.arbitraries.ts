// Shared fast-check arbitraries for RiskSignals, used by the scoring and
// classification property tests. Test-support only; pure, no I/O.

import fc from "fast-check";
import type { HighestSeverity, Known, RiskSignals } from "../types";

const SEVERITIES: readonly HighestSeverity[] = ["none", "low", "moderate", "high", "critical"];

const UNKNOWN: Known<never> = { known: false };

function known<T>(value: T): Known<T> {
  return { known: true, value };
}

/** A `Known<T>`: unknown about one time in five, otherwise a known value from `arb`. */
export function arbKnown<T>(arb: fc.Arbitrary<T>): fc.Arbitrary<Known<T>> {
  return fc.oneof(
    { arbitrary: arb.map((value) => known(value)), weight: 4 },
    { arbitrary: fc.constant<Known<T>>(UNKNOWN), weight: 1 },
  );
}

// Value domains. They straddle every weight-table threshold (W4-W10).
const arbCount = fc.integer({ min: 0, max: 5 });
const arbDays = fc.oneof(fc.integer({ min: 0, max: 800 }), fc.integer({ min: 0, max: 5000 }));
const arbDownloads = fc.oneof(fc.integer({ min: 0, max: 150 }), fc.integer({ min: 0, max: 10_000_000 }));
const arbMaintainers = fc.integer({ min: 0, max: 5 });
const arbSeverity = fc.constantFrom(...SEVERITIES);

/** Any RiskSignals: each field independently known or unknown. */
export const arbRiskSignals: fc.Arbitrary<RiskSignals> = fc.record({
  deprecated: arbKnown(fc.boolean()),
  versionDeprecated: arbKnown(fc.boolean()),
  archived: arbKnown(fc.boolean()),
  vulnsNoFix: arbKnown(arbCount),
  vulnsWithFix: arbKnown(arbCount),
  highestSeverity: arbKnown(arbSeverity),
  daysSincePublish: arbKnown(arbDays),
  daysSincePush: arbKnown(arbDays),
  weeklyDownloads: arbKnown(arbDownloads),
  maintainerCount: arbKnown(arbMaintainers),
});

type Patch = (signals: RiskSignals) => RiskSignals;

function setField<K extends keyof RiskSignals>(
  signals: RiskSignals,
  key: K,
  value: RiskSignals[K],
): RiskSignals {
  return { ...signals, [key]: value };
}

/** Strictly riskier values for one field, or undefined when `current` is already
 *  the riskiest value. `riskierValues(v)` yields values strictly riskier than v
 *  (undefined when none); `anyValue` is used when `current` is unknown, because
 *  any known value is riskier than unknown. */
function raiseField<K extends keyof RiskSignals, T>(
  key: K,
  current: Known<T>,
  anyValue: fc.Arbitrary<T>,
  riskierValues: (value: T) => fc.Arbitrary<T> | undefined,
): fc.Arbitrary<Patch> | undefined {
  const toPatch = (arb: fc.Arbitrary<T>): fc.Arbitrary<Patch> =>
    arb.map((value) => (s: RiskSignals) => setField(s, key, known(value) as RiskSignals[K]));
  if (!current.known) return toPatch(anyValue);
  const riskier = riskierValues(current.value);
  return riskier === undefined ? undefined : toPatch(riskier);
}

const higherNumber = (v: number): fc.Arbitrary<number> => fc.integer({ min: v + 1, max: v + 2000 });
const lowerNumber = (v: number): fc.Arbitrary<number> | undefined =>
  v > 0 ? fc.integer({ min: 0, max: v - 1 }) : undefined;
const higherBool = (v: boolean): fc.Arbitrary<boolean> | undefined =>
  v ? undefined : fc.constant(true);
const higherSeverity = (v: HighestSeverity): fc.Arbitrary<HighestSeverity> | undefined => {
  const above = SEVERITIES.slice(SEVERITIES.indexOf(v) + 1);
  return above.length === 0 ? undefined : fc.constantFrom(...above);
};

/** Patches that can strictly raise one field of `a`, one per raisable field. */
function raisablePatches(a: RiskSignals): fc.Arbitrary<Patch>[] {
  const candidates = [
    raiseField("deprecated", a.deprecated, fc.boolean(), higherBool),
    raiseField("versionDeprecated", a.versionDeprecated, fc.boolean(), higherBool),
    raiseField("archived", a.archived, fc.boolean(), higherBool),
    raiseField("vulnsNoFix", a.vulnsNoFix, arbCount, higherNumber),
    raiseField("vulnsWithFix", a.vulnsWithFix, arbCount, higherNumber),
    raiseField("highestSeverity", a.highestSeverity, arbSeverity, higherSeverity),
    raiseField("daysSincePublish", a.daysSincePublish, arbDays, higherNumber),
    raiseField("daysSincePush", a.daysSincePush, arbDays, higherNumber),
    raiseField("weeklyDownloads", a.weeklyDownloads, arbDownloads, lowerNumber),
    raiseField("maintainerCount", a.maintainerCount, arbMaintainers, lowerNumber),
  ];
  return candidates.filter((c): c is fc.Arbitrary<Patch> => c !== undefined);
}

/**
 * RiskSignals that are Riskier_Or_Equal to `a`: one or more fields are raised
 * along the risk order (unknown -> known, false -> true, higher counts and days,
 * higher severity, fewer downloads or maintainers); the rest are unchanged.
 * Returns `a` itself when no field can be raised. Use as
 * `riskierOrEqual(a, b)` (true when `b` is riskier or equal to `a`).
 */
export function arbRiskierThan(a: RiskSignals): fc.Arbitrary<RiskSignals> {
  const patches = raisablePatches(a);
  if (patches.length === 0) return fc.constant(a);
  const n = patches.length;
  return fc
    .tuple(
      fc.tuple(...patches),
      fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      fc.integer({ min: 0, max: n - 1 }),
    )
    .map(([values, flags, forced]) =>
      values.reduce<RiskSignals>(
        (acc, patch, i) => (flags[i] === true || i === forced ? patch(acc) : acc),
        a,
      ),
    );
}

/** A pair `[a, b]` where `b` is Riskier_Or_Equal to `a`. */
export const arbRiskierPair: fc.Arbitrary<[RiskSignals, RiskSignals]> = arbRiskSignals.chain(
  (a) => arbRiskierThan(a).map((b): [RiskSignals, RiskSignals] => [a, b]),
);

/**
 * RiskSignals whose raw weight-table sum exceeds 100 (before the cap), to exercise
 * the `min(100, sum)` rule. Every branch forces at least 105 points:
 *  - deprecated (40) + archived (35) + 2+ unfixed vulns (30)
 *  - deprecated (40) + archived (35) + published 1460+ days ago (30)
 *  - archived (35) + 2+ unfixed vulns (30) + published 1460+ days ago (30) + critical severity (10)
 * Other fields are arbitrary and can only add weight.
 */
export const arbWeightSumOver100: fc.Arbitrary<RiskSignals> = fc
  .tuple(
    arbRiskSignals,
    fc.constantFrom(0, 1, 2),
    fc.integer({ min: 2, max: 8 }),
    fc.integer({ min: 1460, max: 6000 }),
  )
  .map(([base, branch, unfixed, staleDays]) => {
    const forced: Partial<RiskSignals> =
      branch === 0
        ? { deprecated: known(true), archived: known(true), vulnsNoFix: known(unfixed) }
        : branch === 1
          ? { deprecated: known(true), archived: known(true), daysSincePublish: known(staleDays) }
          : {
              archived: known(true),
              vulnsNoFix: known(unfixed),
              daysSincePublish: known(staleDays),
              highestSeverity: known<HighestSeverity>("critical"),
            };
    return { ...base, ...forced };
  });

/**
 * RiskSignals with `versionDeprecated` known-true and `deprecated` toggled among
 * known-true, known-false, and unknown, for the non-stacking deprecation weights
 * (Req 11.11, 11.12). Other fields are arbitrary.
 */
export const arbDeprecationToggle: fc.Arbitrary<RiskSignals> = fc
  .tuple(
    arbRiskSignals,
    fc.constantFrom<Known<boolean>>(known(true), known(false), UNKNOWN),
  )
  .map(([base, deprecated]) => ({
    ...base,
    deprecated,
    versionDeprecated: known(true),
  }));
