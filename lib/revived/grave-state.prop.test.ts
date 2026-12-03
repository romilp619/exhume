import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { compareCodePoints, matchRevival, resolveGraveState } from "@/lib/revived/registry";
import {
  arbDeathCertificate,
  arbRevivalEntry,
  arbRevivedRegistry,
  arbSemver,
  arbVerdict,
} from "@/lib/revived/revived.arbitraries";
import { buildGraveSummary } from "@/lib/revived/summary";
import type {
  DeathCertificate,
  GraveState,
  RevivalEntry,
  RevivedRegistry,
  Verdict,
} from "@/lib/revived/types";

const NUM_RUNS = 200;

// ---------------------------------------------------------------------------
// Reusable generators (shared by Properties 29 to 32)
// ---------------------------------------------------------------------------

/** A Revival_Matcher result: a Revival_Entry or no match. */
const arbMatchResult: fc.Arbitrary<RevivalEntry | null> = fc.option<RevivalEntry, null>(
  arbRevivalEntry,
  { nil: null },
);

/** A Revived_Registry with at least one entry. */
const arbNonEmptyRegistry: fc.Arbitrary<RevivedRegistry> = arbRevivedRegistry.filter(
  (r: RevivedRegistry) => r.entries.length > 0,
);

/** How a scenario's Death_Certificate relates to the registry. */
type ScenarioKind = "matched" | "same-name" | "arbitrary";

/** A registry and a Death_Certificate scanned against it. */
type Scenario = { kind: ScenarioKind; registry: RevivedRegistry; certificate: DeathCertificate };

/**
 * A registry and a Death_Certificate that often matches one of its entries:
 * - `matched`: the certificate takes an entry's package name and original version;
 * - `same-name`: the certificate takes an entry's package name with an arbitrary
 *   or null resolved version (usually a near miss);
 * - `arbitrary`: the certificate is independent of the registry.
 */
const arbScenario: fc.Arbitrary<Scenario> = fc.oneof<fc.MaybeWeightedArbitrary<Scenario>[]>(
  {
    weight: 3,
    arbitrary: fc
      .tuple(arbNonEmptyRegistry, arbDeathCertificate, fc.nat())
      .map(([registry, base, pick]: [RevivedRegistry, DeathCertificate, number]): Scenario => {
        const entry = registry.entries[pick % registry.entries.length];
        if (entry === undefined) return { kind: "arbitrary", registry, certificate: base };
        return {
          kind: "matched",
          registry,
          certificate: { ...base, name: entry.package, resolvedVersion: entry.originalVersion },
        };
      }),
  },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        arbNonEmptyRegistry,
        arbDeathCertificate,
        fc.nat(),
        fc.option<string, null>(arbSemver, { nil: null }),
      )
      .map(
        ([registry, base, pick, version]: [
          RevivedRegistry,
          DeathCertificate,
          number,
          string | null,
        ]): Scenario => {
          const entry = registry.entries[pick % registry.entries.length];
          if (entry === undefined) return { kind: "arbitrary", registry, certificate: base };
          return {
            kind: "same-name",
            registry,
            certificate: { ...base, name: entry.package, resolvedVersion: version },
          };
        },
      ),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(arbRevivedRegistry, arbDeathCertificate)
      .map(
        ([registry, certificate]: [RevivedRegistry, DeathCertificate]): Scenario => ({
          kind: "arbitrary",
          registry,
          certificate,
        }),
      ),
  },
);

/** A scenario plus the Revival_Matcher result for its certificate. */
const arbScenarioWithMatch: fc.Arbitrary<Scenario & { match: RevivalEntry | null }> =
  arbScenario.map((s: Scenario) => ({
    ...s,
    match: matchRevival(s.registry, s.certificate.name, s.certificate.resolvedVersion),
  }));

/** A Revival_Matcher query: a package name and a resolved version (null when unresolved). */
type Query = { name: string; resolvedVersion: string | null };

/** How a query was derived from a registry entry (or not derived at all). */
type QueryKind =
  | "exact"
  | "upper-name"
  | "capitalized-name"
  | "trailing-space-name"
  | "leading-space-name"
  | "trailing-newline-name"
  | "v-prefixed-version"
  | "trailing-space-version"
  | "trailing-tab-version"
  | "other-version"
  | "null-version"
  | "arbitrary";

/** Near-miss mutations of an entry's name and original version (Req 13.2, 13.3). */
const NEAR_MISS_KINDS: readonly Exclude<QueryKind, "exact" | "other-version" | "arbitrary">[] = [
  "upper-name",
  "capitalized-name",
  "trailing-space-name",
  "leading-space-name",
  "trailing-newline-name",
  "v-prefixed-version",
  "trailing-space-version",
  "trailing-tab-version",
  "null-version",
];

function deriveQuery(entry: RevivalEntry, kind: QueryKind, otherVersion: string): Query {
  const name = entry.package;
  const version = entry.originalVersion;
  switch (kind) {
    case "exact":
      return { name, resolvedVersion: version };
    case "upper-name":
      return { name: name.toUpperCase(), resolvedVersion: version };
    case "capitalized-name":
      return { name: name.charAt(0).toUpperCase() + name.slice(1), resolvedVersion: version };
    case "trailing-space-name":
      return { name: `${name} `, resolvedVersion: version };
    case "leading-space-name":
      return { name: ` ${name}`, resolvedVersion: version };
    case "trailing-newline-name":
      return { name: `${name}\n`, resolvedVersion: version };
    case "v-prefixed-version":
      return { name, resolvedVersion: `v${version}` };
    case "trailing-space-version":
      return { name, resolvedVersion: `${version} ` };
    case "trailing-tab-version":
      return { name, resolvedVersion: `${version}\t` };
    case "other-version":
      return { name, resolvedVersion: otherVersion };
    case "null-version":
      return { name, resolvedVersion: null };
    case "arbitrary":
      return { name, resolvedVersion: version };
  }
}

/** A registry and a query against it: exact hits, near misses, and unrelated queries. */
const arbRegistryQuery: fc.Arbitrary<{ kind: QueryKind; registry: RevivedRegistry; query: Query }> =
  fc.oneof<fc.MaybeWeightedArbitrary<{ kind: QueryKind; registry: RevivedRegistry; query: Query }>[]>(
    {
      weight: 4,
      arbitrary: fc
        .tuple(
          arbNonEmptyRegistry,
          fc.nat(),
          fc.constantFrom<QueryKind>("exact", "other-version", ...NEAR_MISS_KINDS),
          arbSemver,
        )
        .map(
          ([registry, pick, kind, otherVersion]: [RevivedRegistry, number, QueryKind, string]) => {
            const entry = registry.entries[pick % registry.entries.length];
            if (entry === undefined) {
              return { kind: "arbitrary" as const, registry, query: { name: "", resolvedVersion: null } };
            }
            return { kind, registry, query: deriveQuery(entry, kind, otherVersion) };
          },
        ),
    },
    {
      weight: 1,
      arbitrary: fc
        .tuple(
          arbRevivedRegistry,
          fc.oneof<fc.Arbitrary<string>[]>(fc.string(), fc.constantFrom("ip", "IP", "querystring")),
          fc.option<string, null>(fc.oneof<fc.Arbitrary<string>[]>(arbSemver, fc.string()), {
            nil: null,
          }),
        )
        .map(([registry, name, resolvedVersion]: [RevivedRegistry, string, string | null]) => ({
          kind: "arbitrary" as const,
          registry,
          query: { name, resolvedVersion },
        })),
    },
  );

/** The specification of the Revival_Matcher (Req 13.1 to 13.3), written independently. */
function expectedMatch(registry: RevivedRegistry, query: Query): RevivalEntry | null {
  const { name, resolvedVersion } = query;
  if (resolvedVersion === null) return null;
  return (
    registry.entries.find(
      (e: RevivalEntry) => e.package === name && e.originalVersion === resolvedVersion,
    ) ?? null
  );
}

/** Adds an `ip@2.0.1` entry to a registry, keeping names unique and code-point ordered. */
function withIpEntry(registry: RevivedRegistry, base: RevivalEntry): { registry: RevivedRegistry; ip: RevivalEntry } {
  const ip: RevivalEntry = { ...base, package: "ip", originalVersion: "2.0.1" };
  const entries = [ip, ...registry.entries.filter((e: RevivalEntry) => e.package !== "ip")].sort(
    (a: RevivalEntry, b: RevivalEntry) => compareCodePoints(a.package, b.package),
  );
  return { registry: { entries }, ip };
}

/** Freezes a plain data value and everything it contains, so any write throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const key of Reflect.ownKeys(value)) {
      deepFreeze<unknown>((value as Record<PropertyKey, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

/** Runs `fn` and reports its value or that it threw, so totality is asserted explicitly. */
function attempt<T>(fn: () => T): { threw: false; value: T } | { threw: true; error: unknown } {
  try {
    return { threw: false, value: fn() };
  } catch (error: unknown) {
    return { threw: true, error };
  }
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("resolveGraveState and matchRevival (property)", () => {
  // Feature: resurrection, Property 29: Revived exactly when dead or at-risk and matched.
  // For all verdicts and Revival_Matcher results, the Grave_State_Resolver returns `revived`
  // if and only if the verdict is `dead` or `at-risk` and the matcher result is a Revival_Entry.
  // `unknown` and `healthy` are never revived (unknown-verdict-and-client-timeout, Property 5).
  // Req 13.4: WHEN the Verdict is `dead` or `at-risk` and the Revival_Matcher returns a
  // Revival_Entry, THE Grave_State_Resolver SHALL return `revived`.
  // Req 13.8: FOR ALL Verdicts and Revival_Matcher results, THE Grave_State_Resolver SHALL
  // return `revived` if and only if the Verdict is `dead` or `at-risk` and the Revival_Matcher
  // result is a Revival_Entry (the `unknown` verdict was added to the excluded set).
  // **Validates: Requirements 13.4, 13.8**
  it("Property 29: returns revived exactly when the verdict is dead or at-risk and a Revival_Entry matched", () => {
    let revivedSeen = 0;
    let notRevivedSeen = 0;
    let unknownWithMatchSeen = 0;

    fc.assert(
      fc.property(
        arbScenarioWithMatch,
        arbMatchResult,
        arbVerdict,
        (
          scenario: Scenario & { match: RevivalEntry | null },
          directMatch: RevivalEntry | null,
          verdict: Verdict,
        ) => {
          // Matcher results from scanning a certificate against a registry, and arbitrary
          // matcher results, with both the certificate's own verdict and an arbitrary one.
          const cases: [Verdict, RevivalEntry | null][] = [
            [scenario.certificate.verdict, scenario.match],
            [verdict, scenario.match],
            [verdict, directMatch],
          ];
          for (const [v, match] of cases) {
            const state = resolveGraveState(v, match);
            const expectRevived = (v === "dead" || v === "at-risk") && match !== null;
            expect(state === "revived").toBe(expectRevived);
            // An unknown verdict stays unknown, with or without a match.
            if (v === "unknown") {
              expect(state).toBe("unknown");
              if (match !== null) unknownWithMatchSeen++;
            }
            if (expectRevived) revivedSeen++;
            else notRevivedSeen++;
          }

          // Req 13.4 on the scan path: a `matched` scenario always yields a Revival_Entry,
          // so a `dead` or `at-risk` verdict resolves to `revived`.
          if (scenario.kind === "matched") {
            expect(scenario.match).not.toBeNull();
            if (verdict === "dead" || verdict === "at-risk") {
              expect(resolveGraveState(verdict, scenario.match)).toBe("revived");
            }
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );

    // Both sides of the equivalence were exercised.
    expect(revivedSeen).toBeGreaterThan(0);
    expect(notRevivedSeen).toBeGreaterThan(0);
    expect(unknownWithMatchSeen).toBeGreaterThan(0);
  }, 30_000);

  // Feature: resurrection, Property 30: The resolver is total.
  // For all verdicts and Revival_Matcher results, the Grave_State_Resolver returns exactly
  // one Grave_State.
  // Req 13.7: FOR ALL Verdicts and Revival_Matcher results, THE Grave_State_Resolver SHALL
  // return exactly one Grave_State (totality).
  // **Validates: Requirements 13.7**
  it("Property 30: returns exactly one Grave_State for every verdict and matcher result", () => {
    const graveStates: readonly GraveState[] = ["dead", "at-risk", "unknown", "healthy", "revived"];
    const seen = new Set<GraveState>();

    fc.assert(
      fc.property(
        arbScenarioWithMatch,
        arbMatchResult,
        arbVerdict,
        arbRevivedRegistry,
        fc.string(),
        fc.option<string, null>(fc.oneof<fc.Arbitrary<string>[]>(arbSemver, fc.string()), {
          nil: null,
        }),
        (
          scenario: Scenario & { match: RevivalEntry | null },
          directMatch: RevivalEntry | null,
          verdict: Verdict,
          registry: RevivedRegistry,
          name: string,
          version: string | null,
        ) => {
          // Matcher results produced by the Revival_Matcher itself, including for arbitrary
          // names and resolved versions (null among them); the matcher must not throw either.
          const matched = attempt<RevivalEntry | null>(() => matchRevival(registry, name, version));
          expect(matched.threw).toBe(false);
          const arbitraryMatch: RevivalEntry | null = matched.threw ? null : matched.value;

          const cases: [Verdict, RevivalEntry | null][] = [
            [scenario.certificate.verdict, scenario.match],
            [verdict, scenario.match],
            [verdict, directMatch],
            [verdict, arbitraryMatch],
            [verdict, null],
          ];
          for (const [v, match] of cases) {
            const resolved = attempt<GraveState>(() => resolveGraveState(v, match));
            expect(resolved.threw).toBe(false);
            if (resolved.threw) continue;
            // Exactly one Grave_State: a single value from the five-member vocabulary.
            const state: unknown = resolved.value;
            expect(typeof state).toBe("string");
            expect(graveStates.filter((g: GraveState) => g === state)).toHaveLength(1);
            seen.add(resolved.value);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );

    // Every Grave_State was produced at least once across the run.
    expect([...seen].sort()).toEqual([...graveStates].sort());
  }, 30_000);

  // Feature: resurrection, Property 31: Matching requires an exact name and resolved-version match.
  // For all registries, names, and resolved versions, the Revival_Matcher returns an entry only
  // when some entry has the exact case-sensitive package name and an original version equal to
  // a non-null resolved version, and returns no match otherwise.
  // Req 13.1: WHEN a Death_Certificate's package name equals a Revival_Entry's package name and
  // the Death_Certificate's Resolved_Version equals the Revival_Entry's original version, THE
  // Revival_Matcher SHALL return that Revival_Entry.
  // Req 13.2: IF the Resolved_Version is null, or differs from the original version of the
  // Revival_Entry with the same package name, or no Revival_Entry has the package name, THEN
  // THE Revival_Matcher SHALL return no match.
  // Req 13.3: THE Revival_Matcher SHALL compare package names and versions as exact,
  // case-sensitive strings.
  // **Validates: Requirements 13.1, 13.2, 13.3**
  it("Property 31: matches only on an exact, case-sensitive name and non-null resolved version", () => {
    const ipNearMisses: readonly Query[] = [
      { name: "IP", resolvedVersion: "2.0.1" },
      { name: "Ip", resolvedVersion: "2.0.1" },
      { name: "ip ", resolvedVersion: "2.0.1" },
      { name: " ip", resolvedVersion: "2.0.1" },
      { name: "ip", resolvedVersion: "v2.0.1" },
      { name: "ip", resolvedVersion: "2.0.1 " },
      { name: "ip", resolvedVersion: " 2.0.1" },
      { name: "ip", resolvedVersion: "2.0.2" },
      { name: "ip", resolvedVersion: "2.0.0" },
      { name: "ip", resolvedVersion: "2.0" },
      { name: "ip", resolvedVersion: null },
    ];

    let hits = 0;
    let nearMissesRejected = 0;
    let otherVersionsRejected = 0;

    /** Checks one query against the specification and returns the matcher result. */
    function check(registry: RevivedRegistry, query: Query): RevivalEntry | null {
      const snapshot = JSON.stringify(registry);
      const actual = matchRevival(registry, query.name, query.resolvedVersion);
      const expected = expectedMatch(registry, query);

      // The result is exactly the specified entry: the registry's own object, or no match.
      expect(actual).toBe(expected);
      if (actual !== null) {
        // Req 13.1, 13.3: an exact, case-sensitive match on both fields, with a non-null version.
        expect(query.resolvedVersion).not.toBeNull();
        expect(actual.package).toBe(query.name);
        expect(actual.originalVersion).toBe(query.resolvedVersion);
        expect(registry.entries).toContain(actual);
      } else {
        // Req 13.2: no entry has both the exact name and the exact non-null version.
        const anyExact =
          query.resolvedVersion !== null &&
          registry.entries.some(
            (e: RevivalEntry) =>
              e.package === query.name && e.originalVersion === query.resolvedVersion,
          );
        expect(anyExact).toBe(false);
      }
      // The matcher never mutates the registry.
      expect(JSON.stringify(registry)).toBe(snapshot);
      return actual;
    }

    fc.assert(
      fc.property(
        arbRegistryQuery,
        arbScenario,
        arbRevivedRegistry,
        arbRevivalEntry,
        (
          generated: { kind: QueryKind; registry: RevivedRegistry; query: Query },
          scenario: Scenario,
          otherRegistry: RevivedRegistry,
          ipBase: RevivalEntry,
        ) => {
          // Queries derived from registry entries: exact hits, near misses, other versions.
          const result = check(generated.registry, generated.query);
          if (generated.kind === "exact") {
            // Req 13.1: an exact name and version always matches that entry.
            expect(result).not.toBeNull();
            hits++;
          } else if ((NEAR_MISS_KINDS as readonly QueryKind[]).includes(generated.kind)) {
            if (result === null) nearMissesRejected++;
          } else if (generated.kind === "other-version") {
            if (result === null) otherVersionsRejected++;
          }

          // Queries from scanned Death_Certificates, including null resolved versions.
          check(scenario.registry, {
            name: scenario.certificate.name,
            resolvedVersion: scenario.certificate.resolvedVersion,
          });
          if (scenario.kind === "matched") {
            expect(
              matchRevival(scenario.registry, scenario.certificate.name, scenario.certificate.resolvedVersion),
            ).not.toBeNull();
          }

          // The concrete `ip@2.0.1` entry and its near misses: case changes, `v` prefix,
          // whitespace, a different version of the same name, and an unresolved version.
          const { registry: ipRegistry, ip } = withIpEntry(otherRegistry, ipBase);
          expect(check(ipRegistry, { name: "ip", resolvedVersion: "2.0.1" })).toBe(ip);
          for (const miss of ipNearMisses) {
            expect(check(ipRegistry, miss)).toBeNull();
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );

    // Both sides of the equivalence were exercised by generated queries.
    expect(hits).toBeGreaterThan(0);
    expect(nearMissesRejected).toBeGreaterThan(0);
    expect(otherVersionsRejected).toBeGreaterThan(0);
  }, 30_000);

  // Feature: resurrection, Property 32: Grave state derivation leaves the certificate unchanged.
  // For all Death_Certificates and matcher results, resolving the Grave_State leaves the
  // certificate's verdict, dead score, and score reasons unchanged.
  // Req 13.9: THE Grave_State_Resolver SHALL leave the Death_Certificate's Verdict, Dead_Score,
  // and Score_Reasons unchanged.
  // **Validates: Requirements 13.9**
  it("Property 32: deriving the Grave_State leaves the Death_Certificate and registry unchanged", () => {
    let revivedSeen = 0;
    let notRevivedSeen = 0;

    fc.assert(
      fc.property(
        arbScenario,
        arbMatchResult,
        fc.array<DeathCertificate>(arbDeathCertificate, { maxLength: 4 }),
        (scenario: Scenario, directMatch: RevivalEntry | null, others: DeathCertificate[]) => {
          const { registry, certificate } = scenario;
          const certificateBefore = structuredClone<DeathCertificate>(certificate);
          const registryBefore = structuredClone<RevivedRegistry>(registry);
          const directMatchBefore = structuredClone<RevivalEntry | null>(directMatch);
          const certificates: DeathCertificate[] = [certificate, ...others];
          const certificatesBefore = structuredClone<DeathCertificate[]>(certificates);

          // Scan path on mutable inputs: match the certificate, resolve its Grave_State, and
          // build the revived-aware summary, which derives the Grave_State of every certificate.
          const match = matchRevival(registry, certificate.name, certificate.resolvedVersion);
          const state = resolveGraveState(certificate.verdict, match);
          resolveGraveState(certificate.verdict, directMatch);
          buildGraveSummary(certificates, [], registry);
          if (state === "revived") revivedSeen++;
          else notRevivedSeen++;

          // Req 13.9: the verdict, dead score, and score reasons are unchanged, even when the
          // Grave_State is `revived`.
          expect(certificate.verdict).toBe(certificateBefore.verdict);
          expect(certificate.deadScore).toBe(certificateBefore.deadScore);
          expect(certificate.scoreReasons).toEqual(certificateBefore.scoreReasons);
          // Nothing else about the certificates, the registry, or the matcher result changed.
          expect(certificate).toEqual(certificateBefore);
          expect(certificates).toEqual(certificatesBefore);
          expect(registry).toEqual(registryBefore);
          expect(directMatch).toEqual(directMatchBefore);

          // Deeply frozen copies: any write inside the derivation would throw (ES modules run
          // in strict mode), and the frozen derivation yields the same Grave_State.
          const frozenRegistry = deepFreeze<RevivedRegistry>(structuredClone<RevivedRegistry>(registry));
          const frozenCertificates = deepFreeze<DeathCertificate[]>(
            structuredClone<DeathCertificate[]>(certificates),
          );
          const frozenCertificate = frozenCertificates[0];
          expect(frozenCertificate).toBeDefined();
          if (frozenCertificate === undefined) return;
          const frozenDirect = deepFreeze<RevivalEntry | null>(
            structuredClone<RevivalEntry | null>(directMatch),
          );

          const frozenRun = attempt<GraveState>(() => {
            const m = matchRevival(
              frozenRegistry,
              frozenCertificate.name,
              frozenCertificate.resolvedVersion,
            );
            resolveGraveState(frozenCertificate.verdict, frozenDirect);
            buildGraveSummary(frozenCertificates, [], frozenRegistry);
            return resolveGraveState(frozenCertificate.verdict, m);
          });
          expect(frozenRun.threw).toBe(false);
          if (!frozenRun.threw) expect(frozenRun.value).toBe(state);
          expect(frozenCertificates).toEqual(certificatesBefore);
          expect(frozenRegistry).toEqual(registryBefore);
        },
      ),
      { numRuns: NUM_RUNS },
    );

    // Both revived and non-revived derivations were checked.
    expect(revivedSeen).toBeGreaterThan(0);
    expect(notRevivedSeen).toBeGreaterThan(0);
  }, 30_000);
});
