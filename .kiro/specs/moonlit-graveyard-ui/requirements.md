# Requirements Document

## Introduction

This feature redesigns the Exhume landing page so it looks like a moonlit graveyard while staying clean, readable and accessible. The change is visual and layout only. Scan logic, scan data, the `/api/scan` route, the Revived_Registry data, and existing behavior (scan form inputs, error messages, verdicts, grave states, drawer contents, focus handling) stay as they are.

The redesign covers the hero, a new "How it works" section driven by Revived_Registry data, the Summary_Bar layout, one distinct grave visual per Grave_State, a collapsed list of healthy packages, a rise animation for revived graves, a parchment-style Death_Certificate_Drawer, a footer, and a scan loading indicator with elapsed seconds. Visuals use CSS and inline SVG only. The only new code outside `app/` and `components/` is a pure example selector in `lib/revived/`.

Workspace facts this document relies on:

- `app/page.tsx` is a client component that parses the bundled Revived_Registry from `lib/revived/registry.generated.json` with `parseRegistry`.
- The current registry has `ip` 2.0.1 (21 properties, 33,500 inputs, CVE-2024-29415 fixed) and `querystring` 0.2.1 (3 properties, 6,000 inputs, no CVEs fixed).
- `CREW_ORDER` in `lib/revived/types.ts` lists Archaeologist, Surgeon, Exorcist, Witness.
- The root `LICENSE` file is the MIT License (Copyright (c) 2026 Romil Patel).
- The project repository is `https://github.com/romilp619/exhume`.

## Glossary

- **Landing_Page**: The page rendered by `app/page.tsx`, including the hero, How_It_Works_Section, Scan_Form, Graveyard and Footer.
- **Hero**: The top area of the Landing_Page containing the night sky, moon, hill silhouettes, fog, logo and tagline.
- **Logo**: The `h1` element with the text "Exhume".
- **Display_Font**: The Cinzel font family loaded through `next/font/google`.
- **Body_Font**: The Inter font family loaded through `next/font/google`.
- **How_It_Works_Section**: The Landing_Page section headed "How it works" that lists the Scan, Revive and Prove steps.
- **Revived_Registry**: The bundled registry of Revival_Entries parsed from `lib/revived/registry.generated.json` (type `RevivedRegistry` in `lib/revived/types.ts`).
- **Revival_Entry**: One entry of the Revived_Registry (type `RevivalEntry`), with `package`, `originalVersion`, `properties`, `totalInputs` and `cvesFixed`.
- **Example_Selector**: A pure function in `lib/revived/` that takes a Revived_Registry and returns the Revival_Entry used as the Prove example, or null.
- **Prove_Example**: The Revival_Entry returned by the Example_Selector and shown in the Prove step.
- **Crew_Order**: The `CREW_ORDER` constant in `lib/revived/types.ts`.
- **Scan_Form**: The component in `components/scan/ScanForm.tsx` that accepts a repository URL, an uploaded `package.json`, or the haunted example, and runs a scan.
- **Loading_Indicator**: The part of the Scan_Form shown while a scan is pending, consisting of the progress text, a digging animation and an elapsed-seconds counter.
- **Progress_Text**: The `PROGRESS_TEXT` constant exported by `components/scan/ScanForm.tsx`.
- **Graveyard**: The component in `components/graveyard/Graveyard.tsx` that renders a scan result.
- **Summary_Bar**: The component in `components/graveyard/SummaryBar.tsx` that renders scan totals as labelled stats.
- **Main_Stats**: The five Summary_Bar stats labelled "Dependencies", "Dead", "At risk", "Revived" and "Vulnerabilities".
- **Secondary_Chips**: The Summary_Bar stats labelled "Unknown (data unavailable)" and "Unscanned".
- **Grave**: The component in `components/graveyard/Grave.tsx` that renders one dependency as a focusable button.
- **Grave_State**: The display state of a Grave: `dead`, `at-risk`, `revived`, `unknown` or `healthy` (type `GraveState`).
- **Grave_Visual**: The decorative inline SVG drawn inside a Grave for its Grave_State.
- **Verdict_Label**: The plain-text label for a verdict from `VERDICT_LABEL` in `components/graveyard/drawer-format.ts`.
- **Healthy_Toggle**: The button in the Graveyard that shows or hides the Graves whose Grave_State is `healthy`.
- **Rise_Animation**: The animation in which a revived Grave rises from the ground with a green glow.
- **Death_Certificate_Drawer**: The dialog in `components/graveyard/DeathCertificateDrawer.tsx` that shows the full death certificate of a selected Grave.
- **Footer**: The `footer` element at the bottom of the Landing_Page.
- **Reduced_Motion**: The state in which the user agent reports `prefers-reduced-motion: reduce`.
- **Desktop_Width**: A viewport width of 1024 CSS pixels or more.
- **Narrow_Width**: A viewport width below 640 CSS pixels.
- **Test_Suite**: All Vitest test files in the workspace, run once with `vitest --run`.

## Requirements

### Requirement 1: Scope and constraints

**User Story:** As a maintainer of Exhume, I want the redesign limited to visuals and layout, so that scans, data and verified behavior stay correct.

#### Acceptance Criteria

1. THE Landing_Page SHALL keep the scan request, response handling, scan result data, Revived_Registry data and `/api/scan` route behavior unchanged from the version before this feature.
2. THE Landing_Page SHALL render every visual of this feature with CSS and inline SVG, with no image files added to the repository.
3. THE Landing_Page SHALL use only dependencies that are already listed in the root `package.json` before this feature, where `next/font/google` counts as part of the existing `next` dependency.
4. THE Landing_Page SHALL use a plain dark night background colour behind all content, with no grid lines or repeating line patterns.
5. THE Graveyard SHALL keep the existing Grave accessible names ("<name>, <Verdict_Label>" for non-revived Graves and "<name> Revived" for revived Graves), the `data-verdict` attribute, the `data-grave-state` attribute on revived Graves, and the "Resurrection available" badge text.
6. THE Graveyard SHALL render non-healthy Graves in the order the scan result lists the certificates.
7. WHEN the feature is complete, THE Test_Suite SHALL pass when run once with `vitest --run`.
8. WHERE an existing test asserts markup that this feature changes, THE Test_Suite SHALL contain an updated version of that test that asserts the same behavior against the new markup.

### Requirement 2: Typography

**User Story:** As a visitor, I want a distinctive logo with readable body text, so that the page feels themed and stays easy to read.

#### Acceptance Criteria

1. THE Landing_Page SHALL render the Logo in the Display_Font.
2. THE Landing_Page SHALL render all text other than the Logo in the Body_Font, except monospaced package names and code, which keep a monospaced font.
3. THE Landing_Page SHALL load the Display_Font and the Body_Font through `next/font/google` in `app/layout.tsx`, so that the fonts are self-hosted at build time.

### Requirement 3: Hero

**User Story:** As a visitor, I want a moonlit graveyard hero, so that I understand the theme and purpose of Exhume at first sight.

#### Acceptance Criteria

1. THE Hero SHALL render a night sky with a soft-edged moon, at least two layered hill silhouettes, and a fog layer.
2. WHILE Reduced_Motion is not active, THE Hero SHALL animate the fog layer with a horizontal drift that takes at least 20 seconds per cycle.
3. WHILE Reduced_Motion is active, THE Hero SHALL render the fog layer without animation.
4. THE Hero SHALL render the Logo as the only `h1` on the Landing_Page with the text "Exhume".
5. THE Hero SHALL render the tagline "Find the dead packages in your dependencies. Resurrect them, with proof."
6. THE Hero SHALL mark the moon, hills and fog as decorative with `aria-hidden="true"`.

### Requirement 4: How it works

**User Story:** As a visitor, I want a short explanation of how Exhume works with a real example, so that I trust the resurrection claims.

#### Acceptance Criteria

1. THE Landing_Page SHALL render the How_It_Works_Section with the heading "How it works" and an ordered list of three steps in the order Scan, Revive, Prove.
2. THE How_It_Works_Section SHALL describe the Scan step as gathering data from the npm registry, OSV.dev and GitHub.
3. THE How_It_Works_Section SHALL describe the Revive step as a crew of Kiro agents, showing the agent count and the agent names taken from Crew_Order, in Crew_Order.
4. THE How_It_Works_Section SHALL describe the Prove step as differential property tests that produce an equivalence certificate.
5. WHEN the Example_Selector returns a Prove_Example, THE How_It_Works_Section SHALL show in the Prove step the Prove_Example package name, original version, `properties` count, `totalInputs` count, and the ID of every entry in `cvesFixed`.
6. THE How_It_Works_Section SHALL format the `properties` and `totalInputs` counts with comma thousands separators (for example 33500 as "33,500").
7. IF the Prove_Example has an empty `cvesFixed` list, THEN THE How_It_Works_Section SHALL show the text "no CVEs fixed" in place of CVE IDs.
8. IF the Example_Selector returns null, THEN THE How_It_Works_Section SHALL render the Prove step description without an example.
9. THE How_It_Works_Section SHALL take every number and identifier in the Prove example from the Revived_Registry and the agent count and names from Crew_Order, with no hard-coded values.

### Requirement 5: Example selector

**User Story:** As a maintainer, I want the Prove example chosen by a tested pure function, so that the homepage always shows real certificate data.

#### Acceptance Criteria

1. WHEN the Revived_Registry contains a Revival_Entry whose `package` equals "ip" (exact, case-sensitive), THE Example_Selector SHALL return that Revival_Entry.
2. WHEN the Revived_Registry contains no Revival_Entry named "ip" and at least one Revival_Entry, THE Example_Selector SHALL return the Revival_Entry with the most entries in `cvesFixed`, breaking ties by the highest `totalInputs`, then by the earliest position in the Revived_Registry.
3. WHEN the Revived_Registry has no entries, THE Example_Selector SHALL return null.
4. THE Example_Selector SHALL return the Revived_Registry's own Revival_Entry object and leave the Revived_Registry unmodified.
5. THE Example_Selector SHALL return a result for every Revived_Registry value without throwing.
6. THE Example_Selector SHALL be a pure function in `lib/revived/` with no I/O and no imports from `app/`, `components/`, React or Next.
7. THE Test_Suite SHALL include a fast-check property test next to the Example_Selector that checks criteria 1 to 5.

### Requirement 6: Summary bar layout

**User Story:** As a visitor, I want the scan totals in one clear row, so that I can read the outcome at a glance.

#### Acceptance Criteria

1. WHILE the viewport is at Desktop_Width, THE Summary_Bar SHALL render the Main_Stats in a single row of five columns in the order Dependencies, Dead, At risk, Revived, Vulnerabilities.
2. WHILE the viewport is below Desktop_Width, THE Summary_Bar SHALL render the Main_Stats in two columns.
3. WHEN the unknown count is above 0, THE Summary_Bar SHALL render a Secondary_Chip labelled "Unknown (data unavailable)" with the unknown count on a line below the Main_Stats.
4. WHEN the unscanned count is above 0, THE Summary_Bar SHALL render a Secondary_Chip labelled "Unscanned" with the unscanned count on a line below the Main_Stats.
5. THE Summary_Bar SHALL render the Secondary_Chips with a smaller text size than the Main_Stats values.
6. THE Summary_Bar SHALL emphasize the Dead and Revived stats with at least one cue other than colour, such as a thicker border, a larger value size, or an icon next to the label.
7. THE Summary_Bar SHALL keep each stat as a `dt` label and `dd` value pair with the existing label texts and value texts, including the "at least" prefix for a minimum vulnerability total.

### Requirement 7: Grave visuals

**User Story:** As a visitor, I want each verdict drawn as a different grave, so that I can tell states apart quickly while still reading the plain-text label.

#### Acceptance Criteria

1. WHEN a Grave has Grave_State `dead`, THE Grave SHALL render a cracked headstone Grave_Visual engraved with "RIP" and the package name.
2. IF a package name is too long to fit on the dead headstone engraving, THEN THE Grave SHALL shorten the engraved name with an ellipsis and keep the full package name visible as text in the Grave.
3. WHEN a Grave has Grave_State `at-risk`, THE Grave SHALL render a leaning headstone Grave_Visual with ivy.
4. WHEN a Grave has Grave_State `revived`, THE Grave SHALL render a green glowing headstone Grave_Visual with a sprout and the "Resurrection available" badge.
5. WHEN a Grave has Grave_State `unknown`, THE Grave SHALL render a Grave_Visual with a dashed ghostly outline and the Verdict_Label "Unknown - data unavailable".
6. WHEN a Grave has Grave_State `healthy`, THE Grave SHALL render a small grass mound Grave_Visual with a smaller size and lower contrast border than the Graves of the other Grave_States.
7. THE Grave SHALL show for every Grave_State a plain-text label, and for every non-revived Grave_State the existing dead score text, "Incomplete data" marker and first reason as before this feature.
8. THE Grave SHALL mark every Grave_Visual as decorative with `aria-hidden="true"`.

### Requirement 8: Healthy packages collapsed

**User Story:** As a visitor, I want healthy packages tucked away, so that dead, at-risk, revived and unknown packages dominate the page.

#### Acceptance Criteria

1. WHEN a scan result contains at least one Grave with Grave_State `healthy`, THE Graveyard SHALL render the Healthy_Toggle after the non-healthy Graves with the text "<N> healthy, show all", where N is the number of Graves with Grave_State `healthy`.
2. WHEN a scan result contains no Grave with Grave_State `healthy`, THE Graveyard SHALL render no Healthy_Toggle.
3. WHEN a scan result is first rendered, THE Graveyard SHALL hide the Graves with Grave_State `healthy` and set `aria-expanded="false"` on the Healthy_Toggle.
4. WHEN the user activates the Healthy_Toggle while the healthy Graves are hidden, THE Graveyard SHALL show every healthy Grave as a grass mound Grave in scan result order, set `aria-expanded="true"`, and change the Healthy_Toggle text to "<N> healthy, hide".
5. WHEN the user activates the Healthy_Toggle while the healthy Graves are shown, THE Graveyard SHALL hide the healthy Graves, set `aria-expanded="false"`, and restore the text "<N> healthy, show all".
6. WHEN the user activates a shown healthy Grave, THE Graveyard SHALL open the Death_Certificate_Drawer for that Grave and return focus to that Grave when the drawer closes.
7. WHEN a new scan result replaces the previous one, THE Graveyard SHALL hide the healthy Graves again.
8. THE Healthy_Toggle SHALL reference the healthy Grave list with `aria-controls`.

### Requirement 9: Revived rise animation

**User Story:** As a visitor, I want revived graves to rise from the ground, so that resurrections stand out when results appear.

#### Acceptance Criteria

1. WHILE Reduced_Motion is not active, WHEN a scan result is rendered, THE Graveyard SHALL play the Rise_Animation once on each Grave with Grave_State `revived`, lasting between 400 and 1200 milliseconds.
2. WHILE Reduced_Motion is active, WHEN a scan result is rendered, THE Graveyard SHALL render each revived Grave in its final position with a static green glow and no movement.
3. THE Graveyard SHALL keep each revived Grave focusable and activatable during the Rise_Animation.

### Requirement 10: Parchment death certificate drawer

**User Story:** As a visitor, I want the death certificate to look like an old parchment certificate, so that it fits the theme while staying readable.

#### Acceptance Criteria

1. THE Death_Certificate_Drawer SHALL render its panel with a parchment background and dark ink text in place of the current `neutral-950` styling.
2. THE Death_Certificate_Drawer SHALL render all text with a contrast ratio of at least 4.5:1 against the parchment background.
3. THE Death_Certificate_Drawer SHALL keep its `role="dialog"`, `aria-modal="true"`, `aria-labelledby` title, focus trap, Escape-to-close, backdrop-to-close, body scroll lock and return of focus to the opening Grave.
4. THE Death_Certificate_Drawer SHALL keep the same certificate sections, fields and texts it showed before this feature.

### Requirement 11: Footer

**User Story:** As a visitor, I want a footer with the source, license and tooling, so that I can find the project and its terms.

#### Acceptance Criteria

1. THE Landing_Page SHALL render a Footer after the Graveyard area.
2. THE Footer SHALL contain a link to `https://github.com/romilp619/exhume` with an accessible name that identifies it as the GitHub repository.
3. THE Footer SHALL contain the text "MIT License", matching the root `LICENSE` file.
4. THE Footer SHALL contain the text "Built with Kiro".
5. WHERE the Footer repository link opens in a new tab, THE Footer SHALL set `rel="noopener noreferrer"` on that link.

### Requirement 12: Scan loading indicator

**User Story:** As a visitor, I want to see that a scan is still running and for how long, so that I wait for scans that take up to 45 seconds.

#### Acceptance Criteria

1. WHEN a scan starts, THE Scan_Form SHALL render the Loading_Indicator with the Progress_Text inside the existing `role="status"` region, a digging animation, and an elapsed-seconds counter starting at 0.
2. WHILE a scan is pending, THE Loading_Indicator SHALL increase the elapsed-seconds counter by 1 every second, shown as "<S> s" where S is a whole number of seconds.
3. WHILE a scan is pending, THE Loading_Indicator SHALL keep the elapsed-seconds counter out of the live announcement, so that screen readers announce the Progress_Text once and not on every tick.
4. WHEN a scan ends with a result or an error, THE Scan_Form SHALL remove the Loading_Indicator and stop the elapsed-seconds timer.
5. WHEN the Scan_Form unmounts while a scan is pending, THE Scan_Form SHALL stop the elapsed-seconds timer.
6. WHEN a new scan starts after an earlier scan ended, THE Loading_Indicator SHALL restart the elapsed-seconds counter at 0.
7. WHILE Reduced_Motion is active, THE Loading_Indicator SHALL render the digging graphic without animation and keep the elapsed-seconds counter updating.

### Requirement 13: Accessibility and responsive layout

**User Story:** As a visitor using a keyboard, screen reader or small phone, I want the redesigned page to stay usable, so that the theme never blocks the information.

#### Acceptance Criteria

1. THE Landing_Page SHALL render normal-size text with a contrast ratio of at least 4.5:1 and large text with a contrast ratio of at least 3:1 against its background, per WCAG 2.1 AA.
2. THE Landing_Page SHALL render a visible focus indicator with a contrast ratio of at least 3:1 against adjacent colours on every interactive element when the element receives keyboard focus.
3. THE Landing_Page SHALL convey every Grave_State, emphasis and status with text or shape in addition to colour.
4. WHILE the viewport is 375 CSS pixels wide, THE Landing_Page SHALL render all content without horizontal scrolling.
5. THE Landing_Page SHALL keep a heading order with the Logo as `h1` and the How_It_Works_Section, Scan_Form and Graveyard headings as `h2`.
6. THE Landing_Page SHALL mark every decorative SVG and decorative CSS layer as hidden from assistive technology.
