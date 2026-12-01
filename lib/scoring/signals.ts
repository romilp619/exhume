// Pure signal extraction: collected per-source data -> RiskSignals.
// No I/O. Nothing here reads the clock; Scan_Time is injected (design: "Scan_Time as an injected clock").

import type {
  CollectedData,
  HighestSeverity,
  Known,
  NpmMetadata,
  RiskSignals,
  Severity,
} from "../types";

const MS_PER_DAY = 86_400_000;

const UNKNOWN = { known: false } as const;

function known<T>(value: T): Known<T> {
  return { known: true, value };
}

/** Risk order of Highest_Known_Severity: none < low < moderate < high < critical. */
const SEVERITY_RANK: Record<HighestSeverity, number> = {
  none: 0,
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
};

/** Whole days from `from` (ISO timestamp) to `scanTime`, or unknown when either
 *  instant is missing or unparseable. A timestamp after `scanTime` counts as 0
 *  days, so the result is never negative. */
function wholeDaysBefore(from: string | null, scanTime: Date): Known<number> {
  if (from === null) return UNKNOWN;
  const end = scanTime.getTime();
  const start = Date.parse(from);
  if (Number.isNaN(end) || Number.isNaN(start)) return UNKNOWN;
  return known(Math.max(0, Math.floor((end - start) / MS_PER_DAY)));
}

/** Highest_Known_Severity: the most severe non-`unknown` severity, or `none`
 *  when there are no advisories or none has a known severity (Req glossary). */
function highestKnownSeverity(severities: readonly Severity[]): HighestSeverity {
  let highest: HighestSeverity = "none";
  for (const severity of severities) {
    if (severity === "unknown") continue;
    if (SEVERITY_RANK[severity] > SEVERITY_RANK[highest]) highest = severity;
  }
  return highest;
}

/** True when the version has a document in the metadata. */
function hasVersion(metadata: NpmMetadata, version: string): boolean {
  return (
    Object.hasOwn(metadata.deprecationByVersion, version) ||
    metadata.versions.includes(version)
  );
}

function isDeprecated(metadata: NpmMetadata, version: string): boolean {
  if (!Object.hasOwn(metadata.deprecationByVersion, version)) return false;
  return metadata.deprecationByVersion[version]?.deprecated === true;
}

/**
 * Derives the two deprecation signals from npm metadata (Req 7.9, 7.10, 7.12, 7.13).
 *
 * - `deprecated` (Package_Deprecated): read from the version document named by the
 *   `latest` dist-tag; unknown when there is no `latest` tag or it names a version
 *   absent from the metadata.
 * - `versionDeprecated` (Version_Deprecated): read from the Resolved_Version
 *   document; unknown when there is no Resolved_Version.
 *
 * Total and pure; never throws.
 */
export function deriveDeprecation(
  metadata: NpmMetadata,
  resolvedVersion: string | null,
): { deprecated: Known<boolean>; versionDeprecated: Known<boolean> } {
  const latest = Object.hasOwn(metadata.distTags, "latest")
    ? metadata.distTags.latest
    : undefined;

  const deprecated: Known<boolean> =
    typeof latest === "string" && hasVersion(metadata, latest)
      ? known(isDeprecated(metadata, latest))
      : UNKNOWN;

  const versionDeprecated: Known<boolean> =
    resolvedVersion === null ? UNKNOWN : known(isDeprecated(metadata, resolvedVersion));

  return { deprecated, versionDeprecated };
}

/**
 * Builds the RiskSignals for one dependency from the per-source results.
 * A source whose status is not `ok` makes every signal it feeds unknown
 * (Req 11.7, 12.6). Day counts are whole days measured from the injected
 * `scanTime`; nothing here reads `Date.now()`.
 */
export function extractSignals(data: CollectedData, scanTime: Date): RiskSignals {
  const npm = data.npm;
  const deprecation =
    npm.status === "ok"
      ? deriveDeprecation(npm.data, data.resolvedVersion)
      : { deprecated: UNKNOWN, versionDeprecated: UNKNOWN };

  const daysSincePublish: Known<number> =
    npm.status === "ok" ? wholeDaysBefore(npm.data.lastPublish, scanTime) : UNKNOWN;

  const maintainerCount: Known<number> =
    npm.status === "ok" && npm.data.maintainerCount !== null
      ? known(npm.data.maintainerCount)
      : UNKNOWN;

  const osv = data.osv;
  const vulnsNoFix: Known<number> =
    osv.status === "ok"
      ? known(osv.data.filter((v) => v.fixedVersion === null).length)
      : UNKNOWN;
  const vulnsWithFix: Known<number> =
    osv.status === "ok"
      ? known(osv.data.filter((v) => v.fixedVersion !== null).length)
      : UNKNOWN;
  const highestSeverity: Known<HighestSeverity> =
    osv.status === "ok"
      ? known(highestKnownSeverity(osv.data.map((v) => v.severity)))
      : UNKNOWN;

  const github = data.github;
  const archived: Known<boolean> =
    github.status === "ok" ? known(github.data.archived) : UNKNOWN;
  const daysSincePush: Known<number> =
    github.status === "ok" ? wholeDaysBefore(github.data.pushedAt, scanTime) : UNKNOWN;

  const weeklyDownloads: Known<number> =
    data.downloads.status === "ok" ? known(data.downloads.data) : UNKNOWN;

  return {
    deprecated: deprecation.deprecated,
    versionDeprecated: deprecation.versionDeprecated,
    archived,
    vulnsNoFix,
    vulnsWithFix,
    highestSeverity,
    daysSincePublish,
    daysSincePush,
    weeklyDownloads,
    maintainerCount,
  };
}

/** `more` is at least as risky as `less` for one signal, where `cmp` orders
 *  values so a larger number is riskier. Any known value is at least as risky
 *  as unknown; unknown is never at least as risky as a known value. */
function atLeastAsRisky<T>(
  less: Known<T>,
  more: Known<T>,
  riskOf: (value: T) => number,
): boolean {
  if (!less.known) return true;
  if (!more.known) return false;
  return riskOf(more.value) >= riskOf(less.value);
}

const boolRisk = (v: boolean): number => (v ? 1 : 0);
const identityRisk = (v: number): number => v;
const invertedRisk = (v: number): number => -v;
const severityRisk = (v: HighestSeverity): number => SEVERITY_RANK[v];

/**
 * The Riskier_Or_Equal relation. Returns true when `b` is Riskier_Or_Equal to
 * `a`, i.e. every signal in `b` is at least as risky as the same signal in `a`:
 * true over false for the deprecation and archived flags; higher vulnerability
 * counts, more severe Highest_Known_Severity, and more days since publish or
 * push; fewer weekly downloads and fewer maintainers; any known value over
 * unknown. Reflexive and transitive.
 */
export function riskierOrEqual(a: RiskSignals, b: RiskSignals): boolean {
  return (
    atLeastAsRisky(a.deprecated, b.deprecated, boolRisk) &&
    atLeastAsRisky(a.versionDeprecated, b.versionDeprecated, boolRisk) &&
    atLeastAsRisky(a.archived, b.archived, boolRisk) &&
    atLeastAsRisky(a.vulnsNoFix, b.vulnsNoFix, identityRisk) &&
    atLeastAsRisky(a.vulnsWithFix, b.vulnsWithFix, identityRisk) &&
    atLeastAsRisky(a.highestSeverity, b.highestSeverity, severityRisk) &&
    atLeastAsRisky(a.daysSincePublish, b.daysSincePublish, identityRisk) &&
    atLeastAsRisky(a.daysSincePush, b.daysSincePush, identityRisk) &&
    atLeastAsRisky(a.weeklyDownloads, b.weeklyDownloads, invertedRisk) &&
    atLeastAsRisky(a.maintainerCount, b.maintainerCount, invertedRisk)
  );
}
