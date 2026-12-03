import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { contrastRatio, parseHexColor, relativeLuminance, type Rgb } from "./contrast";

// Feature: moonlit-graveyard-ui, Property 11: Contrast ratio is symmetric and bounded
// **Validates: Requirements 10.2, 13.1, 13.2**

const NUM_RUNS = 100;
const EPSILON = 1e-9;

const channel = fc.integer({ min: 0, max: 255 });
const rgb: fc.Arbitrary<Rgb> = fc.record({ r: channel, g: channel, b: channel });

const hex2 = (n: number): string => n.toString(16).padStart(2, "0");
const toHex = (c: Rgb): string => `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;

const hexDigit = fc.constantFrom(..."0123456789abcdefABCDEF".split(""));
const hex6 = fc
  .array(hexDigit, { minLength: 6, maxLength: 6 })
  .map((d) => `#${d.join("")}`);
const hex3 = fc
  .array(hexDigit, { minLength: 3, maxLength: 3 })
  .map((d) => `#${d.join("")}`);

describe("Property 11: Contrast ratio is symmetric and bounded", () => {
  it("is symmetric in its arguments", () => {
    fc.assert(
      fc.property(rgb, rgb, (a, b) => {
        expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 12);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("lies between 1 and 21 inclusive", () => {
    fc.assert(
      fc.property(rgb, rgb, (a, b) => {
        const ratio = contrastRatio(a, b);
        expect(ratio).toBeGreaterThanOrEqual(1 - EPSILON);
        expect(ratio).toBeLessThanOrEqual(21 + EPSILON);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("equals 1 for identical colours", () => {
    fc.assert(
      fc.property(rgb, (a) => {
        expect(contrastRatio(a, { ...a })).toBe(1);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("is 21 for black against white in either order", () => {
    const black: Rgb = { r: 0, g: 0, b: 0 };
    const white: Rgb = { r: 255, g: 255, b: 255 };
    expect(contrastRatio(black, white)).toBeCloseTo(21, 10);
    expect(contrastRatio(white, black)).toBeCloseTo(21, 10);
  });

  it("keeps relative luminance between 0 and 1", () => {
    fc.assert(
      fc.property(rgb, (a) => {
        const l = relativeLuminance(a);
        expect(l).toBeGreaterThanOrEqual(0);
        expect(l).toBeLessThanOrEqual(1 + EPSILON);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("round-trips #rrggbb hex through parseHexColor", () => {
    fc.assert(
      fc.property(hex6, (hex) => {
        const parsed = parseHexColor(hex);
        expect(parsed).not.toBeNull();
        if (parsed === null) return;
        for (const v of [parsed.r, parsed.g, parsed.b]) {
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(255);
        }
        expect(toHex(parsed)).toBe(hex.toLowerCase());
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("expands #rgb shorthand to the doubled #rrggbb form", () => {
    fc.assert(
      fc.property(hex3, (short) => {
        const expanded = `#${short
          .slice(1)
          .split("")
          .map((c) => c + c)
          .join("")}`;
        expect(parseHexColor(short)).toEqual(parseHexColor(expanded));
        expect(parseHexColor(short)).not.toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("formats any colour to hex and parses it back to the same colour", () => {
    fc.assert(
      fc.property(rgb, (c) => {
        expect(parseHexColor(toHex(c))).toEqual(c);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("rejects strings that are not #rgb or #rrggbb, and never throws", () => {
    const valid = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: "grapheme" }), hex6.map((h) => h.slice(1))), (s) => {
        const parsed = parseHexColor(s);
        if (valid.test(s)) {
          expect(parsed).not.toBeNull();
        } else {
          expect(parsed).toBeNull();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("rejects wrong-length and non-hex strings with a leading hash", () => {
    const wrongLength = fc
      .array(hexDigit, { minLength: 0, maxLength: 12 })
      .filter((d) => d.length !== 3 && d.length !== 6)
      .map((d) => `#${d.join("")}`);
    const nonHex = fc
      .tuple(hex6, fc.integer({ min: 1, max: 6 }), fc.constantFrom("g", "G", "z", " ", "-", "#"))
      .map(([h, i, bad]) => `${h.slice(0, i)}${bad}${h.slice(i + 1)}`);
    fc.assert(
      fc.property(fc.oneof(wrongLength, nonHex), (s) => {
        expect(parseHexColor(s)).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("never throws on arbitrary non-string and non-finite inputs", () => {
    fc.assert(
      fc.property(fc.anything(), fc.double({ noDefaultInfinity: false }), (value, n) => {
        expect(() => parseHexColor(value as string)).not.toThrow();
        const odd: Rgb = { r: n, g: n, b: n };
        expect(() => relativeLuminance(odd)).not.toThrow();
        const ratio = contrastRatio(odd, { r: 0, g: 0, b: 0 });
        expect(Number.isFinite(ratio)).toBe(true);
        expect(ratio).toBeGreaterThanOrEqual(1 - EPSILON);
        expect(ratio).toBeLessThanOrEqual(21 + EPSILON);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
