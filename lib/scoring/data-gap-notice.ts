import type { DataGap, SourceName } from "@/lib/types";

const SOURCE_LABEL: Record<SourceName, string> = {
  npm: "npm registry",
  downloads: "npm downloads API",
  osv: "OSV.dev",
  github: "GitHub",
};

/** What each source supplies, so a notice can name what is now unknown. */
const UNKNOWN_FIELDS: Record<SourceName, string> = {
  npm: "publish dates, deprecation status, and maintainer count",
  downloads: "weekly downloads",
  osv: "known vulnerabilities",
  github: "archived status and last push date",
};

/** Phrase that follows the source label. Names the cause only; no server
 *  configuration detail (Req 14.3). */
const CAUSE_PHRASE: Record<DataGap["cause"], (source: SourceName) => string> = {
  rate_limited: () => "rate limit reached",
  timeout: () => "did not respond in time",
  error: () => "request failed",
  not_found: (source) =>
    source === "github"
      ? "repository not found"
      : source === "npm"
        ? "package not found"
        : "data not found",
};

/** One plain-text sentence per DataGap, for example
 *  "GitHub rate limit reached, archived status and last push date unknown for 23 packages". */
export function describeDataGap(gap: DataGap): string {
  const source = SOURCE_LABEL[gap.source];
  const cause = CAUSE_PHRASE[gap.cause](gap.source);
  const noun = gap.affectedCount === 1 ? "package" : "packages";
  return `${source} ${cause}, ${UNKNOWN_FIELDS[gap.source]} unknown for ${gap.affectedCount} ${noun}`;
}
