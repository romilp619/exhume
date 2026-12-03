/**
 * Documentation drift test: the steering documents and the MCP README must
 * describe the `unknown` verdict and the client scan timeout that the code uses.
 *
 * Validates: Requirements 2.1, 2.3, 2.9
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CLIENT_TIMEOUT_MS } from "@/components/scan/scan-client";
import { VERDICT_LABEL } from "@/components/graveyard/drawer-format";
import { classify } from "@/lib/scoring/classify";
import type { RiskSignals } from "@/lib/types";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (...segments: string[]): string => readFileSync(path.join(ROOT, ...segments), "utf-8");

/** Table rows (trimmed lines that start with `|`) that contain `needle`. */
function rowsContaining(markdown: string, needle: string): string[] {
  return markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|") && line.includes(needle));
}

const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";
const UNKNOWN_LABEL = "Unknown - data unavailable";

const NOTHING_KNOWN: RiskSignals = {
  deprecated: { known: false },
  versionDeprecated: { known: false },
  archived: { known: false },
  vulnsNoFix: { known: false },
  vulnsWithFix: { known: false },
  highestSeverity: { known: false },
  daysSincePublish: { known: false },
  daysSincePush: { known: false },
  weeklyDownloads: { known: false },
  maintainerCount: { known: false },
};

describe("documentation matches the unknown verdict", () => {
  it("the label in the docs is the label the UI shows", () => {
    expect(VERDICT_LABEL.unknown).toBe(UNKNOWN_LABEL);
  });

  it("the not_found reason in the docs is the reason classify returns", () => {
    const { reason } = classify(NOTHING_KNOWN, 0, null, { cause: "not_found" });
    expect(reason).toBe(NOT_FOUND_REASON);
  });

  describe("product.md", () => {
    const product = read(".kiro", "steering", "product.md");

    it("has an Unknown row with a grey grave that mentions a package not found", () => {
      const rows = rowsContaining(product, "| Unknown |");
      expect(rows).toHaveLength(1);
      const cells = (rows[0] as string).split("|").slice(1, -1).map((cell) => cell.trim());
      expect(cells[0]).toBe("Unknown");
      expect(cells[1]).toBe("Grey grave");
      expect(cells[2]).toContain("not found");
      expect(cells[2]).toContain("Never shown as healthy");
    });

    it("states the plain-text label", () => {
      expect(product).toContain(`"${UNKNOWN_LABEL}"`);
    });

    it("says healthy means the package was actually checked", () => {
      const rows = rowsContaining(product, "| Healthy |");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toContain("actually checked");
    });

    it("lists the never-show-a-safe-verdict-without-data principle", () => {
      expect(product).toContain("Never show a safe verdict that no data supports");
    });
  });

  describe("tech.md", () => {
    const tech = read(".kiro", "steering", "tech.md");

    it("has one client timeout row that states the current value", () => {
      const rows = rowsContaining(tech, "CLIENT_TIMEOUT_MS");
      expect(rows).toHaveLength(1);
      const cells = (rows[0] as string).split("|").slice(1, -1).map((cell) => cell.trim());
      expect(cells[0]).toBe("Client scan timeout");
      expect(cells[1]).toBe(`${CLIENT_TIMEOUT_MS / 1000} s`);
      expect(cells[2]).toContain("components/scan/scan-client.ts");
    });

    it("says a failed or empty npm lookup is classified as unknown", () => {
      expect(tech).toMatch(/failed or empty npm lookup[^.]*never classified as healthy/);
      expect(tech).toContain("`unknown`");
    });
  });

  describe("mcp/graveyard-mcp/README.md", () => {
    const readme = read("mcp", "graveyard-mcp", "README.md");

    it("lists unknown among the graveState values", () => {
      expect(readme).toMatch(/`graveState` is one of five values:[^\n]*`unknown`/);
    });

    it("shows summary.unknown and the six-way partition", () => {
      expect(readme).toContain('"unknown": 0');
      expect(readme).toContain("dead + atRisk + unknown + healthy + revived + unscanned");
    });

    it("contains the exact not_found reason", () => {
      expect(readme).toContain(NOT_FOUND_REASON);
    });
  });
});
