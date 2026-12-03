// Pure selector for the "Prove" example on the landing page. No I/O, no
// imports from app/, components/, React or Next (Req 5.6).

import type { RevivalEntry, RevivedRegistry } from "./types";

/** Package preferred as the Prove example (Req 5.1). */
export const PREFERRED_PROVE_PACKAGE = "ip";

/** Shown in place of CVE IDs when the example fixed none (Req 4.7). */
export const NO_CVES_FIXED_TEXT = "no CVEs fixed";

function cveCount(entry: RevivalEntry): number {
  return Array.isArray(entry.cvesFixed) ? entry.cvesFixed.length : 0;
}

function inputCount(entry: RevivalEntry): number {
  const n: unknown = entry.totalInputs;
  return typeof n === "number" && Number.isFinite(n) ? n : Number.NEGATIVE_INFINITY;
}

/**
 * Returns the registry's own entry used as the Prove example, or null.
 * 1. The first entry whose `package` is exactly "ip".
 * 2. Otherwise the entry with the most `cvesFixed`, then the highest
 *    `totalInputs`, then the earliest position.
 * 3. Null for an empty registry.
 * Reads only, never throws, never copies the entry (Req 5.1 to 5.5).
 */
export function selectProveExample(registry: RevivedRegistry): RevivalEntry | null {
  const entries: unknown = registry?.entries;
  if (!Array.isArray(entries)) return null;

  let best: RevivalEntry | null = null;
  let bestCves = 0;
  let bestInputs = Number.NEGATIVE_INFINITY;

  for (const candidate of entries as (RevivalEntry | null | undefined)[]) {
    if (candidate === null || typeof candidate !== "object") continue;
    if (candidate.package === PREFERRED_PROVE_PACKAGE) return candidate;

    const cves = cveCount(candidate);
    const inputs = inputCount(candidate);
    if (best === null || cves > bestCves || (cves === bestCves && inputs > bestInputs)) {
      best = candidate;
      bestCves = cves;
      bestInputs = inputs;
    }
  }
  return best;
}

export type ProveExampleView = {
  packageName: string;
  originalVersion: string;
  /** `properties` with comma thousands separators. */
  properties: string;
  /** `totalInputs` with comma thousands separators. */
  totalInputs: string;
  /** Every `cvesFixed[i].id` in order. Empty means "no CVEs fixed". */
  cveIds: readonly string[];
};

/**
 * Groups the digits of a non-negative safe integer with commas
 * (33500 -> "33,500"). Any other number is returned as String(n).
 */
export function formatCount(n: number): string {
  if (Number.isSafeInteger(n) && n >= 0) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  return String(n);
}

/** Builds the display strings for the Prove step from a registry entry. */
export function describeProveExample(entry: RevivalEntry): ProveExampleView {
  return {
    packageName: entry.package,
    originalVersion: entry.originalVersion,
    properties: formatCount(entry.properties),
    totalInputs: formatCount(entry.totalInputs),
    cveIds: Array.isArray(entry.cvesFixed) ? entry.cvesFixed.map((cve) => cve.id) : [],
  };
}
