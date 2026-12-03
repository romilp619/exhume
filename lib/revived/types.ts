// Shared domain types for Resurrection. Pure: no I/O, no imports from app/,
// components/, React, or Next. The scan types below are reused unchanged from
// lib/types.ts; GraveState extends the display vocabulary without touching
// the scan's Verdict (Req 13.9).

export type {
  DeathCertificate,
  SummaryTotals,
  UnscannedDependency,
  Verdict,
} from "../types";

// ---------------------------------------------------------------------------
// Crew log (Req 22, 23)
// ---------------------------------------------------------------------------

export type CrewAgent = "Archaeologist" | "Surgeon" | "Exorcist" | "Witness";
export const CREW_ORDER: readonly CrewAgent[] = ["Archaeologist", "Surgeon", "Exorcist", "Witness"];

export type CrewLogEntry = {
  agent: CrewAgent;
  date: string;      // calendar date YYYY-MM-DD (UTC)
  inputs: string[];  // >= 1 non-empty single-line paths
  outputs: string[]; // >= 1 non-empty single-line paths
  summary: string;   // non-empty single-line, <= 200 chars
};

export type CrewLogProblem =
  | { kind: "missing-agent"; agent: CrewAgent }
  | { kind: "out-of-order"; earlier: CrewAgent; later: CrewAgent };

export type CrewLogCheck =
  | { ok: true }
  | { ok: false; problems: CrewLogProblem[] };

// ---------------------------------------------------------------------------
// Equivalence certificate (Req 7, 9)
// ---------------------------------------------------------------------------

export type FailureCode =
  | "run-incomplete" | "no-properties" | "property-failed" | "no-inputs"
  | "record-mismatch" | "crew-log-missing" | "crew-log-missing-agent" | "crew-log-out-of-order";
export type FailureReason = { code: FailureCode; detail: string };

export type CveFixed = { id: string; summary: string };
export type BehaviorChange = {
  cve: string; function: string; exampleInputs: unknown[];
  originalOutput: unknown; revivedOutput: unknown;
};
export type CrewContribution = { agent: CrewAgent; firstEntryDate: string };

export type EquivalenceCertificate = {
  schemaVersion: 1;
  package: string;            // original npm name
  originalVersion: string;
  revivedVersion: string;
  properties: number;         // >= 0 integer
  totalInputs: number;        // >= 0 integer
  passed: boolean;
  cvesFixed: CveFixed[];
  behaviorChanges: BehaviorChange[];
  testedAt: string;           // ISO 8601 UTC
  gitCommit: string;          // 40-hex
  workingTreeClean: boolean;
  crew: CrewContribution[];   // Crew_Order, at most one per agent
  failureReasons: FailureReason[];
};

/** Structured output of one test run of a Revived_Package (Req 5.8, 9). */
export type RunReport = { properties: { name: string; runs: number; passed: boolean }[]; completed: boolean };

// ---------------------------------------------------------------------------
// Registry, matcher, grave state (Req 12, 13)
// ---------------------------------------------------------------------------

export type RevivalEntry = {
  package: string; originalVersion: string; revivedVersion: string; publishedName: string;
  properties: number; totalInputs: number;
  cvesFixed: CveFixed[]; behaviorChanges: BehaviorChange[];
  crew: CrewContribution[]; testedAt: string; gitCommit: string;
};
export type RevivedRegistry = { entries: RevivalEntry[] };  // ordered by package name, code-point order
export type GraveState = "dead" | "at-risk" | "unknown" | "healthy" | "revived";

// ---------------------------------------------------------------------------
// Install snippet (Req 17)
// ---------------------------------------------------------------------------

export type InstallSnippet = { dependencyLine: string; command: string };
