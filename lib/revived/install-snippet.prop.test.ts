import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { buildInstallSnippet } from "@/lib/revived/install-snippet";
import { toPublishedName } from "@/lib/revived/published-name";
import { arbRevivalEntry, arbValidScope } from "@/lib/revived/revived.arbitraries";

const NUM_RUNS = 100;

/** No scope argument (the Scope_Constant applies) or a custom Valid_Scope. */
const arbOptionalScope: fc.Arbitrary<string | undefined> = fc.option(arbValidScope, {
  nil: undefined,
});

describe("buildInstallSnippet (property)", () => {
  // Feature: resurrection, Property 3: The dependency line is valid single-key JSON naming the original package.
  // For any Revival_Entry, wrapping the install-snippet dependency line in braces and
  // parsing it as JSON yields an object with exactly one key equal to the entry's
  // original package name, whose value contains the Published_Name and the Revived_Version.
  // **Validates: Requirements 17.2, 17.3**
  it("wraps to single-key JSON naming the original package, valued with Published_Name and Revived_Version", () => {
    fc.assert(
      fc.property(arbRevivalEntry, arbOptionalScope, (entry, scope) => {
        const { dependencyLine } = buildInstallSnippet(entry, scope);
        const publishedName = toPublishedName(entry.package, scope);

        const parsed: unknown = JSON.parse(`{${dependencyLine}}`);
        expect(typeof parsed).toBe("object");
        expect(parsed).not.toBeNull();
        expect(Array.isArray(parsed)).toBe(false);

        const record = parsed as Record<string, unknown>;
        expect(Object.getOwnPropertyNames(record)).toEqual([entry.package]);

        const value = record[entry.package];
        expect(typeof value).toBe("string");
        const text = value as string;
        expect(text).toContain(publishedName);
        expect(text).toContain(entry.revivedVersion);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 4: The install snippet builder is total.
  // For any Revival_Entry, the Install_Snippet_Builder returns a result without throwing.
  // The RevivalEntry type allows any string in its fields, so `package`,
  // `revivedVersion`, and `publishedName` mix valid values with arbitrary Unicode
  // (quotes, backslashes, newlines, lone surrogates). The optional scope is
  // absent, a Valid_Scope, or an arbitrary string.
  // **Validates: Requirements 17.4**
  it("returns string dependencyLine and command for any Revival_Entry without throwing", () => {
    const arbAnyText: fc.Arbitrary<string> = fc.oneof(
      fc.string(),
      fc.string({ unit: "grapheme" }),
      fc.string({ unit: "binary" }),
      fc
        .array(fc.constantFrom('"', "\\", "\n", "\r", "\t", "\u0000", "\u2028", "@", "/", " ", "a"), {
          maxLength: 12,
        })
        .map((chars) => chars.join("")),
    );
    const arbAnyEntry = fc
      .tuple(
        arbRevivalEntry,
        fc.option(arbAnyText, { nil: undefined }),
        fc.option(arbAnyText, { nil: undefined }),
        fc.option(arbAnyText, { nil: undefined }),
      )
      .map(([entry, pkg, revivedVersion, publishedName]) => ({
        ...entry,
        package: pkg ?? entry.package,
        revivedVersion: revivedVersion ?? entry.revivedVersion,
        publishedName: publishedName ?? entry.publishedName,
      }));
    const arbAnyScope: fc.Arbitrary<string | undefined> = fc.oneof(arbOptionalScope, arbAnyText);

    fc.assert(
      fc.property(arbAnyEntry, arbAnyScope, (entry, scope) => {
        let snippet: ReturnType<typeof buildInstallSnippet> | undefined;
        expect(() => {
          snippet = buildInstallSnippet(entry, scope);
        }).not.toThrow();
        expect(typeof snippet?.dependencyLine).toBe("string");
        expect(typeof snippet?.command).toBe("string");
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
