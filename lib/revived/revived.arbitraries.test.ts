import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validatePackageName } from "../validation/package-name";
import {
  arbCrewLogEntries,
  arbCrewLogEntriesInOrder,
  arbDeathCertificate,
  arbEquivalenceCertificate,
  arbInvalidCalendarDate,
  arbPackageName,
  arbRevivedRegistry,
  arbRunReport,
  arbRunReportWithBadRuns,
  arbValidCrewLogEntries,
  arbValidCrewLogEntry,
  arbValidScope,
  compareCodePoints,
} from "./revived.arbitraries";
import { CREW_ORDER } from "./types";
import type { CrewAgent, CrewLogEntry } from "./types";

const NUM_RUNS = 200;

const VALID_SCOPE = /^@[a-z0-9-][a-z0-9-_.]{0,99}$/;

function isCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function isSingleLineTrimmed(s: string): boolean {
  return s.length > 0 && s === s.trim() && !/[\r\n]/.test(s);
}

/** Valid_Crew_Log_Entry rules of Requirement 22.3. */
function isValidEntry(e: CrewLogEntry): boolean {
  return (
    CREW_ORDER.includes(e.agent) &&
    isCalendarDate(e.date) &&
    e.inputs.length >= 1 &&
    e.outputs.length >= 1 &&
    [...e.inputs, ...e.outputs].every(isSingleLineTrimmed) &&
    isSingleLineTrimmed(e.summary) &&
    e.summary.length <= 200
  );
}

function firstPositions(entries: CrewLogEntry[]): number[] {
  return CREW_ORDER.map((agent: CrewAgent) => entries.findIndex((e) => e.agent === agent));
}

describe("revived arbitraries", () => {
  it("arbValidScope generates Valid_Scopes, including both length boundaries", () => {
    fc.assert(fc.property(arbValidScope, (s) => VALID_SCOPE.test(s)), { numRuns: NUM_RUNS });
    const lengths = fc.sample(arbValidScope, { numRuns: 500, seed: 7 }).map((s) => s.length - 1);
    expect(lengths).toContain(100);
    expect(Math.min(...lengths)).toBe(1);
  });

  it("arbPackageName generates names the Package_Name_Validator accepts, scoped and unscoped", () => {
    fc.assert(
      fc.property(arbPackageName, (name) => validatePackageName(name).ok),
      { numRuns: NUM_RUNS },
    );
    const samples = fc.sample(arbPackageName, { numRuns: 300, seed: 3 });
    expect(samples.some((n) => n.startsWith("@"))).toBe(true);
    expect(samples.some((n) => !n.startsWith("@"))).toBe(true);
  });

  it("arbValidCrewLogEntry generates Valid_Crew_Log_Entries", () => {
    fc.assert(fc.property(arbValidCrewLogEntry, isValidEntry), { numRuns: NUM_RUNS });
    fc.assert(
      fc.property(arbValidCrewLogEntries, (list) => list.every(isValidEntry)),
      { numRuns: NUM_RUNS },
    );
  });

  it("arbInvalidCalendarDate generates no real calendar date", () => {
    fc.assert(fc.property(arbInvalidCalendarDate, (s) => !isCalendarDate(s)), { numRuns: 50 });
  });

  it("arbCrewLogEntries includes the empty list and entries that are not valid", () => {
    const samples = fc.sample(arbCrewLogEntries, { numRuns: 300, seed: 11 });
    expect(samples.some((l) => l.length === 0)).toBe(true);
    expect(samples.some((l) => l.some((e) => !isValidEntry(e)))).toBe(true);
  });

  it("arbCrewLogEntriesInOrder has all four agents with first positions in Crew_Order", () => {
    fc.assert(
      fc.property(arbCrewLogEntriesInOrder, (list) => {
        const pos = firstPositions(list);
        return (
          list.every(isValidEntry) &&
          pos.every((p) => p >= 0) &&
          pos.every((p, i) => i === 0 || p > (pos[i - 1] ?? -1))
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("arbRunReport has non-negative integer runs; arbRunReportWithBadRuns has at least one bad count", () => {
    fc.assert(
      fc.property(arbRunReport, (r) =>
        r.properties.every((p) => Number.isInteger(p.runs) && p.runs >= 0),
      ),
      { numRuns: NUM_RUNS },
    );
    fc.assert(
      fc.property(arbRunReportWithBadRuns, (r) =>
        r.properties.some((p) => !Number.isInteger(p.runs) || p.runs < 0),
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("arbEquivalenceCertificate keeps passed/failureReasons consistent and crew in Crew_Order", () => {
    fc.assert(
      fc.property(arbEquivalenceCertificate, (c) => {
        const order = c.crew.map((x) => CREW_ORDER.indexOf(x.agent));
        // Content survives a JSON round trip exactly.
        expect(JSON.parse(JSON.stringify(c))).toStrictEqual(c);
        return (
          c.schemaVersion === 1 &&
          c.passed === (c.failureReasons.length === 0) &&
          order.every((p, i) => p >= 0 && (i === 0 || p > (order[i - 1] ?? -1))) &&
          c.crew.every((x) => isCalendarDate(x.firstEntryDate)) &&
          /^[0-9a-f]{40}$/.test(c.gitCommit) &&
          new Date(c.testedAt).toISOString() === c.testedAt &&
          Number.isInteger(c.properties) &&
          c.properties >= 0 &&
          Number.isInteger(c.totalInputs) &&
          c.totalInputs >= 0 &&
          validatePackageName(c.package).ok
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("arbRevivedRegistry has unique package names in code-point order", () => {
    fc.assert(
      fc.property(arbRevivedRegistry, (r) => {
        const names = r.entries.map((e) => e.package);
        return (
          new Set(names).size === names.length &&
          names.every((n, i) => i === 0 || compareCodePoints(names[i - 1] ?? "", n) < 0) &&
          r.entries.every((e) => e.publishedName.split("/").length === 2)
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("arbDeathCertificate uses validator-accepted names", () => {
    fc.assert(
      fc.property(arbDeathCertificate, (d) => validatePackageName(d.name).ok),
      { numRuns: NUM_RUNS },
    );
  });
});
