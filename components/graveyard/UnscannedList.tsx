import type { RejectedEntry, UnscannedDependency } from "@/lib/types";

export type UnscannedListProps = {
  unscanned: UnscannedDependency[];
  rejected: RejectedEntry[];
  /** Number of Death_Certificates in the result; with no unscanned entries,
   *  zero means the manifest declared no dependencies (Req 4.11). */
  certificateCount: number;
};

export const EMPTY_MANIFEST_MESSAGE = "No dependencies found in this package.json";

/** Unscanned_Dependencies and Rejected_Entries with their reasons, in a
 *  separate section from the Graves (Req 15.6). All text is rendered through
 *  React escaping. */
export function UnscannedList({ unscanned, rejected, certificateCount }: UnscannedListProps) {
  const isEmptyManifest = certificateCount === 0 && unscanned.length === 0;
  if (!isEmptyManifest && unscanned.length === 0 && rejected.length === 0) return null;

  return (
    <section aria-label="Unscanned and rejected entries" className="flex flex-col gap-4">
      {isEmptyManifest ? (
        <p role="status" className="text-zinc-200">
          {EMPTY_MANIFEST_MESSAGE}
        </p>
      ) : null}

      {unscanned.length > 0 ? (
        <div>
          <h2 className="mb-2 text-base font-semibold text-zinc-100">
            Unscanned dependencies ({unscanned.length})
          </h2>
          <ul className="flex flex-col gap-1 text-sm text-zinc-300">
            {unscanned.map((dep) => (
              <li key={dep.name}>
                <span className="font-mono text-zinc-100">{dep.name}</span>
                {dep.kinds.length > 0 ? ` (${dep.kinds.join(", ")})` : ""}: {dep.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {rejected.length > 0 ? (
        <div>
          <h2 className="mb-2 text-base font-semibold text-zinc-100">
            Rejected entries ({rejected.length})
          </h2>
          <ul className="flex flex-col gap-1 text-sm text-zinc-300">
            {rejected.map((entry, index) => (
              <li key={`${index}:${entry.name}`}>
                <span className="font-mono text-zinc-100">{entry.name}</span>: {entry.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
