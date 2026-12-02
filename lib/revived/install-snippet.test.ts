import { describe, expect, it } from "vitest";
import { buildInstallSnippet } from "./install-snippet";
import type { RevivalEntry } from "./types";

function entry(overrides: Partial<RevivalEntry> = {}): RevivalEntry {
  return {
    package: "ip",
    originalVersion: "2.0.1",
    revivedVersion: "1.0.0",
    publishedName: "@exhume/ip",
    properties: 3,
    totalInputs: 3000,
    cvesFixed: [],
    behaviorChanges: [],
    crew: [],
    testedAt: "2026-12-01T10:00:00.000Z",
    gitCommit: "a".repeat(40),
    ...overrides,
  };
}

describe("buildInstallSnippet", () => {
  it("builds the alias dependency line and command for ip with the default scope", () => {
    expect(buildInstallSnippet(entry())).toEqual({
      dependencyLine: '"ip": "npm:@exhume/ip@1.0.0"',
      command: "npm install ip@npm:@exhume/ip@1.0.0",
    });
  });

  it("uses the scope__name rule for a scoped original name", () => {
    const snippet = buildInstallSnippet(entry({ package: "@foo/bar", revivedVersion: "2.3.4" }));
    expect(snippet).toEqual({
      dependencyLine: '"@foo/bar": "npm:@exhume/foo__bar@2.3.4"',
      command: "npm install @foo/bar@npm:@exhume/foo__bar@2.3.4",
    });
    expect(JSON.parse(`{${snippet.dependencyLine}}`)).toEqual({
      "@foo/bar": "npm:@exhume/foo__bar@2.3.4",
    });
  });

  it("JSON-escapes quotes and backslashes so the line stays valid JSON", () => {
    const version = '1.0.0-"beta"\\x';
    const snippet = buildInstallSnippet(entry({ package: "@foo/bar", revivedVersion: version }));
    expect(snippet.dependencyLine).toBe(
      '"@foo/bar": "npm:@exhume/foo__bar@1.0.0-\\"beta\\"\\\\x"',
    );
    expect(JSON.parse(`{${snippet.dependencyLine}}`)).toEqual({
      "@foo/bar": `npm:@exhume/foo__bar@${version}`,
    });
  });

  it("uses a passed scope instead of the Scope_Constant", () => {
    expect(buildInstallSnippet(entry(), "@acme")).toEqual({
      dependencyLine: '"ip": "npm:@acme/ip@1.0.0"',
      command: "npm install ip@npm:@acme/ip@1.0.0",
    });
    expect(buildInstallSnippet(entry({ package: "@foo/bar" }), "@acme").command).toBe(
      "npm install @foo/bar@npm:@acme/foo__bar@1.0.0",
    );
  });

  it("derives the Published_Name instead of reading the stored publishedName", () => {
    const snippet = buildInstallSnippet(entry({ publishedName: "@stale/ip" }));
    expect(snippet.dependencyLine).toBe('"ip": "npm:@exhume/ip@1.0.0"');
  });
});
