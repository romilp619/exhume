// Strict runtime check of a scan response. Pure: no I/O, no React, never throws.
//
// The web client calls this on the parsed JSON body of `/api/scan` before it
// renders anything. It checks every field the UI reads without a guard, so a
// certificate with a verdict this client does not know (for example from a newer
// server) is rejected instead of being rendered as healthy ground.
//
// Counts inside `summary` are not checked: the UI recomputes them from the
// certificates, so only the object itself is required.

import type { ScanResult } from "../types";
import { isVerdict } from "../types";

type UnknownRecord = Record<string, unknown>;

const SEVERITIES: readonly string[] = ["critical", "high", "moderate", "low", "unknown"];
const SOURCE_STATUSES: readonly string[] = [
  "ok",
  "not_found",
  "not_applicable",
  "rate_limited",
  "timeout",
  "error",
];
const SOURCE_NAMES: readonly string[] = ["npm", "downloads", "osv", "github"];
const GAP_CAUSES: readonly string[] = ["not_found", "rate_limited", "timeout", "error"];
const DEPENDENCY_KINDS: readonly string[] = ["runtime", "dev"];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isStringOrNull(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isBooleanOrNull(value: unknown): boolean {
  return value === null || typeof value === "boolean";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isFiniteNumberOrNull(value: unknown): boolean {
  return value === null || isFiniteNumber(value);
}

function isMemberOf(value: unknown, allowed: readonly string[]): boolean {
  return typeof value === "string" && allowed.includes(value);
}

function isArrayOf(value: unknown, check: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every((item) => check(item));
}

function isKinds(value: unknown): boolean {
  return isArrayOf(value, (kind) => isMemberOf(kind, DEPENDENCY_KINDS));
}

function isSpecifiers(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    (value.runtime === undefined || isString(value.runtime)) &&
    (value.dev === undefined || isString(value.dev))
  );
}

function isVulnerability(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.summary) &&
    isMemberOf(value.severity, SEVERITIES) &&
    isStringOrNull(value.fixedVersion)
  );
}

function isSources(value: unknown): boolean {
  return isRecord(value) && SOURCE_NAMES.every((name) => isMemberOf(value[name], SOURCE_STATUSES));
}

function isCertificate(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isString(value.name) &&
    isVerdict(value.verdict) &&
    isString(value.verdictReason) &&
    isFiniteNumber(value.deadScore) &&
    isKinds(value.kinds) &&
    isSpecifiers(value.specifiers) &&
    isStringOrNull(value.resolvedVersion) &&
    isStringOrNull(value.latestVersion) &&
    isStringOrNull(value.lastPublish) &&
    isStringOrNull(value.lastPushDate) &&
    isArrayOf(value.vulnerabilities, isVulnerability) &&
    isBooleanOrNull(value.packageDeprecated) &&
    isStringOrNull(value.packageDeprecationMessage) &&
    isBooleanOrNull(value.versionDeprecated) &&
    isStringOrNull(value.versionDeprecationMessage) &&
    isBooleanOrNull(value.archived) &&
    isFiniteNumberOrNull(value.weeklyDownloads) &&
    isFiniteNumberOrNull(value.maintainerCount) &&
    isArrayOf(value.scoreReasons, isString) &&
    isArrayOf(value.unknownSignals, isString) &&
    isSources(value.sources)
  );
}

function isUnscanned(value: unknown): boolean {
  return (
    isRecord(value) && isString(value.name) && isKinds(value.kinds) && isString(value.reason)
  );
}

function isRejected(value: unknown): boolean {
  return isRecord(value) && isString(value.name) && isString(value.reason);
}

function isDataGap(value: unknown): boolean {
  return (
    isRecord(value) &&
    isMemberOf(value.source, SOURCE_NAMES) &&
    isMemberOf(value.cause, GAP_CAUSES) &&
    isFiniteNumber(value.affectedCount)
  );
}

/**
 * True when `value` has the shape of a `ScanResult` as far as the UI relies on
 * it. Total: any input, including hostile objects, gives a boolean.
 */
export function isScanResult(value: unknown): value is ScanResult {
  try {
    if (!isRecord(value)) return false;
    return (
      isString(value.scanTime) &&
      isRecord(value.summary) &&
      isArrayOf(value.certificates, isCertificate) &&
      isArrayOf(value.unscanned, isUnscanned) &&
      isArrayOf(value.rejected, isRejected) &&
      isArrayOf(value.dataGaps, isDataGap)
    );
  } catch {
    return false;
  }
}
