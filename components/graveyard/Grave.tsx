import type { Ref } from "react";
import type { DeathCertificate, SourceName, Verdict } from "@/lib/types";
import type { GraveState } from "@/lib/revived/types";
import { CrackedGrave } from "./CrackedGrave";
import { ResurrectionBadge } from "./ResurrectionBadge";
import { RevivedGrave } from "./RevivedGrave";
import { Tombstone } from "./Tombstone";
import { UndisturbedGround } from "./UndisturbedGround";
import { UnknownGrave } from "./UnknownGrave";
import { VERDICT_LABEL } from "./drawer-format";

export type GraveProps = {
  certificate: DeathCertificate;
  /**
   * Display state. `revived` renders the Revived_Grave and the Resurrection
   * badge (Req 14.1, 15.1); every other state renders as before, with no badge
   * (Req 15.2). When omitted it equals the certificate's verdict.
   */
  graveState?: GraveState;
  /** Called when the user activates the Grave (click, Enter, or Space). */
  onSelect: (certificate: DeathCertificate) => void;
  /** Ref to the underlying button so the Graveyard can restore focus on close. */
  buttonRef?: Ref<HTMLButtonElement>;
};

/** Plain-text verdict labels (Req 15.4, 15.9). One map, shared with the drawer. */
export { VERDICT_LABEL } from "./drawer-format";

const SOURCES: readonly SourceName[] = ["npm", "downloads", "osv", "github"];

const VERDICT_STYLE: Record<Verdict, string> = {
  dead: "border-slate-500 bg-slate-800/80 text-slate-100",
  "at-risk": "border-amber-600 bg-amber-950/60 text-amber-50",
  healthy: "border-emerald-900/50 bg-emerald-950/40 p-2 text-emerald-50",
  unknown: "border-dashed border-zinc-500 bg-zinc-900/70 text-zinc-100",
};

const BADGE_STYLE: Record<Verdict, string> = {
  dead: "bg-slate-200 text-slate-900",
  "at-risk": "bg-amber-300 text-amber-950",
  healthy: "bg-emerald-300 text-emerald-950",
  unknown: "bg-zinc-300 text-zinc-900",
};

/** True when any data source failed (anything but ok / not_applicable). */
function hasDataGap(certificate: DeathCertificate): boolean {
  return SOURCES.some((source) => {
    const status = certificate.sources[source];
    return status !== "ok" && status !== "not_applicable";
  });
}

function Visual({ verdict, name }: { verdict: Verdict; name: string }) {
  switch (verdict) {
    case "dead":
      return <Tombstone name={name} />;
    case "at-risk":
      return <CrackedGrave />;
    case "unknown":
      return <UnknownGrave />;
    case "healthy":
      return <UndisturbedGround />;
    default: {
      const unreachable: never = verdict;
      return unreachable;
    }
  }
}

/**
 * One dependency as a focusable button. The accessible name is the package
 * name plus the verdict; score and first reason are linked as the description.
 * All text is rendered through React escaping (Req 15.10).
 */
export function Grave({ certificate, graveState, onSelect, buttonRef }: GraveProps) {
  const { name, verdict, deadScore, scoreReasons } = certificate;
  const label = VERDICT_LABEL[verdict];
  const isUnknown = verdict === "unknown";
  // An unknown grave shows why it is unknown; its score reasons come from partial signals only.
  const firstReason = isUnknown
    ? certificate.verdictReason
    : scoreReasons.length > 0
      ? scoreReasons[0]
      : null;
  const incomplete = !isUnknown && hasDataGap(certificate);
  const detailsId = `grave-details-${encodeURIComponent(name)}`;
  const state: GraveState = graveState ?? verdict;
  // Non-healthy graves use p-3; the healthy style carries its own smaller p-2.
  const padding = verdict === "healthy" ? "" : "p-3 ";

  if (state === "revived") {
    const badgeId = `grave-badge-${encodeURIComponent(name)}`;
    return (
      <button
        type="button"
        ref={buttonRef}
        data-verdict={verdict}
        data-grave-state="revived"
        aria-label={`${name} Revived`}
        aria-describedby={badgeId}
        onClick={() => onSelect(certificate)}
        className="flex w-full flex-col items-start gap-2 rounded-lg border border-spirit bg-green-950/60 p-3 text-left text-green-50 shadow-[0_0_24px_rgba(74,222,128,0.35)] transition hover:brightness-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 motion-safe:animate-grave-rise"
      >
        <span className="break-words font-mono text-sm font-semibold">{name}</span>
        <RevivedGrave originalVerdictLabel={label} firstReason={firstReason} />
        <ResurrectionBadge id={badgeId} />
      </button>
    );
  }

  return (
    <button
      type="button"
      ref={buttonRef}
      data-verdict={verdict}
      aria-label={`${name}, ${label}`}
      aria-describedby={firstReason !== null ? detailsId : undefined}
      onClick={() => onSelect(certificate)}
      className={`flex w-full items-start gap-3 rounded-lg border ${padding}text-left transition hover:brightness-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 ${VERDICT_STYLE[verdict]}`}
    >
      <Visual verdict={verdict} name={name} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="break-words font-mono text-sm font-semibold">{name}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`rounded px-1.5 py-0.5 font-semibold ${BADGE_STYLE[verdict]}`}>
            {label}
          </span>
          <span>{isUnknown ? "Dead score unavailable" : `Dead score: ${deadScore}`}</span>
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
