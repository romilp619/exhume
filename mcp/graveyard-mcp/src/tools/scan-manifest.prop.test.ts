import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { matchRevival, resolveGraveState } from "@/lib/revived/registry";
import {
  arbDeathCertificate,
  arbRevivedRegistry,
  arbSemver,
} from "@/lib/revived/revived.arbitraries";
import type { RevivedRegistry } from "@/lib/revived/types";
import type { DeathCertificate, ScanResult } from "@/lib/types";
import { shapeScanManifest } from "./scan-manifest";

const RUNS = { numRuns: 200 };

function toScanResult(certificates: DeathCertificate[]): ScanResult {
  return {
    scanTime: "2025-01-01T00:00:00.000Z",
    certificates,
    unscanned: [],
    rejected: [],
    summary: {
      totalDependencies: certificates.length,
      dead: 0,
      atRisk: 0,
      unknown: 0,
      healthy: 0,
      unscanned: 0,
      vulnerabilityTotal: 0,
      vulnerabilityTotalIsMinimum: false,
    },
    dataGaps: [],
  };
}

type Scenario = { result: ScanResult; registry: RevivedRegistry };

/**
 * A registry with a scan result whose certificates are partly rewritten to carry
 * a registry entry's name and original version (a hit), partly keep a registry
 * name with another version, and partly stay as generated.
 */
const arbScenario: fc.Arbitrary<Scenario> = fc
  .tuple(
    arbRevivedRegistry,
    fc.array(
      fc.tuple(
        arbDeathCertificate,
        fc.nat(),
        fc.constantFrom("hit", "hit", "same-name", "none"),
        arbSemver,
      ),
      { maxLength: 8 },
    ),
  )
  .map(([registry, drafts]): Scenario => {
    const certificates = drafts.map(([base, index, mode, otherVersion]): DeathCertificate => {
      if (registry.entries.length === 0 || mode === "none") return base;
      const entry = registry.entries[index % registry.entries.length];
      if (entry === undefined) return base;
      return {
        ...base,
        name: entry.package,
        resolvedVersion: mode === "hit" ? entry.originalVersion : otherVersion,
      };
    });
    return { result: toScanResult(certificates), registry };
  });

describe("Property 3: Compact certificates copy fields and carry the resolver's Grave_State", () => {
  // Feature: graveyard-mcp, Property 3: Compact certificates copy fields and carry the resolver's Grave_State
  // **Validates: Requirements 4.2, 4.3, 4.4, 14.3**
  it("shapes one compact certificate per source certificate, in order, copying fields and using the resolver's Grave_State", () => {
    let hits = 0;
    fc.assert(
      fc.property(arbScenario, ({ result, registry }) => {
        const shaped = shapeScanManifest(result, registry);

        expect(shaped.certificates).toHaveLength(result.certificates.length);
        result.certificates.forEach((source, i) => {
          const compact = shaped.certificates[i];
          expect(compact).toBeDefined();
          if (compact === undefined) return;

          expect(compact.name).toBe(source.name);
          expect(compact.resolvedVersion).toBe(source.resolvedVersion);
          expect(compact.verdict).toBe(source.verdict);
          expect(compact.deadScore).toBe(source.deadScore);
          expect(compact.verdictReason).toBe(source.verdictReason);
          expect(compact.scoreReasons).toEqual(source.scoreReasons);
          expect(compact.vulnerabilities).toEqual(
            source.vulnerabilities.map((v) => ({
              id: v.id,
              severity: v.severity,
              fixedVersion: v.fixedVersion,
            })),
          );

          const match = matchRevival(registry, source.name, source.resolvedVersion);
          if (match !== null) hits += 1;
          expect(compact.graveState).toBe(resolveGraveState(source.verdict, match));
        });
      }),
      RUNS,
    );
    // The generator must exercise registry hits, or the Grave_State check is vacuous.
    expect(hits).toBeGreaterThan(0);
  }, 30_000);
});
