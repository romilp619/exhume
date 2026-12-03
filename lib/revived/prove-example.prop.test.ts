import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { describeProveExample, formatCount, selectProveExample } from "@/lib/revived/prove-example";
import { arbCveFixed, arbRevivalEntry } from "@/lib/revived/revived.arbitraries";
import type { RevivalEntry } from "@/lib/revived/types";

const NUM_RUNS = 200;

// ---------------------------------------------------------------------------
// Shared helpers (tasks 2.3 to 2.5 append more properties below)
// ---------------------------------------------------------------------------

/** Names that must or must not match the preferred package (Req 5.1). */
const IP_NAME_VARIANTS = ["ip", "IP", "ip ", "Ip", " ip"] as const;

/**
 * Reference oracle for Req 5.1 to 5.3: the first entry named exactly "ip";
 * otherwise the entry with the most `cvesFixed`, then the highest
 * `totalInputs`, then the smallest index; otherwise null.
 */
function referenceSelect(entries: readonly RevivalEntry[]): RevivalEntry | null {
  const firstIp = entries.findIndex((e) => e.package === "ip");
  if (firstIp !== -1) return entries[firstIp] ?? null;
  if (entries.length === 0) return null;

  let bestIndex = 0;
  for (let i = 1; i < entries.length; i++) {
    const cand = entries[i] as RevivalEntry;
    const best = entries[bestIndex] as RevivalEntry;
    const moreCves = cand.cvesFixed.length - best.cvesFixed.length;
    if (moreCves > 0 || (moreCves === 0 && cand.totalInputs > best.totalInputs)) {
      bestIndex = i;
    }
  }
  return entries[bestIndex] ?? null;
}

/**
 * Entries with a small pool of `cvesFixed` lengths and `totalInputs` values
 * (so ties are common), and a package name that is sometimes "ip", "IP" or
 * "ip " at a random position. Duplicate names are allowed.
 */
const arbSelectorEntries: fc.Arbitrary<RevivalEntry[]> = fc.array(
  fc
    .tuple(
      arbRevivalEntry,
      fc.option(fc.constantFrom(...IP_NAME_VARIANTS), { nil: undefined }),
      fc.array(arbCveFixed, { minLength: 0, maxLength: 2 }),
      fc.constantFrom(0, 1, 500, 33_500),
    )
    .map(
      ([entry, injectedName, cvesFixed, totalInputs]): RevivalEntry => ({
        ...entry,
        package: injectedName ?? entry.package,
        cvesFixed,
        totalInputs,
      }),
    ),
  { maxLength: 8 },
);

describe("prove-example properties", () => {
  // Feature: moonlit-graveyard-ui, Property 1: Example_Selector matches the reference rule
  /**
   * **Validates: Requirements 5.1, 5.2, 5.3, 5.5, 5.7**
   */
  it("Property 1: Example_Selector matches the reference rule", () => {
    fc.assert(
      fc.property(arbSelectorEntries, (entries) => {
        const result = selectProveExample({ entries });
        const expected = referenceSelect(entries);

        // Same object as the oracle's result (or both null).
        if (expected === null) {
          expect(result).toBeNull();
        } else {
          expect(result).toBe(expected);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: moonlit-graveyard-ui, Property 2: Example_Selector returns a registry entry and does not mutate the registry
  /**
   * **Validates: Requirements 5.4, 5.7**
   */
  it("Property 2: Example_Selector returns a registry entry and does not mutate the registry", () => {
    fc.assert(
      fc.property(arbSelectorEntries, (entries) => {
        const registry = { entries };
        const snapshot = structuredClone(registry);
        const entriesRef = registry.entries;
        const entryRefs = [...registry.entries];

        const result = selectProveExample(registry);

        if (entries.length === 0) {
          expect(result).toBeNull();
        } else {
          // Identity: the returned value is one of the registry's own entries.
          expect(result).not.toBeNull();
          expect(entries.some((e) => e === result)).toBe(true);
          expect(entries).toContain(result);
        }

        // No mutation: same array, same entry objects, equal deep contents.
        expect(registry.entries).toBe(entriesRef);
        expect(registry.entries.length).toBe(entryRefs.length);
        registry.entries.forEach((e, i) => expect(e).toBe(entryRefs[i]));
        expect(registry).toEqual(snapshot);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: moonlit-graveyard-ui, Property 3: Count formatting groups digits by three
  /**
   * **Validates: Requirements 4.6**
   */
  it("Property 3: Count formatting groups digits by three", () => {
    expect(formatCount(33_500)).toBe("33,500");

    // Non-negative safe integers: mix of the full range and small values so
    // every group count (1 to 6 groups) is exercised.
    const arbCount = fc.oneof(
      fc.integer({ min: 0, max: 2_000 }),
      fc.integer({ min: 0, max: 1_000_000_000 }),
      fc.maxSafeNat(),
    );

    fc.assert(
      fc.property(arbCount, (n) => {
        const formatted = formatCount(n);

        // Removing commas gives the plain decimal string.
        expect(formatted.replaceAll(",", "")).toBe(String(n));

        const groups = formatted.split(",");
        const [first, ...rest] = groups as [string, ...string[]];

        // First group has 1 to 3 digits; no leading zero unless n is 0.
        expect(first).toMatch(/^\d{1,3}$/);
        if (n === 0) {
          expect(formatted).toBe("0");
        } else {
          expect(first.startsWith("0")).toBe(false);
        }

        // Every later group has exactly 3 digits.
        for (const group of rest) {
          expect(group).toMatch(/^\d{3}$/);
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // Any other number is returned as String(n).
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: -1_000_000, max: -1 }),
          fc.double({ noInteger: true, noNaN: true }),
          fc.constantFrom(NaN, Infinity, -Infinity, 2 ** 53),
        ),
        (n) => {
          expect(formatCount(n)).toBe(String(n));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);

  // Feature: moonlit-graveyard-ui, Property 4: Prove example view carries the entry's data
  /**
   * **Validates: Requirements 4.5, 4.7, 4.9**
   */
  it("Property 4: Prove example view carries the entry's data", () => {
    // Half the runs get an empty `cvesFixed`, the rest 0 to 3 generated CVEs,
    // so both sides of "empty exactly when cvesFixed is empty" are covered.
    const arbEntry = fc
      .tuple(
        arbRevivalEntry,
        fc.oneof(
          fc.constant<RevivalEntry["cvesFixed"]>([]),
          fc.array(arbCveFixed, { minLength: 1, maxLength: 3 }),
        ),
        fc.oneof(fc.nat({ max: 2_000 }), fc.maxSafeNat()),
        fc.oneof(fc.nat({ max: 2_000 }), fc.maxSafeNat()),
      )
      .map(
        ([entry, cvesFixed, properties, totalInputs]): RevivalEntry => ({
          ...entry,
          cvesFixed,
          properties,
          totalInputs,
        }),
      );

    fc.assert(
      fc.property(arbEntry, (entry) => {
        const view = describeProveExample(entry);

        expect(view.packageName).toBe(entry.package);
        expect(view.originalVersion).toBe(entry.originalVersion);
        expect(view.properties).toBe(formatCount(entry.properties));
        expect(view.totalInputs).toBe(formatCount(entry.totalInputs));
        expect([...view.cveIds]).toEqual(entry.cvesFixed.map((c) => c.id));
        expect(view.cveIds.length === 0).toBe(entry.cvesFixed.length === 0);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);
});
