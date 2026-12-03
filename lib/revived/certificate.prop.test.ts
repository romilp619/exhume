import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  CERTIFICATE_FIELDS,
  CERTIFICATE_ROOT_FIELD,
  parseCertificate,
  printCertificate,
} from "@/lib/revived/certificate";
import type { CertificateParseResult } from "@/lib/revived/certificate";
import type { EquivalenceCertificate } from "@/lib/revived/types";
import {
  arbBehaviorChange,
  arbCalendarDate,
  arbCrewAgent,
  arbCrewContributions,
  arbCveFixed,
  arbEquivalenceCertificate,
  arbFailureReason,
  arbInvalidCalendarDate,
} from "@/lib/revived/revived.arbitraries";

const NUM_RUNS = 100;

const KNOWN_ERROR_FIELDS: readonly string[] = [CERTIFICATE_ROOT_FIELD, ...CERTIFICATE_FIELDS];

type Field = (typeof CERTIFICATE_FIELDS)[number];
const arbField: fc.Arbitrary<Field> = fc.constantFrom(...CERTIFICATE_FIELDS);

/** Values that are the wrong type or out of range for at least some certificate fields. */
const arbBadValue: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(null, -1, 1.5, 2, 0, "", true, false, [], {}, "not-a-date", 1e308),
  fc.jsonValue({ maxDepth: 3 }),
);

/** A printed certificate with a single top-level mutation: a field removed, retyped, or out of range. */
const arbMutatedCertificateText: fc.Arbitrary<string> = fc
  .tuple(
    arbEquivalenceCertificate,
    arbField,
    fc.oneof(
      fc.constant<{ kind: "remove" }>({ kind: "remove" }),
      arbBadValue.map((value) => ({ kind: "replace" as const, value })),
    ),
  )
  .map(([certificate, name, mutation]) => {
    const obj = JSON.parse(printCertificate(certificate)) as Record<string, unknown>;
    if (mutation.kind === "remove") delete obj[name];
    else obj[name] = mutation.value;
    return JSON.stringify(obj, null, 2);
  });

/** A printed certificate with one nested element of `cvesFixed`, `behaviorChanges`, `crew`, or `failureReasons` replaced. */
const arbNestedMutationText: fc.Arbitrary<string> = fc
  .tuple(
    arbEquivalenceCertificate,
    fc.constantFrom("cvesFixed", "behaviorChanges", "crew", "failureReasons"),
    arbBadValue,
  )
  .map(([certificate, name, value]) => {
    const obj = JSON.parse(printCertificate(certificate)) as Record<string, unknown>;
    const list = obj[name];
    obj[name] = Array.isArray(list) ? [...list, value] : [value];
    return JSON.stringify(obj);
  });

/** Printed certificate text cut short or with characters spliced in. */
const arbCorruptedCertificateText: fc.Arbitrary<string> = fc
  .tuple(arbEquivalenceCertificate, fc.nat(), fc.boolean(), fc.string({ minLength: 1, maxLength: 4 }))
  .map(([certificate, at, truncate, insert]) => {
    const text = printCertificate(certificate);
    const cut = at % (text.length + 1);
    return truncate ? text.slice(0, cut) : text.slice(0, cut) + insert + text.slice(cut);
  });

/** Any input the parser could be given, from arbitrary text to near-valid certificates. */
const arbCertificateInput: fc.Arbitrary<string> = fc.oneof(
  fc.string(),
  fc.string({ unit: "grapheme" }),
  fc.json(),
  fc.jsonValue().map((value) => JSON.stringify(value)),
  arbEquivalenceCertificate.map(printCertificate),
  arbMutatedCertificateText,
  arbNestedMutationText,
  arbCorruptedCertificateText,
);

// ---------------------------------------------------------------------------
// Single-field violations (Property 18)
// ---------------------------------------------------------------------------

/**
 * How one top-level field is broken: removed, replaced by a value that field
 * rejects, or (for `failureReasons` only) made inconsistent with `passed`.
 */
type Mutation =
  | { kind: "remove" }
  | { kind: "set"; value: unknown }
  | { kind: "inconsistent-with-passed"; reason: unknown };
type Violation = { field: Field; mutation: Mutation };

const remove = fc.constant<Mutation>({ kind: "remove" });
function set(values: fc.Arbitrary<unknown>): fc.Arbitrary<Mutation> {
  return values.map((value): Mutation => ({ kind: "set", value }));
}
function violation(field: Field, ...mutations: fc.Arbitrary<Mutation>[]): fc.Arbitrary<Violation> {
  return fc.oneof(...mutations).map((mutation) => ({ field, mutation }));
}

/** JSON values of any type except the one a field requires. */
function wrongType(isRightType: (value: unknown) => boolean): fc.Arbitrary<unknown> {
  return fc.jsonValue({ maxDepth: 2 }).filter((value) => !isRightType(value));
}
const isString = (v: unknown): boolean => typeof v === "string";
const isNumber = (v: unknown): boolean => typeof v === "number";
const isBoolean = (v: unknown): boolean => typeof v === "boolean";

/** Numbers outside the non-negative safe-integer range. */
const arbOutOfRangeInteger: fc.Arbitrary<unknown> = fc.oneof(
  fc.integer({ min: -1_000_000_000, max: -1 }),
  fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Number.isInteger(n)),
  fc.constantFrom<unknown>(2 ** 53, 1e308, -1e308),
);

/** Strings the Package_Name_Validator rejects. */
const arbInvalidPackageName: fc.Arbitrary<unknown> = fc.constantFrom<unknown>(
  "",
  " a",
  "a ",
  ".a",
  "_a",
  "a b",
  "a/b",
  "café",
  "@scope",
  "@/a",
  "@s/",
  "@s/.a",
  "a".repeat(215),
);

/** Strings that are not ISO 8601 UTC timestamps with a real date and time. */
const arbInvalidTimestamp: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(
    "",
    "2026-12-01",
    "2026-12-01T00:00:00",
    "2026-12-01T00:00:00+00:00",
    "2026-12-01 00:00:00Z",
    "2026-02-30T00:00:00Z",
    "2026-12-01T24:00:00Z",
    "2026-12-01T00:60:00Z",
    "2026-12-01T00:00:60Z",
  ),
  arbInvalidCalendarDate.map((date) => `${date}T00:00:00Z`),
);

const VALID_COMMIT = "0123456789abcdef".repeat(3).slice(0, 40);
/** Strings that are not 40-character hexadecimal commit hashes. */
const arbInvalidGitCommit: fc.Arbitrary<unknown> = fc.oneof(
  fc.oneof(fc.nat({ max: 39 }), fc.integer({ min: 41, max: 80 })).map((n) => "a".repeat(n)),
  // A 40-character string with exactly one non-hexadecimal character.
  fc
    .tuple(fc.nat({ max: 39 }), fc.constantFrom("g", "z", " ", "-", "G"))
    .map(([at, bad]) => VALID_COMMIT.slice(0, at) + bad + VALID_COMMIT.slice(at + 1)),
);

/** Inserts `item` at a generated position of `list`. */
function insertedAt<T>(list: fc.Arbitrary<T[]>, item: fc.Arbitrary<unknown>): fc.Arbitrary<unknown[]> {
  return fc.tuple(list, item, fc.nat()).map(([items, bad, at]) => {
    const out: unknown[] = [...items];
    out.splice(at % (out.length + 1), 0, bad);
    return out;
  });
}

/** Removes or retypes one key of a valid record. */
function brokenRecord<T extends object>(
  record: fc.Arbitrary<T>,
  keys: readonly string[],
): fc.Arbitrary<unknown> {
  return fc
    .tuple(record, fc.constantFrom(...keys), fc.boolean(), fc.constantFrom<unknown>(null, 0, true, [], {}))
    .map(([valid, key, drop, value]) => {
      const out: Record<string, unknown> = Object.fromEntries(Object.entries(valid));
      if (drop) delete out[key];
      else out[key] = value;
      return out;
    });
}

const arbBadCveFixed: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(null, 1, "CVE-2024-29415", [], {}, { id: "", summary: "" }),
  brokenRecord(arbCveFixed, ["id", "summary"]),
);

const arbBadBehaviorChange: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(null, 1, "change", [], {}),
  arbBehaviorChange.map((change) => ({ ...change, cve: "" })),
  arbBehaviorChange.map((change) => ({ ...change, function: "" })),
  // `null` is a valid example output, so outputs are only broken by removal.
  brokenRecord(arbBehaviorChange, ["cve", "function"]),
  // `[]` is a valid `exampleInputs` (a call with no arguments), so that key is broken only by
  // removal or by a value that is not an array.
  arbBehaviorChange.map((change) => {
    const { exampleInputs: _removed, ...rest } = change;
    return rest;
  }),
  fc
    .tuple(arbBehaviorChange, fc.constantFrom<unknown>(null, 0, true, "x", {}))
    .map(([change, exampleInputs]) => ({ ...change, exampleInputs })),
  fc
    .tuple(arbBehaviorChange, fc.constantFrom("originalOutput", "revivedOutput"))
    .map(([change, key]) => {
      const out: Record<string, unknown> = { ...change };
      delete out[key];
      return out;
    }),
);

const arbNonEmptyCrew = arbCrewContributions.filter((crew) => crew.length >= 1);

/** `crew` arrays that break Req 7.11: unknown agent, invalid date, a repeated agent, or Crew_Order. */
const arbBadCrew: fc.Arbitrary<unknown> = fc.oneof(
  // An agent outside the four Crew agent names.
  insertedAt(
    arbCrewContributions,
    fc
      .tuple(
        fc.constantFrom<unknown>("archaeologist", "WITNESS", "Orchestrator", "Default", "", null, 3),
        arbCalendarDate,
      )
      .map(([agent, firstEntryDate]) => ({ agent, firstEntryDate })),
  ),
  // A firstEntryDate that is not a real YYYY-MM-DD calendar date.
  fc
    .tuple(arbNonEmptyCrew, fc.nat(), fc.oneof(arbInvalidCalendarDate, fc.constantFrom<unknown>(null, 20261201)))
    .map(([crew, at, date]) => crew.map((c, i) => (i === at % crew.length ? { ...c, firstEntryDate: date } : c))),
  // The same agent twice (any repeat breaks the strictly increasing Crew_Order).
  fc.tuple(arbNonEmptyCrew, fc.nat(), fc.nat()).map(([crew, from, to]) => {
    const out: unknown[] = [...crew];
    out.splice(to % (out.length + 1), 0, crew[from % crew.length]);
    return out;
  }),
  // Two or more distinct agents in reverse Crew_Order.
  arbCrewContributions.filter((crew) => crew.length >= 2).map((crew) => [...crew].reverse()),
  // An element that is not a Crew_Contribution object.
  insertedAt(
    arbCrewContributions,
    fc.oneof(
      fc.constantFrom<unknown>(null, "Witness", [], {}),
      arbCrewAgent.map((agent) => ({ agent })),
      arbCalendarDate.map((firstEntryDate) => ({ firstEntryDate })),
    ),
  ),
);

const arbBadFailureReason: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(null, "run-incomplete", [], {}),
  arbFailureReason.map((reason) => ({ ...reason, code: "unknown-code" })),
  brokenRecord(arbFailureReason, ["code", "detail"]),
);

/** One violation per field; each value is rejected by that field's validator. */
const arbViolation: fc.Arbitrary<Violation> = fc.oneof(
  violation(
    "schemaVersion",
    remove,
    set(fc.jsonValue({ maxDepth: 2 }).filter((v) => v !== 1)),
    set(fc.constantFrom<unknown>(0, 2, -1, 1.5, "1", true, null, [1], { schemaVersion: 1 })),
  ),
  violation("package", remove, set(wrongType(isString)), set(arbInvalidPackageName)),
  violation("originalVersion", remove, set(wrongType(isString)), set(fc.constant(""))),
  violation("revivedVersion", remove, set(wrongType(isString)), set(fc.constant(""))),
  violation("properties", remove, set(wrongType(isNumber)), set(arbOutOfRangeInteger)),
  violation("totalInputs", remove, set(wrongType(isNumber)), set(arbOutOfRangeInteger)),
  violation("passed", remove, set(wrongType(isBoolean))),
  violation(
    "cvesFixed",
    remove,
    set(wrongType(Array.isArray)),
    set(insertedAt(fc.array(arbCveFixed, { maxLength: 3 }), arbBadCveFixed)),
  ),
  violation(
    "behaviorChanges",
    remove,
    set(wrongType(Array.isArray)),
    set(insertedAt(fc.array(arbBehaviorChange, { maxLength: 3 }), arbBadBehaviorChange)),
  ),
  violation("testedAt", remove, set(wrongType(isString)), set(arbInvalidTimestamp)),
  violation("gitCommit", remove, set(wrongType(isString)), set(arbInvalidGitCommit)),
  violation("workingTreeClean", remove, set(wrongType(isBoolean))),
  violation("crew", remove, set(wrongType(Array.isArray)), set(arbBadCrew)),
  violation(
    "failureReasons",
    remove,
    set(wrongType(Array.isArray)),
    set(insertedAt(fc.array(arbFailureReason, { maxLength: 3 }), arbBadFailureReason)),
    arbFailureReason.map((reason): Mutation => ({ kind: "inconsistent-with-passed", reason })),
  ),
);

/** A valid certificate plus one to four violations, each on a different field. */
const arbViolatedCertificate = fc.tuple(
  arbEquivalenceCertificate,
  fc.uniqueArray(arbViolation, { selector: (v) => v.field, minLength: 1, maxLength: 4 }),
);

/** Applies the violations to the printed certificate and returns the new JSON text. */
function applyViolations(certificate: EquivalenceCertificate, violations: readonly Violation[]): string {
  const obj = JSON.parse(printCertificate(certificate)) as Record<string, unknown>;
  for (const { field, mutation } of violations) {
    if (mutation.kind === "remove") delete obj[field];
    else if (mutation.kind === "set") obj[field] = mutation.value;
    // `passed` true needs a non-empty list, `passed` false an empty one (Req 7.10).
    else obj[field] = certificate.passed ? [mutation.reason] : [];
  }
  return JSON.stringify(obj, null, 2);
}

/** The violated field that comes first in the declared field order. */
function firstViolatedField(violations: readonly Violation[]): Field {
  const violated = new Set<Field>(violations.map((v) => v.field));
  const first = CERTIFICATE_FIELDS.find((field) => violated.has(field));
  if (first === undefined) throw new Error("no violated field");
  return first;
}

describe("parseCertificate and printCertificate (Certificate_Parser, Certificate_Printer)", () => {
  // Feature: resurrection, Property 15: For all strings, parseCertificate returns either a
  // certificate or a typed parse error, and never throws.
  // **Validates: Requirements 7.5**
  it("Property 15: the certificate parser is total", () => {
    fc.assert(
      fc.property(arbCertificateInput, (text) => {
        let result: CertificateParseResult | undefined;
        expect(() => {
          result = parseCertificate(text);
        }).not.toThrow();

        if (result === undefined) throw new Error("parseCertificate returned undefined");
        if (result.ok) {
          expect(Object.keys(result).sort()).toEqual(["certificate", "ok"]);
          expect(result.certificate.schemaVersion).toBe(1);
          expect(result.certificate.passed).toBe(result.certificate.failureReasons.length === 0);
        } else {
          expect(Object.keys(result).sort()).toEqual(["error", "ok"]);
          expect(typeof result.error.field).toBe("string");
          expect(KNOWN_ERROR_FIELDS).toContain(result.error.field);
          expect(typeof result.error.message).toBe("string");
          expect(result.error.message.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: resurrection, Property 16: For all valid Equivalence_Certificates,
  // parseCertificate(printCertificate(c)) yields a certificate equal to c.
  // **Validates: Requirements 7.7**
  it("Property 16: parsing the printed certificate round-trips", () => {
    fc.assert(
      fc.property(arbEquivalenceCertificate, (certificate) => {
        const result = parseCertificate(printCertificate(certificate));
        if (!result.ok) {
          throw new Error(
            `parseCertificate rejected a printed certificate: ${result.error.field}: ${result.error.message}`,
          );
        }
        expect(result.certificate).toStrictEqual(certificate);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: resurrection, Property 17: For all valid Equivalence_Certificates,
  // printCertificate(parseCertificate(printCertificate(c))) equals printCertificate(c).
  // Requirement 7.8: printing the parsed form of the printed text produces text identical
  // to the printed text (idempotent printing).
  // **Validates: Requirements 7.8**
  it("Property 17: printing is idempotent", () => {
    fc.assert(
      fc.property(arbEquivalenceCertificate, (certificate) => {
        const printed = printCertificate(certificate);
        const result = parseCertificate(printed);
        if (!result.ok) {
          throw new Error(
            `parseCertificate rejected a printed certificate: ${result.error.field}: ${result.error.message}`,
          );
        }
        expect(printCertificate(result.certificate)).toBe(printed);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: resurrection, Property 18: For all certificates mutated to violate a single field
  // constraint (bad schemaVersion, missing/typed/out-of-range field, inconsistent
  // passed/failureReasons, or malformed crew), parseCertificate returns a parse error naming
  // that field.
  // With several fields violated at once, the error names the one that comes first in the
  // declared field order (CERTIFICATE_FIELDS), which is the "first offending field" of Req 7.4.
  // **Validates: Requirements 7.4, 7.9, 7.10, 7.11**
  it("Property 18: invalid certificates return a typed error naming the first offending field", () => {
    fc.assert(
      fc.property(arbViolatedCertificate, ([certificate, violations]) => {
        const result = parseCertificate(applyViolations(certificate, violations));
        if (result.ok) {
          throw new Error(
            `parseCertificate accepted a certificate with violations on ${violations.map((v) => v.field).join(", ")}`,
          );
        }
        expect(result.error.field).toBe(firstViolatedField(violations));
        expect(result.error.message.length).toBeGreaterThan(0);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);
});
