// Pure text helpers for DeathCertificateDrawer. No React, no I/O, no clock: every
// day count is measured from the scanTime passed in (Req 17.3).

import type {
  DeathCertificate,
  SourceName,
  SourceStatus,
  Verdict,
} from "@/lib/types";

const MS_PER_DAY = 86_400_000;

export const SOURCE_ORDER: readonly SourceName[] = ["npm", "downloads", "osv", "github"];

export const SOURCE_LABEL: Record<SourceName, string> = {
  npm: "npm registry",
  downloads: "npm downloads",
  osv: "OSV.dev",
  github: "GitHub",
};

export const STATUS_LABEL: Record<SourceStatus, string> = {
  ok: "OK",
  not_found: "Not found",
  not_applicable: "Not applicable",
  rate_limited: "Rate limited",
  timeout: "Timed out",
  error: "Error",
};

export const VERDICT_LABEL: Record<Verdict, string> = {
  dead: "Dead",
  "at-risk": "At risk",
  healthy: "Healthy",
  unknown: "Unknown - data unavailable",
};

/** Fields that become unknown when a source does not return data. */
const UNKNOWN_FIELDS: Record<SourceName, string[]> = {
  npm: ["versions", "last publish date", "deprecation status", "maintainer count"],
  downloads: ["weekly downloads"],
  osv: ["vulnerabilities"],
  github: ["archived status", "last push date"],
};

const SIGNAL_LABEL: Record<string, string> = {
  deprecated: "Package deprecation",
  versionDeprecated: "Version deprecation",
  archived: "Archived status",
  vulnsNoFix: "Vulnerabilities with no fixed version",
  vulnsWithFix: "Vulnerabilities with a fixed version",
  highestSeverity: "Highest vulnerability severity",
  daysSincePublish: "Days since last publish",
  daysSincePush: "Days since last push",
  weeklyDownloads: "Weekly downloads",
  maintainerCount: "Maintainer count",
};

/** Plain-language name for a RiskSignals field name; unknown names pass through. */
export function signalLabel(name: string): string {
  return Object.hasOwn(SIGNAL_LABEL, name) ? (SIGNAL_LABEL[name] as string) : name;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * Absolute UTC date (YYYY-MM-DD) plus whole days before scanTime, for example
 * "2021-03-04 (1,731 days before the scan)". A value that does not parse is
 * returned as-is without a day count.
 */
export function formatDateWithDaysBefore(value: string, scanTime: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  const absolute = new Date(time).toISOString().slice(0, 10);
  const scan = Date.parse(scanTime);
  if (Number.isNaN(scan)) return absolute;
  const days = Math.max(0, Math.floor((scan - time) / MS_PER_DAY));
  return `${absolute} (${days.toLocaleString("en-US")} ${days === 1 ? "day" : "days"} before the scan)`;
}

/** The day the scan ran, as an absolute UTC date; falls back to the raw string. */
export function formatScanDate(scanTime: string): string {
  const time = Date.parse(scanTime);
  return Number.isNaN(time) ? scanTime : new Date(time).toISOString().slice(0, 10);
}

/** One Partial_Data_Notice per source that is a Data_Gap (not ok, not not_applicable). */
export function partialDataNotices(sources: DeathCertificate["sources"]): string[] {
  const notices: string[] = [];
  for (const source of SOURCE_ORDER) {
    const status = sources[source];
    if (status === "ok" || status === "not_applicable") continue;
    const name = SOURCE_LABEL[source];
    const cause =
      status === "rate_limited"
        ? `${name} rate limit reached`
        : status === "timeout"
          ? `${name} request timed out`
          : status === "not_found"
            ? `${name} reported not found`
            : `${name} request failed`;
    notices.push(`${cause}, ${joinList(UNKNOWN_FIELDS[source])} unknown`);
  }
  return notices;
}

/** Messages derived from source statuses (Req 7.6, 7.7, 9.9). */
export function sourceMessages(sources: DeathCertificate["sources"]): string[] {
  const messages: string[] = [];
  if (sources.npm === "not_found") messages.push("Package not found on the npm registry");
  if (sources.github === "not_applicable" && sources.npm === "ok") {
    messages.push("Source repository is not on GitHub");
  }
  if (sources.github === "not_found") messages.push("Source repository not found on GitHub");
  return messages;
}

const NPM_DEPENDENT_CHECKS_REASON =
  "Vulnerability, archive and maintenance checks depend on the npm result, so they could not run";

/**
 * Reasons listed under "Why unknown" for an unknown certificate. First the
 * verdict reason, then (only when the npm lookup failed and OSV or GitHub did
 * not return data) why the other checks could not run, then the score reasons
 * from partial signals that did arrive. A `not_found` package gets no second
 * item: the verdict reason already says nothing is published under the name.
 */
export function unknownReasons(certificate: DeathCertificate): string[] {
  const { sources } = certificate;
  const reasons = [certificate.verdictReason];
  const npmFailed =
    sources.npm === "timeout" || sources.npm === "rate_limited" || sources.npm === "error";
  if (npmFailed && sources.osv !== "ok" && sources.github !== "ok") {
    reasons.push(NPM_DEPENDENT_CHECKS_REASON);
  }
  return [...reasons, ...certificate.scoreReasons];
}

/** The declared specifier used for "No published version matches" (runtime first, Req 6.5). */
export function primarySpecifier(specifiers: DeathCertificate["specifiers"]): string | null {
  return specifiers.runtime ?? specifiers.dev ?? null;
}

/** Text for the Resolved_Version row (Req 6.2). */
export function resolvedVersionText(certificate: DeathCertificate): string {
  if (certificate.resolvedVersion !== null) return certificate.resolvedVersion;
  if (certificate.sources.npm !== "ok") return "Unknown";
  const specifier = primarySpecifier(certificate.specifiers);
  return specifier === null
    ? "No published version matches the declared specifier"
    : `No published version matches ${specifier}`;
}
