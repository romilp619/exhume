import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { matchRevival, resolveGraveState } from "@/lib/revived/registry";
import {
  arbDeathCertificate,
  arbRevivedRegistry,
  arbSemver,
} from "@/lib/revived/revived.arbitraries";
import type { DeathCertificate, RevivedRegistry } from "@/lib/revived/types";
import { buildSummary } from "@/lib/summary";
import type { DependencyKind, ScanResult, UnscannedDependency } from "@/lib/types";
import { shapeScanManifest } from "./scan-manifest";

const RUNS = { numRuns: 200 };

const arbKinds: fc.Arbitrary<DependencyKind[]> = fc.constantFrom<DependencyKind[]>(
  ["runtime"],
  ["dev"],
  ["runtime", "dev"],
);

const arbUnscanned: fc.Arbitrary<UnscannedDependency[]> = fc.array<UnscannedDependency>(
  fc.record<UnscannedDependency>({
    name: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
    kinds: arbKinds,
    reason: fc.string({ minLength: 1, maxLength: 30 }),
  }),
  { maxLength: 10 },
);

/**
 * A certificate related to the registry: most take an entry's name and original
 * version (a revival match), some keep the name with another or null version, and
 * the rest are independent.
 */
function arbCertificateFor(registry: RevivedRegistry): fc.Arbitrary<DeathCertificate> {
  if (registry.entries.length === 0) return arbDeathCertificate;
  const arbEntry = fc.constantFrom(...registry.entries);
  return fc.oneof<fc.MaybeWeightedArbitrary<DeathCertificate>[]>(
    {
      weight: 3,
      arbitrary: fc.tuple(arbDeathCertificate, arbEntry).map(
        ([base, entry]): DeathCertificate => ({
          ...base,
          name: entry.package,
          resolvedVersion: entry.originalVersion,
        }),
      ),
    },
    {
      weight: 1,
      arbitrary: fc
        .tuple(arbDeathCertificate, arbEntry, fc.option<string, null>(arbSemver, { nil: null }))
        .map(
          ([base, entry, version]): DeathCertificate => ({
            ...base,
            name: entry.package,
            resolvedVersion: version,
          }),
        ),
    },
    { weight: 2, arbitrary: arbDeathCertificate },
  );
}

type Input = { result: ScanResult; registry: RevivedRegistry };

const arbInput: fc.Arbitrary<Input> = arbRevivedRegistry.chain((registry) =>
  fc
    .tuple(fc.array<DeathCertificate>(arbCertificateFor(registry), { maxLength: 20 }), arbUnscanned)
    .map(([certificates, unscanned]): Input => ({
      registry,
      result: {
        scanTime: "2025-01-01T00:00:00.000Z",
        certificates,
        unscanned,
        rejected: [],
        summary: buildSummary(certificates, unscanned),
        dataGaps: [],
      },
    })),
);

describe("Property 4: Shaped summary totals partition the dependencies", () => {
  // Feature: graveyard-mcp, Property 4: Shaped summary totals partition the dependencies
  // **Validates: Requirements 4.1, 14.4**
  it("counts are non-negative and dead + atRisk + unknown + healthy + revived + unscanned equals totalDependencies", () => {
    let revivedSeen = 0;

    fc.assert(
      fc.property(arbInput, ({ result, registry }) => {
        const { summary } = shapeScanManifest(result, registry);
        const counts = [
          summary.dead,
          summary.atRisk,
          summary.unknown,
          summary.healthy,
          summary.revived,
          summary.unscanned,
        ];

        for (const count of counts) {
          expect(Number.isInteger(count)).toBe(true);
          expect(count).toBeGreaterThanOrEqual(0);
        }
        expect(summary.totalDependencies).toBeGreaterThanOrEqual(0);
        expect(counts.reduce((a, b) => a + b, 0)).toBe(summary.totalDependencies);
        expect(summary.totalDependencies).toBe(
          result.certificates.length + result.unscanned.length,
        );
        expect(summary.unscanned).toBe(result.unscanned.length);

        for (const c of result.certificates) {
          if (resolveGraveState(c.verdict, matchRevival(registry, c.name, c.resolvedVersion)) === "revived") {
            revivedSeen += 1;
          }
        }
        expect(summary.revived).toBe(
          result.certificates.filter(
            (c) =>
              resolveGraveState(c.verdict, matchRevival(registry, c.name, c.resolvedVersion)) ===
              "revived",
          ).length,
        );
      }),
      RUNS,
    );

    // The revived bucket was exercised.
    expect(revivedSeen).toBeGreaterThan(0);
  });
});
