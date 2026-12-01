import type { DataGap, SourceName } from "@/lib/types";

export type PartialDataNoticesProps = {
  dataGaps: DataGap[];
};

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

/** One notice per distinct source and cause (Req 14.1). Renders nothing when
 *  there are no data gaps. */
export function PartialDataNotices({ dataGaps }: PartialDataNoticesProps) {
  if (dataGaps.length === 0) return null;
  return (
    <section
      role="status"
      aria-live="polite"
      aria-label="Partial data notices"
      className="rounded-md border border-amber-600/60 bg-amber-950/40 px-4 py-3"
    >
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-amber-100">
        {dataGaps.map((gap) => (
          <li key={`${gap.source}:${gap.cause}`}>{describeDataGap(gap)}</li>
        ))}
      </ul>
    </section>
  );
}
