// Equivalence_Certificate parser and printer (Req 7). Pure: no I/O, no clock,
// no env, no imports from app/, components/, React, or Next.
//
// The Certificate_Builder (task 5.8), the Behavior_Change_Manifest parser,
// and the Resurrection_Record check (task 5.9) also live in this module.

import { validatePackageName } from "../validation/package-name";
import { isCalendarDate } from "./crew-log";
import { CREW_ORDER } from "./types";
import type {
  BehaviorChange,
  CrewAgent,
  CrewContribution,
  CrewLogCheck,
  CrewLogEntry,
  CveFixed,
  EquivalenceCertificate,
  FailureCode,
  FailureReason,
  RunReport,
} from "./types";

// ---------------------------------------------------------------------------
// Parse result types
// ---------------------------------------------------------------------------

/**
 * A typed parse error. `field` is the top-level certificate field that failed
 * validation (for example `crew` for a malformed Crew_Contribution), or
 * `CERTIFICATE_ROOT_FIELD` when the text is not JSON or not a JSON object.
 * `message` explains the problem and, for nested values, names the position.
 */
export type CertificateParseError = { field: string; message: string };

export type CertificateParseResult =
  | { ok: true; certificate: EquivalenceCertificate }
  | { ok: false; error: CertificateParseError };

/** The `field` reported when the text itself is not a JSON object. */
export const CERTIFICATE_ROOT_FIELD = "$";

/** The certificate fields in their fixed, declared order (Req 7.1, 7.6). */
export const CERTIFICATE_FIELDS = [
  "schemaVersion",
  "package",
  "originalVersion",
  "revivedVersion",
  "properties",
  "totalInputs",
  "passed",
  "cvesFixed",
  "behaviorChanges",
  "testedAt",
  "gitCommit",
  "workingTreeClean",
  "crew",
  "failureReasons",
] as const satisfies readonly (keyof EquivalenceCertificate)[];

const FAILURE_CODES: readonly FailureCode[] = [
  "run-incomplete",
  "no-properties",
  "property-failed",
  "no-inputs",
  "record-mismatch",
  "crew-log-missing",
  "crew-log-missing-agent",
  "crew-log-out-of-order",
];

// ---------------------------------------------------------------------------
// Small validation helpers
// ---------------------------------------------------------------------------

/** A field check: the validated value, or a message explaining the problem. */
type Check<T> = { ok: true; value: T } | { ok: false; message: string };

function pass<T>(value: T): Check<T> {
  return { ok: true, value };
}

function fail<T>(message: string): Check<T> {
  return { ok: false, message };
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads an own property only, so inherited names such as `constructor` never count as present. */
function ownField(obj: JsonObject, key: string): { present: true; value: unknown } | { present: false } {
  return Object.hasOwn(obj, key) ? { present: true, value: obj[key] } : { present: false };
}

function checkNonEmptyString(value: unknown, what: string): Check<string> {
  if (typeof value !== "string") return fail(`${what} must be a string`);
  if (value.length === 0) return fail(`${what} must not be empty`);
  return pass(value);
}

function checkString(value: unknown, what: string): Check<string> {
  return typeof value === "string" ? pass(value) : fail(`${what} must be a string`);
}

function checkBoolean(value: unknown, what: string): Check<boolean> {
  return typeof value === "boolean" ? pass(value) : fail(`${what} must be a boolean`);
}

function checkNonNegativeInteger(value: unknown, what: string): Check<number> {
  if (typeof value !== "number") return fail(`${what} must be a number`);
  if (!Number.isSafeInteger(value)) return fail(`${what} must be an integer`);
  if (value < 0) return fail(`${what} must be at least 0`);
  return pass(value);
}

/** Validates each element of an array with `item`, reporting the first bad index. */
function checkArray<T>(
  value: unknown,
  what: string,
  item: (element: unknown, where: string) => Check<T>,
): Check<T[]> {
  if (!Array.isArray(value)) return fail(`${what} must be an array`);
  const out: T[] = [];
  for (let i = 0; i < value.length; i++) {
    const checked = item(value[i], `${what}[${i}]`);
    if (!checked.ok) return checked;
    out.push(checked.value);
  }
  return pass(out);
}

/** Reads a required own property of a nested object and validates it. */
function checkMember<T>(
  obj: JsonObject,
  key: string,
  where: string,
  check: (value: unknown, what: string) => Check<T>,
): Check<T> {
  const field = ownField(obj, key);
  if (!field.present) return fail(`${where}.${key} is missing`);
  return check(field.value, `${where}.${key}`);
}

// ---------------------------------------------------------------------------
// Field validators (Req 7.1, 7.2, 7.9, 7.10, 7.11)
// ---------------------------------------------------------------------------

function checkSchemaVersion(value: unknown): Check<1> {
  return value === 1 ? pass(1) : fail("schemaVersion must be the integer 1");
}

function checkPackageName(value: unknown): Check<string> {
  if (typeof value !== "string") return fail("package must be a string");
  const result = validatePackageName(value);
  return result.ok ? pass(value) : fail(`package is not a valid npm package name: ${result.reason}`);
}

function checkCveFixed(value: unknown, where: string): Check<CveFixed> {
  if (!isJsonObject(value)) return fail(`${where} must be an object`);
  const id = checkMember(value, "id", where, checkNonEmptyString);
  if (!id.ok) return id;
  const summary = checkMember(value, "summary", where, checkString);
  if (!summary.ok) return summary;
  return pass({ id: id.value, summary: summary.value });
}

/** Any JSON value: present and not `undefined` (parsed JSON never contains `undefined`). */
function checkJsonValue(value: unknown, what: string): Check<unknown> {
  return value === undefined ? fail(`${what} must be a JSON value`) : pass(value);
}

function checkBehaviorChange(value: unknown, where: string): Check<BehaviorChange> {
  if (!isJsonObject(value)) return fail(`${where} must be an object`);
  const cve = checkMember(value, "cve", where, checkNonEmptyString);
  if (!cve.ok) return cve;
  const fn = checkMember(value, "function", where, checkNonEmptyString);
  if (!fn.ok) return fn;
  const exampleInputs = checkMember(value, "exampleInputs", where, (v, what) =>
    checkArray(v, what, checkJsonValue),
  );
  if (!exampleInputs.ok) return exampleInputs;
  const originalOutput = checkMember(value, "originalOutput", where, checkJsonValue);
  if (!originalOutput.ok) return originalOutput;
  const revivedOutput = checkMember(value, "revivedOutput", where, checkJsonValue);
  if (!revivedOutput.ok) return revivedOutput;
  // The example inputs and outputs are kept as the parsed JSON values. They
  // are never copied key by key, so an own `__proto__` key stays an own key.
  return pass({
    cve: cve.value,
    function: fn.value,
    exampleInputs: exampleInputs.value,
    originalOutput: originalOutput.value,
    revivedOutput: revivedOutput.value,
  });
}

const ISO_UTC_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?Z$/;

/** An ISO 8601 UTC timestamp `YYYY-MM-DDTHH:MM:SS[.fraction]Z` with a real date and time. */
function checkIsoUtcTimestamp(value: unknown): Check<string> {
  if (typeof value !== "string") return fail("testedAt must be a string");
  const match = ISO_UTC_PATTERN.exec(value);
  if (match === null) return fail("testedAt must be an ISO 8601 UTC timestamp ending in Z");
  const [, date = "", hh = "", mm = "", ss = ""] = match;
  if (!isCalendarDate(date)) return fail("testedAt has an invalid calendar date");
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) {
    return fail("testedAt has an invalid time of day");
  }
  return pass(value);
}

const GIT_COMMIT_PATTERN = /^[0-9a-fA-F]{40}$/;

function checkGitCommit(value: unknown): Check<string> {
  if (typeof value !== "string") return fail("gitCommit must be a string");
  return GIT_COMMIT_PATTERN.test(value)
    ? pass(value)
    : fail("gitCommit must be a 40-character hexadecimal commit hash");
}

function isCrewAgent(value: unknown): value is CrewAgent {
  return typeof value === "string" && (CREW_ORDER as readonly string[]).includes(value);
}

/** Crew_Contributions in Crew_Order, at most one per agent, with real calendar dates (Req 7.11). */
function checkCrew(value: unknown): Check<CrewContribution[]> {
  if (!Array.isArray(value)) return fail("crew must be an array");
  const out: CrewContribution[] = [];
  let previousRank = -1;
  for (let i = 0; i < value.length; i++) {
    const where = `crew[${i}]`;
    const element: unknown = value[i];
    if (!isJsonObject(element)) return fail(`${where} must be an object`);
    const agent = checkMember(element, "agent", where, (v, what) =>
      isCrewAgent(v) ? pass(v) : fail<CrewAgent>(`${what} must be one of ${CREW_ORDER.join(", ")}`),
    );
    if (!agent.ok) return agent;
    const date = checkMember(element, "firstEntryDate", where, (v, what) =>
      typeof v === "string" && isCalendarDate(v)
        ? pass(v)
        : fail<string>(`${what} must be a calendar date YYYY-MM-DD`),
    );
    if (!date.ok) return date;
    const rank = CREW_ORDER.indexOf(agent.value);
    if (rank === previousRank) return fail(`${where} repeats the agent ${agent.value}`);
    if (rank < previousRank) return fail(`${where} (${agent.value}) breaks Crew_Order`);
    previousRank = rank;
    out.push({ agent: agent.value, firstEntryDate: date.value });
  }
  return pass(out);
}

function checkFailureReason(value: unknown, where: string): Check<FailureReason> {
  if (!isJsonObject(value)) return fail(`${where} must be an object`);
  const code = checkMember(value, "code", where, (v, what) =>
    typeof v === "string" && (FAILURE_CODES as readonly string[]).includes(v)
      ? pass(v as FailureCode)
      : fail<FailureCode>(`${what} must be a known Failure_Reason code`),
  );
  if (!code.ok) return code;
  const detail = checkMember(value, "detail", where, checkString);
  if (!detail.ok) return detail;
  return pass({ code: code.value, detail: detail.value });
}

/** Failure_Reasons, consistent with `passed`: empty exactly when `passed` is true (Req 7.10). */
function checkFailureReasons(value: unknown, passed: boolean): Check<FailureReason[]> {
  const reasons = checkArray(value, "failureReasons", checkFailureReason);
  if (!reasons.ok) return reasons;
  if (passed && reasons.value.length > 0) {
    return fail("failureReasons must be empty when passed is true");
  }
  if (!passed && reasons.value.length === 0) {
    return fail("failureReasons must not be empty when passed is false");
  }
  return reasons;
}

// ---------------------------------------------------------------------------
// Certificate_Parser (Req 7.3, 7.4, 7.5)
// ---------------------------------------------------------------------------

/**
 * Parses `certificate.json` text. Validates every field of Requirement 7.1 in
 * the declared field order and returns a typed error naming the first
 * offending field. Fields not in the schema are ignored. Never throws (Req 7.5).
 */
export function parseCertificate(text: string): CertificateParseResult {
  try {
    return parseCertificateUnsafe(text);
  } catch {
    // Defensive: every path above returns a typed result, but the parser must
    // stay total even for inputs no validator anticipated.
    return parseError(CERTIFICATE_ROOT_FIELD, "certificate could not be parsed");
  }
}

function parseError(field: string, message: string): CertificateParseResult {
  return { ok: false, error: { field, message } };
}

function parseCertificateUnsafe(text: string): CertificateParseResult {
  if (typeof text !== "string") return parseError(CERTIFICATE_ROOT_FIELD, "certificate text must be a string");

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return parseError(CERTIFICATE_ROOT_FIELD, "certificate is not valid JSON");
  }
  if (!isJsonObject(raw)) return parseError(CERTIFICATE_ROOT_FIELD, "certificate must be a JSON object");
  const obj = raw;

  /** Reads a required top-level field and validates it; the error names that field. */
  function field<T>(
    name: (typeof CERTIFICATE_FIELDS)[number],
    check: (value: unknown) => Check<T>,
  ): { ok: true; value: T } | { ok: false; result: CertificateParseResult } {
    const read = ownField(obj, name);
    if (!read.present) return { ok: false, result: parseError(name, `${name} is missing`) };
    const checked = check(read.value);
    return checked.ok
      ? { ok: true, value: checked.value }
      : { ok: false, result: parseError(name, checked.message) };
  }

  const schemaVersion = field("schemaVersion", checkSchemaVersion);
  if (!schemaVersion.ok) return schemaVersion.result;
  const pkg = field("package", checkPackageName);
  if (!pkg.ok) return pkg.result;
  const originalVersion = field("originalVersion", (v) => checkNonEmptyString(v, "originalVersion"));
  if (!originalVersion.ok) return originalVersion.result;
  const revivedVersion = field("revivedVersion", (v) => checkNonEmptyString(v, "revivedVersion"));
  if (!revivedVersion.ok) return revivedVersion.result;
  const properties = field("properties", (v) => checkNonNegativeInteger(v, "properties"));
  if (!properties.ok) return properties.result;
  const totalInputs = field("totalInputs", (v) => checkNonNegativeInteger(v, "totalInputs"));
  if (!totalInputs.ok) return totalInputs.result;
  const passed = field("passed", (v) => checkBoolean(v, "passed"));
  if (!passed.ok) return passed.result;
  const cvesFixed = field("cvesFixed", (v) => checkArray(v, "cvesFixed", checkCveFixed));
  if (!cvesFixed.ok) return cvesFixed.result;
  const behaviorChanges = field("behaviorChanges", (v) =>
    checkArray(v, "behaviorChanges", checkBehaviorChange),
  );
  if (!behaviorChanges.ok) return behaviorChanges.result;
  const testedAt = field("testedAt", checkIsoUtcTimestamp);
  if (!testedAt.ok) return testedAt.result;
  const gitCommit = field("gitCommit", checkGitCommit);
  if (!gitCommit.ok) return gitCommit.result;
  const workingTreeClean = field("workingTreeClean", (v) => checkBoolean(v, "workingTreeClean"));
  if (!workingTreeClean.ok) return workingTreeClean.result;
  const crew = field("crew", checkCrew);
  if (!crew.ok) return crew.result;
  const failureReasons = field("failureReasons", (v) => checkFailureReasons(v, passed.value));
  if (!failureReasons.ok) return failureReasons.result;

  return {
    ok: true,
    certificate: {
      schemaVersion: schemaVersion.value,
      package: pkg.value,
      originalVersion: originalVersion.value,
      revivedVersion: revivedVersion.value,
      properties: properties.value,
      totalInputs: totalInputs.value,
      passed: passed.value,
      cvesFixed: cvesFixed.value,
      behaviorChanges: behaviorChanges.value,
      testedAt: testedAt.value,
      gitCommit: gitCommit.value,
      workingTreeClean: workingTreeClean.value,
      crew: crew.value,
      failureReasons: failureReasons.value,
    },
  };
}

// ---------------------------------------------------------------------------
// Certificate_Printer (Req 7.6)
// ---------------------------------------------------------------------------

/**
 * Prints a certificate as JSON with the fixed field order of Requirement 7.1
 * (including the field order of every nested record), two-space indentation,
 * and a trailing newline. Example inputs and outputs of Behavior_Changes are
 * printed as given.
 */
export function printCertificate(c: EquivalenceCertificate): string {
  const ordered = {
    schemaVersion: c.schemaVersion,
    package: c.package,
    originalVersion: c.originalVersion,
    revivedVersion: c.revivedVersion,
    properties: c.properties,
    totalInputs: c.totalInputs,
    passed: c.passed,
    cvesFixed: c.cvesFixed.map((cve) => ({ id: cve.id, summary: cve.summary })),
    behaviorChanges: c.behaviorChanges.map((change) => ({
      cve: change.cve,
      function: change.function,
      exampleInputs: change.exampleInputs,
      originalOutput: change.originalOutput,
      revivedOutput: change.revivedOutput,
    })),
    testedAt: c.testedAt,
    gitCommit: c.gitCommit,
    workingTreeClean: c.workingTreeClean,
    crew: c.crew.map((member) => ({ agent: member.agent, firstEntryDate: member.firstEntryDate })),
    failureReasons: c.failureReasons.map((reason) => ({ code: reason.code, detail: reason.detail })),
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Certificate_Builder (Req 8.12, 9, 23.7–23.9)
// ---------------------------------------------------------------------------

/** One item (a CVE id or a Behavior_Change) of the manifest that RESURRECTION.md does not mention (Req 8.5). */
export type RecordCheckFinding = { item: string };

// ---------------------------------------------------------------------------
// Behavior_Change_Manifest parser and Resurrection_Record check (Req 8.4, 8.5)
// ---------------------------------------------------------------------------

/** The parsed `revived/<folder>/behavior-changes.json`. */
export type BehaviorChangeManifest = {
  cvesFixed: CveFixed[];
  behaviorChanges: BehaviorChange[];
};

/**
 * A typed manifest parse error. `field` is `cvesFixed` or `behaviorChanges`,
 * or `CERTIFICATE_ROOT_FIELD` (`$`) when the text is not a JSON object.
 */
export type ManifestParseError = { field: string; message: string };

export type ManifestParseResult =
  | { ok: true; manifest: BehaviorChangeManifest }
  | { ok: false; error: ManifestParseError };

/** The manifest fields, validated in this order; the first offending one is reported. */
export const MANIFEST_FIELDS = ["cvesFixed", "behaviorChanges"] as const;

/**
 * Parses `behavior-changes.json` text. Both fields are required and are
 * validated with the same validators as the certificate's `cvesFixed` and
 * `behaviorChanges`, so the manifest and the certificate accept the same
 * shapes. Fields outside the manifest are ignored. Example inputs and outputs
 * are kept as the values `JSON.parse` produced (never copied key by key), so
 * an own `__proto__` key stays an own key. Never throws.
 */
export function parseBehaviorChangeManifest(text: string): ManifestParseResult {
  try {
    return parseBehaviorChangeManifestUnsafe(text);
  } catch {
    // Defensive, as in parseCertificate.
    return manifestError(CERTIFICATE_ROOT_FIELD, "manifest could not be parsed");
  }
}

function manifestError(field: string, message: string): ManifestParseResult {
  return { ok: false, error: { field, message } };
}

function parseBehaviorChangeManifestUnsafe(text: string): ManifestParseResult {
  if (typeof text !== "string") return manifestError(CERTIFICATE_ROOT_FIELD, "manifest text must be a string");

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return manifestError(CERTIFICATE_ROOT_FIELD, "manifest is not valid JSON");
  }
  if (!isJsonObject(raw)) return manifestError(CERTIFICATE_ROOT_FIELD, "manifest must be a JSON object");

  const cvesRead = ownField(raw, "cvesFixed");
  if (!cvesRead.present) return manifestError("cvesFixed", "cvesFixed is missing");
  const cvesFixed = checkArray(cvesRead.value, "cvesFixed", checkCveFixed);
  if (!cvesFixed.ok) return manifestError("cvesFixed", cvesFixed.message);

  const changesRead = ownField(raw, "behaviorChanges");
  if (!changesRead.present) return manifestError("behaviorChanges", "behaviorChanges is missing");
  const behaviorChanges = checkArray(changesRead.value, "behaviorChanges", checkBehaviorChange);
  if (!behaviorChanges.ok) return manifestError("behaviorChanges", behaviorChanges.message);

  return { ok: true, manifest: { cvesFixed: cvesFixed.value, behaviorChanges: behaviorChanges.value } };
}

/**
 * The text a Resurrection_Record must contain for a Behavior_Change's example
 * inputs: `JSON.stringify` of the whole `exampleInputs` argument list, for
 * example `["127.1"]` or `["10.0.0.1","10.0.0.1"]`. This is the form the
 * Exorcist writes in a code span under "Behavior changes". Because compact
 * JSON of a list contains the JSON of each element, the whole-list form also
 * implies every element appears. Returns null for values that are not
 * JSON-serializable (only reachable from hand-built, non-parsed manifests).
 */
export function exampleInputsText(exampleInputs: readonly unknown[]): string | null {
  try {
    const text: unknown = JSON.stringify(exampleInputs);
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
}

/**
 * Resurrection_Record check (Req 8.4, 8.5). Returns, in manifest order:
 *
 * - one finding per distinct CVE id of `cvesFixed` that does not appear in
 *   `recordText`, then
 * - one finding per Behavior_Change whose CVE id, function name, or example
 *   inputs (as `exampleInputsText`) do not appear in `recordText`; the finding
 *   lists every missing part.
 *
 * Items that appear produce no finding, so an empty list means the record
 * mentions everything. "Appears" is a case-sensitive substring match on the
 * raw text. Pure; never throws.
 */
export function checkResurrectionRecord(
  manifest: BehaviorChangeManifest,
  recordText: string,
): RecordCheckFinding[] {
  const findings: RecordCheckFinding[] = [];
  const mentions = (needle: string): boolean => recordText.includes(needle);

  const seenCves = new Set<string>();
  for (const cve of manifest.cvesFixed) {
    if (seenCves.has(cve.id)) continue;
    seenCves.add(cve.id);
    if (!mentions(cve.id)) findings.push({ item: `CVE id ${JSON.stringify(cve.id)}` });
  }

  manifest.behaviorChanges.forEach((change, index) => {
    const inputs = exampleInputsText(change.exampleInputs);
    const missing: string[] = [];
    if (!mentions(change.cve)) missing.push(`CVE id ${JSON.stringify(change.cve)}`);
    if (!mentions(change.function)) missing.push(`function name ${JSON.stringify(change.function)}`);
    if (inputs === null) missing.push("example inputs (not JSON-serializable)");
    else if (!mentions(inputs)) missing.push(`example inputs ${inputs}`);
    if (missing.length > 0) {
      findings.push({
        item: `behaviorChanges[${index}] (${change.function} for ${change.cve}): ${missing.join(", ")}`,
      });
    }
  });

  return findings;
}

/** Run metadata the Certifier reads from package.json files, git, and the clock (Req 8.3). */
export type BuildMeta = {
  package: string;
  originalVersion: string;
  revivedVersion: string;
  testedAt: string;
  gitCommit: string;
  workingTreeClean: boolean;
};

export type BuildInputs = {
  runReport: RunReport;
  /** The Crew_Log_Entries parsed from CREW-LOG.md, in file order. */
  crewEntries: CrewLogEntry[];
  /** The Crew_Log_Check result for `crewEntries`. */
  crewCheck: CrewLogCheck;
  /** False when CREW-LOG.md does not exist or cannot be read; signals `crew-log-missing` (Req 23.7). */
  crewLogReadable: boolean;
  /** Findings of the Resurrection_Record check; empty when every manifest item appears in the record. */
  recordFindings: RecordCheckFinding[];
  cvesFixed: CveFixed[];
  behaviorChanges: BehaviorChange[];
  meta: BuildMeta;
};

/** A structurally impossible Run_Report: `property` names the offending property (Req 9.5). */
export type CertificateBuildError = { property: string; message: string };

export type CertificateBuildResult =
  | { ok: true; certificate: EquivalenceCertificate }
  | { ok: false; error: CertificateBuildError };

/**
 * Certificate_Builder. Converts a Run_Report, the parsed Crew_Log, the
 * Crew_Log_Check result, the Resurrection_Record findings, and run metadata
 * into an Equivalence_Certificate.
 *
 * - `properties` is the number of properties in the Run_Report and
 *   `totalInputs` the sum of their executed run counts (Req 9.1, 9.2).
 * - `failureReasons` holds one Failure_Reason per cause, in this order:
 *   `run-incomplete`, `no-properties`, one `property-failed` per failing
 *   property (Run_Report order), `no-inputs`, one `record-mismatch` per
 *   finding, `crew-log-missing`, one `crew-log-missing-agent` or
 *   `crew-log-out-of-order` per Crew_Log_Problem (Req 9.9, 23.8).
 * - `passed` is true iff `failureReasons` is empty (Req 9.3, 9.10), so adding a
 *   failing property or a crew problem can never make it true (Req 9.6, 9.11).
 * - `crew` has one Crew_Contribution per agent with an entry, in Crew_Order,
 *   dated by that agent's first entry; it is empty when the Crew_Log was not
 *   readable (Req 9.12, 23.7, 23.9).
 *
 * Returns a typed error naming the first property whose run count is negative,
 * non-integer, or not a safe integer, or whose count makes the sum leave the
 * safe-integer range (Req 9.5). Pure: no I/O, no clock, no env (Req 9.8);
 * deterministic (Req 9.4); never throws (Req 9.7). The only sources of
 * `properties`, `totalInputs`, and `passed` are the Run_Report, the
 * Crew_Log_Check result, and the Resurrection_Record findings (Req 8.12).
 */
export function buildCertificate(input: BuildInputs): CertificateBuildResult {
  try {
    return buildCertificateUnsafe(input);
  } catch {
    // Defensive: well-typed inputs never reach this, but the builder must stay
    // total even for malformed values passed from untyped callers.
    return { ok: false, error: { property: "", message: "certificate inputs could not be read" } };
  }
}

function buildCertificateUnsafe(input: BuildInputs): CertificateBuildResult {
  const { runReport, crewEntries, crewLogReadable, meta } = input;

  let totalInputs = 0;
  for (const property of runReport.properties) {
    const runs: unknown = property.runs;
    if (typeof runs !== "number" || !Number.isSafeInteger(runs) || runs < 0) {
      return {
        ok: false,
        error: {
          property: property.name,
          message: `property "${property.name}" has run count ${String(runs)}, which is not a non-negative integer`,
        },
      };
    }
    totalInputs += runs;
    if (!Number.isSafeInteger(totalInputs)) {
      return {
        ok: false,
        error: {
          property: property.name,
          message: `property "${property.name}" makes the total run count exceed the safe integer range`,
        },
      };
    }
  }

  const failureReasons = collectFailureReasons(input, totalInputs);
  const certificate: EquivalenceCertificate = {
    schemaVersion: 1,
    package: meta.package,
    originalVersion: meta.originalVersion,
    revivedVersion: meta.revivedVersion,
    properties: runReport.properties.length,
    totalInputs,
    passed: failureReasons.length === 0,
    cvesFixed: input.cvesFixed.map((cve) => ({ id: cve.id, summary: cve.summary })),
    behaviorChanges: input.behaviorChanges.map((change) => ({
      cve: change.cve,
      function: change.function,
      exampleInputs: [...change.exampleInputs],
      originalOutput: change.originalOutput,
      revivedOutput: change.revivedOutput,
    })),
    testedAt: meta.testedAt,
    gitCommit: meta.gitCommit,
    workingTreeClean: meta.workingTreeClean,
    crew: crewLogReadable ? crewContributions(crewEntries) : [],
    failureReasons,
  };
  return { ok: true, certificate };
}

/** One Failure_Reason per cause that prevents `passed` from being true (Req 9.9). */
function collectFailureReasons(input: BuildInputs, totalInputs: number): FailureReason[] {
  const { runReport, crewCheck, crewLogReadable, recordFindings } = input;
  const reasons: FailureReason[] = [];

  if (!runReport.completed) {
    reasons.push({ code: "run-incomplete", detail: "the test run did not complete" });
  }
  if (runReport.properties.length === 0) {
    reasons.push({ code: "no-properties", detail: "the test run reported no properties" });
  }
  for (const property of runReport.properties) {
    if (!property.passed) {
      reasons.push({ code: "property-failed", detail: `property failed: ${property.name}` });
    }
  }
  if (totalInputs < 1) {
    reasons.push({ code: "no-inputs", detail: "the test run executed no inputs" });
  }
  for (const finding of recordFindings) {
    reasons.push({
      code: "record-mismatch",
      detail: `RESURRECTION.md does not mention ${finding.item}`,
    });
  }
  if (!crewLogReadable) {
    reasons.push({ code: "crew-log-missing", detail: "CREW-LOG.md does not exist or cannot be read" });
  }
  if (!crewCheck.ok) {
    for (const problem of crewCheck.problems) {
      reasons.push(
        problem.kind === "missing-agent"
          ? {
              code: "crew-log-missing-agent",
              detail: `CREW-LOG.md has no entry from the ${problem.agent}`,
            }
          : {
              code: "crew-log-out-of-order",
              detail: `the first ${problem.later} entry comes before the first ${problem.earlier} entry; expected ${problem.earlier} before ${problem.later}`,
            },
      );
    }
  }
  return reasons;
}

/** One Crew_Contribution per agent with an entry, in Crew_Order, dated by its first entry (Req 9.12). */
function crewContributions(entries: readonly CrewLogEntry[]): CrewContribution[] {
  const firstDate = new Map<CrewAgent, string>();
  for (const entry of entries) {
    if (isCrewAgent(entry.agent) && !firstDate.has(entry.agent)) {
      firstDate.set(entry.agent, entry.date);
    }
  }
  const crew: CrewContribution[] = [];
  for (const agent of CREW_ORDER) {
    const date = firstDate.get(agent);
    if (date !== undefined) crew.push({ agent, firstEntryDate: date });
  }
  return crew;
}
