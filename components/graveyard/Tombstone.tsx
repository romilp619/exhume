/** Props for {@link Tombstone}. */
export type TombstoneProps = {
  className?: string;
};

/** Decorative cracked headstone for a `dead` verdict, engraved with "RIP". The crack
 *  runs along the right edge so it never crosses the text. Hidden from assistive
 *  technology; the verdict and the package name are always conveyed by text in `Grave`. */
export function Tombstone({ className }: TombstoneProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      data-visual="dead"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#1c2519" />
      <path d="M8 58q6-4 12 0M44 58q6-4 12 0" fill="none" stroke="#2f3d2a" strokeWidth="2" />
      <path
        d="M12 58V24C12 11 20 4 32 4s20 7 20 20v34z"
        fill="#94a3b8"
        stroke="#475569"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M52 30l-6 4 4 5-6 6 3 6"
        fill="none"
        stroke="#1e293b"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <text
        x="32"
        y="25"
        textAnchor="middle"
        fontSize="9"
        fontWeight="700"
        fontFamily="serif"
        fill="#1e293b"
      >
        RIP
      </text>
    </svg>
  );
}
