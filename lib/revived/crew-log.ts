// Crew_Log formatter, parser (Req 22), and Crew_Log_Check (Req 23). Pure: no
// I/O, no clock, no env, no imports from app/, components/, React, or Next
// (Req 22.11, 23.15).

import { CREW_ORDER } from "./types";
import type { CrewAgent, CrewLogCheck, CrewLogEntry, CrewLogProblem } from "./types";

/** First line of every Crew_Log (Req 22.1). */
export const CREW_LOG_HEADER = "# Crew Log";

/** Heading line that starts every Crew_Log_Entry block (Req 22.4). */
export const CREW_ENTRY_HEADING = "## Crew entry";

const AGENT_PREFIX = "Agent: ";
const DATE_PREFIX = "Date: ";
const INPUTS_LINE = "Inputs:";
const OUTPUTS_LINE = "Outputs:";
const PATH_PREFIX = "- ";
const SUMMARY_PREFIX = "Summary: ";
const SUMMARY_MAX_CHARS = 200;

// ---------------------------------------------------------------------------
// Formatter
// ---------------------------------------------------------------------------

/**
 * Formats one Crew_Log_Entry as the Requirement 22 block: one preceding blank
 * line, then the heading, fields, and one `- <path>` line per path, each line
 * ending in `\n`.
 */
export function formatCrewLogEntry(entry: CrewLogEntry): string {
  const lines = [
    CREW_ENTRY_HEADING,
    `${AGENT_PREFIX}${entry.agent}`,
    `${DATE_PREFIX}${entry.date}`,
    INPUTS_LINE,
    ...entry.inputs.map((p) => `${PATH_PREFIX}${p}`),
    OUTPUTS_LINE,
    ...entry.outputs.map((p) => `${PATH_PREFIX}${p}`),
    `${SUMMARY_PREFIX}${entry.summary}`,
  ];
  return `\n${lines.join("\n")}\n`;
}

/** Formats a full Crew_Log: the `# Crew Log` header line, then each entry block in order. */
export function formatCrewLog(entries: readonly CrewLogEntry[]): string {
  return `${CREW_LOG_HEADER}\n${entries.map(formatCrewLogEntry).join("")}`;
}

/**
 * Appends one Crew_Log_Entry to existing Crew_Log text, leaving the existing
 * text unchanged as a prefix (Req 22.2). Empty text becomes a fresh Crew_Log
 * with the header. Text that does not end in `\n` gets one so the entry's
 * heading always starts its own line.
 */
export function appendCrewLogEntry(existing: string, entry: CrewLogEntry): string {
  if (existing === "") return formatCrewLog([entry]);
  const base = existing.endsWith("\n") ? existing : `${existing}\n`;
  return `${base}${formatCrewLogEntry(entry)}`;
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/**
 * Parses Crew_Log text into the Valid_Crew_Log_Entries it contains, in file
 * order (Req 22.5). Strips one trailing `\r` per line, splits into blocks at
 * lines equal to `## Crew entry`, and keeps only blocks of the exact shape
 * whose values are valid. Everything else is ignored. Never throws (Req 22.6).
 */
export function parseCrewLog(text: string): CrewLogEntry[] {
  const lines = text.split("\n").map(stripOneTrailingCr);
  const entries: CrewLogEntry[] = [];
  let blockStart = -1;

  for (let i = 0; i <= lines.length; i++) {
    const atEnd = i === lines.length;
    if (atEnd || lines[i] === CREW_ENTRY_HEADING) {
      if (blockStart >= 0) {
        const entry = parseBlock(lines.slice(blockStart, i));
        if (entry !== null) entries.push(entry);
      }
      blockStart = i;
    }
  }
  return entries;
}

function stripOneTrailingCr(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/** Parses one block whose first line is the heading. Returns null unless exactly shaped and valid. */
function parseBlock(block: readonly string[]): CrewLogEntry | null {
  let i = 1; // block[0] is the heading

  const agentLine = block[i++];
  if (agentLine === undefined || !agentLine.startsWith(AGENT_PREFIX)) return null;
  const agent = agentLine.slice(AGENT_PREFIX.length);
  if (!isCrewAgent(agent)) return null;

  const dateLine = block[i++];
  if (dateLine === undefined || !dateLine.startsWith(DATE_PREFIX)) return null;
  const date = dateLine.slice(DATE_PREFIX.length);
  if (!isCalendarDate(date)) return null;

  if (block[i++] !== INPUTS_LINE) return null;
  const inputs: string[] = [];
  while (i < block.length && (block[i] ?? "").startsWith(PATH_PREFIX)) {
    inputs.push((block[i] ?? "").slice(PATH_PREFIX.length));
    i++;
  }
  if (inputs.length === 0 || !inputs.every(isValidPath)) return null;

  if (block[i++] !== OUTPUTS_LINE) return null;
  const outputs: string[] = [];
  while (i < block.length && (block[i] ?? "").startsWith(PATH_PREFIX)) {
    outputs.push((block[i] ?? "").slice(PATH_PREFIX.length));
    i++;
  }
  if (outputs.length === 0 || !outputs.every(isValidPath)) return null;

  const summaryLine = block[i++];
  if (summaryLine === undefined || !summaryLine.startsWith(SUMMARY_PREFIX)) return null;
  const summary = summaryLine.slice(SUMMARY_PREFIX.length);
  if (!isValidSummary(summary)) return null;

  for (; i < block.length; i++) {
    if (block[i] !== "") return null;
  }

  return { agent, date, inputs, outputs, summary };
}

// ---------------------------------------------------------------------------
// Field validation (Req 22.3)
// ---------------------------------------------------------------------------

function isCrewAgent(value: string): value is CrewAgent {
  return (CREW_ORDER as readonly string[]).includes(value);
}

function isSingleLineTrimmed(value: string): boolean {
  return value !== "" && !value.includes("\n") && !value.includes("\r") && value.trim() === value;
}

function isValidPath(value: string): boolean {
  return isSingleLineTrimmed(value);
}

function isValidSummary(value: string): boolean {
  return isSingleLineTrimmed(value) && [...value].length <= SUMMARY_MAX_CHARS;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real proleptic-Gregorian calendar date written `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** True when `entry` satisfies every field rule of a Valid_Crew_Log_Entry (Req 22.3). */
export function isValidCrewLogEntry(entry: CrewLogEntry): boolean {
  return (
    isCrewAgent(entry.agent) &&
    isCalendarDate(entry.date) &&
    entry.inputs.length > 0 &&
    entry.inputs.every(isValidPath) &&
    entry.outputs.length > 0 &&
    entry.outputs.every(isValidPath) &&
    isValidSummary(entry.summary)
  );
}

// ---------------------------------------------------------------------------
// Crew_Log_Check (Req 23)
// ---------------------------------------------------------------------------

/**
 * Checks that every Crew agent has an entry and that the agents' first-entry
 * positions increase in Crew_Order (Req 23.2). Only each agent's first entry
 * counts; later entries are ignored (Req 23.3), as are entries whose agent is
 * not a Crew agent.
 *
 * Problems, in this order:
 * - one `missing-agent` per absent agent, in Crew_Order (Req 23.4);
 * - one `out-of-order` per pair of agents that are consecutive in Crew_Order
 *   among the present agents and whose first-entry positions invert, naming
 *   the earlier and later agent of Crew_Order (Req 23.5).
 *
 * Returns ok iff there are no problems (Req 23.6). Never throws.
 */
export function checkCrewLog(entries: readonly CrewLogEntry[]): CrewLogCheck {
  const firstPosition = new Map<CrewAgent, number>();
  entries.forEach((entry, index) => {
    const agent: unknown = entry?.agent;
    if (typeof agent === "string" && isCrewAgent(agent) && !firstPosition.has(agent)) {
      firstPosition.set(agent, index);
    }
  });

  const problems: CrewLogProblem[] = [];
  for (const agent of CREW_ORDER) {
    if (!firstPosition.has(agent)) problems.push({ kind: "missing-agent", agent });
  }

  const present = CREW_ORDER.filter((agent) => firstPosition.has(agent));
  for (let i = 0; i + 1 < present.length; i++) {
    const earlier = present[i];
    const later = present[i + 1];
    if (earlier === undefined || later === undefined) continue;
    const earlierPos = firstPosition.get(earlier) ?? 0;
    const laterPos = firstPosition.get(later) ?? 0;
    if (earlierPos > laterPos) problems.push({ kind: "out-of-order", earlier, later });
  }

  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}
