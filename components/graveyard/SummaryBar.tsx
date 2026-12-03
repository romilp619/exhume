import type { GraveSummaryTotals } from "@/lib/revived/summary";

export type SummaryBarProps = {
  summary: GraveSummaryTotals;
};

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}

/** Plain-text vulnerability total; labelled a minimum when some certificate
 *  has unknown vulnerability data (Req 16.5). */
export function formatVulnerabilityTotal(total: number, isMinimum: boolean): string {
  const noun = plural(total, "vulnerability", "vulnerabilities");
  return `${isMinimum ? "at least " : ""}${total} ${noun}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-zinc-700 bg-zinc-900/60 px-4 py-3">
      <dt className="text-xs uppercase tracking-wide text-zinc-400">{label}</dt>
      <dd className="text-lg font-semibold text-zinc-100">{value}</dd>
    </div>
  );
}

export function SummaryBar({ summary }: SummaryBarProps) {
  return (
    <section aria-label="Scan summary">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Dependencies" value={String(summary.totalDependencies)} />
        <Stat label="Dead" value={String(summary.dead)} />
        <Stat label="At risk" value={String(summary.atRisk)} />
        {summary.unknown > 0 ? (
          <Stat label="Unknown (data unavailable)" value={String(summary.unknown)} />
        ) : null}
        <Stat label="Revived" value={String(summary.revived)} />
        <Stat
          label="Vulnerabilities"
          value={formatVulnerabilityTotal(
            summary.vulnerabilityTotal,
            summary.vulnerabilityTotalIsMinimum,
          )}
        />
        {summary.unscanned > 0 ? (
          <Stat label="Unscanned" value={String(summary.unscanned)} />
        ) : null}
      </dl>
    </section>
  );
}
