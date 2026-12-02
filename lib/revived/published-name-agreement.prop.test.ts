import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { buildInstallSnippet } from "@/lib/revived/install-snippet";
import { buildRegistry } from "@/lib/revived/registry";
import { arbPassedCertificate, arbValidScope } from "@/lib/revived/revived.arbitraries";
import type { EquivalenceCertificate, InstallSnippet, RevivalEntry } from "@/lib/revived/types";

const NUM_RUNS = 100;

/** No scope argument (the Scope_Constant applies) or a custom Valid_Scope. */
const arbOptionalScope: fc.Arbitrary<string | undefined> = fc.option<string, undefined>(
  arbValidScope,
  { nil: undefined },
);

/** Passed certificates with distinct package names, so each one becomes a Revival_Entry. */
const arbPassedCertificates: fc.Arbitrary<EquivalenceCertificate[]> =
  fc.uniqueArray<EquivalenceCertificate, string>(arbPassedCertificate, {
    selector: (c) => c.package,
    minLength: 1,
    maxLength: 5,
  });

/** Removes `prefix` and `suffix` from `text`, failing the test when either is absent. */
function between(text: string, prefix: string, suffix: string): string {
  expect(text.startsWith(prefix)).toBe(true);
  expect(text.endsWith(suffix)).toBe(true);
  expect(text.length).toBeGreaterThanOrEqual(prefix.length + suffix.length);
  return text.slice(prefix.length, text.length - suffix.length);
}

/** The Published_Name in the dependency line `"<name>": "npm:<Published_Name>@<Revived_Version>"`. */
function publishedNameFromDependencyLine(snippet: InstallSnippet, entry: RevivalEntry): string {
  const parsed: unknown = JSON.parse(`{${snippet.dependencyLine}}`);
  expect(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)).toBe(true);
  const record = parsed as Record<string, unknown>;
  expect(Object.getOwnPropertyNames(record)).toEqual([entry.package]);
  const value = record[entry.package];
  expect(typeof value).toBe("string");
  return between(value as string, "npm:", `@${entry.revivedVersion}`);
}

/** The Published_Name in the command `npm install <name>@npm:<Published_Name>@<Revived_Version>`. */
function publishedNameFromCommand(snippet: InstallSnippet, entry: RevivalEntry): string {
  return between(
    snippet.command,
    `npm install ${entry.package}@npm:`,
    `@${entry.revivedVersion}`,
  );
}

describe("Published_Name agreement between registry and install snippet (property)", () => {
  // Feature: resurrection, Property 2: Registry and install snippet agree on the Published_Name.
  // For any Valid_Scope and any original name accepted by the Package_Name_Validator, the
  // Published_Name written into the install-snippet dependency line equals the `publishedName`
  // of the Revival_Entry the Registry_Builder produces for the same name and scope.
  // **Validates: Requirements 24.7**
  it("writes the registry entry's publishedName into the dependency line and the command", () => {
    fc.assert(
      fc.property(arbPassedCertificates, arbOptionalScope, (certificates, scope) => {
        const registry = buildRegistry(certificates, scope);
        expect(registry.entries).toHaveLength(certificates.length);

        for (const entry of registry.entries) {
          const snippet = buildInstallSnippet(entry, scope);
          expect(publishedNameFromDependencyLine(snippet, entry)).toBe(entry.publishedName);
          expect(publishedNameFromCommand(snippet, entry)).toBe(entry.publishedName);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
