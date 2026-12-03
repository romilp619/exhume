import { describe, expect, it } from "vitest";
import { VERDICT_RANK, VERDICTS, isVerdict } from "./types";

describe("VERDICT_RANK", () => {
  it("orders healthy < unknown < at-risk < dead", () => {
    expect(VERDICT_RANK).toEqual({ healthy: 0, unknown: 1, "at-risk": 2, dead: 3 });
    expect(VERDICT_RANK.healthy).toBeLessThan(VERDICT_RANK.unknown);
    expect(VERDICT_RANK.unknown).toBeLessThan(VERDICT_RANK["at-risk"]);
    expect(VERDICT_RANK["at-risk"]).toBeLessThan(VERDICT_RANK.dead);
  });
});

describe("VERDICTS", () => {
  it("is the same set as the keys of VERDICT_RANK", () => {
    expect([...VERDICTS].sort()).toEqual(Object.keys(VERDICT_RANK).sort());
    expect(new Set(VERDICTS).size).toBe(VERDICTS.length);
  });
});

describe("isVerdict", () => {
  it("accepts exactly the four verdict strings", () => {
    for (const verdict of ["dead", "at-risk", "unknown", "healthy"]) {
      expect(isVerdict(verdict)).toBe(true);
    }
    expect(VERDICTS).toHaveLength(4);
  });

  it("rejects other strings and non-strings", () => {
    for (const value of ["mystery", "", "Dead", "revived", "at_risk", 0, null, undefined, {}, []]) {
      expect(isVerdict(value)).toBe(false);
    }
  });
});
