import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { REVIVED_PACKAGE_SCOPE } from "@/lib/revived/config";
import { isValidScope } from "@/lib/revived/published-name";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** Folders whose source files must not hard-code the scope (Req 24.5). */
const SCANNED_DIRS = ["lib", "app", "components", "scripts"] as const;

/** The only non-test source file allowed to contain the scope literal. */
const SCOPE_CONSTANT_FILE = "lib/revived/config.ts";

/** Built from parts so the needle itself is obviously intentional here. */
const SCOPE_LITERAL = ["@", "exhume"].join("");

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIPPED_DIRS = new Set(["node_modules", ".next"]);

/**
 * A test file is a `*.test.*` file (covers `*.prop.test.ts` and `*.test.tsx`),
 * a `*.arbitraries.ts` generator module used only by tests, or anything under
 * a `__fixtures__` folder.
 */
function isTestFile(relPath: string): boolean {
  const segments = relPath.split("/");
  const base = segments[segments.length - 1] ?? "";
  return (
    segments.includes("__fixtures__") ||
    /\.test\.[cm]?[jt]sx?$/.test(base) ||
    /\.arbitraries\.[cm]?[jt]sx?$/.test(base)
  );
}

/** Repository-relative, `/`-separated paths of every source file in `dir`. */
function listSourceFiles(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
        out.push(path.relative(ROOT, full).split(path.sep).join("/"));
      }
    }
  };
  walk(abs);
  return out;
}

function containsScopeLiteral(relPath: string): boolean {
  return readFileSync(path.join(ROOT, relPath), "utf8").includes(SCOPE_LITERAL);
}

describe("REVIVED_PACKAGE_SCOPE", () => {
  it("is a Valid_Scope", () => {
    expect(
      isValidScope(REVIVED_PACKAGE_SCOPE),
      `REVIVED_PACKAGE_SCOPE ${JSON.stringify(REVIVED_PACKAGE_SCOPE)} is not a Valid_Scope`,
    ).toBe(true);
  });
});

describe("scope literal appears only in the Scope_Constant", () => {
  const allFiles = SCANNED_DIRS.flatMap(listSourceFiles);

  it("scans the source tree and detects the literal in the Scope_Constant file", () => {
    // Guards against a vacuous pass: the walker must find files, and the
    // matcher must see the literal in the one file allowed to hold it.
    expect(allFiles.length).toBeGreaterThan(0);
    expect(allFiles).toContain(SCOPE_CONSTANT_FILE);
    expect(containsScopeLiteral(SCOPE_CONSTANT_FILE)).toBe(true);
  });

  it("classifies test files", () => {
    expect(isTestFile("lib/revived/config.test.ts")).toBe(true);
    expect(isTestFile("lib/scan.prop.test.ts")).toBe(true);
    expect(isTestFile("components/graveyard/Grave.test.tsx")).toBe(true);
    expect(isTestFile("lib/scoring/risk-signals.arbitraries.ts")).toBe(true);
    expect(isTestFile("lib/__fixtures__/haunted-example/transport.ts")).toBe(true);
    expect(isTestFile("lib/revived/registry.ts")).toBe(false);
    expect(isTestFile("scripts/certify.ts")).toBe(false);
  });

  it(`no source file in ${SCANNED_DIRS.join(", ")} other than ${SCOPE_CONSTANT_FILE} and test files contains it`, () => {
    const offenders = allFiles
      .filter((f) => f !== SCOPE_CONSTANT_FILE && !isTestFile(f))
      .filter(containsScopeLiteral);
    expect(
      offenders,
      `These files hard-code ${SCOPE_LITERAL}; import REVIVED_PACKAGE_SCOPE or use toPublishedName instead:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
