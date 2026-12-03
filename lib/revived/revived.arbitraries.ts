// Shared fast-check arbitraries for the resurrection property tests
// (lib/revived/*.prop.test.ts). Test-support only; pure, no I/O.
//
// Every "valid" arbitrary here generates values that satisfy the rules of the
// requirements it names, so property tests can use them without filtering:
//   - Valid_Scope (glossary)
//   - names accepted by the Package_Name_Validator (lib/validation/package-name.ts)
//   - Valid_Crew_Log_Entry (Req 22.3)
//   - valid Equivalence_Certificate (Req 7.1, 7.9-7.11)
//   - Revived_Registry ordered by package name in code-point order (Req 12.7)

import fc from "fast-check";
import { CREW_ORDER } from "./types";
import type {
  BehaviorChange,
  CrewAgent,
  CrewContribution,
  CrewLogEntry,
  CveFixed,
  DeathCertificate,
  EquivalenceCertificate,
  FailureCode,
  FailureReason,
  RevivalEntry,
  RevivedRegistry,
  RunReport,
  Verdict,
} from "./types";
import type {
  DependencyKind,
  SourceName,
  SourceStatus,
  VulnerabilityRecord,
} from "../types";

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** `fc.record` that always builds objects with `Object.prototype`, like the
 *  values a JSON parser returns (fast-check may otherwise use a null prototype). */
function plainRecord<T>(model: { [K in keyof T]: fc.Arbitrary<T[K]> }): fc.Arbitrary<T> {
  return fc.record(model, { noNullPrototype: true });
}

function charsOf(set: string): fc.Arbitrary<string> {
  return fc.constantFrom(...set.split(""));
}

function joined(
  first: fc.Arbitrary<string>,
  rest: fc.Arbitrary<string>,
  maxRest: number,
): fc.Arbitrary<string> {
  return fc
    .tuple(first, fc.array(rest, { maxLength: maxRest }))
    .map(([head, tail]) => head + tail.join(""));
}

/** Code-point comparison of two strings (Req 12.7). */
export function compareCodePoints(a: string, b: string): number {
  const ca = Array.from(a, (ch) => ch.codePointAt(0) ?? 0);
  const cb = Array.from(b, (ch) => ch.codePointAt(0) ?? 0);
  const n = Math.min(ca.length, cb.length);
  for (let i = 0; i < n; i++) {
    const x = ca[i] ?? 0;
    const y = cb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return ca.length - cb.length;
}

/** Normalizes a value through JSON, so generated data round-trips exactly
 *  through a JSON printer and parser (drops -0 and other non-JSON detail). */
function jsonNormalized(value: unknown): unknown {
  const text = JSON.stringify(value);
  return text === undefined ? null : (JSON.parse(text) as unknown);
}

// ---------------------------------------------------------------------------
// Valid_Scope (glossary) and package names (Package_Name_Validator)
// ---------------------------------------------------------------------------

const SCOPE_FIRST = "abcdefghijklmnopqrstuvwxyz0123456789-";
const SCOPE_REST = `${SCOPE_FIRST}_.`;

/** A Valid_Scope: "@" then 1 to 100 chars of [a-z0-9-_.], the first neither "." nor "_".
 *  Biased toward short scopes, with the 1- and 100-character boundaries included. */
export const arbValidScope: fc.Arbitrary<string> = fc
  .oneof(
    { weight: 6, arbitrary: joined(charsOf(SCOPE_FIRST), charsOf(SCOPE_REST), 15) },
    { weight: 1, arbitrary: joined(charsOf(SCOPE_FIRST), charsOf(SCOPE_REST), 99) },
    {
      weight: 1,
      arbitrary: fc
        .tuple(charsOf(SCOPE_FIRST), fc.array(charsOf(SCOPE_REST), { minLength: 99, maxLength: 99 }))
        .map(([head, tail]) => head + tail.join("")),
    },
  )
  .map((body) => `@${body}`);

/** Characters that `encodeURIComponent` leaves unchanged (the validator's rule). */
const NAME_FIRST = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-!~*'()";
const NAME_REST = `${NAME_FIRST}_.`;

function nameSegment(maxLength: number): fc.Arbitrary<string> {
  return joined(charsOf(NAME_FIRST), charsOf(NAME_REST), maxLength - 1);
}

/** An unscoped package name accepted by the Package_Name_Validator. */
export const arbUnscopedPackageName: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: nameSegment(30) },
  { weight: 1, arbitrary: nameSegment(214) },
);

/** A scoped package name `@<scope>/<name>` accepted by the Package_Name_Validator. */
export const arbScopedPackageName: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.tuple(nameSegment(20), nameSegment(20)).map(([s, n]) => `@${s}/${n}`),
  },
  {
    // Up to the 214-character limit: 1 + 100 + 1 + 112.
    weight: 1,
    arbitrary: fc.tuple(nameSegment(100), nameSegment(112)).map(([s, n]) => `@${s}/${n}`),
  },
);

/** A package name accepted by the Package_Name_Validator, scoped or unscoped. */
export const arbPackageName: fc.Arbitrary<string> = fc.oneof(
  arbUnscopedPackageName,
  arbScopedPackageName,
);

// ---------------------------------------------------------------------------
// Dates, versions, and other primitives
// ---------------------------------------------------------------------------

/** A real calendar date `YYYY-MM-DD` (UTC), including leap days and month ends. */
export const arbCalendarDate: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc
      .date({
        min: new Date("1900-01-01T00:00:00Z"),
        max: new Date("2199-12-31T23:59:59Z"),
        noInvalidDate: true,
      })
      .map((d) => d.toISOString().slice(0, 10)),
  },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      "2000-02-29",
      "2024-02-29",
      "2026-12-01",
      "2023-12-31",
      "2025-01-01",
      "2026-04-30",
    ),
  },
);

/** Strings that are not real `YYYY-MM-DD` calendar dates. */
export const arbInvalidCalendarDate: fc.Arbitrary<string> = fc.constantFrom(
  "",
  "2023-02-29",
  "1900-02-29",
  "2026-13-01",
  "2026-00-10",
  "2026-04-31",
  "2026-1-01",
  "26-01-01",
  "2026/01/01",
  "2026-01-01T00:00:00Z",
  " 2026-01-01",
  "not-a-date",
);

/** An ISO 8601 UTC timestamp as produced by `Date.prototype.toISOString`. */
export const arbIsoTimestamp: fc.Arbitrary<string> = fc
  .date({
    min: new Date("2000-01-01T00:00:00Z"),
    max: new Date("2100-12-31T23:59:59Z"),
    noInvalidDate: true,
  })
  .map((d) => d.toISOString());

/** A 40-character lowercase hexadecimal git commit hash. */
export const arbGitCommit: fc.Arbitrary<string> = fc
  .array(charsOf("0123456789abcdef"), { minLength: 40, maxLength: 40 })
  .map((chars) => chars.join(""));

/** A small pool of versions, so generated names and versions collide often. */
const COMMON_VERSIONS = ["0.2.1", "1.0.0", "2.0.1", "2.1.3", "1.0.0-beta.1"] as const;

/** A semver version string, drawn often from a small shared pool. */
export const arbSemver: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constantFrom(...COMMON_VERSIONS) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        fc.nat({ max: 30 }),
        fc.nat({ max: 30 }),
        fc.nat({ max: 30 }),
        fc.option(fc.constantFrom("alpha", "beta.2", "rc.1"), { nil: undefined }),
      )
      .map(([maj, min, pat, pre]) => `${maj}.${min}.${pat}${pre === undefined ? "" : `-${pre}`}`),
  },
);

// ---------------------------------------------------------------------------
// Crew log entries (Req 22.3, 23.10)
// ---------------------------------------------------------------------------

/** One of the four Crew agent names. */
export const arbCrewAgent: fc.Arbitrary<CrewAgent> = fc.constantFrom(...CREW_ORDER);

function isSingleLineTrimmed(s: string): boolean {
  return s.length > 0 && s === s.trim() && !s.includes("\n") && !s.includes("\r");
}

/** A non-empty single-line string without leading or trailing whitespace,
 *  mixing realistic text with arbitrary Unicode. */
function arbSingleLine(maxLength: number): fc.Arbitrary<string> {
  return fc
    .oneof(
      fc.string({ minLength: 1, maxLength }),
      fc.string({ unit: "grapheme", minLength: 1, maxLength }),
      fc.string({ unit: "binary", minLength: 1, maxLength }),
    )
    .map((s) => s.trim())
    .filter((s) => isSingleLineTrimmed(s) && s.length <= maxLength);
}

const REALISTIC_PATHS = [
  "revived/ip/CREW-LOG.md",
  "revived/ip/src/index.ts",
  "revived/ip/package.json",
  "revived/ip/test/differential.prop.test.ts",
  "revived/querystring/RESURRECTION.md",
  "revived/querystring/behavior-changes.json",
  ".kiro/specs/revive-ip/requirements.md",
  "node_modules/original-ip/lib/ip.js",
] as const;

/** A repository-relative path as allowed in a Crew_Log_Entry. */
export const arbCrewLogPath: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...REALISTIC_PATHS),
  arbSingleLine(60),
);

/** A Crew_Log_Entry summary: single-line, trimmed, 1 to 200 characters
 *  (200 holds both as UTF-16 code units and as code points). */
export const arbCrewLogSummary: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: arbSingleLine(80) },
  { weight: 1, arbitrary: arbSingleLine(200) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      "build: tsup-dts (ts 6.0.2)",
      "placeholder package.json written, build: tsc-dts fallback (ts 6.0.2)",
      "x".repeat(200),
    ),
  },
);

/** A Valid_Crew_Log_Entry (Req 22.3). */
export const arbValidCrewLogEntry: fc.Arbitrary<CrewLogEntry> = plainRecord({
  agent: arbCrewAgent,
  date: arbCalendarDate,
  inputs: fc.array(arbCrewLogPath, { minLength: 1, maxLength: 4 }),
  outputs: fc.array(arbCrewLogPath, { minLength: 1, maxLength: 4 }),
  summary: arbCrewLogSummary,
});

/** A Valid_Crew_Log_Entry for a fixed agent. */
export function arbValidCrewLogEntryFor(agent: CrewAgent): fc.Arbitrary<CrewLogEntry> {
  return arbValidCrewLogEntry.map((e) => ({ ...e, agent }));
}

/** A list of Valid_Crew_Log_Entries with arbitrary agents in arbitrary order. */
export const arbValidCrewLogEntries: fc.Arbitrary<CrewLogEntry[]> = fc.array(
  arbValidCrewLogEntry,
  { maxLength: 12 },
);

/** A Crew_Log_Entry whose agent is a Crew agent but whose other fields may be
 *  arbitrary (invalid dates, empty lists, multi-line text), for totality tests
 *  of the Crew_Log_Check (Req 23.10). */
export const arbLooseCrewLogEntry: fc.Arbitrary<CrewLogEntry> = plainRecord({
  agent: arbCrewAgent,
  date: fc.oneof(arbCalendarDate, arbInvalidCalendarDate, fc.string({ maxLength: 12 })),
  inputs: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
  outputs: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
  summary: fc.string({ maxLength: 40 }),
});

/** Arbitrary Crew_Log_Entry lists, including the empty list, with arbitrary
 *  agents, dates, and orders (Req 23.10). */
export const arbCrewLogEntries: fc.Arbitrary<CrewLogEntry[]> = fc.array(
  fc.oneof(arbValidCrewLogEntry, arbLooseCrewLogEntry),
  { maxLength: 12 },
);

/**
 * Valid_Crew_Log_Entry lists that contain all four Crew agents with first-entry
 * positions strictly increasing in Crew_Order, plus any number of later entries
 * from any agent after each agent's first entry (Req 23.12).
 */
export const arbCrewLogEntriesInOrder: fc.Arbitrary<CrewLogEntry[]> = fc
  .tuple(
    fc.tuple(...CREW_ORDER.map((agent) => arbValidCrewLogEntryFor(agent))),
    fc.tuple(
      ...CREW_ORDER.map((_, i) =>
        // Between the first entry of agent i and the first entry of agent i+1,
        // only agents 0..i (which already have an entry) may appear; after the
        // Witness's first entry, any agent may appear.
        fc.array(
          fc
            .tuple(arbValidCrewLogEntry, fc.constantFrom(...CREW_ORDER.slice(0, i + 1)))
            .map(([e, agent]) => ({ ...e, agent })),
          { maxLength: 3 },
        ),
      ),
    ),
  )
  .map(([firsts, extras]) => firsts.flatMap((first, i) => [first, ...(extras[i] ?? [])]));

// ---------------------------------------------------------------------------
// Run_Reports (Req 9)
// ---------------------------------------------------------------------------

const arbPropertyName: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("isLoopback matches original", "parse matches original", "stringify matches original"),
  fc.string({ minLength: 1, maxLength: 40 }),
);

/** A Run_Report with non-negative integer run counts. */
export const arbRunReport: fc.Arbitrary<RunReport> = plainRecord({
  properties: fc.array(
    plainRecord({
      name: arbPropertyName,
      runs: fc.oneof(fc.constantFrom(0, 1, 1000), fc.nat({ max: 5000 })),
      passed: fc.boolean(),
    }),
    { maxLength: 8 },
  ),
  completed: fc.boolean(),
});

/** A Run_Report in which at least one property has a negative or non-integer
 *  run count (Req 9.5). */
export const arbRunReportWithBadRuns: fc.Arbitrary<RunReport> = fc
  .tuple(
    arbRunReport,
    plainRecord({
      name: arbPropertyName,
      runs: fc.oneof(
        fc.integer({ min: -5000, max: -1 }),
        fc.double({ noDefaultInfinity: false }).filter((n) => !Number.isInteger(n) || n < 0),
      ),
      passed: fc.boolean(),
    }),
    fc.nat(),
  )
  .map(([report, bad, at]) => {
    const properties = [...report.properties];
    properties.splice(at % (properties.length + 1), 0, bad);
    return { ...report, properties };
  });

// ---------------------------------------------------------------------------
// Certificate contents (Req 7)
// ---------------------------------------------------------------------------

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

/** A Failure_Reason with a known code and a non-empty plain-text detail. */
export const arbFailureReason: fc.Arbitrary<FailureReason> = plainRecord({
  code: fc.constantFrom(...FAILURE_CODES),
  detail: fc.string({ minLength: 1, maxLength: 60 }),
});

/** An advisory id such as `CVE-2024-29415` or a GHSA id. */
export const arbCveId: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(fc.integer({ min: 1999, max: 2030 }), fc.integer({ min: 1000, max: 9_999_999 }))
    .map(([year, n]) => `CVE-${year}-${n}`),
  fc.constantFrom("CVE-2024-29415", "GHSA-2p57-rm9w-gvfp"),
);

export const arbCveFixed: fc.Arbitrary<CveFixed> = plainRecord({
  id: arbCveId,
  summary: fc.string({ maxLength: 60 }),
});

/** A JSON value that round-trips exactly through JSON.stringify and JSON.parse. */
const arbJson: fc.Arbitrary<unknown> = fc.jsonValue({ maxDepth: 2 }).map(jsonNormalized);

export const arbBehaviorChange: fc.Arbitrary<BehaviorChange> = plainRecord({
  cve: arbCveId,
  function: fc.constantFrom("isLoopback", "isPrivate", "isPublic", "parse", "stringify"),
  exampleInputs: fc.array(arbJson, { minLength: 1, maxLength: 3 }),
  originalOutput: arbJson,
  revivedOutput: arbJson,
});

/** Crew_Contributions: a subsequence of Crew_Order, at most one per agent,
 *  each with a real calendar date (Req 7.1, 7.11). */
export const arbCrewContributions: fc.Arbitrary<CrewContribution[]> = fc
  .tuple(
    fc.array(fc.boolean(), { minLength: CREW_ORDER.length, maxLength: CREW_ORDER.length }),
    fc.array(arbCalendarDate, { minLength: CREW_ORDER.length, maxLength: CREW_ORDER.length }),
  )
  .map(([present, dates]) =>
    CREW_ORDER.flatMap((agent, i) =>
      present[i] === true ? [{ agent, firstEntryDate: dates[i] ?? "2026-12-01" }] : [],
    ),
  );

/** A valid Equivalence_Certificate: `schemaVersion` 1, `passed` true exactly
 *  when `failureReasons` is empty, `crew` in Crew_Order, all fields in range. */
export const arbEquivalenceCertificate: fc.Arbitrary<EquivalenceCertificate> = fc
  .record({
    package: arbPackageName,
    originalVersion: arbSemver,
    revivedVersion: arbSemver,
    properties: fc.nat({ max: 50 }),
    totalInputs: fc.oneof(fc.constant(0), fc.nat({ max: 100_000 })),
    passed: fc.boolean(),
    cvesFixed: fc.array(arbCveFixed, { maxLength: 3 }),
    behaviorChanges: fc.array(arbBehaviorChange, { maxLength: 3 }),
    testedAt: arbIsoTimestamp,
    gitCommit: arbGitCommit,
    workingTreeClean: fc.boolean(),
    crew: arbCrewContributions,
    failureReasons: fc.array(arbFailureReason, { minLength: 1, maxLength: 4 }),
  })
  .map(
    (r): EquivalenceCertificate => ({
      schemaVersion: 1,
      package: r.package,
      originalVersion: r.originalVersion,
      revivedVersion: r.revivedVersion,
      properties: r.properties,
      totalInputs: r.totalInputs,
      passed: r.passed,
      cvesFixed: r.cvesFixed,
      behaviorChanges: r.behaviorChanges,
      testedAt: r.testedAt,
      gitCommit: r.gitCommit,
      workingTreeClean: r.workingTreeClean,
      crew: r.crew,
      failureReasons: r.passed ? [] : r.failureReasons,
    }),
  );

/** A valid Equivalence_Certificate with `passed` true. */
export const arbPassedCertificate: fc.Arbitrary<EquivalenceCertificate> =
  arbEquivalenceCertificate.map((c) => ({ ...c, passed: true, failureReasons: [] }));

// ---------------------------------------------------------------------------
// Revival_Entries and Revived_Registries (Req 12, 13)
// ---------------------------------------------------------------------------

/** The Published_Name shape for a name and scope (test data only; the app
 *  derives Published_Names with `toPublishedName`). */
function publishedNameFor(name: string, scope: string): string {
  const local = name.startsWith("@") ? name.slice(1).replace("/", "__") : name;
  return `${scope}/${local}`;
}

/** A Revival_Entry whose `publishedName` has the Published_Name shape for some Valid_Scope. */
export const arbRevivalEntry: fc.Arbitrary<RevivalEntry> = fc
  .tuple(arbPassedCertificate, arbValidScope)
  .map(
    ([c, scope]): RevivalEntry => ({
      package: c.package,
      originalVersion: c.originalVersion,
      revivedVersion: c.revivedVersion,
      publishedName: publishedNameFor(c.package, scope),
      properties: c.properties,
      totalInputs: c.totalInputs,
      cvesFixed: c.cvesFixed,
      behaviorChanges: c.behaviorChanges,
      crew: c.crew,
      testedAt: c.testedAt,
      gitCommit: c.gitCommit,
    }),
  );

/** A Revived_Registry: unique package names, ordered in code-point order. */
export const arbRevivedRegistry: fc.Arbitrary<RevivedRegistry> = fc
  .uniqueArray(arbRevivalEntry, { selector: (e) => e.package, maxLength: 6 })
  .map((entries) => ({
    entries: [...entries].sort((a, b) => compareCodePoints(a.package, b.package)),
  }));

// ---------------------------------------------------------------------------
// Verdicts and Death_Certificates (graveyard-scan types)
// ---------------------------------------------------------------------------

export const arbVerdict: fc.Arbitrary<Verdict> = fc.constantFrom<Verdict>(
  "dead",
  "at-risk",
  "unknown",
  "healthy",
);

const arbSourceStatus: fc.Arbitrary<SourceStatus> = fc.constantFrom<SourceStatus>(
  "ok",
  "not_found",
  "not_applicable",
  "rate_limited",
  "timeout",
  "error",
);

const arbSources: fc.Arbitrary<Record<SourceName, SourceStatus>> = plainRecord({
  npm: arbSourceStatus,
  downloads: arbSourceStatus,
  osv: arbSourceStatus,
  github: arbSourceStatus,
});

const arbVulnerability: fc.Arbitrary<VulnerabilityRecord> = plainRecord({
  id: arbCveId,
  severity: fc.constantFrom("critical", "high", "moderate", "low", "unknown" as const),
  summary: fc.string({ maxLength: 40 }),
  fixedVersion: fc.option(arbSemver, { nil: null }),
});

const arbKinds: fc.Arbitrary<DependencyKind[]> = fc.constantFrom<DependencyKind[]>(
  ["runtime"],
  ["dev"],
  ["runtime", "dev"],
);

const arbOptionalTimestamp: fc.Arbitrary<string | null> = fc.option(arbIsoTimestamp, { nil: null });

/** A Death_Certificate with arbitrary content. Names come from `arbPackageName`
 *  and resolved versions often from the shared version pool, so they collide
 *  with generated Revival_Entries. Names are not guaranteed unique. */
export const arbDeathCertificate: fc.Arbitrary<DeathCertificate> = plainRecord({
  name: arbPackageName,
  kinds: arbKinds,
  specifiers: fc.constant({}),
  resolvedVersion: fc.option(arbSemver, { nil: null }),
  latestVersion: fc.option(arbSemver, { nil: null }),
  lastPublish: arbOptionalTimestamp,
  lastPushDate: arbOptionalTimestamp,
  vulnerabilities: fc.array(arbVulnerability, { maxLength: 4 }),
  packageDeprecated: fc.option(fc.boolean(), { nil: null }),
  packageDeprecationMessage: fc.option(fc.string({ maxLength: 30 }), { nil: null }),
  versionDeprecated: fc.option(fc.boolean(), { nil: null }),
  versionDeprecationMessage: fc.option(fc.string({ maxLength: 30 }), { nil: null }),
  archived: fc.option(fc.boolean(), { nil: null }),
  weeklyDownloads: fc.option(fc.nat({ max: 10_000_000 }), { nil: null }),
  maintainerCount: fc.option(fc.nat({ max: 20 }), { nil: null }),
  deadScore: fc.integer({ min: 0, max: 100 }),
  scoreReasons: fc.array(fc.string({ maxLength: 30 }), { maxLength: 3 }),
  unknownSignals: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
  verdict: arbVerdict,
  verdictReason: fc.string({ minLength: 1, maxLength: 30 }),
  sources: arbSources,
});
