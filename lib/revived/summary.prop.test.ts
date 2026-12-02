import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { matchRevival, resolveGraveState } from "@/lib/revived/registry";
import {
  arbDeathCertificate,
  arbRevivedRegistry,
  arbSemver,
} from "@/lib/revived/revived.arbitraries";
import { buildGraveSummary } from "@/lib/revived/summary";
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
  // exactly one of dead, at-risk, healthy, revived, or unscanned by its Grave_State, and the
  // five counts sum to the total dependency count.
  // Req 18.2: THE Summary_Bar SHALL count each dependency in exactly one of: dead, at-risk,
  // healthy, revived, or unscanned, according to its Grave_State.
  // Req 18.3: FOR ALL Scan_Results and Revived_Registries, the sum of the dead, at-risk,
  // healthy, revived, and unscanned counts SHALL equal the total dependency count.
  // **Validates: Requirements 18.2, 18.3**
  it("Property 33: counts every dependency in exactly one bucket and the buckets sum to the total", () => {
    let revivedSeen = 0;

    fc.assert(
      fc.property(arbSummaryInput, ({ certificates, unscanned, registry }: SummaryInput) => {
        const summary = buildGraveSummary(certificates, unscanned, registry);

        // Grave_State of each certificate, computed independently of buildGraveSummary.
        const expected: Record<GraveState, number> = {
          dead: 0,
          "at-risk": 0,
          healthy: 0,
          revived: 0,
        };
        for (const certificate of certificates) {
          const match = matchRevival(registry, certificate.name, certificate.resolvedVersion);
          expected[resolveGraveState(certificate.verdict, match)] += 1;
        }
        revivedSeen += expected.revived;

        // Req 18.2: each bucket holds exactly the dependencies with that Grave_State.
        expect(summary.dead).toBe(expected.dead);
        expect(summary.atRisk).toBe(expected["at-risk"]);
        expect(summary.healthy).toBe(expected.healthy);
        expect(summary.revived).toBe(expected.revived);
        expect(summary.unscanned).toBe(unscanned.length);

        // Req 18.3: the five buckets sum to the total dependency count.
        expect(summary.totalDependencies).toBe(certificates.length + unscanned.length);
        expect(
          summary.dead + summary.atRisk + summary.healthy + summary.revived + summary.unscanned,
        ).toBe(summary.totalDependencies);
      }),
      { numRuns: NUM_RUNS },
    );

    // The revived bucket was exercised.
    expect(revivedSeen).toBeGreaterThan(0);
  });
});
