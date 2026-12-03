import { HauntedExampleButton } from "@/components/scan/HauntedExampleButton";

export const TAGLINE =
  "Find the dead packages in your dependencies. Resurrect them, with proof.";

/** Fixed star positions in the 1200 x 400 sky viewBox: [x, y, radius]. */
const STARS: ReadonlyArray<readonly [number, number, number]> = [
  [60, 40, 1.4],
  [140, 110, 1],
  [210, 60, 1.6],
  [290, 150, 1],
  [350, 30, 1.2],
  [430, 95, 1.4],
  [520, 50, 1],
  [590, 140, 1.2],
  [660, 35, 1.6],
  [740, 105, 1],
  [810, 60, 1.2],
  [880, 160, 1],
  [940, 25, 1.4],
  [1010, 120, 1],
  [1160, 150, 1.4],
  [1190, 60, 1],
];

const FOG_BACKGROUND =
  "radial-gradient(ellipse 35% 60% at 20% 70%, rgba(203,213,225,0.35), transparent 70%)," +
  "radial-gradient(ellipse 40% 55% at 55% 60%, rgba(203,213,225,0.3), transparent 70%)," +
  "radial-gradient(ellipse 30% 60% at 85% 75%, rgba(203,213,225,0.35), transparent 70%)";

export type HeroProps = {
  /** Scroll to the scan form and focus the repository URL input. */
  onScanProject: () => void;
  /** Run the haunted example scan. */
  onTryExample: () => void;
  /** True while a scan runs; disables the example button. */
  exampleDisabled?: boolean;
};

const SCAN_BUTTON_CLASS =
  "rounded-md bg-orange-500 px-4 py-2 font-semibold text-black hover:bg-orange-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-300";

export function Hero({ onScanProject, onTryExample, exampleDisabled = false }: HeroProps) {
  return (
    <header className="relative isolate overflow-hidden">
      <div
        aria-hidden="true"
        data-hero-layer="sky"
        className="pointer-events-none absolute inset-0 -z-10"
      >
        <svg
          viewBox="0 0 1200 400"
          preserveAspectRatio="xMaxYMin slice"
          focusable="false"
          className="absolute inset-0 h-full w-full"
        >
          <defs>
            <radialGradient id="hero-moon-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f4efd8" stopOpacity="1" />
              <stop offset="45%" stopColor="#f4efd8" stopOpacity="0.9" />
              <stop offset="60%" stopColor="#f4efd8" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#f4efd8" stopOpacity="0" />
            </radialGradient>
          </defs>
          {STARS.map(([x, y, r]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill="#f4efd8" opacity="0.7" />
          ))}
          <circle data-hero-moon="" cx="1080" cy="80" r="75" fill="url(#hero-moon-glow)" />
        </svg>
        <svg
          viewBox="0 0 1200 120"
          preserveAspectRatio="none"
          focusable="false"
          className="absolute inset-x-0 bottom-0 h-24 w-full sm:h-28"
        >
          <path
            data-hero-hill="far"
            d="M0 70 C120 30 240 40 360 62 C480 84 560 30 700 36 C840 42 960 90 1080 58 C1140 44 1180 46 1200 52 L1200 120 L0 120 Z"
            fill="#101a2e"
          />
          <path
            data-hero-hill="near"
            d="M0 96 C140 70 260 82 400 94 C540 106 640 66 800 72 C940 78 1060 108 1200 84 L1200 120 L0 120 Z"
            fill="#070b16"
          />
        </svg>
      </div>
      <div
        aria-hidden="true"
        data-hero-layer="fog"
        className="pointer-events-none absolute inset-x-[-10%] bottom-0 -z-10 h-32 opacity-70 motion-safe:animate-fog-drift"
        style={{ backgroundImage: FOG_BACKGROUND }}
      />
      <div className="mx-auto max-w-5xl px-4 pb-28 pt-28 text-center sm:px-8">
        <h1 className="font-display text-5xl font-bold tracking-wide text-moon sm:text-6xl">
          Exhume
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-lg text-mist">{TAGLINE}</p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <button type="button" onClick={onScanProject} className={SCAN_BUTTON_CLASS}>
            Scan your project
          </button>
          <HauntedExampleButton onClick={onTryExample} disabled={exampleDisabled} />
        </div>
      </div>
    </header>
  );
}
