# Implementation Plan: Moonlit Graveyard UI

## Overview

The plan builds the redesign bottom-up in TypeScript (Next.js App Router, Tailwind v4, Vitest, fast-check). Theme tokens and fonts come first, then the pure helpers with their property tests, then the components that render them, and finally the wiring in `app/page.tsx`. Existing tests whose markup changes are updated in the same step as the component that changes them, so the suite keeps passing. Scan logic, `/api/scan`, scan data and registry data are not touched (Req 1.1). No image files and no new dependencies are added (Req 1.2, 1.3). All test runs use `npx vitest --run`, never watch mode.

## Tasks

- [ ] 1. Theme tokens, fonts and contrast helper
  - [ ] 1.1 Add theme tokens, keyframes and the night body background to `app/globals.css`
    - Add the `@theme inline` font tokens (`--font-display`, `--font-sans`) and the `@theme` colour tokens (night, night-raised, mist, mist-muted, moon, ember, spirit, parchment, parchment-deep, ink, ink-muted, ink-accent) exactly as in the design
    - Add `--animate-fog-drift` (40 s, linear, infinite alternate), `--animate-grave-rise` (800 ms, iteration count 1, `both`) and `--animate-dig` with their `@keyframes`
    - Set `body` to a plain `background-color: var(--color-night)` with no `background-image` or repeating gradient
    - _Requirements: 1.4, 3.2, 9.1, 10.1, 12.7, 13.1_

  - [ ] 1.2 Load Cinzel and Inter in `app/layout.tsx` with `next/font/google`
    - Cinzel weight 700 as `--font-cinzel`, Inter as `--font-inter`, both `display: "swap"`, variables applied to `<html>`
    - Body uses `min-h-screen bg-night font-sans text-mist antialiased`
    - _Requirements: 2.1, 2.2, 2.3, 1.3_

  - [ ] 1.3 Create `components/ui/contrast.ts`
    - Implement `parseHexColor` (`#rgb` and `#rrggbb`, null otherwise), `relativeLuminance` (WCAG 2.1) and `contrastRatio` as pure named exports
    - _Requirements: 10.2, 13.1, 13.2_

  - [ ]* 1.4 Write property test for the contrast helper in `components/ui/contrast.prop.test.ts`
    - **Property 11: Contrast ratio is symmetric and bounded**
    - **Validates: Requirements 10.2, 13.1, 13.2**

  - [ ]* 1.5 Write the token contrast test in `components/ui/theme-contrast.test.ts`
    - Read `app/globals.css`, extract every `--color-<name>: #hex;` token, and check the design's pair table: text pairs at 4.5:1 on night/night-raised and parchment/parchment-deep, focus ring pairs (`ember`, `ink-accent`) at 3:1
    - _Requirements: 10.2, 13.1, 13.2_

  - [ ]* 1.6 Write `app/theme.test.ts` for CSS and repository constraints
    - Fog drift duration is at least 20 s; rise duration is 400 to 1200 ms with iteration count 1; no `repeating-` gradient anywhere and no `background-image` on `body`
    - No image files under `public/` or `components/` beyond the pre-feature list; root `package.json` dependency and devDependency names equal the pre-feature list
    - _Requirements: 1.2, 1.3, 1.4, 3.2, 9.1_

- [ ] 2. Prove example selector
  - [ ] 2.1 Create `lib/revived/prove-example.ts`
    - Export `PREFERRED_PROVE_PACKAGE`, `NO_CVES_FIXED_TEXT`, `selectProveExample`, `ProveExampleView`, `describeProveExample` and `formatCount` as specified in the design
    - Single pass: return the first exact `"ip"` entry; otherwise keep the strictly better entry by `cvesFixed.length`, then `totalInputs` (non-finite treated as `-Infinity`); null for an empty registry
    - Import only from `./types`; no URL, no I/O, never throws, never copies or mutates the entry
    - _Requirements: 4.6, 4.7, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_

  - [ ]* 2.2 Write property test for the selector rule in `lib/revived/prove-example.prop.test.ts`
    - **Property 1: Example_Selector matches the reference rule**
    - Generate entries with `arbRevivalEntry`, inject `"ip"`, `"IP"`, `"ip "` names at random positions, and force ties on `cvesFixed.length` and `totalInputs`; compare by reference with a reference oracle
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.5, 5.7**

  - [ ]* 2.3 Write property test for identity and non-mutation in `lib/revived/prove-example.prop.test.ts`
    - **Property 2: Example_Selector returns a registry entry and does not mutate the registry**
    - **Validates: Requirements 5.4, 5.7**

  - [ ]* 2.4 Write property test for count formatting in `lib/revived/prove-example.prop.test.ts`
    - **Property 3: Count formatting groups digits by three**
    - **Validates: Requirements 4.6**

  - [ ]* 2.5 Write property test for the view model in `lib/revived/prove-example.prop.test.ts`
    - **Property 4: Prove example view carries the entry's data** (view-model part: `describeProveExample` fields)
    - **Validates: Requirements 4.5, 4.7, 4.9**

  - [ ]* 2.6 Write unit tests in `lib/revived/prove-example.test.ts`
    - The source file imports only `./types` and has no React, Next, `app/` or `components/` import
    - The bundled registry (`registry.generated.json` through `parseRegistry`) selects `ip` 2.0.1 and describes it as 21 properties, "33,500" inputs, CVE-2024-29415
    - _Requirements: 5.1, 5.6, 4.6_

- [ ] 3. Landing components
  - [ ] 3.1 Create `components/landing/Hero.tsx`
    - `<header>` with an `aria-hidden` SVG sky layer (stars, soft-edged moon via radial gradient with transparent outer stop, two hill paths), an `aria-hidden` fog layer with `motion-safe:animate-fog-drift`, and the text block
    - Export `TAGLINE`; render the only `h1` "Exhume" with `font-display`; `overflow-hidden` wrapper and negative fog inset to avoid horizontal scroll; gradient ids prefixed `hero-`; no `xmlns`
    - _Requirements: 2.1, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 13.4, 13.6_

  - [ ] 3.2 Create `components/landing/HowItWorks.tsx`
    - Props `example: ProveExampleView | null` and `crew: readonly CrewAgent[]`
    - `<section aria-labelledby="how-heading">` with `h2` "How it works" and an `<ol>` of Scan, Revive, Prove steps, each with an `h3` and the design's text
    - Revive step shows `crew.length` and the names in the given order; Prove step adds the example line from the view model, or "no CVEs fixed" when `cveIds` is empty, or no example when `example` is null
    - No hard-coded package names, versions or counts
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 4.8, 4.9, 13.5_

  - [ ] 3.3 Create `components/landing/Footer.tsx`
    - Export `REPOSITORY_URL`; link text "GitHub repository" with `target="_blank"` and `rel="noopener noreferrer"`, plus "MIT License" and "Built with Kiro" separated by `aria-hidden` dots; ember focus outline
    - _Requirements: 11.2, 11.3, 11.4, 11.5, 13.2_

  - [ ]* 3.4 Write unit tests in `components/landing/Hero.test.tsx`
    - One `h1` "Exhume" with `font-display`; tagline text; sky, moon, two hills and fog layers present and `aria-hidden="true"`; fog layer animation class uses the `motion-safe:` prefix only
    - _Requirements: 2.1, 3.1, 3.3, 3.4, 3.5, 3.6, 13.6_

  - [ ]* 3.5 Write unit tests in `components/landing/HowItWorks.test.tsx`
    - Three steps in order Scan, Revive, Prove; sources npm registry, OSV.dev and GitHub named; crew count "4" and the `CREW_ORDER` names in order; null example renders only the description
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.8_

  - [ ]* 3.6 Write property test for HowItWorks rendering in `components/landing/HowItWorks.prop.test.tsx`
    - **Property 4: Prove example view carries the entry's data** (render part: each view string appears, "no CVEs fixed" exactly when `cveIds` is empty; `cleanup` between runs)
    - **Validates: Requirements 4.5, 4.7, 4.9**

  - [ ]* 3.7 Write unit tests in `components/landing/Footer.test.tsx`
    - Link with accessible name "GitHub repository" points at `REPOSITORY_URL` with `rel="noopener noreferrer"`; texts "MIT License" and "Built with Kiro" present
    - _Requirements: 11.2, 11.3, 11.4, 11.5_

- [ ] 4. Scan loading indicator
  - [ ] 4.1 Create `components/scan/elapsed.ts`
    - `elapsedWholeSeconds(startMs, nowMs)` returns `Math.max(0, Math.floor((now - start) / 1000))`, and 0 for non-finite input; `formatElapsed(s)` returns `` `${s} s` ``
    - _Requirements: 12.2_

  - [ ]* 4.2 Write property test in `components/scan/elapsed.prop.test.ts`
    - **Property 10: Elapsed seconds are whole, non-negative and monotonic**
    - **Validates: Requirements 12.2**

  - [ ] 4.3 Create `components/scan/LoadingIndicator.tsx`
    - `DiggingShovel`: `aria-hidden` `focusable="false"` SVG of a shovel and dirt mound, animated only with `motion-safe:animate-dig`
    - `ElapsedCounter`: `tabular-nums` span with `data-elapsed`, an `sr-only` "Elapsed time " prefix and `formatElapsed(seconds)`
    - _Requirements: 12.1, 12.2, 12.7, 13.6_

  - [ ] 4.4 Add the Loading_Indicator to `components/scan/ScanForm.tsx`
    - Add `elapsed` state and a `startedAt` ref; `run` sets the start time and resets `elapsed` to 0 before `setPending(true)`
    - A `useEffect` on `pending` runs a 1 s interval that recomputes `elapsedWholeSeconds(startedAt.current, Date.now())` and clears it on result, error and unmount
    - Render `DiggingShovel` and `ElapsedCounter` as siblings of the `role="status"` region, which still contains exactly `PROGRESS_TEXT` while pending and nothing when idle
    - Keep existing `ScanForm.test.tsx` passing without changes to its assertions
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7_

  - [ ]* 4.5 Write unit tests for the Loading_Indicator in `components/scan/ScanForm.test.tsx`
    - With `vi.useFakeTimers()`: counter "0 s" at start and "3 s" after 3 s; status region text equals `PROGRESS_TEXT` and does not contain the counter; counter removed and `vi.getTimerCount()` is 0 after resolve, after reject and after unmount; a second scan starts at "0 s"; the shovel SVG is `aria-hidden` and its animation class is `motion-safe:` only
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7_

- [ ] 5. Checkpoint - Ensure all tests pass
  - Run `npx vitest --run`. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Grave helpers and visuals
  - [ ] 6.1 Create `components/graveyard/grave-partition.ts`
    - Export `GraveItem`, `partitionGraves` (stable split into `primary` non-healthy and `healthy`) and `healthyToggleLabel(count, expanded)`
    - _Requirements: 1.6, 8.1, 8.4, 8.5_

  - [ ]* 6.2 Write property test for partitioning in `components/graveyard/grave-partition.prop.test.ts`
    - **Property 5: Partition preserves order and separates healthy Graves**
    - **Validates: Requirements 1.6, 8.1, 8.2, 8.4**

  - [ ]* 6.3 Write property test for the toggle text in `components/graveyard/grave-partition.prop.test.ts`
    - **Property 6: Healthy_Toggle text**
    - **Validates: Requirements 8.1, 8.4, 8.5**

  - [ ] 6.4 Create `components/graveyard/engrave.ts`
    - Export `ENGRAVE_MAX_CHARS = 10` and `engraveName(name, maxChars?)`, splitting by code point with `Array.from`, appending "…" when shortened, treating `maxChars` below 1 as 1
    - _Requirements: 7.2_

  - [ ]* 6.5 Write property test in `components/graveyard/engrave.prop.test.ts`
    - **Property 7: Engraved name fits and is a faithful prefix**
    - **Validates: Requirements 7.2**

  - [ ] 6.6 Redraw the Grave_Visuals and update `components/graveyard/Grave.tsx`
    - `Tombstone({ name, className })`: rounded headstone with a crack path, "RIP" text and `engraveName(name)`; `CrackedGrave`: leaning headstone on a mound with ivy; `RevivedGrave` visual: green headstone with sprout and radial glow, keeping `data-revived-visual` and `data-glow`; `UnknownGrave`: `stroke-dasharray` outline, translucent fill, faint "?"; `UndisturbedGround`: small grass mound at `h-10 w-10`
    - Each visual is `aria-hidden="true" focusable="false"`, carries a `data-visual="<state>"` marker, and has no `xmlns`
    - In `Grave.tsx`, pass `certificate.name` to `Tombstone`, apply the per-state button styling from the design (healthy `p-2` with `border-emerald-900/50`; revived static glow shadow plus `motion-safe:animate-grave-rise`, never disabled or `pointer-events-none`)
    - Keep accessible names, `aria-describedby`, `data-verdict`, `data-grave-state`, Verdict_Label text, dead score text, "Incomplete data" marker, first reason and the "Resurrection available" badge unchanged
    - _Requirements: 1.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 9.1, 9.2, 9.3, 13.3_

  - [ ] 6.7 Update existing Grave tests for the new visuals
    - In `components/graveyard/Grave.test.tsx`, `components/graveyard/RevivedGrave.test.tsx` and `components/graveyard/Grave.unknown.prop.test.tsx`, replace assertions on old SVG colours or the violet aura with the new visual markers; keep every accessible-name, verdict and badge assertion as is
    - _Requirements: 1.7, 1.8_

  - [ ]* 6.8 Write unit tests for per-state visuals in `components/graveyard/Grave.test.tsx`
    - `data-visual` marker per state; dead headstone has "RIP" and the engraved name, with a long name shortened while the full name stays in the text; unknown uses `stroke-dasharray`; healthy visual uses `h-10`; revived button uses `motion-safe:animate-grave-rise` and is not disabled
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.2, 9.3_

  - [ ]* 6.9 Write property test in `components/graveyard/Grave.prop.test.tsx`
    - **Property 8: Grave keeps its accessible contract for every state**
    - **Validates: Requirements 1.5, 7.7, 7.8, 13.3**

- [ ] 7. Summary bar layout
  - [ ] 7.1 Regroup `components/graveyard/SummaryBar.tsx`
    - Main `dl` (`data-summary="main"`, `grid grid-cols-2 lg:grid-cols-5`) with Dependencies, Dead, At risk, Revived, Vulnerabilities; Dead and Revived get `emphasis` (`border-2`, `text-2xl` value, `data-emphasis`, `aria-hidden` skull or sprout icon inside the `dt`)
    - Secondary `dl` (`data-summary="secondary"`, `text-xs`) rendered only when unknown or unscanned is above 0, with "Unknown (data unavailable)" and "Unscanned" chips
    - Keep label and value strings, including the "at least" prefix, and keep each `dt` directly followed by its `dd`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 13.3_

  - [ ] 7.2 Update existing tests in `components/graveyard/SummaryBar.test.tsx`
    - In the Unknown and Unscanned cases, additionally assert the chip sits in `[data-summary="secondary"]`; keep the `dt`/`dd` checks
    - _Requirements: 1.7, 1.8, 6.3, 6.4_

  - [ ]* 7.3 Write layout unit tests in `components/graveyard/SummaryBar.test.tsx`
    - Main `dl` has `grid-cols-2` and `lg:grid-cols-5`; chips use `text-xs`; Dead and Revived have `data-emphasis` and an `aria-hidden` icon while the `dt` text stays "Dead" and "Revived"
    - _Requirements: 6.1, 6.2, 6.5, 6.6_

  - [ ]* 7.4 Write property test in `components/graveyard/SummaryBar.prop.test.tsx`
    - **Property 9: Summary_Bar renders main stats and conditional chips**
    - **Validates: Requirements 6.3, 6.4, 6.7**

- [ ] 8. Graveyard healthy collapse
  - [ ] 8.1 Add the partition and Healthy_Toggle to `components/graveyard/Graveyard.tsx`
    - Build `GraveItem`s from certificates and grave displays, split with `partitionGraves`, render `primary` first, then the toggle (`aria-expanded`, `aria-controls` set to a `useId` list id, text from `healthyToggleLabel`, ember focus ring) and a `<ul id hidden={!showHealthy}>` that renders healthy Graves only when expanded
    - Reuse the existing `renderItem` and `buttonRefs` so healthy Graves open the drawer and get focus back on close
    - Reset `showHealthy` to false in the existing reset effect on a new `result`; render no toggle when there are no healthy Graves
    - _Requirements: 1.6, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_

  - [ ] 8.2 Update existing tests in `components/graveyard/Graveyard.test.tsx`
    - "renders one Grave per certificate in order": expand the healthy list first
    - "lists dead, then at-risk, then healthy…": assert the five non-healthy Graves collapsed, then expand and assert the two healthy Graves follow in order
    - "keeps every Grave in the same section": 5 items collapsed, 7 after expanding, all in the "Dependencies" region
    - Empty-registry case (~line 320) and the `graveButton("zod")` lookup (~line 339): expand the healthy list first
    - _Requirements: 1.7, 1.8_

  - [ ] 8.3 Update existing tests in `components/graveyard/Graveyard.timeout.test.tsx`
    - "lists the unknown Grave before a healthy Grave": assert `next` is visible and the toggle reads "1 healthy, show all", then expand and assert `next` comes before `zod`
    - _Requirements: 1.7, 1.8_

  - [ ] 8.4 Update existing tests in `components/graveyard/Graveyard.haunted-revived.test.tsx`
    - "keeps the verdict of every other dependency": expand the healthy list before looking up the healthy Graves
    - "renders 15 Graves…": assert 13 Graves and "2 healthy, show all" collapsed, then 15 Graves with 2 healthy after expanding
    - _Requirements: 1.7, 1.8_

  - [ ]* 8.5 Write unit tests for the Healthy_Toggle in `components/graveyard/Graveyard.test.tsx`
    - Collapsed by default with `aria-expanded="false"` and `aria-controls` pointing at an existing list element; expand shows healthy Graves in order with text "<N> healthy, hide"; collapse restores "show all"; no toggle when no Grave is healthy
    - Open a shown healthy Grave's drawer and check focus returns to it on close; `rerender` with a new result collapses the list
    - The revived button is not disabled, has no `pointer-events-none`, and opens the drawer on click right after render
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 9.3_

- [ ] 9. Parchment death certificate drawer
  - [ ] 9.1 Restyle `components/graveyard/DeathCertificateDrawer.tsx`, `components/graveyard/ResurrectionSection.tsx` and `components/graveyard/PartialDataNotices.tsx`
    - Apply the design's class mapping: panel `bg-parchment text-ink` with inset shadow and double left border; muted text `text-ink-muted`; headings and OSV links `text-ink-accent`; boxes `border-ink-muted/40 bg-parchment-deep/40`; partial data notices `border-amber-800 bg-amber-100 text-amber-950`; install snippet `bg-parchment-deep text-ink`; buttons `border-ink-muted hover:bg-parchment-deep focus-visible:outline-ink-accent`
    - Change classes only: no change to the effect hook, keyboard handling, `role`, `aria-modal`, `aria-labelledby`, `tabIndex`, backdrop handler, scroll lock, sections, fields or texts
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 13.2_

  - [ ] 9.2 Update existing drawer tests that assert the old classes
    - In `components/graveyard/DeathCertificateDrawer.test.tsx` and `components/graveyard/ResurrectionSection.test.tsx`, replace any assertion on `neutral-*` or `orange-*` classes with the new parchment and ink classes; keep all behaviour and text assertions unchanged
    - _Requirements: 1.7, 1.8, 10.3, 10.4_

  - [ ]* 9.3 Write a parchment styling test in `components/graveyard/DeathCertificateDrawer.test.tsx`
    - The dialog has `bg-parchment` and `text-ink`
    - _Requirements: 10.1_

- [ ] 10. Wire the landing page
  - [ ] 10.1 Rewrite `app/page.tsx`
    - Compute `PROVE_EXAMPLE` once at module level from `selectProveExample(REGISTRY)` through a local `describeProveExampleOrNull` helper
    - Render `Hero`, then `<main>` with `HowItWorks` (`example={PROVE_EXAMPLE}`, `crew={CREW_ORDER}`), `ScanForm`, and the "Your graveyard" `h2` section, then `Footer` after `<main>`
    - Store `{ result, id }` scan state and key `<Graveyard>` with the scan id so the Rise_Animation replays on each new result; a failed scan keeps the previous result
    - Make sure the Scan_Form area has an `h2` heading so the heading order is `h1` then `h2`s
    - _Requirements: 1.1, 4.1, 4.9, 9.1, 11.1, 13.5_

  - [ ] 10.2 Update existing tests in `app/page.test.tsx`
    - In the haunted example and replace-result cases, expand the healthy list before looking up healthy Graves by name; keep every other assertion unchanged
    - _Requirements: 1.7, 1.8_

  - [ ]* 10.3 Write page structure tests in `app/page.test.tsx`
    - One `h1`, then `h2` headings for How it works, the scan form and Your graveyard; every `svg` on the page has `aria-hidden="true"`; the footer follows the graveyard section in document order; the How it works Prove step shows `ip` 2.0.1 with "33,500" from the bundled registry
    - _Requirements: 3.4, 3.6, 4.5, 11.1, 13.5, 13.6_

- [ ] 11. Final checkpoint - Ensure all tests pass
  - Run `npx vitest --run` once and confirm the full suite passes, including `lib/revived/offline.test.ts` (no URLs other than osv.dev in `components/graveyard/`). Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.7_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The tasks that update existing tests (6.7, 7.2, 8.2, 8.3, 8.4, 9.2, 10.2) are not optional, because the suite must keep passing (Req 1.7, 1.8).
- Each property test runs at least 100 fast-check iterations and carries a tag comment such as `// Feature: moonlit-graveyard-ui, Property 1: Example_Selector matches the reference rule`.
- `.prop.test.tsx` files run in the jsdom Vitest project; `.prop.test.ts` files run in the node project.
- Req 13.4 (no horizontal scroll at 375 px) cannot be checked in jsdom. It is covered by the layout choices in 3.1, 7.1 and 8.1 and needs a manual check in browser devtools.
- Several sub-tasks write to the same test file (`prove-example.prop.test.ts`, `grave-partition.prop.test.ts`, `Grave.test.tsx`, `SummaryBar.test.tsx`, `Graveyard.test.tsx`, `DeathCertificateDrawer.test.tsx`, `ScanForm.test.tsx`, `page.test.tsx`), so the dependency graph puts them in different waves.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "2.1", "4.1"] },
    { "id": 1, "tasks": ["1.4", "1.5", "1.6", "2.2", "2.6", "3.1", "3.2", "3.3", "4.2", "4.3"] },
    { "id": 2, "tasks": ["2.3", "3.4", "3.5", "3.6", "3.7", "4.4"] },
    { "id": 3, "tasks": ["2.4", "4.5"] },
    { "id": 4, "tasks": ["2.5"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["6.1", "6.4", "7.1", "9.1"] },
    { "id": 7, "tasks": ["6.2", "6.5", "6.6", "7.2", "7.4", "8.1", "9.2"] },
    { "id": 8, "tasks": ["6.3", "6.7", "7.3", "8.2", "8.3", "8.4", "9.3", "10.1"] },
    { "id": 9, "tasks": ["6.8", "6.9", "8.5", "10.2"] },
    { "id": 10, "tasks": ["10.3"] },
    { "id": 11, "tasks": ["11"] }
  ]
}
```
