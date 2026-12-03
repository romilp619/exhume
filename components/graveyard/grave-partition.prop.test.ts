import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { GraveState } from "@/lib/revived/types";
import type { DeathCertificate } from "@/lib/types";
import { healthyToggleLabel, partitionGraves, type GraveItem } from "./grave-partition";

const GRAVE_STATES: readonly GraveState[] = ["dead", "at-risk", "unknown", "healthy", "revived"];

/** Minimal GraveItem: partitioning only reads `graveState`; `id` makes each item distinct. */
const graveItemArb: fc.Arbitrary<GraveItem> = fc
  .record({
    id: fc.integer(),
    graveState: fc.constantFrom(...GRAVE_STATES),
  })
  .map(({ id, graveState }) => ({
    certificate: { id } as unknown as DeathCertificate,
    graveState,
  }));

const graveItemsArb = fc.array(graveItemArb, { maxLength: 40 });

describe("grave-partition properties", () => {
  // Feature: moonlit-graveyard-ui, Property 5: Partition preserves order and separates healthy Graves
  // **Validates: Requirements 1.6, 8.1, 8.2, 8.4**
  it("Property 5: partition preserves order and separates healthy Graves", () => {
    fc.assert(
      fc.property(graveItemsArb, (items) => {
        const { primary, healthy } = partitionGraves(items);

        // primary has no healthy items; healthy has only healthy items
        expect(primary.every((i) => i.graveState !== "healthy")).toBe(true);
        expect(healthy.every((i) => i.graveState === "healthy")).toBe(true);

        // both equal the input filtered, in input order, with the same references
        const expectedPrimary = items.filter((i) => i.graveState !== "healthy");
        const expectedHealthy = items.filter((i) => i.graveState === "healthy");
        expect(primary.length).toBe(expectedPrimary.length);
        expect(healthy.length).toBe(expectedHealthy.length);
        primary.forEach((item, idx) => expect(item).toBe(expectedPrimary[idx]));
        healthy.forEach((item, idx) => expect(item).toBe(expectedHealthy[idx]));

        // nothing lost or duplicated: together a permutation of the input
        expect(primary.length + healthy.length).toBe(items.length);
        const combined = new Set<GraveItem>([...primary, ...healthy]);
        expect(combined.size).toBe(items.length);
        for (const item of items) expect(combined.has(item)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: moonlit-graveyard-ui, Property 6: Healthy_Toggle text
  // **Validates: Requirements 8.1, 8.4, 8.5**
  it("Property 6: Healthy_Toggle text", () => {
    const countArb = fc.oneof(fc.nat(1000), fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }));
    fc.assert(
      fc.property(countArb, (count) => {
        const collapsed = healthyToggleLabel(count, false);
        const expanded = healthyToggleLabel(count, true);

        expect(collapsed).toBe(`${count} healthy, show all`);
        expect(expanded).toBe(`${count} healthy, hide`);
        expect(collapsed).toContain(String(count));
        expect(expanded).toContain(String(count));
      }),
      { numRuns: 200 },
    );
  });
});
