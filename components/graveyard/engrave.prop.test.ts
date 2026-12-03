import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbPackageName } from "@/lib/revived/revived.arbitraries";
import { ENGRAVE_MAX_CHARS, engraveName } from "./engrave";

const NUM_RUNS = 100;

const codePoints = (s: string): string[] => Array.from(s);

/** Grapheme strings, binary strings (lone surrogates included), emoji, and package names. */
const arbName: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 60 }),
  fc.string({ unit: "binary", maxLength: 60 }),
  fc.array(fc.constantFrom("😀", "🪦", "a", "é", "漢", "\u{1F468}\u200D\u{1F469}"), { maxLength: 50 }).map((a) => a.join("")),
  arbPackageName,
);

const arbMax: fc.Arbitrary<number> = fc.integer({ min: 1, max: 40 });

// Feature: moonlit-graveyard-ui, Property 7: Engraved name fits and is a faithful prefix
describe("Property 7: Engraved name fits and is a faithful prefix", () => {
  /**
   * **Validates: Requirements 7.2**
   */
  it("fits in max code points, is unchanged when it fits, and otherwise is a code-point prefix plus an ellipsis", () => {
    fc.assert(
      fc.property(arbName, arbMax, (name, max) => {
        const result = engraveName(name, max);
        const nameUnits = codePoints(name);

        expect(codePoints(result).length).toBeLessThanOrEqual(max);

        if (nameUnits.length <= max) {
          expect(result).toBe(name);
        } else {
          expect(result.endsWith("…")).toBe(true);
          const body = result.slice(0, -1);
          expect(body).toBe(nameUnits.slice(0, max - 1).join(""));
          expect(codePoints(body)).toEqual(nameUnits.slice(0, max - 1));
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("uses ENGRAVE_MAX_CHARS by default", () => {
    fc.assert(
      fc.property(arbName, (name) => {
        expect(engraveName(name)).toBe(engraveName(name, ENGRAVE_MAX_CHARS));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("never throws, and keeps a result of at most max(1, maxChars) code points, for any maxChars", () => {
    fc.assert(
      fc.property(
        arbName,
        fc.oneof(
          fc.integer({ min: -50, max: 50 }),
          fc.double({ noNaN: false }),
          fc.constantFrom(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN),
        ),
        (name, maxChars) => {
          const result = engraveName(name, maxChars);
          expect(typeof result).toBe("string");
          const bound = maxChars >= 1 ? Math.floor(maxChars) : 1;
          expect(codePoints(result).length).toBeLessThanOrEqual(Math.max(1, bound));
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
