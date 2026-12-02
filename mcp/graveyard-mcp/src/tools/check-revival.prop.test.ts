import fc from "fast-check";
import * as semver from "semver";
import { describe, expect, it } from "vitest";
import { arbSemver } from "@/lib/revived/revived.arbitraries";
import { EXACT_VERSION_MESSAGE, isExactVersion, mapCheckRevival } from "./check-revival";
import { isToolError } from "./errors";

const RUNS = { numRuns: 200 };

// A package name that `validatePackageName` accepts, so only `version` decides the outcome.
const NAME = "left-pad";

const arbPad = fc.constantFrom("", " ", "  ", "\t", "\n", "\r\n", "\u00a0");

/** Strings near the semver grammar: valid versions, and the forms the check must reject. */
const arbVersionLike: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: arbSemver },
  // `v` / `=` prefixes (semver.valid normalizes these away, so they are not exact)
  fc.tuple(fc.constantFrom("v", "V", "=", "=v", "= ", "v "), arbSemver).map(([p, v]) => p + v),
  // ranges and comparators
  fc
    .tuple(fc.constantFrom("^", "~", ">=", "<=", ">", "<", "~>", ">= "), arbSemver)
    .map(([op, v]) => op + v),
  fc.tuple(arbSemver, arbSemver).map(([a, b]) => `${a} - ${b}`),
  fc.tuple(arbSemver, arbSemver).map(([a, b]) => `${a} || ${b}`),
  fc.tuple(arbSemver, arbSemver).map(([a, b]) => `>=${a} <${b}`),
  // wildcards and partial versions
  fc.constantFrom("*", "x", "X", "1.x", "1.2.x", "1.*", "1", "1.2", "", "1.2.3.4", "01.2.3", "1.02.3"),
  // dist-tags
  fc.constantFrom("latest", "next", "beta", "canary", "lts", "v-next"),
  // build metadata (valid semver, but normalized form drops it)
  fc.tuple(arbSemver, fc.constantFrom("+build", "+001", "+sha.5114f85")).map(([v, m]) => v + m),
  // padded strings
  fc.tuple(arbPad, arbSemver, arbPad).map(([l, v, r]) => l + v + r),
  // arbitrary text
  fc.string(),
  fc.string({ unit: "grapheme" }),
  fc.stringMatching(/^[0-9a-z.\-+^~<>=| *]{0,24}$/),
);

describe("Exact_Version properties", () => {
  // Feature: graveyard-mcp, Property 2: Exact_Version accepts exactly normalized semver
  it("isExactVersion is true iff semver.valid(v) === v", () => {
    // **Validates: Requirements 6.3, 14.2**
    fc.assert(
      fc.property(arbVersionLike, (v) => {
        expect(isExactVersion(v)).toBe(semver.valid(v) === v);
      }),
      RUNS,
    );
  });

  // Feature: graveyard-mcp, Property 2: Exact_Version accepts exactly normalized semver
  it("isExactVersion agrees with the oracle on arbitrary strings", () => {
    // **Validates: Requirements 6.3, 14.2**
    fc.assert(
      fc.property(fc.string(), (v) => {
        expect(isExactVersion(v)).toBe(semver.valid(v) === v);
      }),
      RUNS,
    );
  });

  // Feature: graveyard-mcp, Property 2: Exact_Version accepts exactly normalized semver
  it("accepts every generated semver version", () => {
    // **Validates: Requirements 6.3, 14.2**
    fc.assert(
      fc.property(arbSemver, (v) => {
        expect(isExactVersion(v)).toBe(true);
      }),
      RUNS,
    );
  });

  // Feature: graveyard-mcp, Property 2: Exact_Version accepts exactly normalized semver
  it("rejects a version with a v or = prefix, padding, or a range operator", () => {
    // **Validates: Requirements 6.3, 14.2**
    fc.assert(
      fc.property(
        arbSemver,
        fc.constantFrom("v", "=", " ", "^", "~", ">=", "<", ">"),
        (v, prefix) => {
          expect(isExactVersion(prefix + v)).toBe(false);
          expect(isExactVersion(v + " ")).toBe(false);
        },
      ),
      RUNS,
    );
  });

  // Feature: graveyard-mcp, Property 2: Exact_Version accepts exactly normalized semver
  it("mapCheckRevival returns a request exactly when the version is an Exact_Version", () => {
    // **Validates: Requirements 6.3, 14.2**
    fc.assert(
      fc.property(arbVersionLike, (version) => {
        const result = mapCheckRevival({ name: NAME, version });
        if (semver.valid(version) === version) {
          expect(isToolError(result)).toBe(false);
          expect(result).toEqual({ name: NAME, version });
        } else {
          expect(isToolError(result)).toBe(true);
          expect(result).toEqual({ message: EXACT_VERSION_MESSAGE });
        }
      }),
      RUNS,
    );
  });
});
