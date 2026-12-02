import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { REVIVED_PACKAGE_SCOPE } from "@/lib/revived/config";
import { toPublishedName } from "@/lib/revived/published-name";

const REVIVED_DIR = path.resolve(import.meta.dirname, "../..", "revived");

type ManifestMismatch = { folder: string; expected: string; actual: string };

/** Folder naming rule: `scope__name` is the scoped name `@scope/name`; anything else is unscoped. */
function originalNameFromFolder(folder: string): string {
  const sep = folder.indexOf("__");
  return sep > 0 ? `@${folder.slice(0, sep)}/${folder.slice(sep + 2)}` : folder;
}

/** Reads the `name` field, or describes why it could not be read. */
function readManifestName(file: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return "<unreadable or invalid JSON>";
  }
  if (typeof parsed === "object" && parsed !== null && "name" in parsed) {
    const { name } = parsed as { name: unknown };
    return typeof name === "string" ? name : `<non-string name: ${JSON.stringify(name)}>`;
  }
  return "<missing name>";
}

/** Every `<revivedDir>/*\/package.json` whose `name` is not the Published_Name for its folder. */
function findManifestMismatches(revivedDir: string, scope: string): ManifestMismatch[] {
  if (!existsSync(revivedDir)) return [];
  const mismatches: ManifestMismatch[] = [];
  for (const entry of readdirSync(revivedDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(revivedDir, entry.name, "package.json");
    if (!existsSync(manifest)) continue;
    const expected = toPublishedName(originalNameFromFolder(entry.name), scope);
    const actual = readManifestName(manifest);
    if (actual !== expected) mismatches.push({ folder: `revived/${entry.name}`, expected, actual });
  }
  return mismatches.sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
}

function describeMismatches(mismatches: ManifestMismatch[]): string {
  return mismatches
    .map((m) => `${m.folder}/package.json: expected name ${JSON.stringify(m.expected)}, actual ${JSON.stringify(m.actual)}`)
    .join("\n");
}

describe("revived/*/package.json names match the Published_Name", () => {
  it("every committed revived package uses the Published_Name for REVIVED_PACKAGE_SCOPE", () => {
    // Passes when revived/ is absent or holds no package.json yet.
    const mismatches = findManifestMismatches(REVIVED_DIR, REVIVED_PACKAGE_SCOPE);
    expect(mismatches, describeMismatches(mismatches)).toEqual([]);
  });

  it("derives the original name from the folder", () => {
    expect(originalNameFromFolder("ip")).toBe("ip");
    expect(originalNameFromFolder("querystring")).toBe("querystring");
    expect(originalNameFromFolder("foo__bar")).toBe("@foo/bar");
  });

  describe("on a temporary revived/ tree", () => {
    let tmp: string | undefined;
    afterEach(() => {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
      tmp = undefined;
    });

    function makeTree(manifests: Record<string, string | null>): string {
      tmp = mkdtempSync(path.join(os.tmpdir(), "exhume-revived-"));
      for (const [folder, text] of Object.entries(manifests)) {
        mkdirSync(path.join(tmp, folder));
        if (text !== null) writeFileSync(path.join(tmp, folder, "package.json"), text);
      }
      return tmp;
    }

    it("reports the folder, expected Published_Name, and actual name for each mismatch", () => {
      const dir = makeTree({
        ip: JSON.stringify({ name: toPublishedName("ip", "@scope-a") }),
        foo__bar: JSON.stringify({ name: "@scope-a/bar" }),
        querystring: "{ not json",
        "only-crew-log": null,
      });

      const mismatches = findManifestMismatches(dir, "@scope-a");

      expect(mismatches).toEqual([
        { folder: "revived/foo__bar", expected: "@scope-a/foo__bar", actual: "@scope-a/bar" },
        { folder: "revived/querystring", expected: "@scope-a/querystring", actual: "<unreadable or invalid JSON>" },
      ]);
      expect(describeMismatches(mismatches)).toContain(
        'revived/foo__bar/package.json: expected name "@scope-a/foo__bar", actual "@scope-a/bar"',
      );
    });

    it("flags every manifest when the scope changes", () => {
      const dir = makeTree({ ip: JSON.stringify({ name: toPublishedName("ip", "@scope-a") }) });
      expect(findManifestMismatches(dir, "@scope-b")).toEqual([
        { folder: "revived/ip", expected: "@scope-b/ip", actual: "@scope-a/ip" },
      ]);
    });

    it("returns no mismatch when the folder does not exist", () => {
      expect(findManifestMismatches(path.join(os.tmpdir(), "exhume-no-such-dir-xyz"), "@scope-a")).toEqual([]);
    });
  });
});
