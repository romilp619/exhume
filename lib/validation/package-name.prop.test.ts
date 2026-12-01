import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { validatePackageName } from "./package-name";

const NUM_RUNS = 200;
const MAX_NAME_LENGTH = 214;

const SAFE_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()";
/** Safe characters that may start a part (no leading "." or "_"). */
const SAFE_START_CHARS = SAFE_CHARS.replace(/[._]/g, "");
/** Characters that stress the rules: unsafe, whitespace, structural, non-ASCII. */
const NASTY_CHARS = " \t\n/\\@%?#:;,<>[]{}|^`\"$&+=é日\u00a0";

/**
 * Reference model of the rules in Requirements 5.1 to 5.3, written separately
 * from the implementation. "URL-safe" means encodeURIComponent leaves the
 * text unchanged, so the name can sit in a URL path without escaping.
 */
function isUrlSafe(text: string): boolean {
  try {
    return encodeURIComponent(text) === text;
  } catch {
    // Lone surrogates make encodeURIComponent throw; they are not URL-safe.
    return false;
  }
}

function isValidPart(part: string): boolean {
  return (
    part.length >= 1 &&
    part === part.trim() &&
    !part.startsWith(".") &&
    !part.startsWith("_") &&
    isUrlSafe(part)
  );
}

function expectedValid(name: string): boolean {
  if (name.length < 1 || name.length > MAX_NAME_LENGTH) return false;
  if (name.startsWith("@")) {
    const slash = name.indexOf("/");
    if (slash === -1) return false;
    return isValidPart(name.slice(1, slash)) && isValidPart(name.slice(slash + 1));
  }
  return isValidPart(name);
}

const safeChar = fc.constantFrom(...SAFE_CHARS);
const safeStartChar = fc.constantFrom(...SAFE_START_CHARS);

/** A part that satisfies the unscoped rules, with 1 to `maxLength` characters. */
function arbValidPart(maxLength: number): fc.Arbitrary<string> {
  return fc
    .tuple(
      safeStartChar,
      fc.array(safeChar, { minLength: 0, maxLength: maxLength - 1 }),
    )
    .map(([first, rest]) => first + rest.join(""));
}

const arbValidUnscoped = arbValidPart(MAX_NAME_LENGTH);

/** A scoped name whose total length is at most 214. */
const arbValidScoped = fc
  .tuple(arbValidPart(100), arbValidPart(100))
  .map(([scope, local]) => `@${scope}/${local}`);

/** Strings built from a mix of safe, structural, and nasty characters. */
const arbMixedString = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: safeChar },
      { weight: 2, arbitrary: fc.constantFrom(...NASTY_CHARS) },
    ),
    { minLength: 0, maxLength: 40 },
  )
  .map((chars) => chars.join(""));

/** Mixed strings, optionally given a scope-like prefix so scoped paths get exercised. */
const arbCandidate = fc.oneof(
  fc.string({ maxLength: 60 }),
  fc.string({ unit: "binary", maxLength: 40 }),
  arbMixedString,
  fc.tuple(arbMixedString, arbMixedString).map(([a, b]) => `@${a}/${b}`),
  fc.tuple(arbMixedString, arbMixedString).map(([a, b]) => `${a}@/${b}`),
  arbMixedString.map((s) => `@${s}`),
);

describe("package name validator properties", () => {
  // Feature: graveyard-scan, Property 10: Name validity rules (scoped and unscoped)
  // **Validates: Requirements 5.1, 5.2, 5.3**
  describe("Property 10: Name validity rules (scoped and unscoped)", () => {
    it("accepts every generated unscoped name that satisfies the rules", () => {
      fc.assert(
        fc.property(arbValidUnscoped, (name) => {
          expect(validatePackageName(name).ok).toBe(true);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("accepts every generated scoped name whose parts satisfy the rules", () => {
      fc.assert(
        fc.property(arbValidScoped, (name) => {
          expect(validatePackageName(name).ok).toBe(true);
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("accepts legacy names with uppercase letters", () => {
      fc.assert(
        fc.property(
          arbValidPart(50),
          fc.boolean(),
          (part, scoped) => {
            const upper = `A${part.toUpperCase()}`;
            const name = scoped ? `@${upper}/${upper}` : upper;
            expect(validatePackageName(name).ok).toBe(true);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });

    it("accepts or rejects any string exactly as the rules say, with a reason on rejection", () => {
      fc.assert(
        fc.property(arbCandidate, (name) => {
          const result = validatePackageName(name);
          expect(result.ok).toBe(expectedValid(name));
          if (!result.ok) {
            expect(result.reason.length).toBeGreaterThan(0);
          }
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("rejects an unscoped name that starts with '.' or '_', or has leading or trailing whitespace", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.tuple(fc.constantFrom(".", "_"), arbValidUnscoped.map((s) => s.slice(0, 50))).map(([p, s]) => p + s),
            fc.tuple(fc.constantFrom(" ", "\t", "\n"), arbValidPart(50)).map(([w, s]) => w + s),
            fc.tuple(arbValidPart(50), fc.constantFrom(" ", "\t", "\n")).map(([s, w]) => s + w),
          ),
          (name) => {
            expect(validatePackageName(name).ok).toBe(false);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });

    it("rejects a scoped name when either part breaks the unscoped rules", () => {
      const arbBadPart = fc.oneof(
        fc.constant(""),
        arbValidPart(30).map((s) => `.${s}`),
        arbValidPart(30).map((s) => `_${s}`),
        arbValidPart(30).map((s) => `${s} `),
        arbValidPart(30).map((s) => ` ${s}`),
        arbValidPart(30).map((s) => `${s}/${s}`),
        arbValidPart(30).map((s) => `${s}%`),
        arbValidPart(30).map((s) => `${s}@`),
      );
      fc.assert(
        fc.property(
          arbValidPart(30),
          arbBadPart,
          fc.boolean(),
          (good, bad, badIsScope) => {
            const name = badIsScope ? `@${bad}/${good}` : `@${good}/${bad}`;
            expect(validatePackageName(name).ok).toBe(false);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });

    it("rejects names with characters that are not URL-safe", () => {
      fc.assert(
        fc.property(
          arbValidPart(30),
          fc.constantFrom(..." /\\%?#:;,<>[]{}|^`\"$&+=@é日\u00a0".split("")),
          arbValidPart(30),
          fc.boolean(),
          (head, bad, tail, scoped) => {
            const part = head + bad + tail;
            // A "/" inside an unscoped name or a scoped part is never valid.
            const name = scoped ? `@${head}/${part}` : part;
            expect(validatePackageName(name).ok).toBe(false);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });

    it("enforces the 214-character limit for unscoped and scoped names", () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 260 }),
          fc.integer({ min: 1, max: 212 }),
          (length, scopeLength) => {
            const unscoped = "a".repeat(length);
            expect(validatePackageName(unscoped).ok).toBe(length <= MAX_NAME_LENGTH);

            // "@" + scope + "/" + name: total = scopeLength + nameLength + 2.
            const nameLength = Math.max(1, Math.min(length, 260 - scopeLength));
            const scoped = `@${"s".repeat(scopeLength)}/${"n".repeat(nameLength)}`;
            expect(validatePackageName(scoped).ok).toBe(scoped.length <= MAX_NAME_LENGTH);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    });
  });

  // Feature: graveyard-scan, Property 11: Name validator totality
  // **Validates: Requirements 5.4**
  describe("Property 11: Name validator totality", () => {
    /** Names that are special in JavaScript objects, plus boundary-length strings. */
    const arbSpecialString = fc.oneof(
      fc.constantFrom(
        "__proto__",
        "constructor",
        "prototype",
        "toString",
        "hasOwnProperty",
        "@__proto__/__proto__",
        "@",
        "@/",
        "/",
        "@@/@",
        "\u0000",
        "\ud800",
        "\udfff",
        "a\ud800b",
      ),
      fc
        .integer({ min: 200, max: 230 })
        .chain((length) =>
          fc.constantFrom(
            "a".repeat(length),
            `@${"s".repeat(Math.floor(length / 2))}/${"n".repeat(Math.ceil(length / 2))}`,
          ),
        ),
      fc.string({ minLength: 1000, maxLength: 3000 }),
    );

    /** Any string: every fast-check string unit, plus lone surrogates and structural cases. */
    const arbAnyString = fc.oneof(
      fc.string({ unit: "grapheme", maxLength: 60 }),
      fc.string({ unit: "binary", maxLength: 60 }),
      fc.string({ unit: "binary-ascii", maxLength: 60 }),
      fc.string({ unit: "grapheme-ascii", maxLength: 60 }),
      arbMixedString,
      arbCandidate,
      arbSpecialString,
    );

    it("returns an accepted or rejected result for any string and never throws", () => {
      fc.assert(
        fc.property(arbAnyString, (input) => {
          let result: ReturnType<typeof validatePackageName> | undefined;
          expect(() => {
            result = validatePackageName(input);
          }).not.toThrow();

          expect(result).toBeDefined();
          expect(typeof result?.ok).toBe("boolean");
          if (result && !result.ok) {
            expect(typeof result.reason).toBe("string");
            expect(result.reason.length).toBeGreaterThan(0);
          }
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it("gives the same result when called twice on the same input", () => {
      fc.assert(
        fc.property(arbAnyString, (input) => {
          expect(validatePackageName(input)).toEqual(validatePackageName(input));
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });
});
