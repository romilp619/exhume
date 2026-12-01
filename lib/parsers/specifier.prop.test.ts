import fc from "fast-check";
import * as semver from "semver";
import { describe, expect, it } from "vitest";

import { resolveVersion } from "@/lib/parsers/specifier";

const NUM_RUNS = 100;

/** Small component ranges so generated ranges and versions overlap often. */
const component = fc.integer({ min: 0, max: 4 });

const prereleaseTag = fc.constantFrom("alpha.1", "beta.2", "rc.0", "next.3");

/** A valid semver version, stable most of the time, sometimes a prerelease. */
const arbVersion: fc.Arbitrary<string> = fc
  .tuple(component, component, component, fc.option(prereleaseTag, { nil: undefined, freq: 4 }))
  .map(([major, minor, patch, pre]) =>
    pre === undefined ? `${major}.${minor}.${patch}` : `${major}.${minor}.${patch}-${pre}`,
  );

const arbPublished: fc.Arbitrary<string[]> = fc.array(arbVersion, { minLength: 0, maxLength: 25 });

const arbStableVersion: fc.Arbitrary<string> = fc
  .tuple(component, component, component)
  .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);

/** A single comparator or partial range, always a valid semver range. */
const arbSimpleRange: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(fc.constantFrom("", "=", "^", "~", ">=", ">", "<=", "<"), arbVersion)
    .map(([op, v]) => `${op}${v}`),
  fc.constantFrom("*", "x", ""),
  component.map((major) => `${major}.x`),
  fc.tuple(component, component).map(([major, minor]) => `${major}.${minor}.x`),
  fc.tuple(fc.constantFrom("^", "~"), component, component).map(([op, a, b]) => `${op}${a}.${b}`),
  fc.tuple(arbStableVersion, arbStableVersion).map(([a, b]) => `${a} - ${b}`),
  fc.tuple(arbStableVersion, arbStableVersion).map(([a, b]) => `>=${a} <${b}`),
);

/** A Registry_Specifier that is a semver version or range, including `||` unions. */
const arbRangeSpecifier: fc.Arbitrary<string> = fc.oneof(
  arbSimpleRange,
  fc.tuple(arbSimpleRange, arbSimpleRange).map(([a, b]) => `${a} || ${b}`),
);

/** Dist-tag names that are not valid semver ranges. */
const arbTagName = fc.constantFrom("latest", "next", "beta", "canary", "legacy", "rc-tag");

/** Highest version in `list` that satisfies `range`, by an independent linear scan. */
function referenceHighest(range: string, list: string[]): string | null {
  let best: string | null = null;
  for (const v of list) {
    if (!semver.satisfies(v, range)) continue;
    if (best === null || semver.gt(v, best)) best = v;
  }
  return best;
}

describe("specifier resolution properties", () => {
  // Feature: graveyard-scan, Property 13: Resolved version is the highest match
  it("Property 13: Resolved version is the highest match for version and range specifiers", () => {
    // **Validates: Requirements 6.1, 6.2**
    fc.assert(
      fc.property(arbPublished, arbRangeSpecifier, (published, specifier) => {
        const resolved = resolveVersion(specifier, published, {});
        const matches = published.filter((v) => semver.satisfies(v, specifier));

        if (matches.length === 0) {
          // No published version satisfies the specifier: "no match".
          expect(resolved).toBeNull();
          return;
        }

        // A match exists: the result is a published, satisfying version...
        expect(resolved).not.toBeNull();
        const result = resolved as string;
        expect(published).toContain(result);
        expect(semver.satisfies(result, specifier)).toBe(true);

        // ...and no satisfying published version is higher.
        for (const candidate of matches) {
          expect(semver.gte(result, candidate)).toBe(true);
        }
        expect(result).toBe(referenceHighest(specifier, published));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 13: Resolved version is the highest match
  it("Property 13: Resolution does not depend on the order of the published versions", () => {
    // **Validates: Requirements 6.1, 6.2**
    fc.assert(
      fc.property(
        arbPublished.chain((published) =>
          fc.tuple(fc.constant(published), fc.shuffledSubarray(published, { minLength: published.length })),
        ),
        arbRangeSpecifier,
        ([published, shuffled], specifier) => {
          expect(resolveVersion(specifier, shuffled, {})).toBe(
            resolveVersion(specifier, published, {}),
          );
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 13: Resolved version is the highest match
  it("Property 13: A dist-tag resolves to the published version it names, else no match", () => {
    // **Validates: Requirements 6.1, 6.2**
    fc.assert(
      fc.property(
        arbPublished,
        arbTagName,
        arbVersion,
        fc.boolean(),
        (published, tag, target, pointAtPublished) => {
          const tagged =
            pointAtPublished && published.length > 0 ? published[0] : target;
          const resolved = resolveVersion(tag, published, { [tag]: tagged });

          if (published.includes(tagged)) {
            expect(resolved).toBe(tagged);
          } else {
            expect(resolved).toBeNull();
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 13: Resolved version is the highest match
  it("Property 13: A dist-tag missing from distTags is no match", () => {
    // **Validates: Requirements 6.1, 6.2**
    fc.assert(
      fc.property(arbPublished, arbTagName, (published, tag) => {
        expect(resolveVersion(tag, published, {})).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
