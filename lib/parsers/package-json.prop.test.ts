import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parseManifest } from "@/lib/parsers/package-json";
import { validatePackageName } from "@/lib/validation/package-name";

const NUM_RUNS = 100;

/* -------------------------------------------------------------------------- */
/* Shared arbitraries (reused by Properties 6-9 in later tasks)                */
/* -------------------------------------------------------------------------- */

const NAME_CHARS = [..."abcdefghijklmnopqrstuvwxyz0123456789-._~"];

const nameSegment = (minLength: number, maxLength: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...NAME_CHARS), { minLength, maxLength })
    .map((chars) => chars.join(""))
    // Valid segments never start with "." or "_".
    .filter((s) => !s.startsWith(".") && !s.startsWith("_"));

/** Package names the Package_Name_Validator is expected to accept (scoped and unscoped). */
const arbValidName: fc.Arbitrary<string> = fc.oneof(
  nameSegment(1, 30),
  fc.tuple(nameSegment(1, 15), nameSegment(1, 15)).map(([scope, name]) => `@${scope}/${name}`),
);

/** Names that are likely invalid, plus hostile keys such as `__proto__`. */
const arbSuspectName: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "__proto__",
    "constructor",
    "prototype",
    "toString",
    "",
    " ",
    " leading",
    "trailing ",
    ".hidden",
    "_private",
    "@scope/",
    "@/name",
    "@scope/a/b",
    "has space",
    "a/b",
    "JSONStream",
  ),
  fc.string({ maxLength: 40 }),
  fc.string({ unit: "binary", maxLength: 20 }),
);

/** Names drawn from both the valid and the suspect pools. */
const arbAnyName: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: arbValidName },
  { weight: 2, arbitrary: arbSuspectName },
);

/** Version specifier strings (registry and non-registry shapes). */
const arbSpecifier: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("*", "latest", "^1.2.3", "~0.4.0", ">=1 <2", "1.x", "git+https://example.com/a.git", "file:../x"),
  fc.string({ maxLength: 30 }),
);

/** A dependency-map value: usually a string, sometimes any other JSON value. */
const arbDependencyValue: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 4, arbitrary: arbSpecifier },
  { weight: 1, arbitrary: fc.jsonValue({ maxDepth: 2 }) },
);

/** Ordered key/value pairs for a dependency map; keys may repeat and may be hostile. */
const arbDependencyEntries: fc.Arbitrary<Array<[string, unknown]>> = fc.array(
  fc.tuple(arbAnyName, arbDependencyValue),
  { maxLength: 12 },
);

/**
 * Serializes entries to a JSON object literal by hand so keys such as `__proto__`
 * stay own, enumerable properties after `JSON.parse` (an object literal would not).
 */
function entriesToJson(entries: ReadonlyArray<readonly [string, unknown]>): string {
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(",")}}`;
}

/** A dependency-map field value: usually an object, sometimes a non-object JSON value. */
const arbDependencyField: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: arbDependencyEntries.map(entriesToJson) },
  { weight: 1, arbitrary: fc.jsonValue({ maxDepth: 2 }).map((v) => JSON.stringify(v)) },
);

/** A package.json-shaped text with optional `dependencies` / `devDependencies` fields. */
const arbManifestText: fc.Arbitrary<string> = fc
  .record({
    dependencies: fc.option(arbDependencyField, { nil: undefined }),
    devDependencies: fc.option(arbDependencyField, { nil: undefined }),
    extra: fc.option(fc.jsonValue({ maxDepth: 2 }), { nil: undefined }),
  })
  .map(({ dependencies, devDependencies, extra }) => {
    const members: string[] = [];
    if (dependencies !== undefined) members.push(`"dependencies":${dependencies}`);
    if (devDependencies !== undefined) members.push(`"devDependencies":${devDependencies}`);
    if (extra !== undefined) members.push(`"name":${JSON.stringify(extra)}`);
    return `{${members.join(",")}}`;
  });

/** Inputs for the totality property: arbitrary text, arbitrary JSON, and manifest-shaped text. */
const arbParserInput: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.string({ unit: "binary", maxLength: 100 }),
  fc.jsonValue({ maxDepth: 3 }).map((v) => JSON.stringify(v)),
  // Truncated JSON, which is usually invalid.
  arbManifestText.chain((text) =>
    fc.integer({ min: 0, max: text.length }).map((cut) => text.slice(0, cut)),
  ),
  arbManifestText,
);

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Expectation =
  | { kind: "invalid-json" }
  | { kind: "not-object" }
  | { kind: "bad-field"; fields: string[] }
  | { kind: "manifest" };

/** Independent oracle for which outcome Requirements 4.1-4.4 prescribe for `text`. */
function expectedOutcome(text: string): Expectation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "invalid-json" };
  }
  if (!isPlainObject(parsed)) return { kind: "not-object" };
  const fields = ["dependencies", "devDependencies"].filter(
    (f) => Object.prototype.hasOwnProperty.call(parsed, f) && !isPlainObject(parsed[f]),
  );
  return fields.length > 0 ? { kind: "bad-field", fields } : { kind: "manifest" };
}

/* -------------------------------------------------------------------------- */
/* Properties                                                                  */
/* -------------------------------------------------------------------------- */

describe("package-json parser properties", () => {
  // Feature: graveyard-scan, Property 5: Parser totality
  it("Property 5: Parser totality", () => {
    // **Validates: Requirements 4.8, 4.2, 4.3, 4.4**
    fc.assert(
      fc.property(arbParserInput, (text) => {
        const result = parseManifest(text); // must not throw

        if (result.ok) {
          expect(Array.isArray(result.manifest.dependencies)).toBe(true);
          expect(Array.isArray(result.manifest.rejected)).toBe(true);
        } else {
          expect(typeof result.reason).toBe("string");
          expect(result.reason.length).toBeGreaterThan(0);
        }

        const expected = expectedOutcome(text);
        switch (expected.kind) {
          case "invalid-json":
            expect(result.ok).toBe(false);
            if (!result.ok) expect(result.reason).toMatch(/not valid JSON/i);
            break;
          case "not-object":
            expect(result.ok).toBe(false);
            if (!result.ok) expect(result.reason).toMatch(/must be a JSON object/i);
            break;
          case "bad-field":
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(expected.fields.some((f) => result.reason.includes(f))).toBe(true);
            }
            break;
          case "manifest":
            expect(result.ok).toBe(true);
            break;
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 6: Valid entries become Dependencies
  it("Property 6: Valid entries become Dependencies", () => {
    // **Validates: Requirements 4.1**
    fc.assert(
      fc.property(arbManifestText, (text) => {
        const parsed: unknown = JSON.parse(text);
        // Only manifests whose dependency fields are all objects reach the entry stage.
        fc.pre(expectedOutcome(text).kind === "manifest");
        if (!isPlainObject(parsed)) throw new Error("unreachable: manifest text is an object");

        const result = parseManifest(text);
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        const fields = [
          { field: "dependencies", kind: "runtime" },
          { field: "devDependencies", kind: "dev" },
        ] as const;

        for (const { field, kind } of fields) {
          const table = parsed[field];
          if (!isPlainObject(table)) continue;
          for (const [name, specifier] of Object.entries(table)) {
            if (!validatePackageName(name).ok || typeof specifier !== "string") continue;

            const dependency = result.manifest.dependencies.find((d) => d.name === name);
            expect(dependency).toBeDefined();
            expect(dependency?.specifiers[kind]).toBe(specifier);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 7: Invalid entries become Rejected_Entries
  it("Property 7: Invalid entries become Rejected_Entries", () => {
    // **Validates: Requirements 4.5, 4.6**
    fc.assert(
      fc.property(arbManifestText, (text) => {
        const parsed: unknown = JSON.parse(text);
        fc.pre(expectedOutcome(text).kind === "manifest");
        if (!isPlainObject(parsed)) throw new Error("unreachable: manifest text is an object");

        const result = parseManifest(text);
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        // Oracle: a name is a valid declaration when the name passes validation
        // and the value is a string. A name with any valid declaration becomes a
        // Dependency and is never rejected; every other name must be rejected.
        const hasValidDeclaration = new Set<string>();
        const invalidNames = new Set<string>();
        for (const field of ["dependencies", "devDependencies"]) {
          const table = parsed[field];
          if (!isPlainObject(table)) continue;
          for (const [name, specifier] of Object.entries(table)) {
            if (validatePackageName(name).ok && typeof specifier === "string") {
              hasValidDeclaration.add(name);
            } else {
              invalidNames.add(name);
            }
          }
        }
        const expectedRejected = [...invalidNames].filter((n) => !hasValidDeclaration.has(n));

        const dependencyNames = result.manifest.dependencies.map((d) => d.name);
        const rejectedNames = result.manifest.rejected.map((r) => r.name);

        // Excluded from the Dependencies.
        for (const name of expectedRejected) {
          expect(dependencyNames).not.toContain(name);
        }
        // Recorded as Rejected_Entries, exactly once each, with a reason.
        expect([...rejectedNames].sort()).toEqual([...expectedRejected].sort());
        for (const entry of result.manifest.rejected) {
          expect(typeof entry.reason).toBe("string");
          expect(entry.reason.length).toBeGreaterThan(0);
        }
        // Names with a valid declaration are never rejected.
        for (const name of hasValidDeclaration) {
          expect(rejectedNames).not.toContain(name);
          expect(dependencyNames).toContain(name);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 8: Dependency count invariant
  it("Property 8: Dependency count invariant", () => {
    // **Validates: Requirements 4.9**
    fc.assert(
      fc.property(arbManifestText, (text) => {
        const parsed: unknown = JSON.parse(text);
        fc.pre(expectedOutcome(text).kind === "manifest");
        if (!isPlainObject(parsed)) throw new Error("unreachable: manifest text is an object");

        const result = parseManifest(text);
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        // Oracle: unique package names across both fields (own entries only).
        const uniqueNames = new Set<string>();
        for (const field of ["dependencies", "devDependencies"]) {
          const table = parsed[field];
          if (!isPlainObject(table)) continue;
          for (const name of Object.keys(table)) uniqueNames.add(name);
        }

        const { dependencies, rejected } = result.manifest;
        expect(dependencies.length + rejected.length).toBe(uniqueNames.size);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 9: Dual-kind merge
  it("Property 9: Dual-kind merge", () => {
    // **Validates: Requirements 4.7**
    const arbDualDeclaration = fc.record({
      name: arbValidName,
      runtimeSpecifier: arbSpecifier,
      devSpecifier: arbSpecifier,
      // Other entries in each field (never the shared name), plus where to place the shared one.
      runtimeOthers: arbDependencyEntries,
      devOthers: arbDependencyEntries,
      runtimeIndex: fc.nat({ max: 12 }),
      devIndex: fc.nat({ max: 12 }),
    });

    fc.assert(
      fc.property(arbDualDeclaration, (decl) => {
        const insertAt = (
          others: Array<[string, unknown]>,
          index: number,
          entry: [string, unknown],
        ): Array<[string, unknown]> => {
          const kept = others.filter(([n]) => n !== decl.name);
          const at = Math.min(index, kept.length);
          return [...kept.slice(0, at), entry, ...kept.slice(at)];
        };

        const runtimeEntries = insertAt(decl.runtimeOthers, decl.runtimeIndex, [
          decl.name,
          decl.runtimeSpecifier,
        ]);
        const devEntries = insertAt(decl.devOthers, decl.devIndex, [decl.name, decl.devSpecifier]);
        const text = `{"dependencies":${entriesToJson(runtimeEntries)},"devDependencies":${entriesToJson(devEntries)}}`;

        const result = parseManifest(text);
        expect(result.ok).toBe(true);
        if (!result.ok) return;

        const matching = result.manifest.dependencies.filter((d) => d.name === decl.name);
        expect(matching).toHaveLength(1);
        expect(matching[0]?.specifiers).toEqual({
          runtime: decl.runtimeSpecifier,
          dev: decl.devSpecifier,
        });
        // The merged name is not also reported as rejected.
        expect(result.manifest.rejected.map((r) => r.name)).not.toContain(decl.name);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
