import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { REVIVED_PACKAGE_SCOPE } from "@/lib/revived/config";
import { isValidScope, toPublishedName } from "@/lib/revived/published-name";
import { arbPackageName, arbValidScope } from "@/lib/revived/revived.arbitraries";
import { validatePackageName } from "@/lib/validation/package-name";

const NUM_RUNS = 100;

/** Any Valid_Scope, with the Scope_Constant itself drawn regularly. */
const arbScope: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(REVIVED_PACKAGE_SCOPE) },
  { weight: 4, arbitrary: arbValidScope },
);

function countSlashes(s: string): number {
  return s.split("/").length - 1;
}

describe("toPublishedName (property)", () => {
  // Feature: resurrection, Property 1: Published_Name has the scope prefix and exactly one slash.
  // For any Valid_Scope and any original name accepted by the Package_Name_Validator,
  // toPublishedName(name, scope) returns a string that starts with the scope followed
  // by "/" and contains exactly one "/".
  // **Validates: Requirements 24.8**
  it("starts with the scope and '/' and contains exactly one '/'", () => {
    fc.assert(
      fc.property(arbScope, arbPackageName, (scope, name) => {
        // The arbitraries only generate inputs inside the property's domain.
        expect(isValidScope(scope)).toBe(true);
        expect(validatePackageName(name).ok).toBe(true);

        const published = toPublishedName(name, scope);

        expect(published.startsWith(`${scope}/`)).toBe(true);
        expect(countSlashes(published)).toBe(1);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
