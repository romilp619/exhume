import { describeDataGap } from "@/lib/scoring/data-gap-notice";
import type { DataGap } from "@/lib/types";

export type PartialDataNoticesProps = {
  dataGaps: DataGap[];
};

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
