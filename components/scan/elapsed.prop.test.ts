import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { elapsedWholeSeconds, formatElapsed } from "./elapsed";

// Feature: moonlit-graveyard-ui, Property 10: Elapsed seconds are whole, non-negative and monotonic
// **Validates: Requirements 12.2**

const RUNS = { numRuns: 200 };

/** Finite millisecond timestamps, wide enough to include negatives and fractions, small enough that a difference never overflows. */
const finiteMs = fc.double({ min: -1e15, max: 1e15, noNaN: true, noDefaultInfinity: true });

const nonFinite = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);

describe("Property 10: Elapsed seconds are whole, non-negative and monotonic", () => {
  it("returns a non-negative integer equal to max(0, floor((now - start) / 1000))", () => {
    fc.assert(
      fc.property(finiteMs, finiteMs, (start, now) => {
        const result = elapsedWholeSeconds(start, now);
        expect(Number.isInteger(result)).toBe(true);
        expect(result).toBeGreaterThanOrEqual(0);
        expect(result).toBe(Math.max(0, Math.floor((now - start) / 1000)));
      }),
      RUNS,
    );
  });

  it("is monotonic in now for a fixed start", () => {
    fc.assert(
      fc.property(finiteMs, finiteMs, finiteMs, (start, a, b) => {
        const now1 = Math.min(a, b);
        const now2 = Math.max(a, b);
        expect(elapsedWholeSeconds(start, now1)).toBeLessThanOrEqual(elapsedWholeSeconds(start, now2));
      }),
      RUNS,
    );
  });

  it("returns 0 when now is before start", () => {
    fc.assert(
      fc.property(finiteMs, fc.double({ min: 1, max: 1e12, noNaN: true }), (start, back) => {
        expect(elapsedWholeSeconds(start, start - back)).toBe(0);
      }),
      RUNS,
    );
  });

  it("returns 0 when either argument is not finite", () => {
    fc.assert(
      fc.property(finiteMs, nonFinite, (value, bad) => {
        expect(elapsedWholeSeconds(bad, value)).toBe(0);
        expect(elapsedWholeSeconds(value, bad)).toBe(0);
        expect(elapsedWholeSeconds(bad, bad)).toBe(0);
      }),
      RUNS,
    );
  });

  it("returns 0 for finite extremes whose difference overflows", () => {
    expect(elapsedWholeSeconds(-Number.MAX_VALUE, Number.MAX_VALUE)).toBe(0);
  });

  it("formatElapsed(s) equals `${s} s` for any non-negative integer", () => {
    fc.assert(
      fc.property(fc.nat(), (s) => {
        expect(formatElapsed(s)).toBe(`${s} s`);
      }),
      RUNS,
    );
  });

  it("round-trips: formatting the elapsed seconds ends with ' s' and parses back", () => {
    fc.assert(
      fc.property(finiteMs, finiteMs, (start, now) => {
        const s = elapsedWholeSeconds(start, now);
        const text = formatElapsed(s);
        expect(text).toMatch(/^\d+ s$/);
        expect(Number.parseInt(text, 10)).toBe(s);
      }),
      RUNS,
    );
  });
});
