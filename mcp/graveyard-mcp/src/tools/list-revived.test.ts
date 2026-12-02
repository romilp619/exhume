import { describe, expect, it } from "vitest";
import type { RevivalEntry, RevivedRegistry } from "@/lib/revived/types";
import { NO_REVIVED_MESSAGE, shapeListRevived } from "./list-revived";

function entry(name: string): RevivalEntry {
  return {
    package: name,
    originalVersion: "1.0.0",
    revivedVersion: "1.0.1",
    publishedName: `@exhume/${name}`,
    properties: 3,
    totalInputs: 300,
    cvesFixed: [{ id: "CVE-1", summary: "bad" }],
    behaviorChanges: [],
    crew: [],
    testedAt: "2025-01-02",
    gitCommit: "abc123",
  };
}

describe("shapeListRevived", () => {
  it("returns count and declared fields in registry order", () => {
    const registry: RevivedRegistry = { entries: [entry("a"), entry("b")] };
    const result = shapeListRevived(registry);
    expect(result.count).toBe(2);
    expect(result.message).toBeUndefined();
    expect(result.entries.map((e) => e.package)).toEqual(["a", "b"]);
    expect(result.entries[0]).toEqual({
      package: "a",
      originalVersion: "1.0.0",
      revivedVersion: "1.0.1",
      publishedName: "@exhume/a",
      properties: 3,
      totalInputs: 300,
      cvesFixed: [{ id: "CVE-1", summary: "bad" }],
      testedAt: "2025-01-02",
    });
  });

  it("reports an empty registry with count 0 and a statement", () => {
    expect(shapeListRevived({ entries: [] })).toEqual({
      count: 0,
      entries: [],
      message: NO_REVIVED_MESSAGE,
    });
    expect(NO_REVIVED_MESSAGE).toBe("No packages have been revived yet");
  });
});
