// Revived-aware Summary_Bar totals (Req 18). Pure: no I/O, no clock, no env,
// no imports from app/, components/, React, or Next.

import { buildSummary } from "../summary";
import type { DeathCertificate, SummaryTotals, UnscannedDependency } from "../types";
import { matchRevival, resolveGraveState } from "./registry";
import type { RevivedRegistry } from "./types";

export type GraveSummaryTotals = SummaryTotals & { revived: number };

/**
 * Summary_Bar totals by Grave_State. Each certificate is counted in exactly
 * one of dead, at-risk, healthy, or revived, using the Revival_Matcher and the
 * Grave_State_Resolver (Req 18.1, 18.2). Unscanned dependencies stay unscanned,
 * so the five counts sum to `totalDependencies` (Req 18.3).
 *
 * `totalDependencies`, `unscanned`, `vulnerabilityTotal`, and
 * `vulnerabilityTotalIsMinimum` come from `buildSummary` unchanged, so the
 * vulnerability total is not affected by revival (Req 18.4). With an empty
 * registry no certificate resolves to `revived`, so the result equals
 * `buildSummary` plus `revived: 0` (Req 18.5).
 */
export function buildGraveSummary(
  certificates: DeathCertificate[],
  unscanned: UnscannedDependency[],
  registry: RevivedRegistry,
): GraveSummaryTotals {
  const base = buildSummary(certificates, unscanned);

  let dead = 0;
  let atRisk = 0;
  let healthy = 0;
  let revived = 0;

  for (const certificate of certificates) {
    const match = matchRevival(registry, certificate.name, certificate.resolvedVersion);
    const state = resolveGraveState(certificate.verdict, match);
    if (state === "revived") revived += 1;
    else if (state === "dead") dead += 1;
    else if (state === "at-risk") atRisk += 1;
    else healthy += 1;
  }

  return { ...base, dead, atRisk, healthy, revived };
}
