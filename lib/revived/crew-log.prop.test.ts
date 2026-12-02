import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  appendCrewLogEntry,
  formatCrewLog,
  formatCrewLogEntry,
  isValidCrewLogEntry,
  parseCrewLog,
} from "@/lib/revived/crew-log";
import { arbValidCrewLogEntries, arbValidCrewLogEntry } from "@/lib/revived/revived.arbitraries";
import type { CrewLogEntry } from "@/lib/revived/types";

const NUM_RUNS = 100;

// ---------------------------------------------------------------------------
// Arbitraries for Crew_Log text (shared by the parser properties in this file)
// ---------------------------------------------------------------------------

/** Lines that look like parts of a Crew_Log_Entry block, valid or slightly off. */
const arbCrewLikeLine: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "",
    " ",
    "\r",
    "# Crew Log",
    "## Crew entry",
    "## Crew entry ",
    "## crew entry",
    "Agent: Surgeon",
    "Agent: Surgeon ",
    "Agent: Necromancer",
    "Agent:",
    "Date: 2026-12-01",
    "Date: 2026-02-30",
    "Date: 2026-12-01 ",
    "Inputs:",
    "Inputs: ",
    "Outputs:",
    "- revived/ip/src/index.ts",
    "- ",
    "-  leading-space",
    "-revived/ip/package.json",
    "Summary: ported to strict TypeScript",
    "Summary: ",
    `Summary: ${"y".repeat(201)}`,
  ),
  fc.string({ maxLength: 30 }),
  fc.string({ unit: "binary", maxLength: 30 }),
);

/** One edit applied to the lines of a formatted Crew_Log. */
type LineMutation =
  | { kind: "insert"; at: number; line: string }
  | { kind: "delete"; at: number }
  | { kind: "replace"; at: number; line: string }
  | { kind: "duplicate"; at: number }
  | { kind: "swap"; at: number; with: number }
  | { kind: "append-char"; at: number; text: string };

const arbLineMutation: fc.Arbitrary<LineMutation> = fc.oneof(
  fc.record({ kind: fc.constant("insert" as const), at: fc.nat(), line: arbCrewLikeLine }),
  fc.record({ kind: fc.constant("delete" as const), at: fc.nat() }),
  fc.record({ kind: fc.constant("replace" as const), at: fc.nat(), line: arbCrewLikeLine }),
  fc.record({ kind: fc.constant("duplicate" as const), at: fc.nat() }),
  fc.record({ kind: fc.constant("swap" as const), at: fc.nat(), with: fc.nat() }),
  fc.record({
    kind: fc.constant("append-char" as const),
    at: fc.nat(),
    text: fc.constantFrom(" ", "\r", "\r\r", "\t", "x", "\u00a0"),
  }),
);

function applyMutation(lines: string[], m: LineMutation): string[] {
  const out = [...lines];
  const n = out.length;
  if (m.kind === "insert") {
    out.splice(m.at % (n + 1), 0, m.line);
    return out;
  }
  if (n === 0) return out;
  const i = m.at % n;
  switch (m.kind) {
    case "delete":
      out.splice(i, 1);
      break;
    case "replace":
      out[i] = m.line;
      break;
    case "duplicate":
      out.splice(i, 0, out[i] ?? "");
      break;
    case "swap": {
      const j = m.with % n;
      const a = out[i] ?? "";
      out[i] = out[j] ?? "";
      out[j] = a;
      break;
    }
    case "append-char":
      out[i] = `${out[i] ?? ""}${m.text}`;
      break;
  }
  return out;
}

/** How line endings are written back after mutation. */
const arbLineEnding: fc.Arbitrary<"lf" | "crlf" | "mixed" | "cr-only"> = fc.constantFrom(
  "lf",
  "crlf",
  "mixed",
  "cr-only",
);

function joinLines(lines: string[], ending: "lf" | "crlf" | "mixed" | "cr-only"): string {
  switch (ending) {
    case "lf":
      return lines.join("\n");
    case "crlf":
      return lines.join("\r\n");
    case "cr-only":
      return lines.join("\r");
    case "mixed":
      return lines.map((l, i) => (i % 2 === 0 ? `${l}\r\n` : `${l}\n`)).join("");
  }
}

/** Formatted Crew_Logs with line edits, CRLF or mixed endings, and junk around them. */
const arbNearValidCrewLogText: fc.Arbitrary<string> = fc
  .tuple(
    arbValidCrewLogEntries,
    fc.array(arbLineMutation, { maxLength: 6 }),
    arbLineEnding,
    fc.string({ maxLength: 20 }),
    fc.string({ maxLength: 20 }),
  )
  .map(([entries, mutations, ending, prefix, suffix]) => {
    const lines = mutations.reduce(applyMutation, formatCrewLog(entries).split("\n"));
    return `${prefix}${joinLines(lines, ending)}${suffix}`;
  });

/** Arbitrary text: plain strings, Unicode strings, crew-like line soup, and near-valid logs. */
const arbCrewLogText: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.string({ unit: "binary", maxLength: 200 }),
  fc
    .tuple(fc.array(arbCrewLikeLine, { maxLength: 20 }), arbLineEnding)
    .map(([lines, ending]) => joinLines(lines, ending)),
  arbNearValidCrewLogText,
);

function isCrewLogEntryShape(value: unknown): value is CrewLogEntry {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.agent === "string" &&
    typeof v.date === "string" &&
    typeof v.summary === "string" &&
    Array.isArray(v.inputs) &&
    v.inputs.every((p) => typeof p === "string") &&
    Array.isArray(v.outputs) &&
    v.outputs.every((p) => typeof p === "string")
  );
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("crew log parser properties", () => {
  // Feature: resurrection, Property 5: For all strings, parseCrewLog returns a list of Valid_Crew_Log_Entries without throwing.
  it("Property 5: The crew log parser is total", () => {
    // **Validates: Requirements 22.6**
    fc.assert(
      fc.property(arbCrewLogText, (text) => {
        let result: unknown;
        expect(() => {
          result = parseCrewLog(text);
        }).not.toThrow();
        expect(Array.isArray(result)).toBe(true);
        for (const entry of result as unknown[]) {
          expect(isCrewLogEntryShape(entry)).toBe(true);
          expect(isValidCrewLogEntry(entry as CrewLogEntry)).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 6: For any Valid_Crew_Log_Entry e, parseCrewLog(formatCrewLogEntry(e)) is a list containing exactly e.
  it("Property 6: Formatting then parsing one entry round-trips", () => {
    // **Validates: Requirements 22.7**
    fc.assert(
      fc.property(arbValidCrewLogEntry, (entry) => {
        expect(parseCrewLog(formatCrewLogEntry(entry))).toEqual([entry]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 7: For any list of Valid_Crew_Log_Entries, parseCrewLog(formatCrewLog(list)) equals the input list in the same order.
  it("Property 7: Formatting then parsing a list round-trips", () => {
    // **Validates: Requirements 22.8**
    // arbValidCrewLogEntries already yields empty lists; `fc.constant([])` makes the empty case certain.
    const arbList = fc.oneof(fc.constant<CrewLogEntry[]>([]), arbValidCrewLogEntries);
    fc.assert(
      fc.property(arbList, (list) => {
        expect(parseCrewLog(formatCrewLog(list))).toEqual(list);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 8: For all strings s, parseCrewLog(formatCrewLog(parseCrewLog(s))) equals parseCrewLog(s).
  it("Property 8: Format and parse are idempotent over arbitrary text", () => {
    // **Validates: Requirements 22.9**
    fc.assert(
      fc.property(arbCrewLogText, (text) => {
        const parsed = parseCrewLog(text);
        expect(parseCrewLog(formatCrewLog(parsed))).toEqual(parsed);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: resurrection, Property 9: For all strings s and Valid_Crew_Log_Entries e, parseCrewLog(appendCrewLogEntry(s, e)) equals parseCrewLog(s) followed by e.
  it("Property 9: Appending an entry preserves earlier entries", () => {
    // **Validates: Requirements 22.10**
    // Arbitrary text, plus the empty string and well-formed logs so the
    // "fresh log" and "real log" cases are generated with certainty.
    const arbExisting = fc.oneof(
      fc.constant(""),
      arbValidCrewLogEntries.map((entries) => formatCrewLog(entries)),
      arbCrewLogText,
    );
    fc.assert(
      fc.property(arbExisting, arbValidCrewLogEntry, (existing, entry) => {
        expect(parseCrewLog(appendCrewLogEntry(existing, entry))).toEqual([
          ...parseCrewLog(existing),
          entry,
        ]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
