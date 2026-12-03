/** Decorative ghostly headstone for an `unknown` verdict: a dashed outline, a
 *  translucent fill and a faint question mark. Hidden from assistive technology;
 *  the verdict is always conveyed by text in `Grave`. */
export function UnknownGrave({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      data-visual="unknown"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#27272a" opacity="0.6" />
      <path
        d="M14 58V26C14 13 22 6 32 6s18 7 18 20v32z"
        fill="#a1a1aa"
        fillOpacity="0.18"
        stroke="#a1a1aa"
        strokeWidth="2"
        strokeDasharray="4 3"
        strokeLinejoin="round"
      />
      <text
        x="32"
        y="39"
        textAnchor="middle"
        fontSize="22"
        fontWeight="700"
        fontFamily="serif"
        fill="#d4d4d8"
        opacity="0.45"
      >
        ?
      </text>
    </svg>
  );
}
