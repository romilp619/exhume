import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { matchRevival, resolveGraveState } from "@/lib/revived/registry";
import {
  arbDeathCertificate,
  arbRevivedRegistry,
  arbSemver,
} from "@/lib/revived/revived.arbitraries";
import { buildGraveSummary } from "@/lib/revived/summary";
import { sortCertificates } from "@/lib/summary";
import { VERDICT_RANK } from "@/lib/types";
import type { DeathCertificate, GraveState, RevivedRegistry } from "@/lib/revived/types";
import type { DependencyKind, UnscannedDependency } from "@/lib/types";

const NUM_RUNS = 200;

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const arbKinds: fc.Arbitrary<DependencyKind[]> = fc.constantFrom<DependencyKind[]>(
  ["runtime"],
  ["dev"],
  ["runtime", "dev"],
);

/** Unscanned_Dependencies (rebuilt locally; test files are not imported). */
const arbUnscanned: fc.Arbitrary<UnscannedDependency[]> = fc.array<UnscannedDependency>(
  fc.record<UnscannedDependency>({
    name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
    kinds: arbKinds,
    reason: fc.string({ minLength: 1, maxLength: 30 }),
  }),
  { maxLength: 10 },
);

/**
 * A Death_Certificate related to the registry. Most certificates take an
 * entry's package name and original version (a match), some take an entry's
 * name with another or null version (a near miss), and the rest are independent.
 */
function arbCertificateFor(registry: RevivedRegistry): fc.Arbitrary<DeathCertificate> {
  if (registry.entries.length === 0) return arbDeathCertificate;
  const arbEntry = fc.constantFrom(...registry.entries);
  return fc.oneof<fc.MaybeWeightedArbitrary<DeathCertificate>[]>(
    {
      weight: 3,
      arbitrary: fc
        .tuple(arbDeathCertificate, arbEntry)
        .map(([base, entry]): DeathCertificate => ({
          ...base,
          name: entry.package,
          resolvedVersion: entry.originalVersion,
        })),
    },
    {
      weight: 1,
      arbitrary: fc
        .tuple(arbDeathCertificate, arbEntry, fc.option<string, null>(arbSemver, { nil: null }))
        .map(([base, entry, version]): DeathCertificate => ({
          ...base,
          name: entry.package,
          resolvedVersion: version,
        })),
    },
    { weight: 2, arbitrary: arbDeathCertificate },
  );
}

type SummaryInput = {
  certificates: DeathCertificate[];
  unscanned: UnscannedDependency[];
  registry: RevivedRegistry;
};

const arbSummaryInput: fc.Arbitrary<SummaryInput> = arbRevivedRegistry.chain(
  (registry: RevivedRegistry) =>
    fc
      .tuple(
        fc.array<DeathCertificate>(arbCertificateFor(registry), { maxLength: 20 }),
        arbUnscanned,
      )
      .map(([certificates, unscanned]): SummaryInput => ({ certificates, unscanned, registry })),
);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("buildGraveSummary (property)", () => {
  // Feature: resurrection, Property 33: Every dependency is counted in exactly one bucket and
  // the buckets sum to the total.
  // For all Scan_Results and Revived_Registries, `buildGraveSummary` counts each dependency in
  // exactly one of dead, at-risk, unknown, healthy, revived, or unscanned by its Grave_State, and
  // the six counts sum to the total dependency count.
  // Req 18.2: THE Summary_Bar SHALL count each dependency in exactly one of: dead, at-risk,
  // healthy, revived, or unscanned, according to its Grave_State.
  // Req 18.3: FOR ALL Scan_Results and Revived_Registries, the sum of the dead, at-risk,
  // healthy, revived, and unscanned counts SHALL equal the total dependency count.
  // **Validates: Requirements 18.2, 18.3**
  it("Property 33: counts every dependency in exactly one bucket and the buckets sum to the total", () => {
    let revivedSeen = 0;
    let unknownSeen = 0;
    let unknownWithMatchSeen = 0;

    fc.assert(
      fc.property(arbSummaryInput, ({ certificates, unscanned, registry }: SummaryInput) => {
        const summary = buildGraveSummary(certificates, unscanned, registry);

        // Grave_State of each certificate, computed independently of buildGraveSummary.
        const expected: Record<GraveState, number> = {
          dead: 0,
          "at-risk": 0,
          unknown: 0,
          healthy: 0,
          revived: 0,
        };
        for (const certificate of certificates) {
          const match = matchRevival(registry, certificate.name, certificate.resolvedVersion);
          expected[resolveGraveState(certificate.verdict, match)] += 1;
          if (certificate.verdict === "unknown" && match !== null) unknownWithMatchSeen++;
        }
        revivedSeen += expected.revived;
        unknownSeen += expected.unknown;

        // Req 18.2: each bucket holds exactly the dependencies with that Grave_State.
        expect(summary.dead).toBe(expected.dead);
        expect(summary.atRisk).toBe(expected["at-risk"]);
        expect(summary.unknown).toBe(expected.unknown);
        expect(summary.unknown).toBe(certificates.filter((c) => c.verdict === "unknown").length);
        expect(summary.healthy).toBe(expected.healthy);
        expect(summary.revived).toBe(expected.revived);
        expect(summary.unscanned).toBe(unscanned.length);

        // Req 18.3: the six buckets sum to the total dependency count.
        expect(summary.totalDependencies).toBe(certificates.length + unscanned.length);
        expect(
          summary.dead +
            summary.atRisk +
            summary.unknown +
            summary.healthy +
            summary.revived +
            summary.unscanned,
        ).toBe(summary.totalDependencies);

        // An unknown certificate is never revived, so it stays in the unknown bucket.
        expect(summary.revived).toBe(
          certificates.filter(
            (c) =>
              (c.verdict === "dead" || c.verdict === "at-risk") &&
              matchRevival(registry, c.name, c.resolvedVersion) !== null,
          ).length,
        );

        // sortCertificates orders by the new rank and is a permutation of its input.
        const sorted = sortCertificates(certificates);
        expect(sorted).toHaveLength(certificates.length);
        expect(sorted.map((c) => JSON.stringify(c)).sort()).toEqual(
          certificates.map((c) => JSON.stringify(c)).sort(),
        );
        for (let i = 1; i < sorted.length; i++) {
          const prev = sorted[i - 1];
          const next = sorted[i];
          if (prev === undefined || next === undefined) continue;
          expect(VERDICT_RANK[prev.verdict]).toBeGreaterThanOrEqual(VERDICT_RANK[next.verdict]);
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // The revived and unknown buckets were exercised, including unknown certificates that match
    // a registry entry.
    expect(revivedSeen).toBeGreaterThan(0);
    expect(unknownSeen).toBeGreaterThan(0);
    expect(unknownWithMatchSeen).toBeGreaterThan(0);
  }, 30_000);
});
