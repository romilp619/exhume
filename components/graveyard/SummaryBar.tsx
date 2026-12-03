import type { GraveSummaryTotals } from "@/lib/revived/summary";

export type SummaryBarProps = {
  summary: GraveSummaryTotals;
};

/** Note shown under the vulnerability total when it is only a lower bound. */
export const VULNERABILITY_MINIMUM_NOTE = "at least, some data unavailable";

/** The vulnerability total as a bare number, like the other stats. A trailing "+"
 *  marks a minimum, used when some certificate has unknown vulnerability data (Req 16.5);
 *  the stat also shows {@link VULNERABILITY_MINIMUM_NOTE} in plain text. */
export function formatVulnerabilityTotal(total: number, isMinimum: boolean): string {
  return `${total}${isMinimum ? "+" : ""}`;
}

type Emphasis = "dead" | "revived";

const ICON_PROPS = {
  viewBox: "0 0 16 16",
  width: 16,
  height: 16,
  fill: "currentColor",
  "aria-hidden": "true",
  focusable: "false",
  className: "shrink-0",
} as const;

/** Decorative skull shown next to the Dead label (shape cue, not colour). */
function SkullIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path
        fillRule="evenodd"
        d="M8 1C4.7 1 2.5 3.3 2.5 6.3c0 1.7.7 3 1.9 3.8V13h1.6v-1.5h1V13h2v-1.5h1V13h1.6v-2.9c1.2-.8 1.9-2.1 1.9-3.8C13.5 3.3 11.3 1 8 1ZM5.7 5.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm4.6 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z"
      />
    </svg>
  );
}

/** Decorative sprout shown next to the Revived label (shape cue, not colour). */
function SproutIcon() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M7.3 15V8.6C4.4 8.5 2.5 6.6 2.5 3.5c3 0 4.9 1.6 5.5 3.9C8.6 4.7 10.5 2.5 13.5 2.5c0 3.3-2 5.8-5.2 6.1V15H7.3Z" />
    </svg>
  );
}

const EMPHASIS_BOX: Record<Emphasis, string> = {
  dead: "border-2 border-ember",
  revived: "border-2 border-spirit",
};

function Stat({
  label,
  value,
  note,
  emphasis,
}: {
  label: string;
  value: string;
  /** Optional plain-text caveat shown under the value. */
  note?: string;
  emphasis?: Emphasis;
}) {
  const box =
    emphasis === undefined ? "border border-mist-muted/40" : EMPHASIS_BOX[emphasis];
  return (
    <div
      className={`flex min-w-0 flex-col gap-1 rounded-md bg-night-raised px-4 py-3 ${box}`}
      {...(emphasis === undefined ? {} : { "data-emphasis": emphasis })}
    >
      <dt className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-mist-muted">
        {emphasis === "dead" ? <SkullIcon /> : null}
        {emphasis === "revived" ? <SproutIcon /> : null}
        {label}
      </dt>
      <dd
        className={`whitespace-nowrap font-semibold text-moon ${emphasis === undefined ? "text-lg" : "text-2xl"}`}
      >
        {value}
      </dd>
      {note === undefined ? null : <dd className="text-xs text-mist-muted">{note}</dd>}
    </div>
  );
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-1.5 rounded-full border border-mist-muted/40 bg-night-raised px-3 py-1 text-xs">
      <dt className="text-mist-muted">{label}</dt>
      <dd className="font-semibold text-moon">{value}</dd>
    </div>
  );
}

export function SummaryBar({ summary }: SummaryBarProps) {
  const hasSecondary = summary.unknown > 0 || summary.unscanned > 0;
  return (
    <section aria-label="Scan summary" className="flex flex-col gap-3">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-summary="main">
        <Stat label="Dependencies" value={String(summary.totalDependencies)} />
        <Stat label="Dead" value={String(summary.dead)} emphasis="dead" />
        <Stat label="At risk" value={String(summary.atRisk)} />
        <Stat label="Revived" value={String(summary.revived)} emphasis="revived" />
        <Stat
          label="Vulnerabilities"
          value={formatVulnerabilityTotal(
            summary.vulnerabilityTotal,
            summary.vulnerabilityTotalIsMinimum,
          )}
          note={summary.vulnerabilityTotalIsMinimum ? VULNERABILITY_MINIMUM_NOTE : undefined}
        />
      </dl>
      {hasSecondary ? (
        <dl className="flex flex-wrap gap-2 text-xs" data-summary="secondary">
          {summary.unknown > 0 ? (
            <Chip label="Unknown (data unavailable)" value={String(summary.unknown)} />
          ) : null}
          {summary.unscanned > 0 ? (
            <Chip label="Unscanned" value={String(summary.unscanned)} />
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}
