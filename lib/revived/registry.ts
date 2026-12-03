// Registry_Builder, Revived_Registry printer and parser (Req 12). Pure: no
// I/O, no clock, no env, no imports from app/, components/, React, or Next
// (Req 12.11). Every Published_Name comes from `toPublishedName` (Req 24.5).
//
// The Revival_Matcher and Grave_State_Resolver (Req 13) also live in this
// module; both are pure (Req 13.10).

import { validatePackageName } from "../validation/package-name";
import { isCalendarDate } from "./crew-log";
import { toPublishedName } from "./published-name";
import { CREW_ORDER } from "./types";
import type {
  BehaviorChange,
  CrewAgent,
  CrewContribution,
  CveFixed,
  EquivalenceCertificate,
  GraveState,
  RevivalEntry,
  RevivedRegistry,
  Verdict,
} from "./types";

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/**
 * Compares two strings by Unicode code point (Req 12.7). Differs from the
 * default `<` comparison, which compares UTF-16 code units, only for
 * characters outside the Basic Multilingual Plane.
 */
export function compareCodePoints(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i) ?? 0;
    const y = b.codePointAt(j) ?? 0;
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  const restA = a.length - i;
  const restB = b.length - j;
  return restA === restB ? 0 : restA < restB ? -1 : 1;
}

// ---------------------------------------------------------------------------
// Registry_Builder (Req 12.3, 12.5 to 12.9, 12.11, 24.6)
// ---------------------------------------------------------------------------

/** A certificate left out of the registry because `passed` is false (Req 12.4). */
export type RegistryExclusion = { package: string; reason: string };

/**
 * The Revived_Registry plus what the build left out, so the build-registry
 * script can print each exclusion and duplicate (Req 12.4, 12.5).
 * `excluded` and `duplicates` are in package-name code-point order.
 */
export type RegistryBuildReport = {
  registry: RevivedRegistry;
  /** Certificates with `passed` false whose package name is not duplicated. */
  excluded: RegistryExclusion[];
  /** Package names that appear on two or more certificates; none of them is kept. */
  duplicates: string[];
};

function copyCveFixed(cve: CveFixed): CveFixed {
  return { id: cve.id, summary: cve.summary };
}

/** Copies the record; example inputs and outputs keep their values as given and
 *  are never copied key by key, so no `__proto__` key is ever assigned. */
function copyBehaviorChange(change: BehaviorChange): BehaviorChange {
  return {
    cve: change.cve,
    function: change.function,
    exampleInputs: [...change.exampleInputs],
    originalOutput: change.originalOutput,
    revivedOutput: change.revivedOutput,
  };
}

function copyCrewContribution(member: CrewContribution): CrewContribution {
  return { agent: member.agent, firstEntryDate: member.firstEntryDate };
}

function toRevivalEntry(c: EquivalenceCertificate, scope: string | undefined): RevivalEntry {
  return {
    package: c.package,
    originalVersion: c.originalVersion,
    revivedVersion: c.revivedVersion,
    publishedName: toPublishedName(c.package, scope),
    properties: c.properties,
    totalInputs: c.totalInputs,
    cvesFixed: c.cvesFixed.map(copyCveFixed),
    behaviorChanges: c.behaviorChanges.map(copyBehaviorChange),
    crew: c.crew.map(copyCrewContribution),
    testedAt: c.testedAt,
    gitCommit: c.gitCommit,
  };
}

function exclusionReason(c: EquivalenceCertificate): string {
  const codes = [...new Set(c.failureReasons.map((r) => r.code))];
  return codes.length === 0
    ? "certificate has passed false"
    : `certificate has passed false (${codes.join(", ")})`;
}

/**
 * Builds the Revived_Registry and reports what was left out. A certificate
 * becomes a Revival_Entry only when `passed` is true and no other certificate
 * names the same package (exact, case-sensitive). `publishedName` comes from
 * `toPublishedName` with `scope` (default: the Scope_Constant). Entries are in
 * package-name code-point order, so any permutation of the input gives the
 * same result. Pure, never mutates its input.
 */
export function buildRegistryWithReport(
  certificates: readonly EquivalenceCertificate[],
  scope?: string,
): RegistryBuildReport {
  const byPackage = new Map<string, EquivalenceCertificate[]>();
  for (const c of certificates) {
    const group = byPackage.get(c.package);
    if (group === undefined) byPackage.set(c.package, [c]);
    else group.push(c);
  }

  const names = [...byPackage.keys()].sort(compareCodePoints);
  const entries: RevivalEntry[] = [];
  const excluded: RegistryExclusion[] = [];
  const duplicates: string[] = [];

  for (const name of names) {
    const group = byPackage.get(name) ?? [];
    const only = group[0];
    if (group.length !== 1 || only === undefined) {
      duplicates.push(name);
    } else if (only.passed) {
      entries.push(toRevivalEntry(only, scope));
    } else {
      excluded.push({ package: name, reason: exclusionReason(only) });
    }
  }

  return { registry: { entries }, excluded, duplicates };
}

/** The Registry_Builder (design signature): the registry of `buildRegistryWithReport`. */
export function buildRegistry(
  certificates: readonly EquivalenceCertificate[],
  scope?: string,
): RevivedRegistry {
  return buildRegistryWithReport(certificates, scope).registry;
}

// ---------------------------------------------------------------------------
// Printer (Req 12.10, 12.12)
// ---------------------------------------------------------------------------

/**
 * Prints a Revived_Registry as JSON with a fixed field order for every record,
 * two-space indentation, and a trailing newline. Entries are printed in the
 * order given (the builder already orders them). Deterministic.
 */
export function printRegistry(r: RevivedRegistry): string {
  const ordered = {
    entries: r.entries.map((e) => ({
      package: e.package,
      originalVersion: e.originalVersion,
      revivedVersion: e.revivedVersion,
      publishedName: e.publishedName,
      properties: e.properties,
      totalInputs: e.totalInputs,
      cvesFixed: e.cvesFixed.map(copyCveFixed),
      behaviorChanges: e.behaviorChanges.map(copyBehaviorChange),
      crew: e.crew.map(copyCrewContribution),
      testedAt: e.testedAt,
      gitCommit: e.gitCommit,
    })),
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Parser (Req 12.10)
// ---------------------------------------------------------------------------

/** A typed registry parse error. `path` names the offending value, for example `entries[0].crew`. */
export type RegistryParseError = { path: string; message: string };

export type RegistryParseResult =
  | { ok: true; registry: RevivedRegistry }
  | { ok: false; error: RegistryParseError };

/** Thrown only inside this module and always caught by `parseRegistryResult`. */
class RegistryShapeError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
  }
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads an own property only, so inherited names such as `constructor` never count. */
function member(obj: JsonObject, key: string, where: string): unknown {
  if (!Object.hasOwn(obj, key)) throw new RegistryShapeError(`${where}.${key}`, "is missing");
  return obj[key];
}

function asObject(value: unknown, where: string): JsonObject {
  if (!isJsonObject(value)) throw new RegistryShapeError(where, "must be an object");
  return value;
}

function asArray(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new RegistryShapeError(where, "must be an array");
  return value;
}

function asString(value: unknown, where: string): string {
  if (typeof value !== "string") throw new RegistryShapeError(where, "must be a string");
  return value;
}

function asNonEmptyString(value: unknown, where: string): string {
  const s = asString(value, where);
  if (s.length === 0) throw new RegistryShapeError(where, "must not be empty");
  return s;
}

function asNonNegativeInteger(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RegistryShapeError(where, "must be a non-negative integer");
  }
  return value;
}

function asJsonValue(value: unknown, where: string): unknown {
  if (value === undefined) throw new RegistryShapeError(where, "must be a JSON value");
  return value;
}

function parseCveFixed(value: unknown, where: string): CveFixed {
  const obj = asObject(value, where);
  return {
    id: asNonEmptyString(member(obj, "id", where), `${where}.id`),
    summary: asString(member(obj, "summary", where), `${where}.summary`),
  };
}

function parseBehaviorChange(value: unknown, where: string): BehaviorChange {
  const obj = asObject(value, where);
  const inputs = asArray(member(obj, "exampleInputs", where), `${where}.exampleInputs`);
  // Parsed JSON values are kept as they are; JSON.parse already stores a
  // `__proto__` key as an own property, and nothing here copies key by key.
  return {
    cve: asNonEmptyString(member(obj, "cve", where), `${where}.cve`),
    function: asNonEmptyString(member(obj, "function", where), `${where}.function`),
    exampleInputs: inputs.map((v, i) => asJsonValue(v, `${where}.exampleInputs[${i}]`)),
    originalOutput: asJsonValue(member(obj, "originalOutput", where), `${where}.originalOutput`),
    revivedOutput: asJsonValue(member(obj, "revivedOutput", where), `${where}.revivedOutput`),
  };
}

function isCrewAgent(value: unknown): value is CrewAgent {
  return typeof value === "string" && (CREW_ORDER as readonly string[]).includes(value);
}

/** Crew_Contributions in Crew_Order, at most one per agent, with real calendar dates. */
function parseCrew(value: unknown, where: string): CrewContribution[] {
  let previousRank = -1;
  return asArray(value, where).map((element, i) => {
    const at = `${where}[${i}]`;
    const obj = asObject(element, at);
    const agent = member(obj, "agent", at);
    if (!isCrewAgent(agent)) {
      throw new RegistryShapeError(`${at}.agent`, `must be one of ${CREW_ORDER.join(", ")}`);
    }
    const date = member(obj, "firstEntryDate", at);
    if (typeof date !== "string" || !isCalendarDate(date)) {
      throw new RegistryShapeError(`${at}.firstEntryDate`, "must be a calendar date YYYY-MM-DD");
    }
    const rank = CREW_ORDER.indexOf(agent);
    if (rank <= previousRank) throw new RegistryShapeError(at, "breaks Crew_Order or repeats an agent");
    previousRank = rank;
    return { agent, firstEntryDate: date };
  });
}

function parseEntry(value: unknown, where: string): RevivalEntry {
  const obj = asObject(value, where);
  const pkg = asString(member(obj, "package", where), `${where}.package`);
  const valid = validatePackageName(pkg);
  if (!valid.ok) {
    throw new RegistryShapeError(`${where}.package`, `is not a valid npm package name: ${valid.reason}`);
  }
  return {
    package: pkg,
    originalVersion: asNonEmptyString(member(obj, "originalVersion", where), `${where}.originalVersion`),
    revivedVersion: asNonEmptyString(member(obj, "revivedVersion", where), `${where}.revivedVersion`),
    publishedName: asNonEmptyString(member(obj, "publishedName", where), `${where}.publishedName`),
    properties: asNonNegativeInteger(member(obj, "properties", where), `${where}.properties`),
    totalInputs: asNonNegativeInteger(member(obj, "totalInputs", where), `${where}.totalInputs`),
    cvesFixed: asArray(member(obj, "cvesFixed", where), `${where}.cvesFixed`).map((v, i) =>
      parseCveFixed(v, `${where}.cvesFixed[${i}]`),
    ),
    behaviorChanges: asArray(member(obj, "behaviorChanges", where), `${where}.behaviorChanges`).map(
      (v, i) => parseBehaviorChange(v, `${where}.behaviorChanges[${i}]`),
    ),
    crew: parseCrew(member(obj, "crew", where), `${where}.crew`),
    testedAt: asNonEmptyString(member(obj, "testedAt", where), `${where}.testedAt`),
    gitCommit: asNonEmptyString(member(obj, "gitCommit", where), `${where}.gitCommit`),
  };
}

/**
 * Parses Revived_Registry text into a typed result. Fails, naming the first
 * offending value, when the text is not JSON, a field is missing or of the
 * wrong type, or the entries are not in strictly increasing package-name
 * code-point order (which also rules out duplicate packages). Fields not in
 * the schema are ignored. Never throws.
 */
export function parseRegistryResult(text: string): RegistryParseResult {
  try {
    if (typeof text !== "string") throw new RegistryShapeError("$", "registry text must be a string");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new RegistryShapeError("$", "registry is not valid JSON");
    }
    const root = asObject(raw, "$");
    const entries = asArray(member(root, "entries", "$"), "$.entries").map((v, i) =>
      parseEntry(v, `$.entries[${i}]`),
    );
    for (let i = 1; i < entries.length; i++) {
      const prev = entries[i - 1];
      const curr = entries[i];
      if (prev !== undefined && curr !== undefined && compareCodePoints(prev.package, curr.package) >= 0) {
        throw new RegistryShapeError(
          `$.entries[${i}].package`,
          "entries must be in strictly increasing package-name code-point order",
        );
      }
    }
    return { ok: true, registry: { entries } };
  } catch (error) {
    if (error instanceof RegistryShapeError) {
      return { ok: false, error: { path: error.path, message: `${error.path} ${error.message}` } };
    }
    return { ok: false, error: { path: "$", message: "registry could not be parsed" } };
  }
}

/**
 * Parses Revived_Registry text (design signature). Returns the parsed registry,
 * or an empty registry when the text is not a valid Revived_Registry, so the
 * app degrades to showing every grave at its verdict (Req 13.11). Callers that
 * need the reason use `parseRegistryResult`. Never throws.
 */
export function parseRegistry(text: string): RevivedRegistry {
  const result = parseRegistryResult(text);
  return result.ok ? result.registry : { entries: [] };
}

// ---------------------------------------------------------------------------
// Revival_Matcher and Grave_State_Resolver (Req 13)
// ---------------------------------------------------------------------------

/**
 * The Revival_Matcher. Returns the Revival_Entry whose package name equals
 * `name` and whose original version equals `resolvedVersion`, both compared
 * as exact, case-sensitive strings (Req 13.1, 13.3). Returns null when
 * `resolvedVersion` is null, when the version differs, or when no entry has
 * the name (Req 13.2). Returns the registry's own entry object, never a copy,
 * and never mutates the registry. Pure.
 */
export function matchRevival(
  registry: RevivedRegistry,
  name: string,
  resolvedVersion: string | null,
): RevivalEntry | null {
  if (resolvedVersion === null) return null;
  for (const entry of registry.entries) {
    if (entry.package === name && entry.originalVersion === resolvedVersion) return entry;
  }
  return null;
}

/**
 * The Grave_State_Resolver. Returns `revived` exactly when the verdict is
 * `dead` or `at-risk` and the matcher found an entry (Req 13.4, 13.8);
 * otherwise returns the verdict unchanged (Req 13.5, 13.6), so `unknown` and
 * `healthy` are never revived. Total over its inputs (Req 13.7).
 * It reads only the verdict, so a Death_Certificate's verdict, dead score, and
 * score reasons stay unchanged (Req 13.9). Pure (Req 13.10).
 */
export function resolveGraveState(verdict: Verdict, match: RevivalEntry | null): GraveState {
  if ((verdict === "dead" || verdict === "at-risk") && match !== null) return "revived";
  return verdict;
}
