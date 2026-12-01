import type { Ref } from "react";
import type { DeathCertificate, SourceName, Verdict } from "@/lib/types";
import { CrackedGrave } from "./CrackedGrave";
import { Tombstone } from "./Tombstone";
import { UndisturbedGround } from "./UndisturbedGround";

export type GraveProps = {
  certificate: DeathCertificate;
  /** Called when the user activates the Grave (click, Enter, or Space). */
  onSelect: (certificate: DeathCertificate) => void;
  /** Ref to the underlying button so the Graveyard can restore focus on close. */
  buttonRef?: Ref<HTMLButtonElement>;
};

/** Plain-text verdict labels (Req 15.4, 15.9). */
export const VERDICT_LABEL: Record<Verdict, string> = {
  dead: "Dead",
  "at-risk": "At risk",
  healthy: "Healthy",
};

const SOURCES: readonly SourceName[] = ["npm", "downloads", "osv", "github"];

const VERDICT_STYLE: Record<Verdict, string> = {
  dead: "border-slate-500 bg-slate-800/80 text-slate-100",
  "at-risk": "border-amber-600 bg-amber-950/60 text-amber-50",
  healthy: "border-emerald-700 bg-emerald-950/60 text-emerald-50",
};

const BADGE_STYLE: Record<Verdict, string> = {
  dead: "bg-slate-200 text-slate-900",
  "at-risk": "bg-amber-300 text-amber-950",
  healthy: "bg-emerald-300 text-emerald-950",
};

/** True when any data source failed (anything but ok / not_applicable). */
function hasDataGap(certificate: DeathCertificate): boolean {
  return SOURCES.some((source) => {
    const status = certificate.sources[source];
    return status !== "ok" && status !== "not_applicable";
  });
}

function Visual({ verdict }: { verdict: Verdict }) {
  if (verdict === "dead") return <Tombstone />;
  if (verdict === "at-risk") return <CrackedGrave />;
  return <UndisturbedGround />;
}

/**
 * One dependency as a focusable button. The accessible name is the package
 * name plus the verdict; score and first reason are linked as the description.
 * All text is rendered through React escaping (Req 15.10).
 */
export function Grave({ certificate, onSelect, buttonRef }: GraveProps) {
  const { name, verdict, deadScore, scoreReasons } = certificate;
  const label = VERDICT_LABEL[verdict];
  const firstReason = scoreReasons.length > 0 ? scoreReasons[0] : null;
  const incomplete = hasDataGap(certificate);
  const detailsId = `grave-details-${encodeURIComponent(name)}`;

  return (
    <button
      type="button"
      ref={buttonRef}
      data-verdict={verdict}
      aria-label={`${name}, ${label}`}
      aria-describedby={firstReason !== null ? detailsId : undefined}
      onClick={() => onSelect(certificate)}
      className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition hover:brightness-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${VERDICT_STYLE[verdict]}`}
    >
      <Visual verdict={verdict} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="break-words font-mono text-sm font-semibold">{name}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`rounded px-1.5 py-0.5 font-semibold ${BADGE_STYLE[verdict]}`}>
            {label}
          </span>
          <span>Dead score: {deadScore}</span>
          {incomplete ? (
            <span className="rounded border border-current px-1.5 py-0.5">Incomplete data</span>
          ) : null}
        </span>
        {firstReason !== null ? (
          <span id={detailsId} className="break-words text-xs opacity-90">
            {firstReason}
          </span>
        ) : null}
      </span>
    </button>
  );
}
