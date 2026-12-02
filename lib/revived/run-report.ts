// Run_Report parser (Req 5.8, 8.2, 8.8). Pure: no I/O, no clock, no env.
//
// The `differentialProperty` helper in each revived package's test/report.ts
// appends one JSON line `{ "name": string, "runs": number, "passed": boolean }`
// per property to the file named by RESURRECTION_RUN_REPORT. The Certifier
// reads that file after the vitest run and passes its text here together with
// vitest's exit status.

import type { RunReport } from "./types";

export type RunReportProperty = RunReport["properties"][number];

/**
 * Parses one JSONL line into a property record, or returns null when the line
 * is not a JSON object with a non-empty string `name`, a number `runs`, and a
 * boolean `passed`. `runs` is passed through as any number so that the
 * Certificate_Builder can report a negative or non-integer count as a typed
 * error naming the property (Req 9.5) instead of the count disappearing here.
 */
function parseLine(line: string): RunReportProperty | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const { name, runs, passed } = record;
  if (typeof name !== "string" || name.length === 0) return null;
  if (typeof runs !== "number") return null;
  if (typeof passed !== "boolean") return null;
  return { name, runs, passed };
}

/**
 * Converts the JSONL run-report text and the vitest exit status into a
 * Run_Report. Never throws.
 *
 * - Lines are split on `\n`, one trailing `\r` is removed, and blank lines are
 *   skipped.
 * - Every well-formed line becomes one property, in file order.
 * - `completed` is true only when the exit status is 0, the text contains at
 *   least one non-blank line, and every non-blank line is well-formed. Empty
 *   text, a non-zero or null exit status (for example a killed process), or any
 *   malformed line gives `completed: false`.
 */
export function parseRunReport(jsonlText: string, exitStatus: number | null): RunReport {
  const properties: RunReportProperty[] = [];
  let malformed = false;
  let nonBlankLines = 0;

  const text = typeof jsonlText === "string" ? jsonlText : "";
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim().length === 0) continue;
    nonBlankLines += 1;
    const property = parseLine(line);
    if (property === null) {
      malformed = true;
    } else {
      properties.push(property);
    }
  }

  const completed = exitStatus === 0 && nonBlankLines > 0 && !malformed;
  return { properties, completed };
}
