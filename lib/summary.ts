// Pure helpers over assembled Death_Certificates: Summary_Bar totals, Data_Gap
// notices, and display ordering. No I/O and no clock.

import {
  VERDICT_RANK,
  type DataGap,
  type DeathCertificate,
  type SourceName,
  type SummaryTotals,
  type UnscannedDependency,
  type Verdict,
} from "./types";

const SOURCE_ORDER: readonly SourceName[] = ["npm", "downloads", "osv", "github"];

/**
 * Summary_Bar totals. `totalDependencies` is certificates + unscanned, and
 * `vulnerabilityTotalIsMinimum` is true when any certificate's OSV source is
 * not "ok" (Req 16.1-16.5).
 */
export function buildSummary(
  certificates: DeathCertificate[],
  unscanned: UnscannedDependency[],
): SummaryTotals {
  const counts: Record<Verdict, number> = { dead: 0, "at-risk": 0, unknown: 0, healthy: 0 };
  let vulnerabilityTotal = 0;
  let vulnerabilityTotalIsMinimum = false;

  for (const certificate of certificates) {
    counts[certificate.verdict] += 1;

    vulnerabilityTotal += certificate.vulnerabilities.length;
    if (certificate.sources.osv !== "ok") vulnerabilityTotalIsMinimum = true;
  }

  return {
    totalDependencies: certificates.length + unscanned.length,
    dead: counts.dead,
    atRisk: counts["at-risk"],
    unknown: counts.unknown,
    healthy: counts.healthy,
    unscanned: unscanned.length,
    vulnerabilityTotal,
    vulnerabilityTotalIsMinimum,
  };
}

/**
 * One DataGap per distinct (source, cause) pair with the number of affected
 * certificates. "ok" and "not_applicable" are excluded (Req 14.1). Output is
 * ordered by source (npm, downloads, osv, github), then cause name.
 */
export function collectDataGaps(certificates: DeathCertificate[]): DataGap[] {
  const counts = new Map<string, DataGap>();

  for (const certificate of certificates) {
    for (const source of SOURCE_ORDER) {
      const status = certificate.sources[source];
      if (status === "ok" || status === "not_applicable") continue;
      const key = `${source}:${status}`;
      const existing = counts.get(key);
      if (existing) existing.affectedCount += 1;
      else counts.set(key, { source, cause: status, affectedCount: 1 });
    }
  }

  return [...counts.values()].sort((a, b) => {
    const bySource = SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source);
    if (bySource !== 0) return bySource;
    return a.cause < b.cause ? -1 : a.cause > b.cause ? 1 : 0;
  });
}

/**
 * Display order: VERDICT_RANK descending, then Dead_Score descending, then
 * package name ascending (Req 15.5). Returns a new array; the input is not
 * mutated.
 */
export function sortCertificates(certificates: DeathCertificate[]): DeathCertificate[] {
  return [...certificates].sort((a, b) => {
    const byVerdict = VERDICT_RANK[b.verdict] - VERDICT_RANK[a.verdict];
    if (byVerdict !== 0) return byVerdict;
    const byScore = b.deadScore - a.deadScore;
    if (byScore !== 0) return byScore;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}
