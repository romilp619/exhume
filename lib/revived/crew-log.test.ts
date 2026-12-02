import { describe, expect, it } from "vitest";
import {
  appendCrewLogEntry,
  checkCrewLog,
  formatCrewLog,
  formatCrewLogEntry,
  isCalendarDate,
  isValidCrewLogEntry,
  parseCrewLog,
} from "./crew-log";
import type { CrewLogEntry } from "./types";

const surgeon: CrewLogEntry = {
  agent: "Surgeon",
  date: "2026-12-01",
  inputs: [".kiro/specs/revive-ip/requirements.md"],
  outputs: ["revived/ip/package.json", "revived/ip/src/index.ts"],
  summary: "Ported ip to strict TypeScript; build: tsup-dts (ts 6.0.2)",
};

const archaeologist: CrewLogEntry = {
  agent: "Archaeologist",
  date: "2026-11-30",
  inputs: ["node_modules/original-ip/lib/ip.js"],
  outputs: [".kiro/specs/revive-ip/requirements.md"],
  summary: "Wrote the Reverse_Spec",
};

const SURGEON_BLOCK = [
  "",
  "## Crew entry",
  "Agent: Surgeon",
  "Date: 2026-12-01",
  "Inputs:",
  "- .kiro/specs/revive-ip/requirements.md",
  "Outputs:",
  "- revived/ip/package.json",
  "- revived/ip/src/index.ts",
  "Summary: Ported ip to strict TypeScript; build: tsup-dts (ts 6.0.2)",
  "",
].join("\n");

describe("formatCrewLogEntry", () => {
  it("writes the exact Requirement 22 block with a preceding blank line and \\n endings", () => {
    expect(formatCrewLogEntry(surgeon)).toBe(SURGEON_BLOCK);
    expect(formatCrewLogEntry(surgeon)).not.toContain("\r");
  });
});

describe("formatCrewLog", () => {
  it("starts with the # Crew Log header", () => {
    expect(formatCrewLog([])).toBe("# Crew Log\n");
    expect(formatCrewLog([surgeon]).split("\n")[0]).toBe("# Crew Log");
  });

  it("writes each entry block in order", () => {
    expect(formatCrewLog([archaeologist, surgeon])).toBe(
      `# Crew Log\n${formatCrewLogEntry(archaeologist)}${formatCrewLogEntry(surgeon)}`,
    );
  });
});

describe("appendCrewLogEntry", () => {
  it("creates a headed log from empty text", () => {
    expect(appendCrewLogEntry("", surgeon)).toBe(formatCrewLog([surgeon]));
  });

  it("keeps the existing text as an unchanged prefix", () => {
    const existing = formatCrewLog([archaeologist]);
    const next = appendCrewLogEntry(existing, surgeon);
    expect(next.startsWith(existing)).toBe(true);
    expect(parseCrewLog(next)).toEqual([archaeologist, surgeon]);
  });

  it("starts the heading on its own line when the text lacks a final newline", () => {
    const existing = formatCrewLog([archaeologist]).trimEnd();
    expect(parseCrewLog(appendCrewLogEntry(existing, surgeon))).toEqual([archaeologist, surgeon]);
    expect(parseCrewLog(appendCrewLogEntry("junk\r", surgeon))).toEqual([surgeon]);
  });
});

describe("parseCrewLog", () => {
  it("round-trips formatted entries", () => {
    expect(parseCrewLog(formatCrewLogEntry(surgeon))).toEqual([surgeon]);
    expect(parseCrewLog(formatCrewLog([archaeologist, surgeon, archaeologist]))).toEqual([
      archaeologist,
      surgeon,
      archaeologist,
    ]);
  });

  it("accepts CRLF line endings by stripping one trailing \\r per line", () => {
    const crlf = formatCrewLog([surgeon]).replace(/\n/g, "\r\n");
    expect(parseCrewLog(crlf)).toEqual([surgeon]);
  });

  it("rejects a line with two trailing \\r characters", () => {
    const text = SURGEON_BLOCK.replace("Agent: Surgeon\n", "Agent: Surgeon\r\r\n");
    expect(parseCrewLog(text)).toEqual([]);
  });

  it("ignores text outside blocks and keeps valid blocks around invalid ones", () => {
    const broken = SURGEON_BLOCK.replace("Agent: Surgeon", "Agent: Necromancer");
    const text = `intro\n# Crew Log\nnotes${formatCrewLogEntry(archaeologist)}${broken}${formatCrewLogEntry(surgeon)}`;
    expect(parseCrewLog(text)).toEqual([archaeologist, surgeon]);
  });

  it("allows trailing blank lines but rejects any other trailing text in a block", () => {
    expect(parseCrewLog(`${SURGEON_BLOCK}\n\n\n`)).toEqual([surgeon]);
    expect(parseCrewLog(`${SURGEON_BLOCK}extra\n`)).toEqual([]);
    expect(parseCrewLog(`${SURGEON_BLOCK}   \n`)).toEqual([]);
  });

  it.each([
    ["missing Agent line", (b: string) => b.replace("Agent: Surgeon\n", "")],
    ["agent with trailing space", (b: string) => b.replace("Agent: Surgeon", "Agent: Surgeon ")],
    ["lowercase agent", (b: string) => b.replace("Agent: Surgeon", "Agent: surgeon")],
    ["invalid calendar date 2026-02-30", (b: string) => b.replace("2026-12-01", "2026-02-30")],
    ["badly formatted date", (b: string) => b.replace("2026-12-01", "2026-12-1")],
    ["no inputs", (b: string) => b.replace("- .kiro/specs/revive-ip/requirements.md\n", "")],
    ["no outputs", (b: string) => b.replace(/Outputs:\n(- .*\n)+/, "Outputs:\n")],
    ["empty path", (b: string) => b.replace("- revived/ip/package.json", "- ")],
    ["path with leading space", (b: string) => b.replace("- revived/ip/package.json", "-  revived/ip/package.json")],
    ["path with inner \\r", (b: string) => b.replace("- revived/ip/package.json", "- revived/\rip")],
    ["missing Summary line", (b: string) => b.replace(/Summary: .*\n/, "")],
    ["empty summary", (b: string) => b.replace(/Summary: .*\n/, "Summary: \n")],
    ["201-char summary", (b: string) => b.replace(/Summary: .*\n/, `Summary: ${"x".repeat(201)}\n`)],
    ["fields out of order", (b: string) => b.replace("Agent: Surgeon\nDate: 2026-12-01", "Date: 2026-12-01\nAgent: Surgeon")],
  ])("rejects a block with %s", (_label, mutate) => {
    expect(parseCrewLog(mutate(SURGEON_BLOCK))).toEqual([]);
  });

  it("rejects a block with an extra line between fields", () => {
    const extraBetweenDateAndInputs = SURGEON_BLOCK.replace("Inputs:\n", "Note: hand-edited\nInputs:\n");
    const extraBlankInsidePaths = SURGEON_BLOCK.replace("Outputs:\n", "\nOutputs:\n");
    expect(parseCrewLog(extraBetweenDateAndInputs)).toEqual([]);
    expect(parseCrewLog(extraBlankInsidePaths)).toEqual([]);
    // A valid block after the broken one is still parsed.
    expect(parseCrewLog(`${extraBetweenDateAndInputs}${formatCrewLogEntry(archaeologist)}`)).toEqual([archaeologist]);
  });

  it("accepts a summary of exactly 200 chars", () => {
    const entry = { ...surgeon, summary: "x".repeat(200) };
    expect(parseCrewLog(formatCrewLogEntry(entry))).toEqual([entry]);
  });

  it("returns an empty list for empty and arbitrary text", () => {
    expect(parseCrewLog("")).toEqual([]);
    expect(parseCrewLog("## Crew entry")).toEqual([]);
    expect(parseCrewLog("\r\n\r\r\n## Crew entry\r")).toEqual([]);
  });
});

describe("isCalendarDate", () => {
  it("accepts real dates including leap days", () => {
    expect(isCalendarDate("2024-02-29")).toBe(true);
    expect(isCalendarDate("2000-02-29")).toBe(true);
    expect(isCalendarDate("2026-12-31")).toBe(true);
  });

  it("rejects impossible or malformed dates", () => {
    expect(isCalendarDate("1900-02-29")).toBe(false);
    expect(isCalendarDate("2026-13-01")).toBe(false);
    expect(isCalendarDate("2026-04-31")).toBe(false);
    expect(isCalendarDate("2026-00-10")).toBe(false);
    expect(isCalendarDate("2026-01-00")).toBe(false);
    expect(isCalendarDate("2026-1-01")).toBe(false);
    expect(isCalendarDate(" 2026-01-01")).toBe(false);
  });
});

describe("isValidCrewLogEntry", () => {
  it("accepts a valid entry and rejects an invalid one", () => {
    expect(isValidCrewLogEntry(surgeon)).toBe(true);
    expect(isValidCrewLogEntry({ ...surgeon, inputs: [] })).toBe(false);
    expect(isValidCrewLogEntry({ ...surgeon, summary: "two\nlines" })).toBe(false);
  });
});
describe("checkCrewLog", () => {
  const entry = (agent: CrewLogEntry["agent"]): CrewLogEntry => ({ ...surgeon, agent });

  it("is ok for all four agents in Crew_Order, with later entries anywhere", () => {
    const log = ["Archaeologist", "Surgeon", "Archaeologist", "Exorcist", "Witness", "Exorcist"] as const;
    expect(checkCrewLog(log.map(entry))).toEqual({ ok: true });
  });

  it("accepts a second Exorcist entry after the Witness", () => {
    const firstRuns = (["Archaeologist", "Surgeon", "Exorcist", "Witness"] as const).map(entry);
    const text = formatCrewLog([...firstRuns, entry("Exorcist")]);
    const parsed = parseCrewLog(text);
    expect(parsed.filter((e) => e.agent === "Exorcist")).toHaveLength(2);
    expect(checkCrewLog(parsed)).toEqual({ ok: true });
    expect(checkCrewLog(parsed)).toEqual(checkCrewLog(firstRuns));
  });

  it("reports Surgeon before Archaeologist as out-of-order", () => {
    const log = (["Surgeon", "Archaeologist", "Exorcist", "Witness"] as const).map(entry);
    expect(checkCrewLog(log)).toEqual({
      ok: false,
      problems: [{ kind: "out-of-order", earlier: "Archaeologist", later: "Surgeon" }],
    });
  });

  it("reports every absent agent in Crew_Order for an empty log", () => {
    expect(checkCrewLog([])).toEqual({
      ok: false,
      problems: [
        { kind: "missing-agent", agent: "Archaeologist" },
        { kind: "missing-agent", agent: "Surgeon" },
        { kind: "missing-agent", agent: "Exorcist" },
        { kind: "missing-agent", agent: "Witness" },
      ],
    });
  });

  it("compares consecutive present agents when one is missing", () => {
    // Surgeon absent: Archaeologist and Exorcist become consecutive.
    const log = (["Exorcist", "Archaeologist", "Witness"] as const).map(entry);
    expect(checkCrewLog(log)).toEqual({
      ok: false,
      problems: [
        { kind: "missing-agent", agent: "Surgeon" },
        { kind: "out-of-order", earlier: "Archaeologist", later: "Exorcist" },
      ],
    });
  });

  it("reports only out-of-order problems when all four are present out of order", () => {
    const log = (["Surgeon", "Archaeologist", "Witness", "Exorcist"] as const).map(entry);
    expect(checkCrewLog(log)).toEqual({
      ok: false,
      problems: [
        { kind: "out-of-order", earlier: "Archaeologist", later: "Surgeon" },
        { kind: "out-of-order", earlier: "Exorcist", later: "Witness" },
      ],
    });
  });
});
