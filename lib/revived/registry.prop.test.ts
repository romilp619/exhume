import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { toPublishedName } from "@/lib/revived/published-name";
import {
  buildRegistry,
  buildRegistryWithReport,
  compareCodePoints,
  parseRegistry,
  parseRegistryResult,
  printRegistry,
} from "@/lib/revived/registry";
import {
  arbEquivalenceCertificate,
  arbFailureReason,
  arbPackageName,
  arbPassedCertificate,
  arbRevivedRegistry,
  arbValidScope,
} from "@/lib/revived/revived.arbitraries";
import type { EquivalenceCertificate, RevivedRegistry } from "@/lib/revived/types";

const NUM_RUNS = 100;

/**
 * Lists of valid Equivalence_Certificates in which package names collide often:
 * each certificate either keeps its own generated name or takes one from a
 * small shared pool, so most lists contain some name on two or more
 * certificates, with any mix of `passed` true and false.
 */
const arbCertificateList: fc.Arbitrary<EquivalenceCertificate[]> = fc
  .tuple(
    fc.uniqueArray(arbPackageName, { minLength: 1, maxLength: 3 }),
    fc.array(
      fc.tuple(arbEquivalenceCertificate, fc.option(fc.nat(), { nil: undefined, freq: 3 })),
      { maxLength: 8 },
    ),
  )
  .map(([pool, items]) =>
    items.map(([certificate, pick]) => {
      // `freq: 3` makes `undefined` (keep the own name) about one time in three.
      if (pick === undefined) return certificate;
      const name = pool[pick % pool.length] ?? certificate.package;
      return { ...certificate, package: name };
    }),
  );

/** The scope argument: omitted (the Scope_Constant) or any Valid_Scope. */
const arbScopeArg: fc.Arbitrary<string | undefined> = fc.option(arbValidScope, {
  nil: undefined,
});

describe("buildRegistry (property)", () => {
  // Feature: resurrection, Property 25: Only passed certificates become entries, each faithful to its certificate.
  // For all lists of Equivalence_Certificates, every Revival_Entry in the result corresponds
  // to exactly one input certificate with `passed` true and carries field values equal to
  // that certificate (and no two certificates with the same package name produce any entry).
  // **Validates: Requirements 12.3, 12.5, 12.8**
  it("includes only passed, non-duplicated certificates, each entry equal to its certificate", () => {
    fc.assert(
      fc.property(arbCertificateList, arbScopeArg, (certificates, scope) => {
        const registry = buildRegistry(certificates, scope);
        const report = buildRegistryWithReport(certificates, scope);

        // Both builder entry points return the same registry.
        expect(report.registry).toEqual(registry);

        const countByName = new Map<string, number>();
        for (const c of certificates) {
          countByName.set(c.package, (countByName.get(c.package) ?? 0) + 1);
        }

        for (const entry of registry.entries) {
          // Exactly one input certificate names this package (Req 12.5, 12.8).
          const sources = certificates.filter((c) => c.package === entry.package);
          expect(sources).toHaveLength(1);
          const source = sources[0];
          if (source === undefined) throw new Error("unreachable: one source certificate");

          // That certificate passed (Req 12.3).
          expect(source.passed).toBe(true);

          // Every copied field equals the certificate's value (Req 12.8), and the
          // Published_Name comes from the Published_Name_Builder for the same scope.
          expect(entry).toEqual({
            package: source.package,
            originalVersion: source.originalVersion,
            revivedVersion: source.revivedVersion,
            publishedName: toPublishedName(source.package, scope),
            properties: source.properties,
            totalInputs: source.totalInputs,
            cvesFixed: source.cvesFixed,
            behaviorChanges: source.behaviorChanges,
            crew: source.crew,
            testedAt: source.testedAt,
            gitCommit: source.gitCommit,
          });
        }

        // No entry exists for a package name on two or more certificates, whatever
        // their `passed` values, and each such name is reported as a duplicate (Req 12.5).
        const duplicated = [...countByName].filter(([, n]) => n >= 2).map(([name]) => name);
        for (const name of duplicated) {
          expect(registry.entries.some((e) => e.package === name)).toBe(false);
          expect(report.duplicates).toContain(name);
        }
        expect(new Set(report.duplicates)).toEqual(new Set(duplicated));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 26: The registry is independent of input order.
  // For all lists of Equivalence_Certificates, building the registry from any permutation
  // of the list produces the same registry (entries in package-name code-point order).
  // **Validates: Requirements 12.7, 12.9**
  it("produces the same registry, in code-point order, for any permutation of the input", () => {
    // A certificate list paired with a full-length shuffle of the same list.
    const arbListAndPermutation = arbCertificateList.chain((certificates) =>
      fc.tuple(
        fc.constant(certificates),
        fc.shuffledSubarray(certificates, {
          minLength: certificates.length,
          maxLength: certificates.length,
        }),
      ),
    );

    fc.assert(
      fc.property(arbListAndPermutation, arbScopeArg, ([certificates, permuted], scope) => {
        // The shuffle is a true permutation: same length, same elements.
        expect(permuted).toHaveLength(certificates.length);

        const registry = buildRegistry(certificates, scope);
        const permutedRegistry = buildRegistry(permuted, scope);

        // Same registry, and the same printed text (Req 12.9).
        expect(permutedRegistry).toEqual(registry);
        expect(printRegistry(permutedRegistry)).toBe(printRegistry(registry));

        // The build report (exclusions and duplicates) is order-independent too.
        expect(buildRegistryWithReport(permuted, scope)).toEqual(
          buildRegistryWithReport(certificates, scope),
        );

        // Entries are in strictly increasing package-name code-point order (Req 12.7).
        const names = registry.entries.map((e) => e.package);
        for (let i = 1; i < names.length; i++) {
          const prev = names[i - 1];
          const curr = names[i];
          if (prev === undefined || curr === undefined) throw new Error("unreachable: index in range");
          expect(compareCodePoints(prev, curr)).toBeLessThan(0);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 27: Printing then parsing the registry round-trips.
  // For all Revived_Registries, `parseRegistry(printRegistry(r))` equals `r`.
  // **Validates: Requirements 12.10**
  it("parses the printed registry back to an equal registry", () => {
    // Registries drawn directly, and registries produced by the Registry_Builder
    // from generated certificates (with the default or a generated scope).
    const arbRegistry: fc.Arbitrary<RevivedRegistry> = fc.oneof(
      arbRevivedRegistry,
      fc
        .tuple(arbCertificateList, arbScopeArg)
        .map(([certificates, scope]) => buildRegistry(certificates, scope)),
    );

    fc.assert(
      fc.property(arbRegistry, (registry) => {
        const text = printRegistry(registry);

        const result = parseRegistryResult(text);
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(`unexpected parse error: ${result.error.message}`);
        expect(result.registry).toStrictEqual(registry);

        expect(parseRegistry(text)).toStrictEqual(registry);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 28: The registry builder is total.
  // For all lists of Equivalence_Certificates, including the empty list, `buildRegistry`
  // returns a result without throwing.
  // **Validates: Requirements 12.11**
  it("returns a well-formed registry without throwing for every certificate list", () => {
    /** A valid certificate with `passed` false and at least one Failure_Reason. */
    const arbFailingCertificate: fc.Arbitrary<EquivalenceCertificate> = fc
      .tuple(arbEquivalenceCertificate, fc.array(arbFailureReason, { minLength: 1, maxLength: 3 }))
      .map(([c, failureReasons]) => ({ ...c, passed: false, failureReasons }));

    /** Every certificate names the same package, so every name is a duplicate. */
    const arbAllDuplicates: fc.Arbitrary<EquivalenceCertificate[]> = fc
      .tuple(
        arbPackageName,
        fc.array(fc.oneof(arbEquivalenceCertificate, arbPassedCertificate), {
          minLength: 2,
          maxLength: 5,
        }),
      )
      .map(([name, certificates]) => certificates.map((c) => ({ ...c, package: name })));

    const arbAnyCertificateList: fc.Arbitrary<EquivalenceCertificate[]> = fc.oneof(
      fc.constant<EquivalenceCertificate[]>([]),
      arbCertificateList,
      fc.array(arbFailingCertificate, { minLength: 1, maxLength: 6 }),
      fc.array(arbPassedCertificate, { maxLength: 6 }),
      arbAllDuplicates,
    );

    fc.assert(
      fc.property(arbAnyCertificateList, arbScopeArg, (certificates, scope) => {
        let registry: RevivedRegistry | undefined;
        expect(() => {
          registry = buildRegistry(certificates, scope);
        }).not.toThrow();
        expect(() => buildRegistryWithReport(certificates, scope)).not.toThrow();
        if (registry === undefined) throw new Error("unreachable: buildRegistry returned");

        // A well-formed registry: an entries array, at most one entry per input
        // certificate, each a passed input's package with a Published_Name from
        // the Published_Name_Builder, in strictly increasing code-point order.
        expect(Array.isArray(registry.entries)).toBe(true);
        expect(registry.entries.length).toBeLessThanOrEqual(certificates.length);
        for (const entry of registry.entries) {
          expect(certificates.some((c) => c.package === entry.package && c.passed)).toBe(true);
          expect(entry.publishedName).toBe(toPublishedName(entry.package, scope));
        }
        for (let i = 1; i < registry.entries.length; i++) {
          const prev = registry.entries[i - 1];
          const curr = registry.entries[i];
          if (prev === undefined || curr === undefined) throw new Error("unreachable: index in range");
          expect(compareCodePoints(prev.package, curr.package)).toBeLessThan(0);
        }

        // The result is a Revived_Registry the parser accepts.
        expect(parseRegistryResult(printRegistry(registry)).ok).toBe(true);

        // Edge cases: no certificates or no passed certificates give no entries.
        if (certificates.every((c) => !c.passed)) expect(registry.entries).toEqual([]);
        // Every certificate naming one package: all duplicates, no entries.
        if (certificates.length >= 2 && new Set(certificates.map((c) => c.package)).size === 1) {
          expect(registry.entries).toEqual([]);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
