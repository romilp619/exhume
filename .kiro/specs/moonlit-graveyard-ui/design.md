# Design Document: Moonlit Graveyard UI

## Overview

This design restyles the Exhume landing page as a moonlit graveyard. It changes markup, CSS and inline SVG only. Scan requests, the `/api/scan` route, scan result data, the Revived_Registry data and the drawer's content stay as they are.

The work splits into three layers:

1. **Theme tokens and keyframes** in `app/globals.css` (Tailwind v4 `@theme`), plus the two fonts loaded in `app/layout.tsx` through `next/font/google`.
2. **Pure helpers** with property tests:
   - `lib/revived/prove-example.ts`: the Example_Selector and the Prove example view model (React-free).
   - `components/graveyard/grave-partition.ts`: splits Graves into non-healthy and healthy, and builds the Healthy_Toggle text.
   - `components/graveyard/engrave.ts`: shortens a package name for the headstone engraving.
   - `components/scan/elapsed.ts`: elapsed whole seconds for the Loading_Indicator.
   - `components/ui/contrast.ts`: WCAG contrast ratio, used by a test that checks the theme tokens.
3. **Components** that only render the data they receive: a new `components/landing/` folder (Hero, HowItWorks, Footer), new Grave_Visuals, a regrouped Summary_Bar, the Healthy_Toggle in Graveyard, a parchment Death_Certificate_Drawer, and a Loading_Indicator in Scan_Form.

### Design decisions

| Decision | Choice | Reason |
| --- | --- | --- |
| Page section order | Hero, How it works, Scan form, Graveyard, Footer | Matches the Landing_Page definition in the requirements. How it works is a compact three-column row at Desktop_Width, so the form stays near the top. |
| Where animations live | CSS keyframes as Tailwind v4 `--animate-*` theme tokens, applied only with the `motion-safe:` variant | Reduced_Motion then needs no JavaScript: without `motion-safe` the element renders in its final state (Req 3.3, 9.2, 12.7). |
| Replaying the Rise_Animation on a new scan | `app/page.tsx` keys `<Graveyard>` with a scan counter | A new result remounts the Graves, so the one-shot CSS animation plays again. Graveyard also resets its own state on a new `result` for direct use (Req 8.7). |
| Healthy list when collapsed | The `<ul id>` stays mounted with `hidden`, children rendered only when expanded | `aria-controls` must point at an element that exists (Req 8.8). Collapsed Graves are not in the DOM, so they are not focusable. |
| Elapsed counter | Derived from `Date.now()` minus the start time, refreshed by a 1 s interval | Stays correct if the browser throttles timers. Vitest fake timers mock `Date`, so tests stay deterministic. |
| Counter placement | Sibling of the `role="status"` region, not inside it | The live region then contains only `PROGRESS_TEXT`, so it is announced once (Req 12.3). Existing tests that expect an empty status region when idle keep passing. |
| Contrast verification | Colour tokens declared once in `globals.css`; a test parses them and checks every declared foreground/background pair with `contrastRatio` | jsdom has no computed colours. Checking tokens is the closest automated evidence for Req 10.2, 13.1, 13.2. |
| Number formatting | Own digit-grouping function, not `toLocaleString` | Output does not depend on the ICU data of the runtime. |
| No `xmlns` on SVGs | React does not need it | `lib/revived/offline.test.ts` rejects any URL other than osv.dev links in `components/graveyard/` source files. |

## Architecture

```mermaid
flowchart TD
  subgraph app
    Layout["app/layout.tsx<br/>next/font: Cinzel, Inter"]
    Page["app/page.tsx (client)<br/>REGISTRY, PROVE_EXAMPLE, scan state + key"]
    CSS["app/globals.css<br/>@theme tokens + keyframes"]
  end
  subgraph lib_revived["lib/revived (pure)"]
    Registry["registry.ts<br/>parseRegistry, matchRevival, resolveGraveState"]
    Prove["prove-example.ts<br/>selectProveExample, describeProveExample, formatCount"]
    Types["types.ts<br/>CREW_ORDER, RevivalEntry"]
  end
  subgraph landing["components/landing"]
    Hero["Hero.tsx"]
    How["HowItWorks.tsx"]
    Footer["Footer.tsx"]
  end
  subgraph scan["components/scan"]
    Form["ScanForm.tsx"]
    Loading["LoadingIndicator.tsx"]
    Elapsed["elapsed.ts (pure)"]
  end
  subgraph graveyard["components/graveyard"]
    GY["Graveyard.tsx<br/>Healthy_Toggle"]
    Part["grave-partition.ts (pure)"]
    SB["SummaryBar.tsx"]
    Grave["Grave.tsx"]
    Visuals["Tombstone / CrackedGrave / RevivedGrave /<br/>UnknownGrave / UndisturbedGround"]
    Engrave["engrave.ts (pure)"]
    Drawer["DeathCertificateDrawer.tsx<br/>+ ResurrectionSection.tsx"]
  end
  Contrast["components/ui/contrast.ts (pure)"]

  Layout --> Page
  Page --> Hero
  Page --> How
  Page --> Form
  Page --> GY
  Page --> Footer
  Page --> Registry
  Page --> Prove
  Prove --> Types
  How -.props.-> Prove
  Form --> Loading
  Loading --> Elapsed
  GY --> Part
  GY --> SB
  GY --> Grave
  GY --> Drawer
  Grave --> Visuals
  Visuals --> Engrave
  CSS -. tokens checked by .-> Contrast
```

Boundaries follow the steering docs. `lib/revived/prove-example.ts` imports only `./types`. Components receive data through props and fetch nothing. Pure helpers in `components/` sit next to the components that use them, as `drawer-format.ts` already does.

### File map

| File | Change |
| --- | --- |
| `app/globals.css` | Theme colour tokens, font tokens, keyframes `fog-drift`, `grave-rise`, `dig`, plain night body background |
| `app/layout.tsx` | Load Cinzel and Inter with `next/font/google`, expose CSS variables on `<html>`, body uses `font-sans` |
| `app/page.tsx` | New section order, Hero, HowItWorks, Footer, scan counter key on Graveyard |
| `lib/revived/prove-example.ts` (+ `.prop.test.ts`, `.test.ts`) | New |
| `components/landing/Hero.tsx`, `HowItWorks.tsx`, `Footer.tsx` (+ `.test.tsx`) | New |
| `components/scan/ScanForm.tsx` | Elapsed state, Loading_Indicator next to the status region |
| `components/scan/LoadingIndicator.tsx`, `elapsed.ts` (+ tests) | New |
| `components/graveyard/Graveyard.tsx` | Partition, Healthy_Toggle, healthy list |
| `components/graveyard/grave-partition.ts`, `engrave.ts` (+ tests) | New |
| `components/graveyard/SummaryBar.tsx` | Main_Stats grid plus Secondary_Chips list, emphasis on Dead and Revived |
| `components/graveyard/Grave.tsx` and the five visual files | New SVG visuals, healthy size, revived glow and rise |
| `components/graveyard/DeathCertificateDrawer.tsx`, `ResurrectionSection.tsx` | Parchment and ink classes only |
| `components/ui/contrast.ts` (+ `.prop.test.ts`), `components/ui/theme-contrast.test.ts` | New |
| Existing tests listed in "Test updates" | Updated for new markup |

## Components and Interfaces

### Theme (`app/globals.css`)

```css
@import "tailwindcss";

@theme inline {
  --font-display: var(--font-cinzel);
  --font-sans: var(--font-inter);
}

@theme {
  /* Night surfaces */
  --color-night: #070b16;
  --color-night-raised: #0f1626;
  --color-mist: #cbd5e1;        /* body text on night */
  --color-mist-muted: #94a3b8;  /* secondary text on night */
  --color-moon: #f4efd8;
  --color-ember: #fb923c;       /* headings, focus ring on night */
  --color-spirit: #4ade80;      /* revived glow and accents */

  /* Parchment surfaces (drawer) */
  --color-parchment: #f3e7c9;
  --color-parchment-deep: #e6d5ab;
  --color-ink: #2a1d0f;
  --color-ink-muted: #5a4328;
  --color-ink-accent: #7a2e0e;  /* section headings, links, focus ring on parchment */

  --animate-fog-drift: fog-drift 40s linear infinite alternate;
  --animate-grave-rise: grave-rise 800ms cubic-bezier(0.2, 0.8, 0.2, 1) 1 both;
  --animate-dig: dig 1.2s ease-in-out infinite;

  @keyframes fog-drift {
    from { transform: translateX(-8%); }
    to   { transform: translateX(8%); }
  }
  @keyframes grave-rise {
    from { transform: translateY(1.5rem); opacity: 0.35; }
    to   { transform: translateY(0); opacity: 1; }
  }
  @keyframes dig {
    0%, 100% { transform: rotate(-12deg); }
    50%      { transform: rotate(18deg) translateY(2px); }
  }
}

body {
  background-color: var(--color-night); /* plain colour, no image or pattern (Req 1.4) */
  color: var(--color-mist);
}
```

The fog drift is 40 s per cycle (Req 3.2 asks for at least 20 s). The rise lasts 800 ms (Req 9.1 asks for 400 to 1200 ms) and runs once (`1 both`). The body has no `background-image`, so there are no grid or line patterns (Req 1.4).

### Fonts (`app/layout.tsx`)

```tsx
import { Cinzel, Inter } from "next/font/google";

const display = Cinzel({ subsets: ["latin"], weight: ["700"], variable: "--font-cinzel", display: "swap" });
const body = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body className="min-h-screen bg-night font-sans text-mist antialiased">{children}</body>
    </html>
  );
}
```

Only the Logo uses `font-display` (Req 2.1). Everything else inherits `font-sans` (Inter). Package names keep `font-mono` (Req 2.2). `next/font/google` downloads the font files at build time and serves them from the app (Req 2.3). Tests never import `layout.tsx`, so jsdom never loads `next/font`.

### Landing page (`app/page.tsx`)

```tsx
const REGISTRY = parseRegistry(JSON.stringify(registryData));
const PROVE_EXAMPLE = describeProveExampleOrNull(selectProveExample(REGISTRY));

type ScanView = { result: ScanResult; id: number };

export default function Page() {
  const [scan, setScan] = useState<ScanView | null>(null);
  const handleResult = (result: ScanResult) =>
    setScan((previous) => ({ result, id: (previous?.id ?? 0) + 1 }));

  return (
    <>
      <Hero />
      <main className="mx-auto flex max-w-5xl flex-col gap-10 px-4 py-10 sm:px-8">
        <HowItWorks example={PROVE_EXAMPLE} crew={CREW_ORDER} />
        <ScanForm onResult={handleResult} />
        {scan !== null ? (
          <section aria-labelledby="graveyard-heading">
            <h2 id="graveyard-heading">Your graveyard</h2>
            <Graveyard key={scan.id} result={scan.result} registry={REGISTRY} />
          </section>
        ) : null}
      </main>
      <Footer />
    </>
  );
}
```

`describeProveExampleOrNull(entry)` is a two-line local helper that returns `null` for `null` and otherwise calls `describeProveExample`. A failed scan never calls `onResult`, so the previous result and its key stay in place (unchanged behaviour). Heading order: `h1` in Hero, then `h2` for How it works, Scan form and Your graveyard (Req 13.5).

### Hero (`components/landing/Hero.tsx`)

A `<header>` with a decorative layer stack and the text on top.

```tsx
export const TAGLINE = "Find the dead packages in your dependencies. Resurrect them, with proof.";

export function Hero() {
  return (
    <header className="relative isolate overflow-hidden">
      <div aria-hidden="true" data-hero-layer="sky" className="absolute inset-0 -z-10">
        <svg viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice" className="h-full w-full" focusable="false">
          {/* sky radial gradient, a few fixed star circles */}
          {/* moon: circle with radial gradient fading to transparent (soft edge) */}
          {/* hill far: path, fill #111a2e; hill near: path, fill #0b1220 */}
        </svg>
      </div>
      <div aria-hidden="true" data-hero-layer="fog"
           className="pointer-events-none absolute inset-x-[-10%] bottom-0 -z-10 h-32 bg-[radial-gradient(...)] opacity-60 motion-safe:animate-fog-drift" />
      <div className="mx-auto max-w-5xl px-4 pb-24 pt-20 text-center sm:px-8">
        <h1 className="font-display text-5xl font-bold tracking-wide text-moon sm:text-6xl">Exhume</h1>
        <p className="mt-4 text-lg text-mist">{TAGLINE}</p>
      </div>
    </header>
  );
}
```

- The SVG draws the sky, the moon and two hill paths (Req 3.1). The moon uses a radial gradient whose outer stop is transparent, so its edge is soft.
- The fog is a CSS layer of soft radial gradients. These are blurred blobs, not lines. It animates only under `motion-safe:` (Req 3.2, 3.3).
- Every decorative layer has `aria-hidden="true"` (Req 3.6, 13.6). The SVG has no `xmlns` attribute.
- The `overflow-hidden` wrapper and the negative inset on the fog keep the drift from causing horizontal scroll at 375 px (Req 13.4).
- Gradient `id`s are prefixed `hero-` and used once per page.

### How it works (`components/landing/HowItWorks.tsx`)

```tsx
export type HowItWorksProps = {
  /** View model of the Prove_Example, or null when the registry is empty (Req 4.8). */
  example: ProveExampleView | null;
  /** Crew_Order, passed in so the component renders data only (Req 4.3, 4.9). */
  crew: readonly CrewAgent[];
};
```

Markup: `<section aria-labelledby="how-heading">` with `<h2 id="how-heading">How it works</h2>` and an `<ol>` of three `<li>`s in the order Scan, Revive, Prove (Req 4.1). Each step has an `h3` title and a short paragraph.

| Step | Text |
| --- | --- |
| Scan | "Exhume checks every dependency against the npm registry, OSV.dev and GitHub." (Req 4.2) |
| Revive | "A crew of {crew.length} Kiro agents ports the package: {crew.join(", ")}." The names render in a list in the order given (Req 4.3). |
| Prove | "Differential property tests run the original and the revived package on the same generated inputs, and a passing run produces an equivalence certificate." (Req 4.4) |

When `example` is not null, the Prove step adds a `<dl>` or short sentence built only from the view model (Req 4.5, 4.9):

> Example: `{packageName}` {originalVersion}, {properties} properties, {totalInputs} inputs, CVEs fixed: {cveIds joined with ", "} *or* "no CVEs fixed".

When `example` is null the Prove step renders only its description (Req 4.8). The component holds no package names, versions or counts.

### Example selector and view model (`lib/revived/prove-example.ts`)

```ts
import type { RevivalEntry, RevivedRegistry } from "./types";

/** Package preferred as the Prove example (Req 5.1). */
export const PREFERRED_PROVE_PACKAGE = "ip";
/** Shown in place of CVE IDs when the example fixed none (Req 4.7). */
export const NO_CVES_FIXED_TEXT = "no CVEs fixed";

/**
 * Returns the registry's own entry used as the Prove example, or null.
 * 1. The first entry whose `package` is exactly "ip".
 * 2. Otherwise the entry with the most `cvesFixed`, then the highest
 *    `totalInputs`, then the earliest position.
 * 3. Null for an empty registry.
 * Pure: reads only, never throws, never copies the entry (Req 5.1 to 5.5).
 */
export function selectProveExample(registry: RevivedRegistry): RevivalEntry | null;

export type ProveExampleView = {
  packageName: string;
  originalVersion: string;
  /** `properties` with comma thousands separators. */
  properties: string;
  /** `totalInputs` with comma thousands separators. */
  totalInputs: string;
  /** Every `cvesFixed[i].id` in order. Empty means "no CVEs fixed". */
  cveIds: readonly string[];
};

export function describeProveExample(entry: RevivalEntry): ProveExampleView;

/**
 * Groups the digits of a non-negative safe integer with commas
 * (33500 -> "33,500"). Any other number is returned as String(n).
 */
export function formatCount(n: number): string;
```

Implementation notes:

- `selectProveExample` loops once over `registry.entries`. It returns the first `ip` match immediately. Otherwise it keeps the best entry so far and replaces it only when the candidate is strictly better (`cvesFixed.length` greater, or equal with `totalInputs` greater). Strict comparison keeps the earliest position on a full tie.
- Comparisons treat a non-finite `totalInputs` as `-Infinity`, so the loop is total for loose data.
- `formatCount`: `Number.isSafeInteger(n) && n >= 0 ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",") : String(n)`.
- The file has no URL and no network call, so `lib/revived/offline.test.ts` keeps passing.

With the current registry the selector returns `ip` 2.0.1, which renders as "21 properties, 33,500 inputs, CVEs fixed: CVE-2024-29415".

### Scan form and Loading_Indicator

`components/scan/elapsed.ts`:

```ts
/** Whole seconds from start to now. 0 when now is before start or either value is not finite. */
export function elapsedWholeSeconds(startMs: number, nowMs: number): number;
/** "<S> s" (Req 12.2). */
export function formatElapsed(seconds: number): string;
```

`ScanForm` changes:

```tsx
const [elapsed, setElapsed] = useState(0);
const startedAt = useRef(0);

async function run(request: ScanRequest) {
  if (inFlight.current) return;
  inFlight.current = true;
  startedAt.current = Date.now();
  setElapsed(0);            // restart at 0 on every scan (Req 12.6)
  setError(null);
  setPending(true);
  // ... unchanged
}

useEffect(() => {
  if (!pending) return;
  const id = setInterval(() => setElapsed(elapsedWholeSeconds(startedAt.current, Date.now())), 1000);
  return () => clearInterval(id);   // stops on result, error and unmount (Req 12.4, 12.5)
}, [pending]);
```

Rendering, replacing the current status `div`:

```tsx
<div className="flex min-h-10 items-center justify-center gap-3">
  {pending ? <DiggingShovel /> : null}
  <div role="status" aria-live="polite" className="text-sm text-orange-200">
    {pending ? PROGRESS_TEXT : null}
  </div>
  {pending ? <ElapsedCounter seconds={elapsed} /> : null}
</div>
```

`LoadingIndicator.tsx` exports `DiggingShovel` (an `aria-hidden` SVG of a shovel and a dirt mound, animated with `motion-safe:animate-dig`, Req 12.7) and `ElapsedCounter`:

```tsx
export function ElapsedCounter({ seconds }: { seconds: number }) {
  return (
    <span className="text-sm tabular-nums text-mist-muted" data-elapsed="">
      <span className="sr-only">Elapsed time </span>
      {formatElapsed(seconds)}
    </span>
  );
}
```

The counter is outside the live region, so ticks are not announced (Req 12.3). The status region content is exactly `PROGRESS_TEXT` while pending and empty otherwise, as before.

### Summary bar (`components/graveyard/SummaryBar.tsx`)

```tsx
<section aria-label="Scan summary" className="flex flex-col gap-3">
  <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-summary="main">
    <Stat label="Dependencies" value={...} />
    <Stat label="Dead" value={...} emphasis="dead" />
    <Stat label="At risk" value={...} />
    <Stat label="Revived" value={...} emphasis="revived" />
    <Stat label="Vulnerabilities" value={formatVulnerabilityTotal(...)} />
  </dl>
  {summary.unknown > 0 || summary.unscanned > 0 ? (
    <dl className="flex flex-wrap gap-2 text-xs" data-summary="secondary">
      {summary.unknown > 0 ? <Chip label="Unknown (data unavailable)" value={...} /> : null}
      {summary.unscanned > 0 ? <Chip label="Unscanned" value={...} /> : null}
    </dl>
  ) : null}
</section>
```

- `grid-cols-2` below Desktop_Width and `lg:grid-cols-5` at 1024 px and above (Req 6.1, 6.2). Tailwind's `lg` breakpoint is 64rem, which is 1024 px. At 375 px, two columns fit without horizontal scroll.
- The Main_Stats order is Dependencies, Dead, At risk, Revived, Vulnerabilities (Req 6.1). The Unknown stat moves out of the main grid into the chips (Req 6.3).
- A `Stat` with `emphasis` gets `border-2`, a larger value (`text-2xl`), a `data-emphasis` attribute, and a small `aria-hidden` icon inside the `dt` before the label text: a skull for Dead and a sprout for Revived (Req 6.6). The icon has no text, so the `dt` text content stays "Dead" or "Revived".
- A `Chip` is a `div` containing `dt` then `dd`, using `text-xs` for both, smaller than the Main_Stats value (`text-lg` / `text-2xl`) (Req 6.5).
- Label and value strings are unchanged, including "at least" (Req 6.7). Each `dt` is followed directly by its `dd`, as the existing `SummaryBar.test.tsx` checks.

### Grave and Grave_Visuals

`Grave.tsx` keeps its props, accessible names, `aria-describedby`, `data-verdict` and `data-grave-state` (Req 1.5). Changes:

| Grave_State | Visual component | Visual content (all `aria-hidden="true" focusable="false"`) | Button styling |
| --- | --- | --- | --- |
| `dead` | `Tombstone` | Rounded headstone with a jagged crack path, "RIP" `<text>`, and the engraved name `<text>` from `engraveName(name)` (Req 7.1, 7.2) | slate stone border, night-raised background |
| `at-risk` | `CrackedGrave` | Headstone rotated about 8° on a mound, ivy paths and leaves climbing one side (Req 7.3) | amber border |
| `revived` | `RevivedGraveVisual` | Green headstone, sprout on top, green radial glow behind (Req 7.4). Keeps `data-revived-visual` and `data-glow` | spirit green border, static `shadow-[0_0_24px_rgba(74,222,128,0.35)]`, `motion-safe:animate-grave-rise` |
| `unknown` | `UnknownGrave` | Headstone outline drawn with `stroke-dasharray`, translucent fill, a faint "?" (Req 7.5) | `border-dashed` zinc border |
| `healthy` | `UndisturbedGround` | Small grass mound with blades, `h-10 w-10` instead of `h-16 w-16` (Req 7.6) | `p-2`, `border-emerald-900/50`, lower contrast than the other states |

Text content is unchanged for every state: the name span, the Verdict_Label chip (for unknown: "Unknown - data unavailable"), the dead score text, the "Incomplete data" marker and the first reason (Req 7.5, 7.7). The revived Grave still renders `RevivedGrave` with "Revived", "Original verdict: …" and `ResurrectionBadge` (Req 7.4).

The visuals receive `name` only where needed:

```tsx
export function Tombstone({ name, className }: { name: string; className?: string });
```

`Grave` passes `certificate.name`. Other visuals keep their current signatures.

`components/graveyard/engrave.ts`:

```ts
/** Longest name engraved in full on the 64-unit headstone. */
export const ENGRAVE_MAX_CHARS = 10;

/**
 * The name to engrave. Returns `name` when it has at most `maxChars` code points,
 * otherwise its first `maxChars - 1` code points followed by "…".
 * `maxChars` below 1 is treated as 1.
 */
export function engraveName(name: string, maxChars?: number): string;
```

It splits by code point (`Array.from`) so a surrogate pair is never cut. The full name stays visible in the Grave's name span (Req 7.2).

**Rise_Animation (Req 9).** The revived button gets `motion-safe:animate-grave-rise`. It animates only `transform` and `opacity`, never `visibility`, `pointer-events` or `disabled`, so the button stays focusable and clickable while it rises (Req 9.3). Under Reduced_Motion the class does not apply, and the static glow shadow (unprefixed) shows the final state (Req 9.2). Because `app/page.tsx` keys Graveyard by scan id, each new result mounts fresh buttons and the animation plays once per result (Req 9.1).

### Graveyard healthy collapse

`components/graveyard/grave-partition.ts`:

```ts
import type { DeathCertificate } from "@/lib/types";
import type { GraveState } from "@/lib/revived/types";

export type GraveItem = { certificate: DeathCertificate; graveState: GraveState };

/** Splits Graves into non-healthy (`primary`) and healthy, both in input order. */
export function partitionGraves(items: readonly GraveItem[]): {
  primary: GraveItem[];
  healthy: GraveItem[];
};

/** "<N> healthy, show all" when collapsed, "<N> healthy, hide" when expanded. */
export function healthyToggleLabel(count: number, expanded: boolean): string;
```

`Graveyard.tsx` changes:

```tsx
const [showHealthy, setShowHealthy] = useState(false);
const healthyListId = useId();

const items = useMemo<GraveItem[]>(
  () => result.certificates.map((certificate) => ({
    certificate,
    graveState: displays.get(certificate.name)?.graveState ?? certificate.verdict,
  })),
  [result.certificates, displays],
);
const { primary, healthy } = useMemo(() => partitionGraves(items), [items]);

// Existing reset effect also collapses the healthy list (Req 8.7).
useEffect(() => {
  setSelected(null);
  returnFocusTo.current = null;
  setShowHealthy(false);
}, [result]);
```

```tsx
<section aria-label="Dependencies" className="flex flex-col gap-3">
  {primary.length > 0 ? <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">{primary.map(renderItem)}</ul> : null}
  {healthy.length > 0 ? (
    <>
      <button type="button" aria-expanded={showHealthy} aria-controls={healthyListId}
              onClick={() => setShowHealthy((v) => !v)}>
        {healthyToggleLabel(healthy.length, showHealthy)}
      </button>
      <ul id={healthyListId} hidden={!showHealthy} className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {showHealthy ? healthy.map(renderItem) : null}
      </ul>
    </>
  ) : null}
</section>
```

- `renderItem` is the existing `<li><Grave … buttonRef={setButtonRef(name)} /></li>`, so a healthy Grave opens the drawer and gets focus back on close through the existing `buttonRefs` map (Req 8.6). The healthy list stays expanded while the drawer is open, so its button still exists when focus returns.
- The toggle comes after the non-healthy Graves (Req 8.1). It is absent when there are no healthy Graves (Req 8.2). It starts collapsed (Req 8.3) and switches text and `aria-expanded` on each activation (Req 8.4, 8.5).
- The section still renders when every certificate is healthy, holding only the toggle and list.
- The toggle uses the night focus ring (`focus-visible:ring-2 ring-ember`).

### Parchment drawer

`DeathCertificateDrawer.tsx` and `ResurrectionSection.tsx` change classes only. The effect hook, keyboard handling, `role`, `aria-modal`, `aria-labelledby`, `tabIndex`, backdrop `onMouseDown` and overflow lock are untouched (Req 10.3). No text, section or field changes (Req 10.4).

| Element | Before | After |
| --- | --- | --- |
| Panel | `bg-neutral-950 text-neutral-100` | `bg-parchment text-ink` with an inset shadow `shadow-[inset_0_0_60px_rgba(90,67,40,0.35)]` for aged edges, a double border on the left `border-l-4 border-double border-ink-muted` |
| Eyebrow, row labels, scan date, "Revived by:" | `text-neutral-400` | `text-ink-muted` |
| Section headings, OSV links | `text-orange-300` | `text-ink-accent` (links keep `underline`) |
| Score text | `text-neutral-300` | `text-ink-muted` |
| Boxes (vulnerability, CVE, behaviour change) | `border-neutral-700` | `border-ink-muted/40 bg-parchment-deep/40` |
| Partial data notices | `border-yellow-700 bg-yellow-950/40 text-yellow-100` | `border-amber-800 bg-amber-100 text-amber-950` |
| Install snippet `pre` | `bg-neutral-900` | `bg-parchment-deep text-ink border-ink-muted/40` |
| Buttons (Close, Copy snippet) | `border-neutral-600 hover:bg-neutral-800`, orange outline | `border-ink-muted hover:bg-parchment-deep`, `focus-visible:outline-ink-accent` |
| Title | inherits `text-neutral-100` | inherits `text-ink`, stays in the Body_Font |

The orange focus outline is replaced inside the drawer because `#fb923c` on parchment is about 1.8:1. `ink-accent` on parchment is about 7.7:1 (Req 13.2). The `ResurrectionBadge` keeps its own `bg-lime-950 text-lime-200` pair, which is self-contained and passes on its own background.

### Footer (`components/landing/Footer.tsx`)

```tsx
export const REPOSITORY_URL = "https://github.com/romilp619/exhume";

export function Footer() {
  return (
    <footer className="mt-16 border-t border-night-raised px-4 py-8 text-center text-sm text-mist-muted">
      <p>
        <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer"
           className="text-mist underline focus-visible:outline-2 focus-visible:outline-ember">
          GitHub repository
        </a>
        <span aria-hidden="true"> · </span>MIT License<span aria-hidden="true"> · </span>Built with Kiro
      </p>
    </footer>
  );
}
```

The link's accessible name is "GitHub repository" (Req 11.2). It opens in a new tab with `rel="noopener noreferrer"` (Req 11.5). The texts "MIT License" and "Built with Kiro" match Req 11.3 and 11.4. The Footer renders after `<main>`, so it follows the Graveyard area (Req 11.1). It lives in `components/landing/`, outside the folder that `offline.test.ts` checks for URLs.

### Contrast helper (`components/ui/contrast.ts`)

```ts
/** Parses "#rgb" or "#rrggbb". Returns null for anything else. */
export function parseHexColor(hex: string): { r: number; g: number; b: number } | null;
/** WCAG 2.1 relative luminance of an sRGB colour, 0 to 1. */
export function relativeLuminance(rgb: { r: number; g: number; b: number }): number;
/** WCAG 2.1 contrast ratio, 1 to 21, symmetric in its arguments. */
export function contrastRatio(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number;
```

`components/ui/theme-contrast.test.ts` reads `app/globals.css`, extracts every `--color-<name>: #hex;` token, and checks a fixed table of pairs:

| Foreground | Background | Minimum |
| --- | --- | --- |
| `mist`, `mist-muted`, `moon`, `ember` | `night`, `night-raised` | 4.5 |
| `ink`, `ink-muted`, `ink-accent` | `parchment`, `parchment-deep` | 4.5 |
| `ember` (focus ring) | `night`, `night-raised` | 3 |
| `ink-accent` (focus ring) | `parchment`, `parchment-deep` | 3 |

## Data Models

No scan, registry or API type changes. New types:

```ts
// lib/revived/prove-example.ts
export type ProveExampleView = {
  packageName: string;
  originalVersion: string;
  properties: string;
  totalInputs: string;
  cveIds: readonly string[];
};

// components/graveyard/grave-partition.ts
export type GraveItem = { certificate: DeathCertificate; graveState: GraveState };

// app/page.tsx (local)
type ScanView = { result: ScanResult; id: number };
```

## Error Handling

This feature adds no I/O, so there are no new network or parse failures. Edge cases handled in the pure functions:

| Case | Handling |
| --- | --- |
| Registry is empty or invalid | `parseRegistry` already returns an empty registry. `selectProveExample` returns `null` and the Prove step renders without an example (Req 4.8, 5.3). |
| Registry has duplicate `ip` entries | The first one wins. |
| Loose numbers in an entry (`NaN`, negative, fractional) | `selectProveExample` treats non-finite `totalInputs` as `-Infinity` and never throws. `formatCount` returns `String(n)` for anything that is not a non-negative safe integer. |
| Clock goes backwards during a scan | `elapsedWholeSeconds` clamps to 0. |
| Name longer than the headstone | `engraveName` shortens it with "…". The full name stays in the text. |
| Every certificate is healthy | The Dependencies section shows only the Healthy_Toggle and the collapsed list. |
| Fonts fail to download at build | `next/font` fails the build, so a broken deploy is caught before release. `display: "swap"` avoids invisible text while fonts load at runtime. |
| Animations under Reduced_Motion | `motion-safe:` classes do not apply; static final state shows. |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

After reflection on redundancy, the selector criteria 5.1, 5.2, 5.3 and 5.5 collapse into one model-based property against a reference oracle, and 5.4 stays separate because it checks identity and non-mutation. Criterion 4.6 (digit grouping) is its own property; 4.5, 4.7 and 4.9 combine into one view-model property. Criteria 1.6, 8.1, 8.2 and the order part of 8.4 combine into the partition property. The Grave criteria 1.5, 7.7, 7.8 and the text part of 13.3 combine into one render property. The Summary_Bar criteria 6.3, 6.4 and 6.7 combine into one render property. The contrast helper property supports 10.2, 13.1 and 13.2 together with the token example test.

### Property 1: Example_Selector matches the reference rule

*For any* list of Revival_Entries (including the empty list, duplicate package names, entries named "ip" inserted at random positions, names that differ from "ip" only by case, and ties on `cvesFixed.length` and `totalInputs`), `selectProveExample({ entries })` returns without throwing, and its result is the same object as the reference oracle's result: the first entry whose `package === "ip"` if any; otherwise the entry with the largest `cvesFixed.length`, then the largest `totalInputs`, then the smallest index; otherwise `null` for an empty list.

**Validates: Requirements 5.1, 5.2, 5.3, 5.5**

### Property 2: Example_Selector returns a registry entry and does not mutate the registry

*For any* Revived_Registry, the value returned by `selectProveExample` is either `null` or an element of `registry.entries` by reference (`entries.includes(result)`), and `registry` is deeply equal to a `structuredClone` taken before the call.

**Validates: Requirements 5.4**

### Property 3: Count formatting groups digits by three

*For any* non-negative safe integer `n`, `formatCount(n)` with all commas removed equals `String(n)`, and splitting it on commas gives a first group of 1 to 3 digits followed by groups of exactly 3 digits. *For any* other number, `formatCount(n)` equals `String(n)`.

**Validates: Requirements 4.6**

### Property 4: Prove example view carries the entry's data

*For any* Revival_Entry `e`, `describeProveExample(e)` has `packageName === e.package`, `originalVersion === e.originalVersion`, `properties === formatCount(e.properties)`, `totalInputs === formatCount(e.totalInputs)`, and `cveIds` equal to `e.cvesFixed.map(c => c.id)` in order, so it is empty exactly when `e.cvesFixed` is empty. Rendering `HowItWorks` with that view shows each of these strings, and shows "no CVEs fixed" exactly when `cveIds` is empty.

**Validates: Requirements 4.5, 4.7, 4.9**

### Property 5: Partition preserves order and separates healthy Graves

*For any* list of Grave items with arbitrary Grave_States, `partitionGraves` returns `primary` equal to the input filtered to non-healthy states and `healthy` equal to the input filtered to the healthy state, both in input order, and `primary.length + healthy.length` equals the input length. The Graveyard therefore renders a Healthy_Toggle exactly when `healthy.length > 0`.

**Validates: Requirements 1.6, 8.1, 8.2, 8.4**

### Property 6: Healthy_Toggle text

*For any* non-negative integer `n`, `healthyToggleLabel(n, false)` equals `` `${n} healthy, show all` `` and `healthyToggleLabel(n, true)` equals `` `${n} healthy, hide` ``.

**Validates: Requirements 8.1, 8.4, 8.5**

### Property 7: Engraved name fits and is a faithful prefix

*For any* string `name` and any integer `max` from 1 to 40, `engraveName(name, max)` has at most `max` code points; it equals `name` when `name` has at most `max` code points; otherwise it ends with "…" and the part before "…" equals the first `max - 1` code points of `name`.

**Validates: Requirements 7.2**

### Property 8: Grave keeps its accessible contract for every state

*For any* Death_Certificate and any Grave_State consistent with its verdict (the verdict itself, or `revived` when the verdict is `dead` or `at-risk`), the rendered Grave is a single button with `data-verdict` equal to the verdict; its accessible name is `"<name> Revived"` with `data-grave-state="revived"` and the text "Resurrection available" when the state is `revived`, and `"<name>, <Verdict_Label>"` with no `data-grave-state` and no badge otherwise; it contains the plain-text label for its state; and every `svg` inside it has `aria-hidden="true"`.

**Validates: Requirements 1.5, 7.7, 7.8, 13.3**

### Property 9: Summary_Bar renders main stats and conditional chips

*For any* summary totals, the Summary_Bar renders the Main_Stats as `dt`/`dd` pairs in the order Dependencies, Dead, At risk, Revived, Vulnerabilities with the existing value strings (including the "at least" prefix when the total is a minimum); it renders an "Unknown (data unavailable)" chip exactly when `unknown > 0` and an "Unscanned" chip exactly when `unscanned > 0`, each in the secondary list with its count as the `dd` text.

**Validates: Requirements 6.3, 6.4, 6.7**

### Property 10: Elapsed seconds are whole, non-negative and monotonic

*For any* finite `start` and finite `now`, `elapsedWholeSeconds(start, now)` is a non-negative integer equal to `Math.max(0, Math.floor((now - start) / 1000))`; *for any* `now1 <= now2`, `elapsedWholeSeconds(start, now1) <= elapsedWholeSeconds(start, now2)`; and *for any* non-negative integer `s`, `formatElapsed(s)` equals `` `${s} s` ``.

**Validates: Requirements 12.2**

### Property 11: Contrast ratio is symmetric and bounded

*For any* two sRGB colours `a` and `b`, `contrastRatio(a, b)` equals `contrastRatio(b, a)`, lies between 1 and 21 inclusive, and equals 1 when `a` equals `b`; and *for any* valid hex colour string, `parseHexColor` returns channels in 0 to 255 that round-trip to the same colour when formatted back as `#rrggbb`.

**Validates: Requirements 10.2, 13.1, 13.2**

## Testing Strategy

### Fast-check property tests (Vitest, at least 100 runs each)

| Property | File | Generators |
| --- | --- | --- |
| 1, 2 | `lib/revived/prove-example.prop.test.ts` | `fc.array(arbRevivalEntry)` from `revived.arbitraries.ts`, mapped to set some `package` values to `"ip"`, `"IP"`, `"ip "`, and to copy `cvesFixed.length` / `totalInputs` between entries to force ties; `arbRevivedRegistry` for Property 2 |
| 3 | `lib/revived/prove-example.prop.test.ts` | `fc.nat()`, `fc.maxSafeNat()`, plus `fc.double()` and negative integers for the fallback |
| 4 | `lib/revived/prove-example.prop.test.ts` (view) and `components/landing/HowItWorks.prop.test.tsx` (render, 100 runs, `cleanup` between runs) | `arbRevivalEntry` with `cvesFixed` arrays of length 0 to 4 |
| 5, 6 | `components/graveyard/grave-partition.prop.test.ts` | `fc.array` of `{ certificate: arbDeathCertificate, graveState: fc.constantFrom(...states) }`; `fc.nat()` |
| 7 | `components/graveyard/engrave.prop.test.ts` | `fc.string({ unit: "grapheme" })`, `fc.string({ unit: "binary" })`, `arbPackageName`, `fc.integer({ min: 1, max: 40 })` |
| 8 | `components/graveyard/Grave.prop.test.tsx` | `arbDeathCertificate` and a consistent Grave_State, rendered in jsdom |
| 9 | `components/graveyard/SummaryBar.prop.test.tsx` | records of `fc.nat()` totals and `fc.boolean()` for the minimum flag |
| 10 | `components/scan/elapsed.prop.test.ts` | `fc.integer` timestamps, pairs ordered with `fc.tuple(...).map(sort)` |
| 11 | `components/ui/contrast.prop.test.ts` | records of `fc.integer({ min: 0, max: 255 })` channels; hex strings built from them |

Each property test carries a tag comment in the form:

```ts
// Feature: moonlit-graveyard-ui, Property 1: Example_Selector matches the reference rule
```

`.prop.test.tsx` files run in the jsdom project because `vitest.config.ts` routes every `*.test.tsx` there. `.prop.test.ts` files run in the node project.

### Example and smoke tests

| Requirement | Test |
| --- | --- |
| 2.1, 3.1, 3.4, 3.5, 3.6, 13.5, 13.6 | `components/landing/Hero.test.tsx`: one `h1` "Exhume" with `font-display`, tagline text, sky/moon/two hills/fog layers present and `aria-hidden`; `app/page.test.tsx`: heading levels and every `svg` on the page is `aria-hidden` |
| 3.2, 3.3, 9.1, 9.2, 12.7 | `app/theme.test.ts`: reads `globals.css`, checks fog duration ≥ 20 s, rise duration 400 to 1200 ms with iteration count 1, no `repeating-` gradient and no `background-image` on `body` (Req 1.4); class checks that animated elements use `motion-safe:` |
| 4.1 to 4.4, 4.8 | `components/landing/HowItWorks.test.tsx`: three steps in order, sources named, crew count "4" and names in Crew_Order, null example renders the description only |
| 5.6 | `lib/revived/prove-example.test.ts`: source imports only `./types`; current bundled registry selects `ip` 2.0.1 |
| 6.1, 6.2, 6.5, 6.6 | `SummaryBar.test.tsx`: main `dl` has `grid-cols-2 lg:grid-cols-5`, chips use `text-xs`, Dead and Revived have `data-emphasis` and an `aria-hidden` icon |
| 7.1, 7.3 to 7.6 | `Grave.test.tsx`: per-state visual markers (`data-visual="dead"` etc.), dead headstone text "RIP" and engraved name, unknown `stroke-dasharray`, healthy `h-10` |
| 8.3 to 8.8 | `Graveyard.test.tsx`: collapsed by default with `aria-expanded="false"` and `aria-controls` pointing at the list id; expand, check order and text "hide"; collapse again; open a healthy Grave's drawer and check focus returns; `rerender` with a new result collapses |
| 9.3 | `Graveyard.test.tsx`: the revived button is not disabled, has no `pointer-events-none`, and opens the drawer on click immediately after render |
| 10.1, 10.3, 10.4 | `DeathCertificateDrawer.test.tsx` unchanged for behaviour, plus one check for `bg-parchment` and `text-ink` on the dialog |
| 10.2, 13.1, 13.2 | `components/ui/theme-contrast.test.ts` (token pairs table above) |
| 11.1 to 11.5 | `components/landing/Footer.test.tsx` and `app/page.test.tsx` (footer is after the graveyard section in document order) |
| 12.1 to 12.6 | `ScanForm.test.tsx` with `vi.useFakeTimers()`: counter "0 s" at start, "3 s" after 3 s, status text equals `PROGRESS_TEXT` and does not contain the counter, counter removed and `vi.getTimerCount()` is 0 after resolve, after reject, and after unmount; second scan starts at "0 s" |
| 1.2, 1.3 | `app/theme.test.ts`: no image files under `public/` or `components/` beyond the pre-feature list; root `package.json` dependency names equal the pre-feature list |
| 13.4 | Manual: browser devtools at 375 px, check `document.documentElement.scrollWidth <= 375`. jsdom has no layout engine. |

### Test updates for changed markup (Req 1.8)

These tests assume healthy Graves are visible. Each keeps its intent and expands the healthy list first, or asserts the collapsed state.

| File | Lines (approx.) | Update |
| --- | --- | --- |
| `components/graveyard/Graveyard.test.tsx` | 121–134 "renders one Grave per certificate in order" | Click the Healthy_Toggle first, then assert all Graves in order |
| `components/graveyard/Graveyard.test.tsx` | 135–157 "lists dead, then at-risk, then healthy…" | Assert the five non-healthy Graves in order with the toggle collapsed, then expand and assert the two healthy Graves follow in order |
| `components/graveyard/Graveyard.test.tsx` | 159–163 "keeps every Grave in the same section" | Expect 5 list items collapsed and 7 after expanding, all inside the "Dependencies" region |
| `components/graveyard/Graveyard.test.tsx` | ~320 (empty registry, every certificate keeps its verdict) | Expand the healthy list before iterating the buttons |
| `components/graveyard/Graveyard.test.tsx` | ~339 `graveButton("zod")` | Expand the healthy list before looking up `zod` |
| `components/graveyard/Graveyard.timeout.test.tsx` | 120–140 "lists the unknown Grave before a healthy Grave" | Assert `next` is a visible Grave and the toggle reads "1 healthy, show all"; expand and assert the order `next`, then `zod` |
| `components/graveyard/Graveyard.haunted-revived.test.tsx` | 198–207 "keeps the verdict of every other dependency" | Expand the healthy list so the two healthy Graves can be found |
| `components/graveyard/Graveyard.haunted-revived.test.tsx` | 209–226 "renders 15 Graves…" | Assert 13 Graves and "2 healthy, show all" collapsed; expand and assert 15 with 2 healthy |
| `components/graveyard/SummaryBar.test.tsx` | Unknown and Unscanned cases | Additionally assert the chip sits in `[data-summary="secondary"]`; the dt/dd checks stay |
| `app/page.test.tsx` | Haunted example and replace-result cases that look up healthy Graves by name, if any | Expand the healthy list first |
| `components/graveyard/RevivedGrave.test.tsx`, `Grave.test.tsx` | Any assertion on old SVG colours or the violet aura | Assert the new visual markers instead; accessible-name checks stay unchanged |

Run the suite once with `npx vitest --run` after the changes (Req 1.7).
