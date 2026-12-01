// Classifier: RiskSignals + Dead_Score -> Verdict. Pure and total; no I/O, no clock.
// Conditions are evaluated top to bottom and the first match wins, so the dead
// conditions always take precedence over the at-risk ones (Req 12.10). An unknown
// signal satisfies no condition that depends on it (Req 12.6).

import type { RiskSignals, Verdict } from "../types";

/** Days without a publish after which an unfixed vulnerability means abandonment. */
export const STALE_PUBLISH_THRESHOLD_DAYS = 730;

const DEAD_SCORE_MIN = 70;
const AT_RISK_SCORE_MIN = 30;

export type Classification = {
  verdict: Verdict;
  /** Plain-text description of the condition that produced the verdict. */
  reason: string;
};

function isKnownTrue(signal: RiskSignals["deprecated"]): boolean {
  return signal.known && signal.value;
}

function isKnownFalse(signal: RiskSignals["deprecated"]): boolean {
  return signal.known && !signal.value;
}

/** Known count, or 0 when unknown (an unknown count contributes no vulnerability). */
function knownCount(signal: RiskSignals["vulnsNoFix"]): number {
  return signal.known ? signal.value : 0;
}

function formatDays(days: number): string {
  return days.toLocaleString("en-US");
}

/**
 * Classifies one dependency.
 *
 * `latestVersion` is used only to fill `<latest>` in the reason text
 * "This version is deprecated, upgrade to <latest>" (Req 12.9). It is never read
 * when choosing the verdict.
 */
export function classify(
  signals: RiskSignals,
  score: number,
  latestVersion?: string | null,
): Classification {
  // Dead conditions (Req 12.2, 12.3)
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

  // At-risk conditions (Req 12.4, 12.9)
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
