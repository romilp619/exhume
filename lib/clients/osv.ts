/**
 * OSV_Client: known vulnerabilities per package version (Req 8).
 *
 * `fetchVulnerabilities` is the thin I/O edge (one POST through `fetchJson`).
 * Everything else here is pure: `mapAdvisory` narrows one unknown OSV advisory
 * into a `VulnerabilityRecord` and never throws.
 */

import * as semver from "semver";

import { fetchJson, type FetchJsonOptions } from "@/lib/clients/http";
import type { Fetched, Severity, VulnerabilityRecord } from "@/lib/types";

export const OSV_QUERY_URL = "https://api.osv.dev/v1/query";

/** Cache key: source, name, and version only. No headers, no secrets (Req 10.8). */
export function osvCacheKey(name: string, version: string): string {
  return `osv:${name}@${version}`;
}

/**
 * Queries OSV.dev for advisories affecting `name@version` in the npm ecosystem
 * (Req 8.1). A response without a `vulns` array means no advisories (Req 8.6).
 * Never throws; failures come back as typed non-ok results.
 */
export async function fetchVulnerabilities(
  name: string,
  version: string,
  options: FetchJsonOptions = {},
): Promise<Fetched<VulnerabilityRecord[]>> {
  const result = await fetchJson<unknown>(
    osvCacheKey(name, version),
    OSV_QUERY_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ version, package: { name, ecosystem: "npm" } }),
    },
    options,
  );
  if (result.status !== "ok") return { status: result.status };

  const body = result.data;
  if (!isRecord(body)) return { status: "error" };

  const vulns = body.vulns;
  if (vulns === undefined || vulns === null) return { status: "ok", data: [] };
  if (!Array.isArray(vulns)) return { status: "error" };

  const records: VulnerabilityRecord[] = [];
  for (const advisory of vulns) {
    const record = mapAdvisory(advisory, version);
    if (record !== null) records.push(record);
  }
  return { status: "ok", data: records };
}

/**
 * Maps one OSV advisory to a Vulnerability_Record for `resolvedVersion`
 * (Req 8.2). Returns `null` only when the advisory is not an object or has no
 * string id, since such an entry cannot be shown or linked.
 */
export function mapAdvisory(
  advisory: unknown,
  resolvedVersion: string,
): VulnerabilityRecord | null {
  if (!isRecord(advisory)) return null;
  const id = advisory.id;
  if (typeof id !== "string" || id.length === 0) return null;

  return {
    id,
    severity: mapSeverity(advisory),
    summary: extractSummary(advisory),
    fixedVersion: findFixedVersion(advisory, resolvedVersion),
  };
}

// ---------------------------------------------------------------------------
// Summary

function extractSummary(advisory: Record<string, unknown>): string {
  const summary = advisory.summary;
  if (typeof summary === "string" && summary.trim().length > 0) return summary.trim();
  const details = advisory.details;
  if (typeof details === "string") {
    const firstLine = details.trim().split(/\r?\n/, 1)[0] ?? "";
    return firstLine.slice(0, 200);
  }
  return "";
}

// ---------------------------------------------------------------------------
// Severity (Req 8.5)

/** Maps a severity word such as "HIGH" or "Moderate"; undefined when unmapped. */
export function severityFromWord(word: unknown): Severity | undefined {
  if (typeof word !== "string") return undefined;
  switch (word.trim().toLowerCase()) {
    case "critical":
      return "critical";
    case "high":
      return "high";
    case "moderate":
    case "medium":
      return "moderate";
    case "low":
      return "low";
    default:
      return undefined;
  }
}

/** CVSS v3 base score bands: >=9 critical, >=7 high, >=4 moderate, >0 low. */
export function severityFromScore(score: number): Severity {
  if (!Number.isFinite(score)) return "unknown";
  if (score >= 9) return "critical";
  if (score >= 7) return "high";
  if (score >= 4) return "moderate";
  if (score > 0) return "low";
  return "unknown";
}

function mapSeverity(advisory: Record<string, unknown>): Severity {
  const specific = advisory.database_specific;
  if (isRecord(specific)) {
    const fromWord = severityFromWord(specific.severity);
    if (fromWord !== undefined) return fromWord;
  }

  const entries = advisory.severity;
  if (Array.isArray(entries)) {
    let best: number | null = null;
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const score = cvssV3Score(entry.score);
      if (score !== null && (best === null || score > best)) best = score;
    }
    if (best !== null) return severityFromScore(best);
  }
  return "unknown";
}

const AV: Record<string, number> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC: Record<string, number> = { L: 0.77, H: 0.44 };
const UI: Record<string, number> = { N: 0.85, R: 0.62 };
const CIA: Record<string, number> = { H: 0.56, L: 0.22, N: 0 };

/** CVSS v3 round-up to one decimal, per the v3.1 specification. */
function roundUp(value: number): number {
  const scaled = Math.round(value * 100000);
  if (scaled % 10000 === 0) return scaled / 100000;
  return (Math.floor(scaled / 10000) + 1) / 10;
}

/**
 * Base score of a CVSS v3.x vector string (for example
 * "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"). A plain numeric string is
 * accepted as a score. Returns null for anything else (v2, v4, malformed).
 */
export function cvssV3Score(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);

  const parts = text.split("/");
  if (parts[0] !== "CVSS:3.0" && parts[0] !== "CVSS:3.1") return null;

  const metrics = new Map<string, string>();
  for (const part of parts.slice(1)) {
    const [key, value] = part.split(":");
    if (key === undefined || value === undefined) return null;
    metrics.set(key, value);
  }

  const av = AV[metrics.get("AV") ?? ""];
  const ac = AC[metrics.get("AC") ?? ""];
  const ui = UI[metrics.get("UI") ?? ""];
  const c = CIA[metrics.get("C") ?? ""];
  const i = CIA[metrics.get("I") ?? ""];
  const a = CIA[metrics.get("A") ?? ""];
  const scope = metrics.get("S");
  const pr = metrics.get("PR");
  if (
    av === undefined || ac === undefined || ui === undefined ||
    c === undefined || i === undefined || a === undefined
  ) {
    return null;
  }
  if (scope !== "U" && scope !== "C") return null;
  const changed = scope === "C";

  let privileges: number;
  if (pr === "N") privileges = 0.85;
  else if (pr === "L") privileges = changed ? 0.68 : 0.62;
  else if (pr === "H") privileges = changed ? 0.5 : 0.27;
  else return null;

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = changed
    ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15)
    : 6.42 * iss;
  if (impact <= 0) return 0;

  const exploitability = 8.22 * av * ac * privileges * ui;
  return changed
    ? roundUp(Math.min(1.08 * (impact + exploitability), 10))
    : roundUp(Math.min(impact + exploitability, 10));
}

// ---------------------------------------------------------------------------
// Fixed version (Req 8.3, 8.4)

type RangeEvent = { kind: "introduced" | "fixed" | "last_affected"; version: string };

/**
 * The `fixed` version of the affected range that contains `resolvedVersion`,
 * or null when no range contains it or the containing range has no fix.
 */
function findFixedVersion(
  advisory: Record<string, unknown>,
  resolvedVersion: string,
): string | null {
  const target = normalizeVersion(resolvedVersion);
  if (target === null) return null;

  const affected = advisory.affected;
  if (!Array.isArray(affected)) return null;

  for (const entry of affected) {
    if (!isRecord(entry) || !isNpmEntry(entry)) continue;
    const ranges = entry.ranges;
    if (!Array.isArray(ranges)) continue;

    for (const range of ranges) {
      if (!isRecord(range)) continue;
      if (range.type !== "SEMVER" && range.type !== "ECOSYSTEM") continue;
      const events = parseEvents(range.events);
      if (!rangeContains(events, target)) continue;
      const fixed = fixedAfter(events, target);
      if (fixed !== null) return fixed;
    }
  }
  return null;
}

function isNpmEntry(entry: Record<string, unknown>): boolean {
  const pkg = entry.package;
  if (!isRecord(pkg)) return true;
  return pkg.ecosystem === undefined || pkg.ecosystem === "npm";
}

/** "0" is OSV's "from the beginning" marker; everything else must be valid semver. */
function normalizeVersion(raw: string): string | null {
  if (raw === "0") return "0.0.0";
  return semver.valid(raw);
}

function parseEvents(raw: unknown): RangeEvent[] {
  if (!Array.isArray(raw)) return [];
  const events: RangeEvent[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    for (const kind of ["introduced", "fixed", "last_affected"] as const) {
      const value = item[kind];
      if (typeof value !== "string") continue;
      const version = normalizeVersion(value);
      if (version !== null) events.push({ kind, version });
    }
  }
  return events;
}

/** Walks the events in ascending version order, as the OSV schema defines. */
function rangeContains(events: RangeEvent[], target: string): boolean {
  const sorted = [...events].sort((a, b) => semver.compare(a.version, b.version));
  let inside = false;
  for (const event of sorted) {
    if (event.kind === "introduced") {
      if (semver.gte(target, event.version)) inside = true;
    } else if (event.kind === "fixed") {
      if (semver.gte(target, event.version)) inside = false;
    } else if (semver.gt(target, event.version)) {
      inside = false;
    }
  }
  return inside;
}

/** Lowest `fixed` event above `target`, or null when the range has none. */
function fixedAfter(events: RangeEvent[], target: string): string | null {
  let best: string | null = null;
  for (const event of events) {
    if (event.kind !== "fixed" || !semver.gt(event.version, target)) continue;
    if (best === null || semver.lt(event.version, best)) best = event.version;
  }
  return best;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
