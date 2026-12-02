import { describe, expect, expectTypeOf, it } from "vitest";
import type { Verdict as ScanVerdict } from "../types";
import { CREW_ORDER } from "./types";
import type { CrewAgent, EquivalenceCertificate, GraveState, Verdict } from "./types";

describe("CREW_ORDER", () => {
  it("lists the four Crew agents in Crew_Order", () => {
    expect(CREW_ORDER).toEqual(["Archaeologist", "Surgeon", "Exorcist", "Witness"]);
    expect(new Set(CREW_ORDER).size).toBe(4);
  });
});

describe("resurrection types", () => {
  it("re-exports the scan Verdict unchanged", () => {
    expectTypeOf<Verdict>().toEqualTypeOf<ScanVerdict>();
  });

  it("GraveState is the Verdict vocabulary plus revived", () => {
    expectTypeOf<GraveState>().toEqualTypeOf<ScanVerdict | "revived">();
  });

  it("CREW_ORDER elements are CrewAgent values", () => {
    expectTypeOf(CREW_ORDER[0]).toEqualTypeOf<CrewAgent>();
  });

  it("certificate schemaVersion is the literal 1", () => {
    expectTypeOf<EquivalenceCertificate["schemaVersion"]>().toEqualTypeOf<1>();
  });
});
