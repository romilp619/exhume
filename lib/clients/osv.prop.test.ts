import fc from "fast-check";
import * as semver from "semver";
import { describe, expect, it } from "vitest";

import { mapAdvisory } from "@/lib/clients/osv";
import type { Severity, VulnerabilityRecord } from "@/lib/types";

const NUM_RUNS = 100;

const SEVERITIES: readonly Severity[] = ["critical", "high", "moderate", "low", "unknown"];

// ---------------------------------------------------------------------------
// Shared arbitraries (reused by Properties 22 and 23 in this file)
// ---------------------------------------------------------------------------

/** A valid semver version string such as "3.14.2". */
export const arbVersion: fc.Arbitrary<string> = fc
  .tuple(fc.nat({ max: 50 }), fc.nat({ max: 50 }), fc.nat({ max: 50 }))
  .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);

/** An advisory id as OSV reports it, never empty. */
export const arbAdvisoryId: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^GHSA(-[a-z0-9]{4}){3}$/),
  fc.stringMatching(/^CVE-20[0-2][0-9]-[0-9]{4,6}$/),
  fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,30}$/),
);

/** A summary that is non-empty after trimming. */
export const arbSummary: fc.Arbitrary<string> = fc
  .string({ minLength: 1, maxLength: 80 })
  .filter((text) => text.trim().length > 0);

/** `database_specific.severity` words, in assorted letter cases, plus junk. */
export const arbSeverityWord: fc.Arbitrary<unknown> = fc.oneof(
  fc
    .constantFrom("critical", "high", "moderate", "medium", "low")
    .chain((word) => fc.constantFrom(word, word.toUpperCase(), ` ${word} `)),
  fc.string({ maxLength: 12 }),
  fc.constantFrom(null, 7, true, {}),
);

/** A CVSS v3.1 vector string, or a malformed/unsupported score entry. */
export const arbCvssEntry: fc.Arbitrary<unknown> = fc.oneof(
  fc
    .record({
      av: fc.constantFrom("N", "A", "L", "P"),
      ac: fc.constantFrom("L", "H"),
      pr: fc.constantFrom("N", "L", "H"),
      ui: fc.constantFrom("N", "R"),
      s: fc.constantFrom("U", "C"),
      c: fc.constantFrom("H", "L", "N"),
      i: fc.constantFrom("H", "L", "N"),
      a: fc.constantFrom("H", "L", "N"),
    })
    .map((m) => ({
      type: "CVSS_V3",
      score: `CVSS:3.1/AV:${m.av}/AC:${m.ac}/PR:${m.pr}/UI:${m.ui}/S:${m.s}/C:${m.c}/I:${m.i}/A:${m.a}`,
    })),
  fc.record({ type: fc.constant("CVSS_V2"), score: fc.string({ maxLength: 30 }) }),
  fc.anything(),
);

/** An `affected` list whose first npm range may or may not contain `resolved`. */
export function arbAffected(resolved: string): fc.Arbitrary<unknown[]> {
  const major = semver.major(resolved);
  const rangeEntry = fc
    .record({
      introduced: fc.constantFrom("0", `${major}.0.0`, `${major + 1}.0.0`),
      terminal: fc.constantFrom(
        { fixed: `${major + 1}.0.0` },
        { last_affected: `${major + 2}.0.0` },
        {},
      ),
      type: fc.constantFrom("SEMVER", "ECOSYSTEM"),
    })
    .map(({ introduced, terminal, type }) => ({
      package: { name: "pkg", ecosystem: "npm" },
      ranges: [{ type, events: [{ introduced }, terminal] }],
    }));
  return fc.array(fc.oneof(rangeEntry, fc.anything()), { maxLength: 3 });
}

/** One OSV advisory carrying an id plus any mix of optional fields. */
export function arbAdvisory(resolved: string): fc.Arbitrary<Record<string, unknown>> {
  return fc.record(
    {
      id: arbAdvisoryId,
      summary: arbSummary,
      details: fc.string({ maxLength: 120 }),
      database_specific: fc.record({ severity: arbSeverityWord }, { requiredKeys: [] }),
      severity: fc.array(arbCvssEntry, { maxLength: 3 }),
      affected: arbAffected(resolved),
      aliases: fc.array(fc.string({ maxLength: 20 }), { maxLength: 3 }),
    },
    { requiredKeys: ["id"] },
  );
}

/** A resolved version together with a list of advisories for it. */
export const arbAdvisoryBatch: fc.Arbitrary<{
  resolved: string;
  advisories: Record<string, unknown>[];
}> = arbVersion.chain((resolved) =>
  fc
    .array(arbAdvisory(resolved), { maxLength: 8 })
    .map((advisories) => ({ resolved, advisories })),
);

// ---------------------------------------------------------------------------
// Independent oracle for Property 22
//
// Versions are modelled as plain integers (key = major * 10000 + minor * 100 +
// patch, each part below 100), so ordering is integer ordering and the oracle
// never touches `semver`.
// ---------------------------------------------------------------------------

function keyToVersion(key: number): string {
  const major = Math.floor(key / 10000);
  const minor = Math.floor(key / 100) % 100;
  const patch = key % 100;
  return `${major}.${minor}.${patch}`;
}

type Terminal =
  | { kind: "fixed"; key: number }
  | { kind: "last_affected"; key: number }
  | { kind: "none" };

type RangeSpec = { introduced: number; zeroMarker: boolean; terminal: Terminal };

/** Expected `fixedVersion` for a single range, by direct integer comparison. */
function oracleFixedVersion(range: RangeSpec, target: number): string | null {
  if (target < range.introduced) return null;
  const { terminal } = range;
  if (terminal.kind === "fixed") {
    return target < terminal.key ? keyToVersion(terminal.key) : null;
  }
  // last_affected and open-ended ranges never yield a fixed version.
  return null;
}

function renderRange(range: RangeSpec, type: string, ecosystem: string): unknown {
  const introduced =
    range.zeroMarker && range.introduced === 0 ? "0" : keyToVersion(range.introduced);
  const events: Record<string, string>[] = [{ introduced }];
  if (range.terminal.kind === "fixed") events.push({ fixed: keyToVersion(range.terminal.key) });
  if (range.terminal.kind === "last_affected") {
    events.push({ last_affected: keyToVersion(range.terminal.key) });
  }
  return { package: { name: "pkg", ecosystem }, ranges: [{ type, events }] };
}

type Scenario = {
  target: number;
  range: RangeSpec;
  type: "SEMVER" | "ECOSYSTEM";
  decoys: { entry: unknown; before: boolean }[];
};

const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    target: fc.integer({ min: 1000, max: 900000 }),
    introOffset: fc.integer({ min: -50, max: 50 }),
    zero: fc.boolean(),
    terminalKind: fc.constantFrom("fixed", "last_affected", "none"),
    terminalOffset: fc.integer({ min: -50, max: 50 }),
    type: fc.constantFrom("SEMVER", "ECOSYSTEM"),
    decoyKinds: fc.array(
      fc.record({
        kind: fc.constantFrom("other-ecosystem", "starts-after", "ended-before"),
        before: fc.boolean(),
      }),
      { maxLength: 3 },
    ),
  })
  .map(({ target, introOffset, zero, terminalKind, terminalOffset, type, decoyKinds }) => {
    const introduced = zero ? 0 : target + introOffset;
    const position = Math.max(introduced + 1, target + terminalOffset);
    const terminal: Terminal =
      terminalKind === "fixed"
        ? { kind: "fixed", key: position }
        : terminalKind === "last_affected"
          ? { kind: "last_affected", key: Math.max(introduced, target + terminalOffset) }
          : { kind: "none" };
    const range: RangeSpec = { introduced, zeroMarker: zero, terminal };

    // Decoys never contain the target in an npm range, so exactly one npm
    // range (the real one) decides the answer.
    const decoys = decoyKinds.map(({ kind, before }) => {
      if (kind === "other-ecosystem") {
        const containing: RangeSpec = {
          introduced: 0,
          zeroMarker: true,
          terminal: { kind: "fixed", key: target + 10 },
        };
        return { entry: renderRange(containing, "SEMVER", "PyPI"), before };
      }
      if (kind === "starts-after") {
        const later: RangeSpec = {
          introduced: target + 1,
          zeroMarker: false,
          terminal: { kind: "fixed", key: target + 20 },
        };
        return { entry: renderRange(later, "SEMVER", "npm"), before };
      }
      const earlier: RangeSpec = {
        introduced: 0,
        zeroMarker: true,
        terminal: { kind: "fixed", key: target },
      };
      return { entry: renderRange(earlier, "ECOSYSTEM", "npm"), before };
    });

    return { target, range, type: type as Scenario["type"], decoys };
  });

// ---------------------------------------------------------------------------
// Independent oracle for Property 23
// ---------------------------------------------------------------------------

/** Expected level for a `database_specific.severity` value, or undefined. */
function oracleWordSeverity(word: unknown): Severity | undefined {
  if (typeof word !== "string") return undefined;
  const normal = word.trim().toLowerCase();
  if (normal === "critical" || normal === "high" || normal === "low") return normal;
  // OSV and GitHub report "MODERATE"; "MEDIUM" is its common synonym.
  if (normal === "moderate" || normal === "medium") return "moderate";
  return undefined;
}

/** Expected level for a CVSS v3 base score held in tenths (97 means 9.7). */
function oracleBand(tenths: number): Severity {
  if (tenths >= 90) return "critical";
  if (tenths >= 70) return "high";
  if (tenths >= 40) return "moderate";
  if (tenths > 0) return "low";
  return "unknown";
}

/** CVSS v3.1 vectors with their published base scores (in tenths). */
const KNOWN_VECTORS: readonly { vector: string; tenths: number }[] = [
  { vector: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H", tenths: 100 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", tenths: 98 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H", tenths: 88 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N", tenths: 75 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N", tenths: 61 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L", tenths: 53 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N", tenths: 43 },
  { vector: "CVSS:3.0/AV:L/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N", tenths: 33 },
  { vector: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N", tenths: 0 },
];

/** Score entries that carry no usable CVSS v3 base score. */
const arbJunkScoreEntry: fc.Arbitrary<unknown> = fc.constantFrom(
  { type: "CVSS_V2", score: "AV:N/AC:L/Au:N/C:P/I:P/A:P" },
  { type: "CVSS_V4", score: "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N" },
  { type: "CVSS_V3", score: "not a vector" },
  { type: "CVSS_V3" },
  { score: "CVSS:3.1/AV:N" },
  null,
  5,
  "text",
);

type SeverityScenario = {
  advisory: Record<string, unknown>;
  expected: Severity;
};

/**
 * One advisory plus its expected severity. A mappable severity word wins;
 * otherwise the single usable CVSS v3 score (if any) is banded; otherwise
 * `unknown`. Junk score entries are scattered around and never count.
 */
const arbSeverityScenario: fc.Arbitrary<SeverityScenario> = fc
  .record({
    word: fc.option(arbSeverityWord, { nil: undefined }),
    wordHolder: fc.constantFrom("object", "missing", "not-an-object"),
    score: fc.option(
      fc.oneof(
        fc.constantFrom(...KNOWN_VECTORS).map(({ vector, tenths }) => ({
          entry: { type: "CVSS_V3", score: vector } as unknown,
          tenths,
        })),
        fc.integer({ min: 0, max: 100 }).map((tenths) => ({
          entry: { type: "CVSS_V3", score: (tenths / 10).toFixed(1) } as unknown,
          tenths,
        })),
      ),
      { nil: undefined },
    ),
    scoreHolder: fc.constantFrom("array", "missing", "not-an-array"),
    junkBefore: fc.array(arbJunkScoreEntry, { maxLength: 2 }),
    junkAfter: fc.array(arbJunkScoreEntry, { maxLength: 2 }),
  })
  .map(({ word, wordHolder, score, scoreHolder, junkBefore, junkAfter }) => {
    const advisory: Record<string, unknown> = { id: "GHSA-test-test-test", summary: "s" };

    let wordCounts = false;
    if (wordHolder === "object") {
      advisory.database_specific = word === undefined ? {} : { severity: word };
      wordCounts = true;
    } else if (wordHolder === "not-an-object") {
      advisory.database_specific = ["high"];
    }

    let scoreCounts = false;
    if (scoreHolder === "array") {
      advisory.severity = [...junkBefore, ...(score ? [score.entry] : []), ...junkAfter];
      scoreCounts = score !== undefined;
    } else if (scoreHolder === "not-an-array") {
      advisory.severity = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
    }

    const fromWord = wordCounts ? oracleWordSeverity(word) : undefined;
    const expected: Severity =
      fromWord ?? (scoreCounts && score ? oracleBand(score.tenths) : "unknown");
    return { advisory, expected };
  });

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("osv advisory mapping (property)", () => {
  // Feature: graveyard-scan, Property 21: Advisory mapping
  // Validates: Requirements 8.2
  it("Property 21: maps each advisory to exactly one record with id, severity, summary, and fixed version", () => {
    fc.assert(
      fc.property(arbAdvisoryBatch, ({ resolved, advisories }) => {
        const records = advisories.map((advisory) => mapAdvisory(advisory, resolved));

        // Exactly one record per advisory, none dropped, in order.
        expect(records).toHaveLength(advisories.length);
        records.forEach((record, index) => {
          expect(record).not.toBeNull();
          const mapped = record as VulnerabilityRecord;
          const source = advisories[index] as Record<string, unknown>;

          expect(mapped.id).toBe(source.id);
          expect(SEVERITIES).toContain(mapped.severity);
          expect(typeof mapped.summary).toBe("string");
          if (typeof source.summary === "string") {
            expect(mapped.summary).toBe(source.summary.trim());
          }
          // Fixed-version indication: a valid version, or null for "No fixed version".
          expect(mapped.fixedVersion === null || semver.valid(mapped.fixedVersion) !== null).toBe(
            true,
          );
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 22: Fixed-version extraction
  // Validates: Requirements 8.3, 8.4
  it("Property 22: Feature: graveyard-scan, Property 22: shows the fixed event of the range containing the version, else no fixed version", () => {
    fc.assert(
      fc.property(arbScenario, ({ target, range, type, decoys }) => {
        const real = renderRange(range, type, "npm");
        const affected = [
          ...decoys.filter((d) => d.before).map((d) => d.entry),
          real,
          ...decoys.filter((d) => !d.before).map((d) => d.entry),
        ];
        const advisory = { id: "GHSA-test-test-test", summary: "s", affected };

        const record = mapAdvisory(advisory, keyToVersion(target));

        expect(record).not.toBeNull();
        expect((record as VulnerabilityRecord).fixedVersion).toBe(oracleFixedVersion(range, target));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 23: Severity mapping
  // Validates: Requirements 8.5
  it("Property 23: Feature: graveyard-scan, Property 23: severity comes from the severity word, else the CVSS v3 band, else unknown", () => {
    fc.assert(
      fc.property(arbSeverityScenario, ({ advisory, expected }) => {
        const record = mapAdvisory(advisory, "1.0.0");

        expect(record).not.toBeNull();
        expect((record as VulnerabilityRecord).severity).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
