// Test-only fixture: a frozen copy of `classify` as it was BEFORE the
// unknown-verdict fix (three verdicts, no metadata gap argument). Do not edit it
// and do not import it from production code. Differential tests compare the
// current `classify` with this copy, so any later change to the existing
// branches shows up as a failing test.
//
// Conditions are evaluated top to bottom and the first match wins, so the dead
// conditions always take precedence over the at-risk ones. An unknown signal
// satisfies no condition that depends on it.

import type { RiskSignals } from "../types";

/** The verdict set before the fix. Declared here so it does not follow `Verdict`. */
export type LegacyVerdict = "dead" | "at-risk" | "healthy";

export type LegacyClassification = {
  verdict: LegacyVerdict;
  reason: string;
};

const STALE_PUBLISH_THRESHOLD_DAYS = 730;
const DEAD_SCORE_MIN = 70;
const AT_RISK_SCORE_MIN = 30;

function isKnownTrue(signal: RiskSignals["deprecated"]): boolean {
  return signal.known && signal.value;
}

function isKnownFalse(signal: RiskSignals["deprecated"]): boolean {
  return signal.known && !signal.value;
}

function knownCount(signal: RiskSignals["vulnsNoFix"]): number {
  return signal.known ? signal.value : 0;
}

function formatDays(days: number): string {
  return days.toLocaleString("en-US");
}

export function classifyLegacy(
  signals: RiskSignals,
  score: number,
  latestVersion?: string | null,
): LegacyClassification {
  if (isKnownTrue(signals.deprecated)) {
    return { verdict: "dead", reason: "Package is deprecated on npm" };
  }
  if (isKnownTrue(signals.archived)) {
    return { verdict: "dead", reason: "Source repository is archived" };
  }
  if (score >= DEAD_SCORE_MIN) {
    return {
      verdict: "dead",
      reason: `Dead score is ${score} (${DEAD_SCORE_MIN} or higher)`,
    };
  }
  if (
    signals.vulnsNoFix.known &&
    signals.vulnsNoFix.value > 0 &&
    signals.daysSincePublish.known &&
    signals.daysSincePublish.value >= STALE_PUBLISH_THRESHOLD_DAYS
  ) {
    return {
      verdict: "dead",
      reason: `Unfixed vulnerability on a package unpublished for ${formatDays(signals.daysSincePublish.value)} days`,
    };
  }

  if (isKnownTrue(signals.versionDeprecated) && isKnownFalse(signals.deprecated)) {
    const target = latestVersion ? latestVersion : "the latest version";
    return {
      verdict: "at-risk",
      reason: `This version is deprecated, upgrade to ${target}`,
    };
  }

  const atRiskReasons: string[] = [];
  if (score >= AT_RISK_SCORE_MIN && score < DEAD_SCORE_MIN) {
    atRiskReasons.push(`Dead score is ${score} (${AT_RISK_SCORE_MIN} to ${DEAD_SCORE_MIN - 1})`);
  }
  const vulnCount = knownCount(signals.vulnsNoFix) + knownCount(signals.vulnsWithFix);
  if (vulnCount > 0) {
    atRiskReasons.push(
      `Has ${vulnCount} known ${vulnCount === 1 ? "vulnerability" : "vulnerabilities"}`,
    );
  }
  if (atRiskReasons.length > 0) {
    return { verdict: "at-risk", reason: atRiskReasons.join("; ") };
  }

  return { verdict: "healthy", reason: "No abandonment signals" };
}
