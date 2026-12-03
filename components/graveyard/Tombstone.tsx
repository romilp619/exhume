import { engraveName } from "./engrave";

/** Props for {@link Tombstone}. */
export type TombstoneProps = {
  /** Package name; engraved on the headstone, shortened with an ellipsis when long. */
  name: string;
  className?: string;
};

/** Decorative cracked headstone for a `dead` verdict, engraved with "RIP" and the
 *  (shortened) package name. Hidden from assistive technology; the verdict and the
 *  full name are always conveyed by text in `Grave`. */
export function Tombstone({ name, className }: TombstoneProps) {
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
        d="M36 4l-5 11 7 7-6 9 5 8"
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
      <text
        x="32"
        y="45"
        textAnchor="middle"
        fontSize="6"
        fontFamily="monospace"
        fill="#1e293b"
      >
        {engraveName(name)}
      </text>
    </svg>
  );
}
