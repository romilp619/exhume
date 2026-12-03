// Unit tests for the Prove example selector and view model.
//
// Requirements: 5.1 (the bundled registry selects "ip"), 5.6 (the source is
// pure: it imports only ./types), 4.6 (counts use comma thousands separators).

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import registryData from "@/lib/revived/registry.generated.json";
import { parseRegistry } from "@/lib/revived/registry";

import {
  NO_CVES_FIXED_TEXT,
  PREFERRED_PROVE_PACKAGE,
  describeProveExample,
  formatCount,
  selectProveExample,
} from "./prove-example";

const SOURCE_FILE = path.resolve(import.meta.dirname, "prove-example.ts");

/** Removes block comments and whole-line or trailing `//` comments. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Every module specifier of an import, export-from or dynamic import. */
function moduleSpecifiers(code: string): string[] {
  const specifiers: string[] = [];
  for (const m of code.matchAll(/\b(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']/g)) {
    specifiers.push(m[1] ?? "");
  }
  for (const m of code.matchAll(/\bimport\s*["']([^"']+)["']/g)) specifiers.push(m[1] ?? "");
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    specifiers.push(m[1] ?? "");
  }
  return specifiers;
}

describe("prove-example.ts source (Req 5.6)", () => {
  const code = stripComments(readFileSync(SOURCE_FILE, "utf8"));

  it("imports only ./types", () => {
    expect(moduleSpecifiers(code)).toEqual(["./types"]);
  });

  it("has no React, Next, app/ or components/ import", () => {
    expect(code).not.toMatch(/["'](?:react|react-dom|next)(?:\/[^"']*)?["']/);
    expect(code).not.toMatch(/["'][^"']*\b(?:app|components)\/[^"']*["']/);
    expect(code).not.toMatch(/["']@\/(?:app|components)\b/);
  });

  it("makes no network call", () => {
    expect(code).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/);
  });
});

describe("bundled registry (Req 5.1, 4.6)", () => {
  const registry = parseRegistry(JSON.stringify(registryData));

  it("contains the revived packages the page relies on", () => {
    expect(registry.entries.map((e) => e.package)).toContain(PREFERRED_PROVE_PACKAGE);
  });

  it("selects ip 2.0.1 as the Prove example", () => {
    const entry = selectProveExample(registry);
    expect(entry).not.toBeNull();
    expect(entry?.package).toBe("ip");
    expect(entry?.originalVersion).toBe("2.0.1");
    expect(entry).toBe(registry.entries.find((e) => e.package === "ip"));
  });

  it("describes ip as 21 properties, 33,500 inputs and CVE-2024-29415", () => {
    const entry = selectProveExample(registry);
    if (entry === null) throw new Error("expected a Prove example");
    expect(describeProveExample(entry)).toEqual({
      packageName: "ip",
      originalVersion: "2.0.1",
      properties: "21",
      totalInputs: "33,500",
      cveIds: ["CVE-2024-29415"],
    });
  });

  it("describes an entry with no fixed CVEs with an empty id list", () => {
    const entry = registry.entries.find((e) => e.package === "querystring");
    if (entry === undefined) throw new Error("expected the querystring entry");
    expect(describeProveExample(entry)).toMatchObject({
      packageName: "querystring",
      properties: "3",
      totalInputs: "6,000",
      cveIds: [],
    });
    expect(NO_CVES_FIXED_TEXT).toBe("no CVEs fixed");
  });

  it("returns null for an empty registry", () => {
    expect(selectProveExample({ entries: [] })).toBeNull();
  });
});

describe("formatCount (Req 4.6)", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1,000"],
    [6000, "6,000"],
    [33500, "33,500"],
    [1234567, "1,234,567"],
  ])("formats %d as %s", (n, expected) => {
    expect(formatCount(n)).toBe(expected);
  });
});
