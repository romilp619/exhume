import { describe, expect, it } from "vitest";
import { MAX_DEPENDENCIES, SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import { matchRevival } from "@/lib/revived/registry";

describe("@/ alias", () => {
  it("resolves @/lib/manifest-pipeline to the workspace root lib", () => {
    expect(MAX_DEPENDENCIES).toBeDefined();
    expect(SCAN_DEADLINE_MS).toBeDefined();
  });

  it("resolves @/lib/revived/registry to the workspace root lib", () => {
    expect(matchRevival).toBeDefined();
  });
});
