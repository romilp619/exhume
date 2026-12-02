import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseCertificate } from "@/lib/revived/certificate";
import { buildRegistry, compareCodePoints, parseRegistry, parseRegistryResult, printRegistry } from "@/lib/revived/registry";
import type { EquivalenceCertificate } from "@/lib/revived/types";

/**
 * Committed-registry test (Requirement 12.12).
 *
 * Rebuilds the Revived_Registry from the committed `revived/<folder>/certificate.json`
 * files the same way `scripts/build-registry.ts` does (folders in code-point order, a
 * folder without a readable certificate is skipped, a certificate that does not parse is
 * left out) and fails when the printed result differs from the committed
 * `lib/revived/registry.generated.json`. Fix a failure by running `npm run build-registry`
 * and committing the result.
 */

const ROOT = path.resolve(import.meta.dirname, "../..");
const REVIVED_DIR = path.join(ROOT, "revived");
const REGISTRY_FILE = path.join(ROOT, "lib", "revived", "registry.generated.json");

function readTextOrNull(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function readCommittedCertificates(): EquivalenceCertificate[] {
  const folders = readdirSync(REVIVED_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(compareCodePoints);

  const certificates: EquivalenceCertificate[] = [];
  for (const folder of folders) {
    const text = readTextOrNull(path.join(REVIVED_DIR, folder, "certificate.json"));
    if (text === null) continue;
    const parsed = parseCertificate(text);
    if (parsed.ok) certificates.push(parsed.certificate);
  }
  return certificates;
}

describe("committed registry.generated.json", () => {
  const committed = readTextOrNull(REGISTRY_FILE);

  it("exists", () => {
    expect(committed, "lib/revived/registry.generated.json must be committed").not.toBeNull();
  });

  it("is byte-identical to the registry rebuilt from revived/*/certificate.json (run `npm run build-registry` if not)", () => {
    const rebuilt = printRegistry(buildRegistry(readCommittedCertificates()));
    expect(committed).toBe(rebuilt);
  });

  it("parses with parseRegistry", () => {
    const text = committed ?? "";
    const result = parseRegistryResult(text);
    expect(result.ok, result.ok ? "" : `${result.error.path}: ${result.error.message}`).toBe(true);
    expect(parseRegistry(text)).toEqual(result.ok ? result.registry : null);
  });
});
