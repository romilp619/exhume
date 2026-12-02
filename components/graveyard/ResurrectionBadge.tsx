export type ResurrectionBadgeProps = {
  /** Element id, so a Grave can list the badge in its `aria-describedby`
   *  and assistive technology reads it as part of the description (Req 15.3). */
  id?: string;
  className?: string;
};

/** Plain-text badge label (Req 15.1). */
export const RESURRECTION_BADGE_TEXT = "Resurrection available";

/**
 * The "Resurrection available" badge. The parent decides when to render it:
 * only for a `revived` Grave_State (Req 15.1, 15.2). It is plain text, so it
 * is readable without relying on color, and is rendered through React escaping.
 */
export function ResurrectionBadge({ id, className }: ResurrectionBadgeProps) {
  const base =
    "inline-block rounded border border-lime-300 bg-lime-950 px-1.5 py-0.5 text-xs font-semibold text-lime-200";
  return (
    <span id={id} className={className ? `${base} ${className}` : base}>
      {RESURRECTION_BADGE_TEXT}
    </span>
  );
}
