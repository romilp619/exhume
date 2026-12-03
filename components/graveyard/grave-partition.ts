import type { GraveState } from "@/lib/revived/types";
import type { DeathCertificate } from "@/lib/types";

export type GraveItem = { certificate: DeathCertificate; graveState: GraveState };

/** Splits Graves into non-healthy (`primary`) and healthy, both in input order. */
export function partitionGraves(items: readonly GraveItem[]): {
  primary: GraveItem[];
  healthy: GraveItem[];
} {
  const primary: GraveItem[] = [];
  const healthy: GraveItem[] = [];
  for (const item of items) {
    if (item.graveState === "healthy") {
      healthy.push(item);
    } else {
      primary.push(item);
    }
  }
  return { primary, healthy };
}

/** "<N> healthy, show all" when collapsed, "<N> healthy, hide" when expanded. */
export function healthyToggleLabel(count: number, expanded: boolean): string {
  return `${count} healthy, ${expanded ? "hide" : "show all"}`;
}
