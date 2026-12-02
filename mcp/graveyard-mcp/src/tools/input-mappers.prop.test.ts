import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifySpecifier } from "@/lib/parsers/specifier";
import { arbPackageName, arbSemver } from "@/lib/revived/revived.arbitraries";
import { mapCheckRevival } from "./check-revival";
import { mapDeathCertificate } from "./death-certificate";
import { isToolError } from "./errors";
import { mapScanManifest } from "./scan-manifest";

const RUNS = { numRuns: 200 };

type Mapper = (args: unknown) => unknown;

const MAPPERS: ReadonlyArray<readonly [string, Mapper]> = [
  ["mapScanManifest", mapScanManifest],
  ["mapDeathCertificate", mapDeathCertificate],
  ["mapCheckRevival", mapCheckRevival],
];

/** A non-empty message with no line break of any kind. */
function isSingleLineMessage(message: string): boolean {
  return message.length > 0 && !/[\r\n\u2028\u2029]/.test(message);
}

/**
 * Property 1 outcome check: the mapper returned (did not throw) and the result is
 * either a `ToolError` with a non-empty single-line message or an object that is not
 * shaped like a `ToolError` (a validated request).
 */
function expectWellShaped(name: string, mapper: Mapper, args: unknown): void {
  let result: unknown;
  try {
    result = mapper(args);
  } catch (error) {
    throw new Error(`${name} threw: ${String(error)}`);
  }
  expect(typeof result === "object" && result !== null).toBe(true);
  if (isToolError(result)) {
    expect(isSingleLineMessage(result.message), `${name} message: ${JSON.stringify(result.message)}`).toBe(
      true,
    );
    // A ToolError carries nothing but its message.
    expect(Object.keys(result)).toEqual(["message"]);
  } else {
    expect(Object.keys(result as object).length).toBeGreaterThan(0);
  }
}

const arbText = fc.oneof(fc.string(), fc.string({ unit: "grapheme" }), fc.string({ unit: "binary" }));

/** Objects whose four known keys are each absent, a string, or any value. */
const arbArgsObject: fc.Arbitrary<Record<string, unknown>> = fc.record(
  {
    name: fc.oneof({ weight: 3, arbitrary: arbText }, { weight: 1, arbitrary: fc.anything() }),
    version: fc.oneof({ weight: 3, arbitrary: arbText }, { weight: 1, arbitrary: fc.anything() }),
    manifest: fc.oneof({ weight: 3, arbitrary: arbText }, { weight: 1, arbitrary: fc.anything() }),
    repoUrl: fc.oneof({ weight: 3, arbitrary: arbText }, { weight: 1, arbitrary: fc.anything() }),
  },
  { requiredKeys: [] },
);

/** package.json texts: valid JSON objects, arbitrary dependency tables, and non-JSON. */
const arbManifestText: fc.Arbitrary<string> = fc.oneof(
  arbText,
  fc.jsonValue().map((v) => JSON.stringify(v)),
  fc
    .record(
      {
        dependencies: fc.dictionary(fc.oneof(arbPackageName, arbText), fc.oneof(arbSemver, arbText, fc.integer())),
        devDependencies: fc.dictionary(fc.oneof(arbPackageName, arbText), fc.oneof(arbSemver, arbText)),
      },
      { requiredKeys: [] },
    )
    .map((v) => JSON.stringify(v)),
);

const arbRepoUrlLike: fc.Arbitrary<string> = fc.oneof(
  arbText,
  fc
    .tuple(arbPackageName, arbPackageName)
    .map(([o, r]) => `https://github.com/${o.replace(/^@.*\//, "")}/${r.replace(/^@.*\//, "")}`),
  fc.constantFrom(
    "https://github.com/octocat/hello-world",
    "https://github.com/octocat/hello-world.git",
    "http://github.com/octocat/hello-world",
    "https://user:pw@github.com/octocat/hello-world",
    "https://github.com/../etc",
    "https://evil.example/octocat/hello-world",
    "https://github.com/octocat/hello\nworld",
    "",
  ),
);

/** Specifiers that `classifySpecifier` treats as non-registry. */
const arbNonRegistrySpecifier: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom("file:", "link:", "workspace:", "git+https://", "git+ssh://", "https://", "http://"),
    fc.stringMatching(/^[a-z0-9./@:*^~-]{0,30}$/),
  )
  .map(([prefix, rest]) => prefix + rest);

/** Versions, ranges, and dist-tags that `classifySpecifier` treats as registry. */
const arbRegistrySpecifier: fc.Arbitrary<string> = fc.oneof(
  arbSemver,
  arbSemver.map((v) => `^${v}`),
  arbSemver.map((v) => `~${v}`),
  fc.constantFrom("latest", "next", "beta", "*", "1.x", ">=1.0.0 <2.0.0", ""),
);

// Feature: graveyard-mcp, Property 1: Input mappers are total and well-shaped
// **Validates: Requirements 3.2, 3.4, 3.6, 5.2, 5.3, 5.4, 6.2, 9.1, 14.1**
describe("Feature: graveyard-mcp, Property 1: Input mappers are total and well-shaped", () => {
  describe.each(MAPPERS)("%s", (name, mapper) => {
    it("never throws and returns a request or a one-line ToolError for any value", () => {
      fc.assert(
        fc.property(
          fc.anything({
            withBigInt: true,
            withDate: true,
            withMap: true,
            withSet: true,
            withNullPrototype: true,
            withObjectString: true,
            withTypedArray: true,
            withSparseArray: true,
          }),
          (args) => {
            expectWellShaped(name, mapper, args);
          },
        ),
        RUNS,
      );
    });

    it("never throws on objects with arbitrary name, version, manifest, and repoUrl", () => {
      fc.assert(
        fc.property(arbArgsObject, (args) => {
          expectWellShaped(name, mapper, args);
        }),
        RUNS,
      );
    });

    it("never throws on non-object arguments, with a message for each", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.constant(null),
            fc.constant(undefined),
            fc.array(fc.anything()),
            fc.string(),
            fc.double(),
            fc.boolean(),
            fc.bigInt(),
          ),
          (args) => {
            const result = mapper(args);
            expect(isToolError(result)).toBe(true);
            expectWellShaped(name, mapper, args);
          },
        ),
        RUNS,
      );
    });
  });

  describe("mapScanManifest on manifest and repoUrl strings", () => {
    it("is well-shaped for any manifest text alone", () => {
      fc.assert(
        fc.property(arbManifestText, (manifest) => {
          expectWellShaped("mapScanManifest", mapScanManifest, { manifest });
        }),
        RUNS,
      );
    });

    it("is well-shaped for any repoUrl alone", () => {
      fc.assert(
        fc.property(arbRepoUrlLike, (repoUrl) => {
          expectWellShaped("mapScanManifest", mapScanManifest, { repoUrl });
        }),
        RUNS,
      );
    });

    it("returns a ToolError when both or neither input is present", () => {
      fc.assert(
        fc.property(arbManifestText, arbRepoUrlLike, (manifest, repoUrl) => {
          for (const args of [{ manifest, repoUrl }, {}, { manifest: undefined, repoUrl: undefined }]) {
            expect(isToolError(mapScanManifest(args))).toBe(true);
          }
        }),
        RUNS,
      );
    });
  });

  describe("name and version tools on package names with registry and non-registry specifiers", () => {
    it("generated specifiers are classified as intended", () => {
      fc.assert(
        fc.property(arbNonRegistrySpecifier, arbRegistrySpecifier, (nonRegistry, registry) => {
          expect(classifySpecifier(nonRegistry)).toBe("non-registry");
          expect(classifySpecifier(registry)).toBe("registry");
        }),
        RUNS,
      );
    });

    it("mapDeathCertificate accepts a valid name with a registry specifier and rejects a non-registry one", () => {
      fc.assert(
        fc.property(arbPackageName, arbRegistrySpecifier, arbNonRegistrySpecifier, (name, registry, nonRegistry) => {
          expectWellShaped("mapDeathCertificate", mapDeathCertificate, { name, version: registry });
          expectWellShaped("mapDeathCertificate", mapDeathCertificate, { name, version: nonRegistry });
          expect(isToolError(mapDeathCertificate({ name, version: nonRegistry }))).toBe(true);
          if (registry.length > 0) {
            expect(mapDeathCertificate({ name, version: registry })).toEqual({ name, version: registry });
          }
        }),
        RUNS,
      );
    });

    it("mapCheckRevival accepts a valid name with an exact version and rejects the rest", () => {
      fc.assert(
        fc.property(arbPackageName, arbSemver, arbRegistrySpecifier, arbNonRegistrySpecifier, (name, exact, loose, nonRegistry) => {
          expectWellShaped("mapCheckRevival", mapCheckRevival, { name, version: loose });
          expectWellShaped("mapCheckRevival", mapCheckRevival, { name, version: nonRegistry });
          expect(isToolError(mapCheckRevival({ name, version: nonRegistry }))).toBe(true);
          expect(mapCheckRevival({ name, version: exact })).toEqual({ name, version: exact });
        }),
        RUNS,
      );
    });

    it("both tools are well-shaped for arbitrary version text on a valid name", () => {
      fc.assert(
        fc.property(arbPackageName, arbText, (name, version) => {
          expectWellShaped("mapDeathCertificate", mapDeathCertificate, { name, version });
          expectWellShaped("mapCheckRevival", mapCheckRevival, { name, version });
        }),
        RUNS,
      );
    });
  });
});
