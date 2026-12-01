import { describe, expect, it } from "vitest";
import { VERDICT_RANK } from "./types";

describe("VERDICT_RANK", () => {
  it("orders healthy < at-risk < dead", () => {
    expect(VERDICT_RANK).toEqual({ healthy: 0, "at-risk": 1, dead: 2 });
    expect(VERDICT_RANK.healthy).toBeLessThan(VERDICT_RANK["at-risk"]);
    expect(VERDICT_RANK["at-risk"]).toBeLessThan(VERDICT_RANK.dead);
  });
});
