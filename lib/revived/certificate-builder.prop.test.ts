import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { buildCertificate, parseCertificate, printCertificate } from "@/lib/revived/certificate";
import type { BuildInputs, BuildMeta, RecordCheckFinding } from "@/lib/revived/certificate";
import { checkCrewLog, isCalendarDate } from "@/lib/revived/crew-log";
import {
  arbBehaviorChange,
  arbCrewAgent,
  arbCrewLogEntries,
  arbCrewLogEntriesInOrder,
  arbCveFixed,
  arbGitCommit,
  arbIsoTimestamp,
  arbPackageName,
  arbRunReport,
  arbRunReportWithBadRuns,
  arbSemver,
  arbValidCrewLogEntry,
} from "@/lib/revived/revived.arbitraries";
import { CREW_ORDER } from "@/lib/revived/types";
import type {
  CrewContribution,
  CrewLogCheck,
  CrewLogEntry,
  CrewLogProblem,
  RunReport,
} from "@/lib/revived/types";

const NUM_RUNS = 100;

// ---------------------------------------------------------------------------
// Shared generators for the Certificate_Builder properties (19 to 24)
// ---------------------------------------------------------------------------

/** One Crew_Log_Problem naming arbitrary Crew agents. */
const arbCrewLogProblem: fc.Arbitrary<CrewLogProblem> = fc.oneof(
  arbCrewAgent.map((agent): CrewLogProblem => ({ kind: "missing-agent", agent })),
  fc
    .tuple(arbCrewAgent, arbCrewAgent)
    .map(([earlier, later]): CrewLogProblem => ({ kind: "out-of-order", earlier, later })),
);

/** An arbitrary Crew_Log_Check result, not necessarily consistent with any entries. */
const arbCrewLogCheck: fc.Arbitrary<CrewLogCheck> = fc.oneof(
  fc.constant<CrewLogCheck>({ ok: true }),
  fc
    .array(arbCrewLogProblem, { minLength: 1, maxLength: 4 })
    .map((problems): CrewLogCheck => ({ ok: false, problems })),
);

/** Crew_Log_Entries: often a complete log in Crew_Order, otherwise arbitrary lists. */
const arbBuilderCrewEntries: fc.Arbitrary<CrewLogEntry[]> = fc.oneof(
  arbCrewLogEntriesInOrder,
  arbCrewLogEntries,
);

/** Crew entries with either their real Crew_Log_Check result or an arbitrary one. */
const arbCrewEntriesAndCheck: fc.Arbitrary<{ crewEntries: CrewLogEntry[]; crewCheck: CrewLogCheck }> =
  fc.oneof(
    {
      weight: 3,
      arbitrary: arbBuilderCrewEntries.map((crewEntries) => ({
        crewEntries,
        crewCheck: checkCrewLog(crewEntries),
      })),
    },
    {
      weight: 1,
      arbitrary: fc
        .tuple(arbBuilderCrewEntries, arbCrewLogCheck)
        .map(([crewEntries, crewCheck]) => ({ crewEntries, crewCheck })),
    },
  );

const arbRecordCheckFinding: fc.Arbitrary<RecordCheckFinding> = fc.record<RecordCheckFinding>({
  item: fc.oneof(
    fc.constantFrom('CVE id "CVE-2024-29415"', 'behaviorChanges[0] (isLoopback for CVE-2024-29415): example inputs ["127.1"]'),
    fc.string({ minLength: 1, maxLength: 40 }),
  ),
});

/** Record findings: usually none, so passing certificates are common. */
const arbRecordFindings: fc.Arbitrary<RecordCheckFinding[]> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<RecordCheckFinding[]>([]) },
  { weight: 1, arbitrary: fc.array(arbRecordCheckFinding, { minLength: 1, maxLength: 3 }) },
);

/** Run metadata with a valid package name, semver versions, ISO timestamp, and 40-hex commit. */
const arbBuildMeta: fc.Arbitrary<BuildMeta> = fc.record<BuildMeta>({
  package: arbPackageName,
  originalVersion: arbSemver,
  revivedVersion: arbSemver,
  testedAt: arbIsoTimestamp,
  gitCommit: arbGitCommit,
  workingTreeClean: fc.boolean(),
});

/** Certificate_Builder inputs with non-negative integer run counts. */
const arbBuildInputs: fc.Arbitrary<BuildInputs> = fc
  .tuple(
    arbRunReport,
    arbCrewEntriesAndCheck,
    fc.oneof(
      { weight: 4, arbitrary: fc.constant(true) },
      { weight: 1, arbitrary: fc.constant(false) },
    ),
    arbRecordFindings,
    fc.array(arbCveFixed, { maxLength: 3 }),
    fc.array(arbBehaviorChange, { maxLength: 3 }),
    arbBuildMeta,
  )
  .map(
    ([runReport, crew, crewLogReadable, recordFindings, cvesFixed, behaviorChanges, meta]): BuildInputs => ({
      runReport,
      crewEntries: crew.crewEntries,
      crewCheck: crew.crewCheck,
      crewLogReadable,
      recordFindings,
      cvesFixed,
      behaviorChanges,
      meta,
    }),
  );

/** Pick `true` with the given weight against `false` with weight 1. */
const arbMostlyTrue = (weight: number): fc.Arbitrary<boolean> =>
  fc.oneof({ weight, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) });

/**
 * A Run_Report biased toward a passing run: usually completed, usually at least one
 * property, and each property usually passed. Zero run counts stay possible, so the
 * `no-inputs` cause is still reached.
 */
const arbNearPassingRunReport: fc.Arbitrary<RunReport> = fc.record<RunReport>({
  properties: fc.oneof(
    {
      weight: 6,
      arbitrary: fc.array(
        fc.record({
          name: fc.constantFrom(
            "isLoopback matches original",
            "parse matches original",
            "stringify matches original",
          ),
          runs: fc.oneof(fc.constantFrom(0, 1, 1000), fc.nat({ max: 5000 })),
          passed: fc.oneof(
            { weight: 19, arbitrary: fc.constant(true) },
            { weight: 1, arbitrary: fc.constant(false) },
          ),
        }),
        { minLength: 1, maxLength: 6 },
      ),
    },
    { weight: 1, arbitrary: fc.constant<RunReport["properties"]>([]) },
  ),
  completed: arbMostlyTrue(9),
});

/** Crew entries biased toward a complete log in Crew_Order with its real check result. */
const arbNearPassingCrew: fc.Arbitrary<{ crewEntries: CrewLogEntry[]; crewCheck: CrewLogCheck }> =
  fc.oneof(
    {
      weight: 9,
      arbitrary: arbCrewLogEntriesInOrder.map((crewEntries) => ({
        crewEntries,
        crewCheck: checkCrewLog(crewEntries),
      })),
    },
    { weight: 1, arbitrary: arbCrewEntriesAndCheck },
  );

/** Certificate_Builder inputs close to a passing certificate, with one or more causes sometimes present. */
const arbNearPassingBuildInputs: fc.Arbitrary<BuildInputs> = fc
  .tuple(
    arbNearPassingRunReport,
    arbNearPassingCrew,
    arbMostlyTrue(9),
    fc.oneof(
      { weight: 4, arbitrary: fc.constant<RecordCheckFinding[]>([]) },
      { weight: 1, arbitrary: fc.array(arbRecordCheckFinding, { minLength: 1, maxLength: 3 }) },
    ),
    fc.array(arbCveFixed, { maxLength: 3 }),
    fc.array(arbBehaviorChange, { maxLength: 3 }),
    arbBuildMeta,
  )
  .map(
    ([runReport, crew, crewLogReadable, recordFindings, cvesFixed, behaviorChanges, meta]): BuildInputs => ({
      runReport,
      crewEntries: crew.crewEntries,
      crewCheck: crew.crewCheck,
      crewLogReadable,
      recordFindings,
      cvesFixed,
      behaviorChanges,
      meta,
    }),
  );

/** Inputs for Property 20: mostly near-passing, plus the fully arbitrary inputs of Property 19. */
const arbPassedInputs: fc.Arbitrary<BuildInputs> = fc.oneof(
  { weight: 3, arbitrary: arbNearPassingBuildInputs },
  { weight: 1, arbitrary: arbBuildInputs },
);

/** The explicit pass condition of Requirement 9.3, computed independently of the builder. */
function expectedPassed(input: BuildInputs): boolean {
  const { runReport } = input;
  const totalInputs = runReport.properties.reduce((sum, p) => sum + p.runs, 0);
  return (
    runReport.completed &&
    runReport.properties.length >= 1 &&
    runReport.properties.every((p) => p.passed) &&
    totalInputs >= 1 &&
    input.recordFindings.length === 0 &&
    input.crewLogReadable &&
    input.crewCheck.ok
  );
}

/** One failing cause that Property 22 adds to a Certificate_Builder input. */
type FailingCause =
  | { kind: "failing-property"; name: string; runs: number }
  | { kind: "run-incomplete" }
  | { kind: "record-finding"; finding: RecordCheckFinding }
  | { kind: "crew-log-unreadable" }
  | { kind: "crew-problem"; problem: CrewLogProblem }
  | { kind: "zero-runs" };

const arbFailingCause: fc.Arbitrary<FailingCause> = fc.oneof(
  fc.record({
    kind: fc.constant("failing-property" as const),
    name: fc.oneof(
      fc.constantFrom("isLoopback matches original", "parse matches original"),
      fc.string({ minLength: 1, maxLength: 30 }),
    ),
    runs: fc.oneof(fc.constantFrom(0, 1, 1000), fc.nat({ max: 5000 })),
  }),
  fc.constant<FailingCause>({ kind: "run-incomplete" }),
  arbRecordCheckFinding.map((finding): FailingCause => ({ kind: "record-finding", finding })),
  fc.constant<FailingCause>({ kind: "crew-log-unreadable" }),
  arbCrewLogProblem.map((problem): FailingCause => ({ kind: "crew-problem", problem })),
  fc.constant<FailingCause>({ kind: "zero-runs" }),
);

/** Return a copy of `input` with one more failing cause; the input is not mutated. */
function addFailingCause(input: BuildInputs, cause: FailingCause): BuildInputs {
  switch (cause.kind) {
    case "failing-property":
      return {
        ...input,
        runReport: {
          ...input.runReport,
          properties: [
            ...input.runReport.properties,
            { name: cause.name, runs: cause.runs, passed: false },
          ],
        },
      };
    case "run-incomplete":
      return { ...input, runReport: { ...input.runReport, completed: false } };
    case "record-finding":
      return { ...input, recordFindings: [...input.recordFindings, cause.finding] };
    case "crew-log-unreadable":
      return { ...input, crewLogReadable: false };
    case "crew-problem":
      return {
        ...input,
        crewCheck: input.crewCheck.ok
          ? { ok: false, problems: [cause.problem] }
          : { ok: false, problems: [...input.crewCheck.problems, cause.problem] },
      };
    case "zero-runs":
      return {
        ...input,
        runReport: {
          ...input.runReport,
          properties: input.runReport.properties.map((p) => ({ ...p, runs: 0 })),
        },
      };
  }
}

/**
 * Failure codes that a cause can legitimately clear. Appending a property removes
 * `no-properties`, and appending one with runs removes `no-inputs`. Every other cause
 * keeps all earlier failure codes.
 */
function clearableCodes(cause: FailingCause): ReadonlySet<string> {
  if (cause.kind !== "failing-property") return new Set();
  return cause.runs > 0 ? new Set(["no-properties", "no-inputs"]) : new Set(["no-properties"]);
}

// ---------------------------------------------------------------------------
// Generators for Property 23 (totality)
// ---------------------------------------------------------------------------

type RunEntry = RunReport["properties"][number];

/** Insert `extra` properties into `report` at generated positions. */
function arbWithInserted(
  report: fc.Arbitrary<RunReport>,
  extra: fc.Arbitrary<RunEntry[]>,
): fc.Arbitrary<RunReport> {
  return fc
    .tuple(report, extra, fc.array(fc.nat(), { minLength: 3, maxLength: 3 }))
    .map(([base, added, positions]) => {
      const properties = [...base.properties];
      added.forEach((entry, i) => {
        properties.splice((positions[i] ?? 0) % (properties.length + 1), 0, entry);
      });
      return { ...base, properties };
    });
}

const arbTotalityPropertyName: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("isLoopback matches original", "", "__proto__", "a\nb", "\ud800"),
  fc.string({ maxLength: 30 }),
);

/** Run counts that are not non-negative safe integers (Req 9.5). */
const arbBadRunCount: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(
    -1,
    -0.5,
    0.5,
    1.5,
    999.999,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    Number.MAX_VALUE,
    Number.MIN_SAFE_INTEGER,
    Number.EPSILON,
  ),
  fc.integer({ min: -5000, max: -1 }),
  fc.double({ noDefaultInfinity: false }).filter((n) => !Number.isSafeInteger(n) || n < 0),
);

/** A Run_Report with one bad run count among otherwise valid properties. */
const arbRunReportWithBadCount: fc.Arbitrary<RunReport> = arbWithInserted(
  arbRunReport,
  fc
    .record({ name: arbTotalityPropertyName, runs: arbBadRunCount, passed: fc.boolean() })
    .map((entry) => [entry]),
);

/** A Run_Report whose run counts are each safe integers but whose sum exceeds MAX_SAFE_INTEGER. */
const arbRunReportWithOverflow: fc.Arbitrary<RunReport> = arbWithInserted(
  arbRunReport,
  fc.array(
    fc.record({
      name: arbTotalityPropertyName,
      runs: fc.integer({ min: 2 ** 52, max: Number.MAX_SAFE_INTEGER }),
      passed: fc.boolean(),
    }),
    { minLength: 2, maxLength: 3 },
  ),
);

/** Run_Reports with valid, empty, bad, and overflowing run counts. */
const arbTotalityRunReport: fc.Arbitrary<RunReport> = fc.oneof(
  { weight: 3, arbitrary: arbRunReport },
  {
    weight: 1,
    arbitrary: fc.boolean().map((completed): RunReport => ({ properties: [], completed })),
  },
  { weight: 1, arbitrary: arbRunReportWithBadRuns },
  { weight: 2, arbitrary: arbRunReportWithBadCount },
  { weight: 1, arbitrary: arbRunReportWithOverflow },
);

/** Strings unlike any real package name, version, timestamp, or commit. */
const arbUnusualString: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "",
    " ",
    "\n",
    "\r\n",
    "\u0000",
    "__proto__",
    "constructor",
    "\ud800",
    "😀",
    "../../etc/passwd",
    '"},{"passed":true',
    "x".repeat(2000),
  ),
  fc.string({ unit: "binary", maxLength: 40 }),
  fc.string({ unit: "grapheme", maxLength: 40 }),
);

/** Build metadata, tagged with whether every field passes the Certificate_Parser rules. */
const arbTotalityMeta: fc.Arbitrary<{ meta: BuildMeta; metaValid: boolean }> = fc.oneof(
  { weight: 2, arbitrary: arbBuildMeta.map((meta) => ({ meta, metaValid: true })) },
  {
    weight: 1,
    arbitrary: fc
      .record<BuildMeta>({
        package: fc.oneof(arbPackageName, arbUnusualString),
        originalVersion: fc.oneof(arbSemver, arbUnusualString),
        revivedVersion: fc.oneof(arbSemver, arbUnusualString),
        testedAt: fc.oneof(arbIsoTimestamp, arbUnusualString),
        gitCommit: fc.oneof(arbGitCommit, arbUnusualString),
        workingTreeClean: fc.boolean(),
      })
      .map((meta) => ({ meta, metaValid: false })),
  },
);

/** Crew entries and checks, including empty lists and checks inconsistent with the entries. */
const arbTotalityCrew: fc.Arbitrary<{ crewEntries: CrewLogEntry[]; crewCheck: CrewLogCheck }> =
  fc.oneof(
    { weight: 4, arbitrary: arbCrewEntriesAndCheck },
    {
      weight: 1,
      arbitrary: fc.constant<{ crewEntries: CrewLogEntry[]; crewCheck: CrewLogCheck }>({
        crewEntries: [],
        crewCheck: checkCrewLog([]),
      }),
    },
    {
      weight: 1,
      arbitrary: fc.constant<{ crewEntries: CrewLogEntry[]; crewCheck: CrewLogCheck }>({
        crewEntries: [],
        crewCheck: { ok: true },
      }),
    },
    {
      weight: 1,
      arbitrary: arbCrewLogEntriesInOrder.chain((crewEntries) =>
        arbCrewLogCheck
          .filter((check) => !check.ok)
          .map((crewCheck) => ({ crewEntries, crewCheck })),
      ),
    },
  );

/** Well-typed Certificate_Builder inputs, tagged with whether the metadata is valid. */
const arbTotalityInputs: fc.Arbitrary<{ input: BuildInputs; metaValid: boolean }> = fc
  .tuple(
    arbTotalityRunReport,
    arbTotalityCrew,
    fc.boolean(),
    arbRecordFindings,
    fc.array(arbCveFixed, { maxLength: 3 }),
    fc.array(arbBehaviorChange, { maxLength: 3 }),
    arbTotalityMeta,
  )
  .map(([runReport, crew, crewLogReadable, recordFindings, cvesFixed, behaviorChanges, m]) => ({
    input: {
      runReport,
      crewEntries: crew.crewEntries,
      crewCheck: crew.crewCheck,
      crewLogReadable,
      recordFindings,
      cvesFixed,
      behaviorChanges,
      meta: m.meta,
    },
    metaValid: m.metaValid,
  }));

/**
 * Index of the property that makes the Run_Report structurally impossible (Req 9.5):
 * the first one with a run count that is not a non-negative safe integer, or the one
 * that pushes the running total past MAX_SAFE_INTEGER. Null when every count is usable.
 */
function offendingPropertyIndex(report: RunReport): number | null {
  let total = 0;
  for (let i = 0; i < report.properties.length; i++) {
    const runs = report.properties[i]?.runs ?? 0;
    if (!Number.isSafeInteger(runs) || runs < 0) return i;
    total += runs;
    if (!Number.isSafeInteger(total)) return i;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Generators for Property 24 (crew)
// ---------------------------------------------------------------------------

/**
 * Crew_Log_Entry lists for Property 24: complete logs in Crew_Order, the same logs
 * shuffled (so first entries are out of order), lists of valid entries in which agents
 * repeat in any order, and arbitrary lists (including empty and loose entries).
 */
const arbCrewFieldEntries: fc.Arbitrary<CrewLogEntry[]> = fc.oneof(
  arbCrewLogEntriesInOrder,
  arbCrewLogEntriesInOrder.chain((entries) =>
    fc.shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length }),
  ),
  fc.array(arbValidCrewLogEntry, { minLength: 4, maxLength: 16 }),
  arbCrewLogEntries,
);

/** Certificate_Builder inputs with valid run counts and the Property 24 crew entries. */
const arbCrewFieldInputs: fc.Arbitrary<BuildInputs> = fc
  .tuple(arbBuildInputs, arbCrewFieldEntries, fc.boolean())
  .map(([input, crewEntries, realCheck]): BuildInputs => ({
    ...input,
    crewEntries,
    crewCheck: realCheck ? checkCrewLog(crewEntries) : input.crewCheck,
  }));

/**
 * The `crew` field expected by Requirement 9.12, computed independently of the builder:
 * for each agent in Crew_Order with at least one entry, that agent with the date of its
 * first entry in list order. Empty when the Crew_Log was not readable (Req 23.7).
 */
function expectedCrew(input: BuildInputs): CrewContribution[] {
  if (!input.crewLogReadable) return [];
  const crew: CrewContribution[] = [];
  for (const agent of CREW_ORDER) {
    const first = input.crewEntries.find((entry) => entry.agent === agent);
    if (first !== undefined) crew.push({ agent, firstEntryDate: first.date });
  }
  return crew;
}

/** True when some agent has more than one entry. */
function hasRepeatedAgent(entries: readonly CrewLogEntry[]): boolean {
  return new Set(entries.map((e) => e.agent)).size < entries.length;
}

/** True when the agents' first entries do not appear in Crew_Order. */
function hasOutOfOrderFirstEntries(entries: readonly CrewLogEntry[]): boolean {
  const firstPositions = CREW_ORDER.map((agent) => entries.findIndex((e) => e.agent === agent)).filter(
    (position) => position >= 0,
  );
  return firstPositions.some((position, i) => i > 0 && position < (firstPositions[i - 1] ?? -1));
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("Certificate_Builder", () => {
  // Feature: resurrection, Property 19: properties and totalInputs follow the Run_Report
  // For all Run_Reports with non-negative integer run counts, the built certificate's
  // `properties` equals the number of properties and `totalInputs` equals the sum of
  // the executed run counts.
  // **Validates: Requirements 9.1, 9.2**
  it("Property 19: properties and totalInputs follow the Run_Report", () => {
    fc.assert(
      fc.property(arbBuildInputs, (input: BuildInputs) => {
        const result = buildCertificate(input);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const expectedTotal = input.runReport.properties.reduce((sum, p) => sum + p.runs, 0);
        expect(result.certificate.properties).toBe(input.runReport.properties.length);
        expect(result.certificate.totalInputs).toBe(expectedTotal);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 20: passed holds exactly when there are no failure reasons
  // For all build inputs, the built certificate has `passed` true if and only if
  // `failureReasons` is empty, which happens exactly when the report completed with at
  // least one property, every property passed, `totalInputs` is at least 1, there are no
  // record findings, the crew log is readable, and the Crew_Log_Check is ok.
  // **Validates: Requirements 9.3, 9.10**
  it("Property 20: passed holds exactly when there are no failure reasons", () => {
    let runs = 0;
    let passedRuns = 0;
    fc.assert(
      fc.property(arbPassedInputs, (input: BuildInputs) => {
        const result = buildCertificate(input);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const { passed, failureReasons } = result.certificate;
        runs += 1;
        if (passed) passedRuns += 1;
        expect(passed).toBe(failureReasons.length === 0);
        expect(passed).toBe(expectedPassed(input));
      }),
      { numRuns: NUM_RUNS },
    );
    // The generators must reach both outcomes often enough for the property to mean something.
    console.info(
      `Property 20: ${passedRuns}/${runs} certificates passed (${((100 * passedRuns) / runs).toFixed(1)}%)`,
    );
    expect(passedRuns).toBeGreaterThanOrEqual(runs * 0.1);
    expect(runs - passedRuns).toBeGreaterThanOrEqual(runs * 0.1);
  });

  // Feature: resurrection, Property 21: The builder is deterministic
  // For all build inputs, building twice from the same inputs produces equal certificates.
  // **Validates: Requirements 9.4**
  it("Property 21: The builder is deterministic", () => {
    // Mostly the inputs of Properties 19 and 20, plus Run_Reports with a bad run count,
    // so the typed-error result (Req 9.5) is also covered.
    const arbDeterminismInputs: fc.Arbitrary<BuildInputs> = fc.oneof(
      { weight: 4, arbitrary: arbPassedInputs },
      {
        weight: 1,
        arbitrary: fc
          .tuple(arbBuildInputs, arbRunReportWithBadRuns)
          .map(([input, runReport]): BuildInputs => ({ ...input, runReport })),
      },
    );

    fc.assert(
      fc.property(arbDeterminismInputs, (input: BuildInputs) => {
        const snapshot = structuredClone(input);

        const first = buildCertificate(input);
        const second = buildCertificate(input);
        const fromClone = buildCertificate(structuredClone(input));

        expect(second).toEqual(first);
        expect(fromClone).toEqual(first);
        // Building does not mutate its input.
        expect(input).toEqual(snapshot);

        if (first.ok && second.ok && fromClone.ok) {
          const printed = printCertificate(first.certificate);
          expect(printCertificate(second.certificate)).toBe(printed);
          expect(printCertificate(fromClone.certificate)).toBe(printed);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 22: Adding any failing cause never flips passed to true
  // For all build inputs, adding one more failing property or one more Crew_Log_Problem
  // does not change `passed` from false to true, and such crew problems always name every
  // agent and agent pair involved.
  // Requirement 9.6: FOR ALL Run_Reports in which one more property fails, THE
  // Certificate_Builder SHALL NOT change `passed` from false to true (monotonic in failures).
  // Requirement 9.11: FOR ALL inputs in which the Crew_Log_Check result contains at least
  // one Crew_Log_Problem, THE Certificate_Builder SHALL produce `passed` false and a
  // `failureReasons` list that names every agent and agent pair from the Crew_Log_Problems
  // (monotonic in crew log problems).
  // **Validates: Requirements 9.6, 9.11**
  it("Property 22: Adding any failing cause never flips passed to true", () => {
    fc.assert(
      fc.property(
        arbPassedInputs,
        fc.array(arbFailingCause, { minLength: 1, maxLength: 4 }),
        (base: BuildInputs, causes: FailingCause[]) => {
          const baseResult = buildCertificate(base);
          expect(baseResult.ok).toBe(true);
          if (!baseResult.ok) return;

          let previous = baseResult.certificate;
          let current = base;
          for (const cause of causes) {
            current = addFailingCause(current, cause);
            const result = buildCertificate(current);
            expect(result.ok).toBe(true);
            if (!result.ok) return;
            const next = result.certificate;

            // Every added cause is a failing cause: the result never passes.
            expect(next.passed).toBe(false);
            expect(next.failureReasons.length).toBeGreaterThan(0);
            // Monotonic: a failed certificate stays failed.
            if (!previous.passed) expect(next.passed).toBe(false);

            // Earlier failure codes remain, except the ones this cause can clear.
            const nextCodes = new Set<string>(next.failureReasons.map((r) => r.code));
            const clearable = clearableCodes(cause);
            for (const reason of previous.failureReasons) {
              if (clearable.has(reason.code)) continue;
              expect(nextCodes.has(reason.code)).toBe(true);
            }

            // Requirement 9.11: every Crew_Log_Problem is named in the failure reasons.
            if (!current.crewCheck.ok) {
              const crewReasons = next.failureReasons.filter(
                (r) => r.code === "crew-log-missing-agent" || r.code === "crew-log-out-of-order",
              );
              expect(crewReasons).toHaveLength(current.crewCheck.problems.length);
              current.crewCheck.problems.forEach((problem, i) => {
                const reason = crewReasons[i];
                expect(reason).toBeDefined();
                if (reason === undefined) return;
                if (problem.kind === "missing-agent") {
                  expect(reason.code).toBe("crew-log-missing-agent");
                  expect(reason.detail).toContain(problem.agent);
                } else {
                  expect(reason.code).toBe("crew-log-out-of-order");
                  expect(reason.detail).toContain(problem.earlier);
                  expect(reason.detail).toContain(problem.later);
                }
              });
            }

            previous = next;
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 23: The builder is total
  // For all build inputs, `buildCertificate` returns a result (a certificate or a typed
  // error) without throwing.
  // Requirement 9.7: FOR ALL Run_Reports, THE Certificate_Builder SHALL return a result
  // without throwing.
  // **Validates: Requirements 9.7**
  it("Property 23: The builder is total", () => {
    let certificates = 0;
    let errors = 0;
    fc.assert(
      fc.property(arbTotalityInputs, ({ input, metaValid }) => {
        // Any throw here fails the property.
        const result = buildCertificate(input);

        expect(typeof result.ok).toBe("boolean");
        const offending = offendingPropertyIndex(input.runReport);

        if (!result.ok) {
          errors += 1;
          expect(Object.keys(result).sort()).toEqual(["error", "ok"]);
          expect(typeof result.error.property).toBe("string");
          expect(typeof result.error.message).toBe("string");
          expect(result.error.message.length).toBeGreaterThan(0);
          // A typed error only for a structurally impossible Run_Report, naming the
          // offending property (Req 9.5).
          expect(offending).not.toBeNull();
          if (offending === null) return;
          expect(result.error.property).toBe(input.runReport.properties[offending]?.name);
          return;
        }

        certificates += 1;
        expect(Object.keys(result).sort()).toEqual(["certificate", "ok"]);
        // Every bad run count yields a typed error, never a certificate.
        expect(offending).toBeNull();

        const { certificate } = result;
        // The metadata is copied as given, however unusual.
        expect(certificate.package).toBe(input.meta.package);
        expect(certificate.originalVersion).toBe(input.meta.originalVersion);
        expect(certificate.revivedVersion).toBe(input.meta.revivedVersion);
        expect(certificate.testedAt).toBe(input.meta.testedAt);
        expect(certificate.gitCommit).toBe(input.meta.gitCommit);

        // Printing and parsing are total as well.
        const printed = printCertificate(certificate);
        expect(typeof printed).toBe("string");
        const parsed = parseCertificate(printed);
        expect(typeof parsed.ok).toBe("boolean");

        // With valid metadata and valid crew dates, the certificate is a valid
        // Equivalence_Certificate that round-trips through the printer and parser.
        const crewDatesValid =
          !input.crewLogReadable || input.crewEntries.every((e) => isCalendarDate(e.date));
        if (metaValid && crewDatesValid) {
          expect(parsed.ok).toBe(true);
          if (parsed.ok) expect(parsed.certificate).toEqual(certificate);
        } else if (!parsed.ok) {
          expect(typeof parsed.error.field).toBe("string");
          expect(typeof parsed.error.message).toBe("string");
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // Both result kinds must occur for the property to cover the typed-error path.
    expect(certificates).toBeGreaterThan(0);
    expect(errors).toBeGreaterThan(0);
  });

  // Feature: resurrection, Property 24: crew is derived from the entries in Crew_Order
  // For all lists of Crew_Log_Entries, the built certificate's `crew` has one
  // Crew_Contribution per agent that has at least one entry, ordered by Crew_Order, with
  // `firstEntryDate` taken from that agent's first entry in file order.
  // Requirement 9.12: THE Certificate_Builder SHALL set `crew` from the Crew_Log_Entries
  // it receives, with one Crew_Contribution per agent that has at least one entry, in
  // Crew_Order, with `firstEntryDate` taken from that agent's first entry in file order.
  // **Validates: Requirements 9.12**
  it("Property 24: crew is derived from the entries in Crew_Order", () => {
    let repeated = 0;
    let outOfOrder = 0;
    fc.assert(
      fc.property(arbCrewFieldInputs, (input: BuildInputs) => {
        const result = buildCertificate(input);
        // Run counts are valid, so the build always yields a certificate.
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        if (hasRepeatedAgent(input.crewEntries)) repeated += 1;
        if (hasOutOfOrderFirstEntries(input.crewEntries)) outOfOrder += 1;

        expect(result.certificate.crew).toEqual(expectedCrew(input));
      }),
      { numRuns: NUM_RUNS },
    );
    // Repeated agents and out-of-order first entries must both be exercised.
    expect(repeated).toBeGreaterThan(0);
    expect(outOfOrder).toBeGreaterThan(0);
  });
});
