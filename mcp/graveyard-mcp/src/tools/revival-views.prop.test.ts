import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildInstallSnippet } from "@/lib/revived/install-snippet";
import { matchRevival } from "@/lib/revived/registry";
import { arbPackageName, arbRevivedRegistry, arbSemver } from "@/lib/revived/revived.arbitraries";
import type { RevivedRegistry } from "@/lib/revived/types";
import { shapeCheckRevival } from "./check-revival";
import { NO_REVIVED_MESSAGE, shapeListRevived } from "./list-revived";

const RUNS = { numRuns: 200 };

/**
 * A registry together with a (name, version) query. Half the queries target an
 * existing entry (a hit), a quarter keep an entry's name with another version,
 * and the rest are unrelated (almost always a miss).
 */
const arbRegistryAndQuery: fc.Arbitrary<{
  registry: RevivedRegistry;
  name: string;
  version: string;
}> = fc
  .tuple(
    arbRevivedRegistry,
    fc.nat(),
    fc.constantFrom("hit", "hit", "same-name", "unrelated"),
    arbPackageName,
    arbSemver,
  )
  .map(([registry, index, mode, otherName, otherVersion]) => {
    const target = registry.entries.length === 0 ? undefined : registry.entries[index % registry.entries.length];
    if (target === undefined || mode === "unrelated") {
      return { registry, name: otherName, version: otherVersion };
    }
    if (mode === "same-name") return { registry, name: target.package, version: otherVersion };
    return { registry, name: target.package, version: target.originalVersion };
  });

describe("Property 5: check_revival and list_revived shape the registry faithfully", () => {
  // Feature: graveyard-mcp, Property 5: check_revival and list_revived shape the registry faithfully
  // **Validates: Requirements 7.2, 7.3**
  it("list_revived reports count, every entry in registry order with the declared fields, and the empty statement", () => {
    fc.assert(
      fc.property(arbRevivedRegistry, (registry) => {
        const before = JSON.stringify(registry);
        const result = shapeListRevived(registry);

        expect(result.count).toBe(registry.entries.length);
        expect(result.entries).toHaveLength(registry.entries.length);
        registry.entries.forEach((e, i) => {
          expect(result.entries[i]).toEqual({
            package: e.package,
            originalVersion: e.originalVersion,
            revivedVersion: e.revivedVersion,
            publishedName: e.publishedName,
            properties: e.properties,
            totalInputs: e.totalInputs,
            cvesFixed: e.cvesFixed.map((c) => ({ id: c.id, summary: c.summary })),
            testedAt: e.testedAt,
          });
        });

        if (registry.entries.length === 0) {
          expect(result.message).toBe(NO_REVIVED_MESSAGE);
        } else {
          expect(result.message).toBeUndefined();
        }
        expect(JSON.stringify(registry)).toBe(before);
      }),
      RUNS,
    );
  });

  // Feature: graveyard-mcp, Property 5: check_revival and list_revived shape the registry faithfully
  // **Validates: Requirements 6.4, 6.5, 6.6**
  it("check_revival returns the matched entry with its install snippet, or the exact no-revival message", () => {
    fc.assert(
      fc.property(arbRegistryAndQuery, ({ registry, name, version }) => {
        const before = JSON.stringify(registry);
        const expected = matchRevival(registry, name, version);
        const result = shapeCheckRevival(registry, name, version);

        if (expected === null) {
          expect(result).toEqual({
            revived: false,
            message: `No revival available for ${name}@${version}`,
          });
        } else {
          expect(result.revived).toBe(true);
          if (!result.revived) return;
          expect(result.entry).toEqual({
            package: expected.package,
            originalVersion: expected.originalVersion,
            revivedVersion: expected.revivedVersion,
            publishedName: expected.publishedName,
            properties: expected.properties,
            totalInputs: expected.totalInputs,
            cvesFixed: expected.cvesFixed,
            behaviorChanges: expected.behaviorChanges,
            crew: expected.crew,
            testedAt: expected.testedAt,
            gitCommit: expected.gitCommit,
          });
          expect(result.install).toEqual(buildInstallSnippet(expected));
        }
        expect(JSON.stringify(registry)).toBe(before);
      }),
      RUNS,
    );
  });

  // Feature: graveyard-mcp, Property 5: check_revival and list_revived shape the registry faithfully
  // **Validates: Requirements 6.4, 6.6**
  it("check_revival finds every registry entry by its own name and original version", () => {
    fc.assert(
      fc.property(arbRevivedRegistry, (registry) => {
        for (const e of registry.entries) {
          const result = shapeCheckRevival(registry, e.package, e.originalVersion);
          expect(result.revived).toBe(true);
          if (result.revived) expect(result.entry.revivedVersion).toBe(e.revivedVersion);
        }
      }),
      RUNS,
    );
  });
});
