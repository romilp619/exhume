// Scoring_Engine: pure, table-driven Dead_Score (Requirement 11, design weight table W1-W10).
// No I/O, no clock, no imports outside lib/types.ts.

import type { Known, RiskSignals, ScoreReason } from "../types";

export type DeadScore = {
  /** Integer 0..100 inclusive. */
  score: number;
  /** One reason per weight-table entry with weight > 0. */
  reasons: ScoreReason[];
};

/** Result of one weight-table entry. weight is 0 when the signal is unknown or least risky. */
type Entry = { weight: number; reason: string };

const NONE: Entry = { weight: 0, reason: "" };

const numberFormat = new Intl.NumberFormat("en-US");

/** Formats an integer with en-US digit grouping, for example 2340 -> "2,340". */
function fmt(n: number): string {
  return numberFormat.format(n);
}

function plural(n: number, singular: string, pluralForm: string): string {
  return n === 1 ? singular : pluralForm;
}

function entry(weight: number, text: string): Entry {
  return weight > 0 ? { weight, reason: `${text} (+${weight})` } : NONE;
}

/** Returns the value of a known signal, or undefined when unknown. */
function valueOf<T>(signal: Known<T>): T | undefined {
  return signal.known ? signal.value : undefined;
}

type WeightEntry = {
  /** Weight-table id, W1..W10. */
  id: string;
  evaluate: (signals: RiskSignals) => Entry;
};

/** W1..W10 in design-table order. Each entry is a pure step function of the signals. */
const WEIGHT_TABLE: readonly WeightEntry[] = [
  {
    // W1: Package_Deprecated true -> 40 (Req 11.10)
    id: "W1",
    evaluate: (s) =>
      valueOf(s.deprecated) === true ? entry(40, "Package is deprecated on npm") : NONE,
  },
  {
    // W2: Version_Deprecated true and Package_Deprecated known-false -> 10; else 0 (Req 11.11, 11.12)
    id: "W2",
    evaluate: (s) =>
      valueOf(s.versionDeprecated) === true && valueOf(s.deprecated) === false
        ? entry(10, "Resolved version is deprecated on npm")
        : NONE,
  },
  {
    // W3: archived true -> 35 (Req 11.13)
    id: "W3",
    evaluate: (s) =>
      valueOf(s.archived) === true ? entry(35, "Source repository is archived") : NONE,
  },
  {
    // W4: min(30, 15 * n) vulnerabilities with no fixed version (Req 11.14)
    id: "W4",
    evaluate: (s) => {
      const n = valueOf(s.vulnsNoFix);
      if (n === undefined || n <= 0) return NONE;
      return entry(
        Math.min(30, 15 * n),
        `${fmt(n)} ${plural(n, "vulnerability", "vulnerabilities")} with no fixed version`,
      );
    },
  },
  {
    // W5: min(10, 5 * n) vulnerabilities with a fixed version (Req 11.15)
    id: "W5",
    evaluate: (s) => {
      const n = valueOf(s.vulnsWithFix);
      if (n === undefined || n <= 0) return NONE;
      return entry(
        Math.min(10, 5 * n),
        `${fmt(n)} ${plural(n, "vulnerability", "vulnerabilities")} with a fixed version available`,
      );
    },
  },
  {
    // W6: highest known severity critical 10, high 6, moderate 3, low 1, none 0 (Req 11.16)
    id: "W6",
    evaluate: (s) => {
      const severity = valueOf(s.highestSeverity);
      if (severity === undefined) return NONE;
      const weights = { critical: 10, high: 6, moderate: 3, low: 1, none: 0 } as const;
      return entry(weights[severity], `Highest known vulnerability severity is ${severity}`);
    },
  },
  {
    // W7: days since publish >= 1460 -> 30, >= 730 -> 20, >= 365 -> 10 (Req 11.17)
    id: "W7",
    evaluate: (s) => {
      const d = valueOf(s.daysSincePublish);
      if (d === undefined) return NONE;
      const weight = d >= 1460 ? 30 : d >= 730 ? 20 : d >= 365 ? 10 : 0;
      return entry(weight, `Last published ${fmt(d)} ${plural(d, "day", "days")} ago`);
    },
  },
  {
    // W8: days since push >= 730 -> 10, >= 365 -> 5 (Req 11.18)
    id: "W8",
    evaluate: (s) => {
      const d = valueOf(s.daysSincePush);
      if (d === undefined) return NONE;
      const weight = d >= 730 ? 10 : d >= 365 ? 5 : 0;
      return entry(weight, `Last pushed to the source repository ${fmt(d)} ${plural(d, "day", "days")} ago`);
    },
  },
  {
    // W9: weekly downloads < 100 -> 5 (Req 11.19)
    id: "W9",
    evaluate: (s) => {
      const n = valueOf(s.weeklyDownloads);
      if (n === undefined) return NONE;
      return entry(n < 100 ? 5 : 0, `Only ${fmt(n)} weekly ${plural(n, "download", "downloads")}`);
    },
  },
  {
    // W10: maintainers 0 -> 6, 1 -> 3, >= 2 -> 0 (Req 11.20, 11.21)
    id: "W10",
    evaluate: (s) => {
      const n = valueOf(s.maintainerCount);
      if (n === undefined) return NONE;
      if (n <= 0) return entry(6, "No maintainers listed on npm");
      if (n === 1) return entry(3, "Only 1 maintainer listed on npm");
      return NONE;
    },
  },
];

/**
 * Computes the Dead_Score and one Score_Reason per weight-table entry with weight > 0.
 * Unknown signals contribute 0 and emit no reason. The 100 cap is applied last (Req 11.9, 11.23).
 */
export function computeDeadScore(signals: RiskSignals): DeadScore {
  const reasons: ScoreReason[] = [];
  let sum = 0;
  for (const { evaluate } of WEIGHT_TABLE) {
    const { weight, reason } = evaluate(signals);
    if (weight > 0) {
      sum += weight;
      reasons.push(reason);
    }
  }
  return { score: Math.min(100, sum), reasons };
}

/**
 * Returns the names of the unknown signals, in RiskSignals declaration order, for the
 * "Not checked" list (Req 11.8). Names are the RiskSignals field names.
 */
export function listUnknownSignals(signals: RiskSignals): (keyof RiskSignals)[] {
  const names: (keyof RiskSignals)[] = [
    "deprecated",
    "versionDeprecated",
    "archived",
    "vulnsNoFix",
    "vulnsWithFix",
    "highestSeverity",
    "daysSincePublish",
    "daysSincePush",
    "weeklyDownloads",
    "maintainerCount",
  ];
  return names.filter((name) => !signals[name].known);
}
