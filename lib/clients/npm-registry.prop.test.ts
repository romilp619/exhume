import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parsePackument } from "@/lib/clients/npm-registry";
import { deriveDeprecation } from "@/lib/scoring/signals";

const NUM_RUNS = 100;

// ---------------------------------------------------------------------------
// Shared arbitraries (Property 17 in task 13.3 can reuse these)
// ---------------------------------------------------------------------------

/** Publish times between 2010-01-01 and 2035-01-01, as ISO strings (ms precision). */
const MIN_TIME_MS = Date.UTC(2010, 0, 1);
const MAX_TIME_MS = Date.UTC(2035, 0, 1);

const arbTimeMs: fc.Arbitrary<number> = fc.integer({ min: MIN_TIME_MS, max: MAX_TIME_MS });
const arbIso: fc.Arbitrary<string> = arbTimeMs.map((ms) => new Date(ms).toISOString());

/** Semver-looking version keys. Never collide with `created` or `modified`. */
const arbVersion: fc.Arbitrary<string> = fc
  .tuple(
    fc.nat({ max: 20 }),
    fc.nat({ max: 20 }),
    fc.nat({ max: 20 }),
    fc.option(fc.constantFrom("alpha.1", "beta.2", "rc.0"), { nil: undefined }),
  )
  .map(([major, minor, patch, pre]) => `${major}.${minor}.${patch}${pre ? `-${pre}` : ""}`);

/** Non-empty map of version to publish time, in arbitrary insertion order. */
const arbVersionTimes: fc.Arbitrary<Array<[string, string]>> = fc.uniqueArray(
  fc.tuple(arbVersion, arbIso),
  { minLength: 1, maxLength: 30, selector: ([version]) => version },
);

/** A `time` object: the version entries plus `created` and `modified` at arbitrary positions. */
const arbTimeObject: fc.Arbitrary<{
  time: Record<string, string>;
  versionTimes: Array<[string, string]>;
}> = fc
  .tuple(
    arbVersionTimes,
    arbIso,
    arbIso,
    fc.nat({ max: 1000 }),
    fc.nat({ max: 1000 }),
  )
  .map(([versionTimes, created, modified, createdSlot, modifiedSlot]) => {
    const entries: Array<[string, string]> = [...versionTimes];
    entries.splice(createdSlot % (entries.length + 1), 0, ["created", created]);
    entries.splice(modifiedSlot % (entries.length + 1), 0, ["modified", modified]);
    return { time: Object.fromEntries(entries), versionTimes };
  });

/** A version never produced by `arbVersion` (its numeric parts stop at 20). */
const ABSENT_VERSION = "99.0.0";

/** What a version document's `deprecated` field can look like: absent, empty, non-empty, or not a string. */
const arbDeprecatedField: fc.Arbitrary<{ present: boolean; value?: unknown }> = fc.oneof(
  fc.constant({ present: false }),
  fc.constant({ present: true, value: "" }),
  fc.string({ minLength: 1, maxLength: 40 }).map((value) => ({ present: true, value })),
  fc
    .constantFrom<unknown>(true, false, 0, 1, null)
    .map((value) => ({ present: true, value })),
);

const arbVersionDocument: fc.Arbitrary<Record<string, unknown>> = arbDeprecatedField.map((field) =>
  field.present ? { name: "pkg", deprecated: field.value } : { name: "pkg" },
);

type LatestChoice =
  | { kind: "version"; index: number }
  | { kind: "absent-version" }
  | { kind: "non-string" }
  | { kind: "other-tag" }
  | { kind: "no-tags" };

const arbLatestChoice: fc.Arbitrary<LatestChoice> = fc.oneof(
  { arbitrary: fc.nat({ max: 1000 }).map((index): LatestChoice => ({ kind: "version", index })), weight: 4 },
  fc.constant<LatestChoice>({ kind: "absent-version" }),
  fc.constant<LatestChoice>({ kind: "non-string" }),
  fc.constant<LatestChoice>({ kind: "other-tag" }),
  fc.constant<LatestChoice>({ kind: "no-tags" }),
);

/** Non-empty versions with documents, a `latest` dist-tag choice, and an optional Resolved_Version index. */
const arbDeprecationCase: fc.Arbitrary<{
  versions: Array<{ version: string; doc: Record<string, unknown> }>;
  latestChoice: LatestChoice;
  resolvedIndex: number | null;
}> = fc.record({
  versions: fc
    .uniqueArray(fc.record({ version: arbVersion, doc: arbVersionDocument }), {
      minLength: 1,
      maxLength: 15,
      selector: ({ version }) => version,
    }),
  latestChoice: arbLatestChoice,
  resolvedIndex: fc.option(fc.nat({ max: 1000 }), { nil: null }),
});

/** Req 7.9, 7.10: deprecated means the document carries a non-empty `deprecated` string. */
function hasNonEmptyDeprecation(doc: Record<string, unknown> | undefined): boolean {
  const value = doc?.["deprecated"];
  return typeof value === "string" && value.length > 0;
}

// ---------------------------------------------------------------------------
// Property 16
// ---------------------------------------------------------------------------

describe("parsePackument properties", () => {
  it("Property 16: Last publish is the most recent", () => {
    // Feature: graveyard-scan, Property 16: Last publish is the most recent
    // **Validates: Requirements 7.1**
    fc.assert(
      fc.property(arbTimeObject, ({ time, versionTimes }) => {
        const metadata = parsePackument({ time });

        expect(metadata).not.toBeNull();
        const expectedMs = Math.max(...versionTimes.map(([, iso]) => Date.parse(iso)));
        expect(metadata?.lastPublish).not.toBeNull();
        expect(Date.parse(metadata?.lastPublish ?? "")).toBe(expectedMs);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("Property 17: Package and version deprecation extraction", () => {
    // Feature: graveyard-scan, Property 17: Package and version deprecation extraction
    // **Validates: Requirements 7.2, 7.8, 7.9, 7.10, 7.12, 7.13**
    fc.assert(
      fc.property(arbDeprecationCase, ({ versions, latestChoice, resolvedIndex }) => {
        const versionDocuments = Object.fromEntries(
          versions.map(({ version, doc }) => [version, doc]),
        );
        const distTags: Record<string, unknown> = {};
        if (latestChoice.kind === "version") {
          distTags["latest"] = versions[latestChoice.index % versions.length]?.version;
        } else if (latestChoice.kind === "absent-version") {
          distTags["latest"] = ABSENT_VERSION;
        } else if (latestChoice.kind === "non-string") {
          distTags["latest"] = 1;
        } else if (latestChoice.kind === "other-tag") {
          distTags["next"] = versions[0]?.version;
        }

        const metadata = parsePackument({ "dist-tags": distTags, versions: versionDocuments });
        expect(metadata).not.toBeNull();
        if (metadata === null) return;

        const resolved =
          resolvedIndex === null ? null : (versions[resolvedIndex % versions.length]?.version ?? null);
        const result = deriveDeprecation(metadata, resolved);

        // Package_Deprecated: from the `latest` version document (Req 7.9, 7.12).
        if (latestChoice.kind === "version") {
          const latest = versions[latestChoice.index % versions.length];
          expect(result.deprecated).toEqual({
            known: true,
            value: hasNonEmptyDeprecation(latest?.doc),
          });
        } else {
          expect(result.deprecated).toEqual({ known: false });
        }

        // Version_Deprecated: from the Resolved_Version document (Req 7.10, 7.13).
        if (resolvedIndex === null) {
          expect(result.versionDeprecated).toEqual({ known: false });
        } else {
          const resolvedDoc = versions[resolvedIndex % versions.length]?.doc;
          expect(result.versionDeprecated).toEqual({
            known: true,
            value: hasNonEmptyDeprecation(resolvedDoc),
          });
        }

        // The parsed latest version matches the dist-tag only when it names a known version (Req 7.8).
        expect(metadata.latestVersion).toBe(
          latestChoice.kind === "version" ? versions[latestChoice.index % versions.length]?.version : null,
        );
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
