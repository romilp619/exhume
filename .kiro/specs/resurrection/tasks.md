# Implementation Plan: Resurrection

## Overview

The plan builds Resurrection in TypeScript (`strict: true`), following `design.md` and the steering docs (`tech.md`, `structure.md`, `product.md`). Work proceeds in this order:

1. Infrastructure: the four Crew Agent_Definitions in `.kiro/agents/`, npm workspaces, and the root `tsconfig`/Vitest exclusions for `revived/`.
2. The pure `lib/revived/*` modules with their property tests: Scope_Constant and Published_Name_Builder, Crew_Log formatter/parser and Crew_Log_Check, Run_Report parser, certificate parser/printer/builder, Registry_Builder, Revival_Matcher, Grave_State_Resolver, Install_Snippet_Builder, and the revived-aware summary.
3. The differential test helper template that writes run counts, then the Certifier (`npm run certify -- <name>`).
4. The `ip` revival through the Crew (Archaeologist, Workspace_Check, Surgeon with build verification, Exorcist, Witness), then `npm run certify -- ip`.
5. The `querystring` revival (Archaeologist, Surgeon, Exorcist advisory review, Witness with prototype-pollution probes, Exorcist second run, conditional Witness follow-up), then `npm run certify -- querystring`.
6. The Revived_Registry generated from the certificates, and the UI: Revived_Grave, Resurrection_Badge, Resurrection_Section with the Install_Snippet, and Summary_Bar counts.
7. The haunted example merge for `ip` (Pre_Merge_Baseline, Merge_Mode, live merge, Fixture_Check, Fixture_Merge_Check, amended tests and specs), and an end-to-end render test showing `ip` and `querystring` as Revived Graves.

### How Revival_Tasks run

- A task whose title starts with a Crew agent name (`Archaeologist:`, `Surgeon:`, `Exorcist:`, `Witness:`) is a Revival_Task. The Orchestrator (the default agent) invokes that agent as a Kiro subagent from `.kiro/agents/`, passes the task description and the input files named in the agent's Agent_Definition, and never writes the task's output files itself (Req 21.3).
- If the Assigned_Agent cannot be started as a subagent, the Orchestrator stops the task and reports the cause. It does not substitute the default agent or another Crew agent (Req 21.4).
- Every Revival_Task ends with its agent appending exactly one Crew_Log_Entry to `revived/<folder>/CREW-LOG.md`. The Orchestrator marks the task complete only after a new entry from the Assigned_Agent is present that was not there before the task started (Req 21.5).
- First runs of the four agents happen in Crew_Order, each after the preceding agent's first run completes (Req 21.6). Later runs are allowed and append their own entries (Req 21.8).
- Tasks that start with `Orchestrator:` are performed by the default agent and are not Revival_Tasks.
- `certificate.json` is written only by `npm run certify -- <name>`. No task writes or edits a certificate by hand (Req 8.12). `lib/revived/registry.generated.json` is written only by `npm run build-registry`.

Tests sit next to the code: `*.test.ts(x)` for example tests and `*.prop.test.ts` for property tests. `lib/revived/*` property tests run at least 100 iterations; differential properties in `revived/*/test/` run at least 1,000 (Req 5.9). Each property test carries the tag comment `Feature: resurrection, Property <n>: <property text>`. Run tests once with `npx vitest --run`, never in watch mode.

## Tasks

- [x] 1. Define the Crew as Kiro custom agents
  - [x] 1.1 Write the Archaeologist Agent_Definition in `.kiro/agents/archaeologist.md`
    - Markdown with YAML front matter: `name`, a one-sentence `description`, `tools` (read files, write files, shell for running the original, web fetch for reading the published source), and `permissions` with `fs_write` allow rules for `.kiro/specs/revive-*/**` and `revived/*/CREW-LOG.md`, plus deny rules for every other path the Crew owns (`revived/*/src/**`, `revived/*/test/**`, `revived/*/package.json`, `revived/*/behavior-changes.json`, `revived/*/RESURRECTION.md`, `revived/*/certificate.json`)
    - System prompt: write the Reverse_Spec to `.kiro/specs/revive-<folder>/requirements.md` with one EARS requirement per export (signature, accepted input types, return value, thrown errors), the module formats, the exact export-name set, and a Quirks section with a concrete input, the observed output or error, and the evidence (source line or command run) for each Quirk
    - State that the Public_API must not change except for CVE Behavior_Changes; name inputs (the Original_Package source at its exact version) and outputs (the Reverse_Spec, the Crew_Log)
    - Instruct the agent to create `revived/<folder>/CREW-LOG.md` with the first line `# Crew Log` when it does not exist, to append exactly one Crew_Log_Entry as its last step using the Requirement 22 template (embedded verbatim), and never to edit or delete earlier entries
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 1.9, 1.10, 1.11, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 22.1, 22.2_

  - [x] 1.2 Write the Surgeon Agent_Definition in `.kiro/agents/surgeon.md`
    - Front matter with `tools` including shell execution for `npm install`, `npm run build -w`, `npm run typecheck -w`, `npx tsc -v`, and `node -p`; `fs_write` allow rules for `revived/*/src/**`, `revived/*/package.json`, `revived/*/CREW-LOG.md`, and deny rules for the other Crew-owned paths and `revived/*/certificate.json`
    - System prompt: port the Original_Package to strict TypeScript in `revived/<folder>/src/` with exactly the Reverse_Spec export names, CJS and ESM entry points with type declarations, named plus default exports for a CJS-only original, every Quirk reproduced including error types and messages, no import from `lib/`, `app/`, `components/`, and no `eval`, `new Function`, `vm`, or computed `require`/`import`
    - Describe the `package.json` layout from the design (Published_Name as `name` computed from `REVIVED_PACKAGE_SCOPE` in `lib/revived/config.ts` with the folder rule, semver `version`, `"type": "module"`, nested `exports` with `.d.ts`/`.d.cts` types, `"files": ["dist"]`, `test` = `vitest --run`, `typecheck`, the `"tsup"` field, devDependencies `original-<name>` pinned exactly, `typescript` `~6`, `fast-check`, `vitest`, `tsup`) and `src/tsconfig.json` from the design
    - Describe the Placeholder_Manifest fallback: when the Workspace_Check_Outcome in the task description contains an npm error or warning about `revived/<folder>` or `revived/*`, first write `package.json` with exactly `name` (Published_Name), `version` `0.0.0`, `private` `true`, then replace it with the full manifest before logging, list `revived/<folder>/package.json` in `outputs`, and include the phrase `placeholder package.json` in `summary`
    - Describe the build verification of the design: primary path (`"build": "tsup"`, `"tsup".dts` true) first, the TypeScript resolution check for tsup and `rollup-plugin-dts`, the fallback path (`tsup && tsc -p src/tsconfig.json --emitDeclarationOnly && node src/build/dual-dts.mjs`, `"tsup".dts` false) only when a primary check fails, the `dist/` and entry-point load checks, and the `summary` marker `build: tsup-dts (ts 6.x.y)` or `build: tsc-dts fallback (ts 6.x.y)` with `src/tsconfig.json` (and `src/build/dual-dts.mjs` on the fallback) in `outputs`; when the task description names a build path, start with that path
    - Public_API invariance statement, inputs (Reverse_Spec, Original_Package source, Workspace_Check_Outcome, build path from earlier Surgeon entry), outputs, and the Crew_Log append-only instruction with the Requirement 22 template
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 1.9, 1.10, 1.11, 1.12, 1.13, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 6.2, 6.3, 6.4, 6.8, 25.6, 25.7, 25.8, 25.9_

  - [x] 1.3 Write the Exorcist Agent_Definition in `.kiro/agents/exorcist.md`
    - Front matter with `tools` including web fetch for `https://api.osv.dev/` and shell for running tests; `fs_write` allow rules for `revived/*/src/**`, `revived/*/behavior-changes.json`, `revived/*/RESURRECTION.md`, `revived/*/CREW-LOG.md`, and deny rules for the other Crew-owned paths and `revived/*/certificate.json`
    - System prompt: query OSV.dev for the exact original version and record every advisory id in the Resurrection_Record; for each fix add a Behavior_Change_Manifest entry (CVE id, function, exact example inputs, original output or error, revived output or error), or the CVE with an empty change list when no output changes; list every Behavior_Change in RESURRECTION.md with its inputs and the Behavior_Change class in prose plus the exact Change_Predicate rule the Witness implements in `test/`; list unfixed advisories with reasons under an "Unfixed advisories" heading; change outputs only for inputs inside a documented Change_Predicate
    - State that a Behavior_Change is not complete until it is recorded in both `behavior-changes.json` and `RESURRECTION.md`; RESURRECTION.md states why the package died, what changed, the CVEs fixed, the test evidence, and names `certificate.json` as the evidence source
    - Describe the advisory-review mode (records advisory ids, changes no behavior) used when a behavior decision depends on later Witness results, and the second run that applies any fix those results require
    - Public_API invariance statement, inputs, outputs, and the Crew_Log append-only instruction with the Requirement 22 template
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.9, 1.10, 1.11, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 6.7, 21.7_

  - [x] 1.4 Write the Witness Agent_Definition in `.kiro/agents/witness.md`
    - Front matter with `tools` including shell for building and running the package tests; `fs_write` allow rules for `revived/*/test/**` and `revived/*/CREW-LOG.md`, deny rules for `revived/*/src/**` and the other Crew-owned paths and `revived/*/certificate.json`
    - System prompt: copy `scripts/templates/differential-report.ts` verbatim into `revived/<folder>/test/report.ts`; write `test/differential.prop.test.ts` with at least one property per export, each declared through `differentialProperty` with at least 1,000 runs, importing the original through the Original_Alias and the revived package through its built CJS and ESM entry points; generate `undefined`, `null`, objects, and arrays as well as well-formed inputs; assert equal results or an Identical_Error (same `name`, `message`, constructor) off the Change_Predicates and the documented reference output on them; report the input and both outputs on a difference
    - Implement each Change_Predicate in `test/change-predicates.ts` from the rule in RESURRECTION.md; write one example test per Behavior_Change_Manifest input; never modify `src/`
    - Public_API invariance statement, inputs (Reverse_Spec, `src/`, `behavior-changes.json`, `RESURRECTION.md`, the template), outputs, and the Crew_Log append-only instruction with the Requirement 22 template
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 1.9, 1.10, 1.11, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10_

  - [x] 1.5 Write unit tests for the Agent_Definitions in `lib/revived/agent-definitions.test.ts`
    - Parse each `.kiro/agents/*.md` front matter and body; assert `name`, `description`, `tools`, a non-empty prompt, and the path-scoped `fs_write` rules per agent
    - Assert the required prompt phrases (Public_API invariance, behavior-change recording for the Exorcist, Published_Name and Placeholder_Manifest for the Surgeon) and that the embedded Crew_Log template, filled with sample values, parses with `parseCrewLog`
    - Assert `.gitignore` does not exclude `.kiro` and that no file in `app/`, `components/`, or `lib/` (outside tests) references the Crew or a paid AI API
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7, 1.8, 1.10, 1.12, 1.13_

- [x] 2. Set up the workspace and shared resurrection types
  - [x] 2.1 Configure npm workspaces and exclude `revived/` from the root checks
    - Add `"workspaces": ["revived/*", "mcp/*"]` to the root `package.json`
    - Add `"revived"` to the root `tsconfig.json` `exclude` (the root TypeScript version stays `^7`)
    - Add `revived/**` to the `exclude` of both root Vitest projects in `vitest.config.ts`, so differential tests run only through each package's own `vitest --run` (they need the built `dist/`)
    - _Requirements: 6.1_

  - [x] 2.2 Define the resurrection domain types in `lib/revived/types.ts`
    - `CrewAgent`, `CREW_ORDER`, `CrewLogEntry`, `CrewLogProblem`, `CrewLogCheck`, `FailureCode`, `FailureReason`, `CveFixed`, `BehaviorChange`, `CrewContribution`, `EquivalenceCertificate`, `RunReport`, `RevivalEntry`, `RevivedRegistry`, `GraveState`, `InstallSnippet`, exactly as in the design; reuse `Verdict`, `DeathCertificate`, `UnscannedDependency`, `SummaryTotals` from `lib/types.ts` unchanged
    - _Requirements: 7.1, 7.2, 13.9, 22.3_

  - [x] 2.3 Create shared fast-check arbitraries in `lib/revived/revived.arbitraries.ts`
    - Valid_Scopes, package names accepted by the Package_Name_Validator (scoped and unscoped), Valid_Crew_Log_Entries, arbitrary Crew_Log_Entry lists, Run_Reports, valid Equivalence_Certificates (consistent `passed`/`failureReasons`, `crew` in Crew_Order), Revival_Entries, Revived_Registries, Verdicts, and Death_Certificates
    - _Requirements: 7.7, 22.7, 23.10, 24.8_

- [x] 3. Implement the Scope_Constant and Published_Name_Builder
  - [x] 3.1 Create `lib/revived/config.ts` exporting `REVIVED_PACKAGE_SCOPE = "@exhume"`
    - No env access, no I/O, no React/Next/`app/`/`components/` import
    - _Requirements: 24.1, 24.2_

  - [x] 3.2 Implement `isValidScope` and `toPublishedName` in `lib/revived/published-name.ts`
    - Unscoped `<name>` becomes `<scope>/<name>`; scoped `@<scope>/<name>` becomes `<scope>/<scope>__<name>`; `scope` defaults to `REVIVED_PACKAGE_SCOPE`; pure, never throws for validator-accepted names
    - _Requirements: 24.4_

  - [x] 3.3 Write property test for the Published_Name shape in `lib/revived/published-name.prop.test.ts`
    - **Property 1: Published_Name has the scope prefix and exactly one slash**
    - **Validates: Requirements 24.8**

  - [x] 3.4 Write the scope consistency tests required by Requirement 24
    - `lib/revived/config.test.ts`: fails when `REVIVED_PACKAGE_SCOPE` is not a Valid_Scope; fails when any source file in `lib/`, `app/`, `components/`, or `scripts/` other than `lib/revived/config.ts` and test files contains the literal `@exhume`
    - `lib/revived/published-name.manifests.test.ts`: reads every `revived/*/package.json`, derives the original name from the folder (`scope__name` to `@scope/name`), and fails with the folder, expected Published_Name, and actual `name` when they differ (passes with no folders present)
    - _Requirements: 24.3, 24.5, 24.9_

  - [x] 3.5 Write unit tests for `toPublishedName` and `isValidScope` in `lib/revived/published-name.test.ts`
    - `ip` to `@exhume/ip`, `@foo/bar` to `@exhume/foo__bar`, a custom scope, and Valid_Scope boundaries (length 1 and 100, leading `.`/`_`, uppercase)
    - _Requirements: 24.4, 24.6_

- [x] 4. Implement the Crew_Log formatter, parser, and Crew_Log_Check
  - [x] 4.1 Implement `formatCrewLogEntry`, `formatCrewLog`, `appendCrewLogEntry`, and `parseCrewLog` in `lib/revived/crew-log.ts`
    - Exact Requirement 22 block layout with `\n` endings and one preceding blank line; `formatCrewLog` starts with `# Crew Log`
    - Parser strips one trailing `\r` per line, splits at `## Crew entry`, keeps only exactly-shaped blocks whose values form a Valid_Crew_Log_Entry (real calendar date, single-line trimmed paths, summary of at most 200 chars), ignores everything else, never throws
    - _Requirements: 22.1, 22.3, 22.4, 22.5, 22.6, 22.11_

  - [x] 4.2 Write property test for parser totality in `lib/revived/crew-log.prop.test.ts`
    - **Property 5: The crew log parser is total**
    - **Validates: Requirements 22.6**

  - [x] 4.3 Write property test for the single-entry round trip
    - **Property 6: Formatting then parsing one entry round-trips**
    - **Validates: Requirements 22.7**

  - [x] 4.4 Write property test for the list round trip
    - **Property 7: Formatting then parsing a list round-trips**
    - **Validates: Requirements 22.8**

  - [x] 4.5 Write property test for format/parse idempotence over arbitrary text
    - **Property 8: Format and parse are idempotent over arbitrary text**
    - **Validates: Requirements 22.9**

  - [x] 4.6 Write property test for append preserving earlier entries
    - **Property 9: Appending an entry preserves earlier entries**
    - **Validates: Requirements 22.10**

  - [x] 4.7 Implement `checkCrewLog` in `lib/revived/crew-log.ts`
    - First-entry positions only; later entries ignored; one `missing-agent` per absent agent in Crew_Order; one `out-of-order` per consecutive present pair whose first positions invert; ok iff no problems; pure
    - _Requirements: 23.2, 23.3, 23.4, 23.5, 23.6, 23.15_

  - [x] 4.8 Write property test for check totality in `lib/revived/crew-log-check.prop.test.ts`
    - **Property 10: The crew log check is total**
    - **Validates: Requirements 23.10**

  - [x] 4.9 Write property test for missing agents
    - **Property 11: Every absent agent yields a missing-agent problem**
    - **Validates: Requirements 23.11, 23.4**

  - [x] 4.10 Write property test for in-order logs with later entries
    - **Property 12: All four agents in Crew_Order pass, with any later entries**
    - **Validates: Requirements 23.12, 23.3**

  - [x] 4.11 Write property test for out-of-order logs
    - **Property 13: All four present but out of order yields only out-of-order problems**
    - **Validates: Requirements 23.13**

  - [x] 4.12 Write property test for invariance under later entries
    - **Property 14: Later entries from an already-present agent do not change the result**
    - **Validates: Requirements 23.14**

  - [x] 4.13 Write unit tests in `lib/revived/crew-log.test.ts`
    - CRLF input, invalid dates (`2026-02-30`), a 201-char summary, blocks with extra lines, a second Exorcist entry accepted, Surgeon before Archaeologist reported as `out-of-order`
    - _Requirements: 22.3, 22.5, 23.3, 23.5_

- [x] 5. Implement the Run_Report parser and the Equivalence_Certificate parser, printer, and builder
  - [x] 5.1 Implement `parseRunReport` in `lib/revived/run-report.ts`
    - Pure: JSONL text (one `{name, runs, passed}` per line) plus the vitest exit status to a `RunReport`; empty text or a non-zero exit gives `completed: false`; malformed lines make the report incomplete; never throws
    - _Requirements: 5.8, 8.2, 8.8_

  - [x] 5.2 Write unit tests in `lib/revived/run-report.test.ts`
    - Empty file, one passing and one failing property, a malformed line, a non-zero exit
    - _Requirements: 5.8, 8.8_

  - [x] 5.3 Implement `parseCertificate` and `printCertificate` in `lib/revived/certificate.ts`
    - Parser validates every field of Requirement 7.1 in declared order and names the first offending field; `schemaVersion` must be 1; `passed`/`failureReasons` consistency names `failureReasons`; malformed or out-of-order `crew` names `crew`; never throws
    - Printer uses the fixed field order, two-space indentation, and a trailing newline
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.9, 7.10, 7.11_

  - [x] 5.4 Write property test for parser totality in `lib/revived/certificate.prop.test.ts`
    - **Property 15: The certificate parser is total**
    - **Validates: Requirements 7.5**

  - [x] 5.5 Write property test for the print/parse round trip
    - **Property 16: Parsing the printed certificate round-trips**
    - **Validates: Requirements 7.7**

  - [x] 5.6 Write property test for idempotent printing
    - **Property 17: Printing is idempotent**
    - **Validates: Requirements 7.8**

  - [x] 5.7 Write property test for typed parse errors
    - **Property 18: Invalid certificates return a typed error naming the first offending field**
    - **Validates: Requirements 7.4, 7.9, 7.10, 7.11**

  - [x] 5.8 Implement `buildCertificate` in `lib/revived/certificate.ts`
    - `properties` = count, `totalInputs` = sum of runs, `passed` iff completed, at least one property, all passed, `totalInputs >= 1`, no record findings, crew log readable, Crew_Log_Check ok
    - One Failure_Reason per cause with the codes of Requirement 9.9; crew problems name every agent and pair; `failureReasons` empty when `passed`
    - `crew` from the entries: one Crew_Contribution per present agent, Crew_Order, `firstEntryDate` from the first entry; empty `crew` when the log is unreadable
    - Typed error naming the property for a negative or non-integer run count; deterministic, no I/O, no clock or env, never throws
    - _Requirements: 8.12, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 23.7, 23.8, 23.9_

  - [x] 5.9 Implement the Behavior_Change_Manifest parser and Resurrection_Record check in `lib/revived/certificate.ts`
    - `parseBehaviorChangeManifest(text)` returns `{ cvesFixed, behaviorChanges }` or a typed error, never throws
    - `checkResurrectionRecord(manifest, recordText)` returns one `RecordCheckFinding` per CVE id, and per Behavior_Change whose CVE id, function name, or JSON-serialized example input does not appear in the record text
    - _Requirements: 8.4, 8.5_

  - [x] 5.10 Write property test for property and input counts in `lib/revived/certificate-builder.prop.test.ts`
    - **Property 19: properties and totalInputs follow the Run_Report**
    - **Validates: Requirements 9.1, 9.2**

  - [x] 5.11 Write property test for `passed` and failure reasons
    - **Property 20: passed holds exactly when there are no failure reasons**
    - **Validates: Requirements 9.3, 9.10**

  - [x] 5.12 Write property test for builder determinism
    - **Property 21: The builder is deterministic**
    - **Validates: Requirements 9.4**

  - [x] 5.13 Write property test for monotonicity in failures and crew problems
    - **Property 22: Adding any failing cause never flips passed to true**
    - **Validates: Requirements 9.6, 9.11**

  - [x] 5.14 Write property test for builder totality
    - **Property 23: The builder is total**
    - **Validates: Requirements 9.7**

  - [x] 5.15 Write property test for the `crew` field
    - **Property 24: crew is derived from the entries in Crew_Order**
    - **Validates: Requirements 9.12**

  - [x] 5.16 Write unit tests in `lib/revived/certificate.test.ts`
    - Each Failure_Reason code once, a negative run count error, a `schemaVersion: 2` error, a record finding for a missing example input, manifest parse errors
    - _Requirements: 7.9, 8.5, 9.5, 9.9_

- [x] 6. Implement the Registry_Builder, Revival_Matcher, and Grave_State_Resolver
  - [x] 6.1 Implement `buildRegistry`, `printRegistry`, and `parseRegistry` in `lib/revived/registry.ts`
    - Entries only for `passed` certificates; drop every package named on two certificates; `publishedName` from `toPublishedName` with the optional scope; copy `crew`; order by package name in code-point order; deterministic printing; pure and total
    - Return the excluded and duplicate package names alongside the registry so the script can print them
    - _Requirements: 12.3, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10, 12.11, 24.5, 24.6_

  - [x] 6.2 Write property test for entry faithfulness in `lib/revived/registry.prop.test.ts`
    - **Property 25: Only passed certificates become entries, each faithful to its certificate**
    - **Validates: Requirements 12.3, 12.5, 12.8**

  - [x] 6.3 Write property test for order independence
    - **Property 26: The registry is independent of input order**
    - **Validates: Requirements 12.7, 12.9**

  - [x] 6.4 Write property test for the registry round trip
    - **Property 27: Printing then parsing the registry round-trips**
    - **Validates: Requirements 12.10**

  - [x] 6.5 Write property test for registry builder totality
    - **Property 28: The registry builder is total**
    - **Validates: Requirements 12.11**

  - [x] 6.6 Implement `matchRevival` and `resolveGraveState` in `lib/revived/registry.ts`
    - Exact, case-sensitive name and version comparison; null Resolved_Version never matches; `revived` iff verdict is not `healthy` and a match exists, otherwise the verdict; inputs left unchanged; pure
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10_

  - [x] 6.7 Write property test for the revived condition in `lib/revived/grave-state.prop.test.ts`
    - **Property 29: Revived exactly when not healthy and matched**
    - **Validates: Requirements 13.4, 13.8**

  - [x] 6.8 Write property test for resolver totality
    - **Property 30: The resolver is total**
    - **Validates: Requirements 13.7**

  - [x] 6.9 Write property test for exact matching
    - **Property 31: Matching requires an exact name and resolved-version match**
    - **Validates: Requirements 13.1, 13.2, 13.3**

  - [x] 6.10 Write property test for certificate immutability
    - **Property 32: Grave state derivation leaves the certificate unchanged**
    - **Validates: Requirements 13.9**

  - [x] 6.11 Write unit tests in `lib/revived/registry.test.ts`
    - Empty list, a failing certificate excluded, a duplicate pair dropped, `IP` vs `ip` no match, healthy plus match stays `healthy`
    - _Requirements: 12.4, 12.5, 13.3, 13.5_

- [x] 7. Implement the Install_Snippet_Builder and the revived-aware summary
  - [x] 7.1 Implement `buildInstallSnippet` in `lib/revived/install-snippet.ts`
    - Published_Name from `toPublishedName` with the optional scope; dependency line `"<name>": "npm:<Published_Name>@<Revived_Version>"` written with `JSON.stringify` for key and value; command `npm install <name>@npm:<Published_Name>@<Revived_Version>`; pure, never throws
    - _Requirements: 17.1, 17.2, 17.4, 24.5, 24.6_

  - [x] 7.2 Write property test for the dependency line in `lib/revived/install-snippet.prop.test.ts`
    - **Property 3: The dependency line is valid single-key JSON naming the original package**
    - **Validates: Requirements 17.2, 17.3**

  - [x] 7.3 Write property test for snippet builder totality
    - **Property 4: The install snippet builder is total**
    - **Validates: Requirements 17.4**

  - [x] 7.4 Write property test for Published_Name agreement in `lib/revived/published-name-agreement.prop.test.ts`
    - **Property 2: Registry and install snippet agree on the Published_Name**
    - **Validates: Requirements 24.7**

  - [x] 7.5 Implement `buildGraveSummary` in `lib/revived/summary.ts`
    - Count each certificate by its Grave_State (via `matchRevival` and `resolveGraveState`), unscanned stays unscanned, vulnerability total as in `buildSummary`, `revived: 0` for an empty registry
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5_

  - [x] 7.6 Write property test for summary buckets in `lib/revived/summary.prop.test.ts`
    - **Property 33: Every dependency is counted in exactly one bucket and the buckets sum to the total**
    - **Validates: Requirements 18.2, 18.3**

  - [x] 7.7 Write unit tests in `lib/revived/install-snippet.test.ts` and `lib/revived/summary.test.ts`
    - Snippet for `ip` and for a scoped name with a quote-free and an escaped value; empty registry reproduces `buildSummary` counts; vulnerability total unchanged by revival
    - _Requirements: 17.1, 18.4, 18.5_

- [x] 8. Write the differential test helper template
  - [x] 8.1 Implement `differentialProperty` in `scripts/templates/differential-report.ts`
    - Self-contained (imports only `fast-check`, `vitest`, `node:fs`), no import from `lib/`, so the Witness can copy it verbatim into `revived/<folder>/test/report.ts`
    - Declares one vitest test per property, runs at least 1,000 fast-check iterations (rejects a lower `numRuns`), counts predicate invocations, appends one `{name, runs, passed}` JSON line to the path in `RESURRECTION_RUN_REPORT` when set, and rethrows failures with the counterexample so vitest fails
    - _Requirements: 5.7, 5.8, 5.9_

  - [x] 8.2 Write unit tests in `scripts/templates/differential-report.test.ts`
    - Run a passing and a failing property against a temp `RESURRECTION_RUN_REPORT` file and check that `parseRunReport` reads the names, outcomes, and run counts back
    - _Requirements: 5.8_

- [x] 9. Implement the Certifier
  - [x] 9.1 Implement `scripts/certify.ts` and add `"certify": "tsx scripts/certify.ts"` to the root `package.json`
    - Validate `<name>` with the Package_Name_Validator, resolve `revived/<folder>` by the folder rule, confirm the path stays inside `revived/`; on a missing, invalid, or unmatched name print the problem, write nothing, exit non-zero
    - Read `gitCommit` and `workingTreeClean` with fixed-argument `git` calls; if git is unavailable or there is no commit print the cause, write nothing, exit non-zero
    - Build (`npm run build -w revived/<folder>`) and run tests (`npm test -w revived/<folder>`) as child processes with fixed commands and argument lists, no shell, `RESURRECTION_RUN_REPORT` set to a fresh temp file; a failed build or any failing vitest test (including Behavior_Change example tests) yields an incomplete Run_Report
    - Read `originalVersion` from the installed Original_Alias `package.json`, `revivedVersion` from the package `package.json`, `testedAt` from the clock; read `behavior-changes.json` and `RESURRECTION.md` and run `checkResurrectionRecord`; read `CREW-LOG.md`, `parseCrewLog`, `checkCrewLog` (unreadable log sets `crewLogReadable` false)
    - Call `buildCertificate` and `printCertificate`, write `certificate.json`, print every Failure_Reason and failing property name, exit 0 only when `passed`; inject the process runner, git reader, filesystem, and clock so the script is testable; read no env var whose value goes into a file
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 8.13, 19.4, 23.1, 23.7, 23.8, 23.9_

  - [x] 9.2 Write integration tests in `scripts/certify.test.ts`
    - Fake runner, git, filesystem, and clock: passing run exits 0; failing property, empty report, record mismatch, missing crew log, out-of-order crew log each write `passed: false` with the right reason and exit non-zero; invalid name and missing git write nothing; `<name>` is never passed through a shell
    - _Requirements: 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 23.7, 23.8_

- [x] 10. Checkpoint - Ensure all tests pass
  - Run `npx vitest --run` and `npx tsc --noEmit`. Ensure all tests pass, ask the user if questions arise.

- [x] 11. Revive `ip@2.0.1`
  - [x] 11.1 Archaeologist: write the Reverse_Spec for `ip@2.0.1`
    - Run the `archaeologist` subagent; it writes `.kiro/specs/revive-ip/requirements.md` covering all 20 exports, CJS-only format, the exact export-name set, and Quirks with evidence (including the non-canonical forms misclassified by `isPrivate`/`isLoopback` and the host-dependent `address`)
    - The agent creates `revived/ip/CREW-LOG.md` starting with `# Crew Log` and appends its Crew_Log_Entry
    - Mark complete only after task 11.2 has recorded the Workspace_Check_Outcome
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 21.1, 21.3, 21.5, 21.6, 22.1, 22.2, 25.1_

  - [x] 11.2 Orchestrator: run the Workspace_Check and record the outcome here
    - While `revived/ip/` holds only `CREW-LOG.md` and no `revived/*/package.json` exists, run `npm install` at the workspace root with no error- or warning-suppressing flag
    - Record below the exit status and every npm error or warning line that mentions `revived/ip` or `revived/*`; if `npm install` cannot start, record the cause and treat it as an error about the folder
    - Workspace_Check_Outcome: `npm install` run at c:\dev\exhume with no suppressing flags while `revived/ip/` held only `CREW-LOG.md` and no `revived/*/package.json` existed. Exit status 0. npm printed no error or warning line mentioning `revived/ip` or `revived/*` (full output: "up to date, audited 150 packages in 2s", "30 packages are looking for funding", "run `npm fund` for details", "found 0 vulnerabilities").
    - _Requirements: 25.1, 25.2, 25.3, 25.4_

  - [x] 11.3 Surgeon: port `ip` to strict TypeScript and verify the build
    - Run the `surgeon` subagent with the Workspace_Check_Outcome from 11.2 in the task description; if it lists an npm error or warning about the folder, the Surgeon writes the Placeholder_Manifest (`@exhume/ip` from the Published_Name_Builder, `0.0.0`, `private: true`) first and replaces it before logging
    - Port `lib/ip.js` to `revived/ip/src/` with all 20 exports as CJS and ESM (named plus default), Quirks preserved, no CVE fix yet; write `revived/ip/package.json` (`original-ip`: `npm:ip@2.0.1`, `typescript` `~6`) and `revived/ip/src/tsconfig.json`
    - Run `npm install`, then the design's build verification: pinned TypeScript 6 in `revived/ip/node_modules`, the tsup and `rollup-plugin-dts` TypeScript resolution check, `npm run build -w revived/ip`, `npm run typecheck -w revived/ip`, the `dist/` files against the exports map, and loading both entry points; use the primary tsup-dts path and switch to the `tsc --emitDeclarationOnly` plus `src/build/dual-dts.mjs` fallback only if a primary check fails
    - The Crew_Log_Entry `summary` records the build path (`build: tsup-dts (ts 6.x.y)` or `build: tsc-dts fallback (ts 6.x.y)`), plus `placeholder package.json` when it applies; if the fallback also fails, report the failing command and stop the `ip` Revival_Tasks
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 6.2, 6.3, 6.4, 6.8, 10.1, 10.2, 21.3, 21.5, 21.6, 24.9, 25.5, 25.6, 25.7, 25.8, 25.9_

  - [x] 11.4 Exorcist: fix CVE-2024-29415 in `ip`
    - Run the `exorcist` subagent; it queries OSV.dev for `ip@2.0.1`, records every advisory id, and routes `isPublic`, `isPrivate`, `isLoopback` through canonicalization (existing `normalizeToLong` for IPv4 forms, plus zero-padded IPv6 and IPv4-mapped handling) before the original range checks, leaving every other export and input unchanged
    - Write `revived/ip/behavior-changes.json` with CVE-2024-29415 and each of the six inputs `127.1`, `0x7f.1`, `012.1.2.3`, `01200034567`, `000:0:0000::01`, `::fFFf:127.0.0.1` per affected function with original and revived outputs
    - Write `revived/ip/RESURRECTION.md`: why `ip` died, what changed, CVEs fixed, the Behavior_Change class in prose and the exact Change_Predicate rule (`changedByCve2024_29415`) with the metamorphic reference "classify the canonical form of the resolved address", unfixed advisories if any, and `certificate.json` as the evidence source
    - The agent appends its Crew_Log_Entry
    - _Requirements: 4.1, 4.2, 4.4, 4.5, 4.6, 4.7, 6.5, 6.7, 10.3, 10.4, 10.5, 10.6, 10.9, 21.3, 21.5, 21.6_

  - [x] 11.5 Witness: write the `ip` test harness and Behavior_Change example tests
    - Run the `witness` subagent; it copies the template to `revived/ip/test/report.ts`, implements `changedByCve2024_29415` in `revived/ip/test/change-predicates.ts` from the RESURRECTION.md rule, and writes `revived/ip/test/behavior-changes.test.ts` with one test per manifest input asserting the original and revived outputs, including the explicit outcomes of Requirement 10.3 to 10.6
    - Writes an example test that `address` returns the same value for original and revived on the same mocked `os.networkInterfaces()`
    - Does not modify `src/`; appends its Crew_Log_Entry
    - _Requirements: 5.5, 5.6, 5.10, 10.3, 10.4, 10.5, 10.6, 21.3, 21.5, 21.6_

  - [x] 11.6 Witness: write the `ip` metamorphic differential property
    - Run the `witness` subagent to add the property to `revived/ip/test/differential.prop.test.ts` through `differentialProperty` with at least 1,000 runs, generating dotted, hexadecimal, octal, integer-form, zero-padded IPv6, and IPv4-mapped IPv6 strings; appends its Crew_Log_Entry
    - **Property 34: Non-canonical addresses classify like their canonical resolved form (metamorphic)**
    - **Validates: Requirements 10.7, 10.10, 5.5**

  - [x] 11.7 Witness: write the `ip` equivalence differential properties
    - Run the `witness` subagent to add at least one property per export (except the host-dependent `address`, covered by 11.5) to `revived/ip/test/differential.prop.test.ts`, comparing CJS and ESM entry points with the original, generating the address families of 11.6, arbitrary strings, `undefined`, `null`, numbers, objects, arrays, and Buffers, and asserting equal results or an Identical_Error off `changedByCve2024_29415`; appends its Crew_Log_Entry
    - **Property 35: Revived ip is identical to the original off the change class**
    - **Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9**

  - [x] 11.8 Orchestrator: write `revived/ip/README.md`
    - Short usage note: drop-in replacement for `ip@2.0.1`, the npm alias install line, a pointer to `RESURRECTION.md` and `certificate.json`; no Crew agent owns this file
    - _Requirements: 6.5_

  - [x] 11.9 Orchestrator: run `npm run certify -- ip`
    - The command must exit 0 and write `revived/ip/certificate.json` with `passed: true` and all four agents in `crew`
    - On failure, do not edit the certificate: send the cause to the responsible Crew agent as a later run (which appends its own entry), then re-run the command
    - _Requirements: 6.6, 8.2, 8.6, 21.8_

- [x] 12. Checkpoint - Ensure the `ip` revival passes
  - Run `npm run build -w revived/ip`, `npm run typecheck -w revived/ip`, `npm test -w revived/ip`, and `npx vitest --run`. Ensure all tests pass, ask the user if questions arise.

- [x] 13. Revive `querystring@0.2.1`
  - [x] 13.1 Archaeologist: write the Reverse_Spec for `querystring@0.2.1`
    - Run the `archaeologist` subagent; it writes `.kiro/specs/revive-querystring/requirements.md` covering exactly `decode`/`parse` (same function) and `encode`/`stringify` (same function), CJS-only format, and Quirks with evidence (including `sep`/`eq`/`maxKeys` handling and the `URIError` on malformed percent-encoding)
    - The agent creates `revived/querystring/CREW-LOG.md` starting with `# Crew Log` and appends its Crew_Log_Entry
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 21.1, 21.3, 21.5, 21.6, 22.1, 22.2_

  - [x] 13.2 Surgeon: port `querystring` to strict TypeScript
    - Run the `surgeon` subagent with the Workspace_Check_Outcome recorded in 11.2 and the build path recorded in the `ip` Surgeon Crew_Log_Entry in the task description; it writes the Placeholder_Manifest first if that outcome lists an npm error or warning about `revived/*`
    - Port to `revived/querystring/src/` with exactly the four exports (aliases are the same function objects), CJS and ESM (named plus default), Quirks preserved; write `package.json` (`original-querystring`: `npm:querystring@0.2.1`, `typescript` `~6`) and `src/tsconfig.json`
    - Run `npm install` and the full build verification starting from the recorded path; the Crew_Log_Entry `summary` records the build path used
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 6.2, 6.3, 6.4, 6.8, 11.1, 11.2, 21.3, 21.5, 21.6, 24.9, 25.5, 25.6, 25.7, 25.8, 25.9_

  - [x] 13.3 Exorcist: advisory review of `querystring` (no behavior change)
    - Run the `exorcist` subagent in advisory-review mode; it queries OSV.dev for `querystring@0.2.1`, records every advisory id (or that none were found) in `revived/querystring/RESURRECTION.md` together with why the package died, writes `revived/querystring/behavior-changes.json` with the current CVE list and no Behavior_Changes, and changes nothing in `src/`
    - The agent appends its Crew_Log_Entry
    - _Requirements: 4.1, 4.3, 4.6, 6.5, 21.3, 21.5, 21.6, 21.7_

  - [x] 13.4 Witness: write the `querystring` harness and prototype-pollution probes
    - Run the `witness` subagent; it copies the template to `revived/querystring/test/report.ts`, writes `revived/querystring/test/change-predicates.ts` (matching nothing until a change is documented), and writes `revived/querystring/test/prototype-pollution.test.ts` calling the original `parse` with `__proto__`, `constructor`, and `prototype` keys in plain, bracketed, and repeated forms, asserting whether `Object.prototype` changes or the returned object's prototype is replaced, and restoring `Object.prototype` after each case
    - The test output states the finding per key; the agent does not modify `src/` and appends its Crew_Log_Entry
    - _Requirements: 5.10, 11.3, 21.3, 21.5, 21.6_

  - [x] 13.5 Witness: write the `querystring` parse differential property
    - Run the `witness` subagent to add the property to `revived/querystring/test/differential.prop.test.ts` with at least 1,000 runs, generating strings with percent-encoding (valid and malformed), `sep`, `eq`, `maxKeys` (including 0, negatives, non-numbers), and non-string inputs; appends its Crew_Log_Entry
    - **Property 36: Revived querystring parse matches the original**
    - **Validates: Requirements 11.6, 5.2, 5.3, 5.4, 5.9**

  - [x] 13.6 Witness: write the `querystring` stringify differential property
    - Run the `witness` subagent to add the property with at least 1,000 runs over generated objects (nested values, arrays, `undefined`, `null`, functions), separators, equals strings, and the `name` argument; appends its Crew_Log_Entry
    - **Property 37: Revived querystring stringify matches the original**
    - **Validates: Requirements 11.7, 5.2, 5.4, 5.9**

  - [x] 13.7 Witness: write the `querystring` round-trip differential property
    - Run the `witness` subagent to add the property with at least 1,000 runs over objects whose values are strings, numbers, booleans, and arrays of those; also assert `decode === parse` and `encode === stringify` on both entry points; appends its Crew_Log_Entry
    - **Property 38: Revived querystring parse∘stringify round-trips like the original**
    - **Validates: Requirements 11.8, 11.2**

  - [x] 13.8 Exorcist: second run on `querystring` from the probe results
    - Run the `exorcist` subagent with the 13.4 probe results. Only the Exorcist may write `RESURRECTION.md`, so this run happens in both cases
    - If the probes showed `Object.prototype` modified or the returned prototype replaced: change `src/` to prevent it, add the Behavior_Change with exact inputs to `behavior-changes.json` and `RESURRECTION.md`, and state the Change_Predicate rule
    - If the probes showed no such effect: change nothing in `src/` and record in `RESURRECTION.md` the tested keys and the finding that no change was needed
    - The agent appends its Crew_Log_Entry
    - _Requirements: 4.2, 4.4, 4.5, 4.7, 11.4, 11.5, 21.7, 21.8_

  - [x] 13.9 Witness: tests for the documented `querystring` change (only if 13.8 changed behavior)
    - Skip, with a note under this task, when 13.8 made no change
    - Skipped: 13.8 made no change (no prototype pollution found; no Behavior_Changes), so no Witness run and no Crew_Log_Entry
    - Otherwise run the `witness` subagent to implement the Change_Predicate in `test/change-predicates.ts`, add one test per new manifest input in `test/behavior-changes.test.ts`, and make Property 36 assert the documented reference output on matching inputs; appends its Crew_Log_Entry
    - _Requirements: 5.5, 5.6, 11.4, 21.8_

  - [x] 13.10 Orchestrator: write `revived/querystring/README.md`
    - Short usage note: drop-in replacement for `querystring@0.2.1`, the npm alias install line, a pointer to `RESURRECTION.md` and `certificate.json`
    - _Requirements: 6.5_

  - [x] 13.11 Orchestrator: run `npm run certify -- querystring`
    - The command must exit 0 and write `revived/querystring/certificate.json` with `passed: true` and all four agents in `crew`
    - On failure, do not edit the certificate: send the cause to the responsible Crew agent as a later run, then re-run the command
    - _Requirements: 6.6, 8.2, 8.6, 21.8_

- [x] 14. Checkpoint - Ensure the `querystring` revival passes
  - Run `npm run build -w revived/querystring`, `npm run typecheck -w revived/querystring`, `npm test -w revived/querystring`, and `npx vitest --run`. Ensure all tests pass, ask the user if questions arise.

- [x] 15. Generate the Revived_Registry
  - [x] 15.1 Implement `scripts/build-registry.ts` and the root scripts
    - Read every `revived/*/certificate.json`, parse with `parseCertificate`, call `buildRegistry`, print each excluded folder with its reason and each duplicate package name, write `lib/revived/registry.generated.json` with `printRegistry`; inject the filesystem for tests; read no env var
    - Add `"build-registry": "tsx scripts/build-registry.ts"` and change `build` to `npm run build-registry && next build`
    - _Requirements: 12.1, 12.2, 12.4, 12.5, 19.4, 19.5_

  - [x] 15.2 Write integration tests in `scripts/build-registry.test.ts`
    - Fake filesystem with a passing, a failing, an unparseable, and a duplicate certificate; assert the written registry and printed messages
    - _Requirements: 12.2, 12.4, 12.5_

  - [x] 15.3 Run `npm run build-registry` to generate `lib/revived/registry.generated.json`
    - Confirm the file holds entries for `ip` (`2.0.1`) and `querystring` (`0.2.1`); never edit it by hand
    - _Requirements: 12.2, 12.13_

  - [x] 15.4 Write the committed-registry test in `lib/revived/registry.generated.test.ts`
    - Rebuild the registry from the committed `revived/*/certificate.json` files and fail when it differs from the committed `registry.generated.json`
    - _Requirements: 12.12_

- [x] 16. Integrate resurrection into the graveyard UI
  - [x] 16.1 Create `components/graveyard/ResurrectionBadge.tsx`
    - Renders the text "Resurrection available" as part of the Grave's accessible description
    - _Requirements: 15.1, 15.3_

  - [x] 16.2 Create `components/graveyard/RevivedGrave.tsx`
    - `aria-hidden` SVG of a tombstone coming back to life, distinct in shape and color; plain-text "Revived", "Original verdict: <label>", and the first verdict reason; animation disabled under `prefers-reduced-motion`
    - _Requirements: 14.2, 14.3, 14.5, 14.7_

  - [x] 16.3 Amend `components/graveyard/Grave.tsx` to take a `graveState`
    - For `revived`, render `RevivedGrave` and the badge with the button's accessible name `<package name> Revived`; other states unchanged and without a badge
    - _Requirements: 14.1, 14.4, 15.1, 15.2_

  - [x] 16.4 Write component tests in `components/graveyard/RevivedGrave.test.tsx`
    - Label, original verdict text, accessible name, reduced-motion rendering, badge only for `revived`
    - _Requirements: 14.3, 14.4, 14.5, 15.1, 15.2, 15.3_

  - [x] 16.5 Create `components/graveyard/ResurrectionSection.tsx` (`"use client"` for the copy button)
    - Original version, Revived_Version, Published_Name, property count, `totalInputs` with thousands separators, test date, git commit
    - CVE links to `https://osv.dev/vulnerability/<encodeURIComponent(id)>` with `target="_blank"` and `rel="noopener noreferrer"` plus summary, or "No CVEs fixed"; Behavior_Changes as escaped text, or "No behavior changes: identical to the original on every tested input"
    - "Revived by:" with each `<agent> (<firstEntryDate>)` in Crew_Order; the `revived/<folder>/RESURRECTION.md` path; the Install_Snippet in a selectable `<pre>`; a "Copy snippet" button with a live region showing "Copied" or "Copy failed, select the snippet and copy it manually"; no `dangerouslySetInnerHTML`
    - _Requirements: 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 16.8, 16.10, 16.12, 17.5, 17.6, 17.7, 17.8_

  - [x] 16.6 Amend `components/graveyard/DeathCertificateDrawer.tsx`
    - When the Grave_State is `revived`, show the badge in the heading area and the Resurrection_Section; otherwise render exactly as today; keep the focus trap, Esc-to-close, and focus restoration
    - _Requirements: 15.4, 16.1, 16.9, 16.11_

  - [x] 16.7 Write component tests in `components/graveyard/ResurrectionSection.test.tsx` and extend `DeathCertificateDrawer.test.tsx`
    - Every field, CVE link attributes and encoding, empty-state texts, "Revived by:" order, snippet text, copy success and failure messages, script-like strings rendered as text, drawer unchanged and focus behavior kept
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.9, 16.10, 16.11, 16.12, 17.5, 17.6, 17.7, 17.8_

  - [x] 16.8 Amend `components/graveyard/Graveyard.tsx` and `components/graveyard/SummaryBar.tsx`
    - `Graveyard` takes a `RevivedRegistry`, computes each certificate's Grave_State with `matchRevival` and `resolveGraveState`, passes it to `Grave` and the drawer, and renders `SummaryBar` from `buildGraveSummary`
    - `SummaryBar` shows a "Revived" count
    - _Requirements: 13.11, 14.1, 14.6, 18.1, 18.2_

  - [x] 16.9 Wire the bundled registry into `app/page.tsx`
    - Import `lib/revived/registry.generated.json` as static data, validate it with `parseRegistry`, and pass it to `Graveyard`; no fetch, no server storage
    - _Requirements: 12.13, 19.1, 19.2_

  - [x] 16.10 Write component tests in `components/graveyard/Graveyard.test.tsx`
    - Empty registry renders every Grave at its verdict with Revived 0; a matched `dead` certificate renders a Revived_Grave, opens the drawer on click, Enter, and Space, and returns focus on close
    - _Requirements: 13.11, 14.6, 18.1, 18.5_

  - [x] 16.11 Write offline and secret-safety tests in `lib/revived/offline.test.ts`
    - No `fetch` or external URL in `lib/revived/` (except OSV link text in components), no `process.env` in `scripts/certify.ts` or `scripts/build-registry.ts` values written to files, no token-like strings in any `certificate.json`, `behavior-changes.json`, `RESURRECTION.md`, `CREW-LOG.md`, or Agent_Definition, and `build-registry` runs without `GITHUB_TOKEN`
    - _Requirements: 1.8, 19.1, 19.3, 19.4, 19.5_

- [x] 17. Checkpoint - Ensure all tests and the app build pass
  - Run `npx vitest --run` and `npm run build` (runs `build-registry` then `next build`, with no `GITHUB_TOKEN` needed). Ensure all tests pass, ask the user if questions arise.

- [x] 18. Add `ip` to the haunted example
  - [x] 18.1 Implement the merge-baseline helpers in `lib/__fixtures__/haunted-example/merge-baseline.ts`
    - `buildPreMergeBaseline(fixture)` returns the capture time and, per request key, the lowercase SHA-256 of the response serialized exactly as the recorder writes it into `responses.json`
    - `checkFixtureMerge(fixture, baseline, isIpRequest)` returns findings naming a changed capture time, a missing or changed key, or an added key that is not a request for `ip` or `indutny/node-ip`
    - _Requirements: 20.19, 20.20, 20.21_

  - [x] 18.2 Write unit tests in `lib/__fixtures__/haunted-example/merge-baseline.test.ts`
    - Identical fixture passes; a changed body, changed capture time, removed key, and foreign added key each produce the named finding
    - _Requirements: 20.20, 20.21_

  - [x] 18.3 Generate `lib/__fixtures__/haunted-example/pre-merge-baseline.json`
    - Add a `--write-baseline` option to `scripts/record-haunted-fixture.ts` that reads the committed `responses.json` (no network) and writes the baseline with `buildPreMergeBaseline`; run it once now, before any merge
    - _Requirements: 20.19, 20.22_

  - [x] 18.4 Implement Merge_Mode in `scripts/record-haunted-fixture.ts`
    - `--merge <name...>` sends live requests only for the named packages and the GitHub repo in their npm metadata (including redirects); adds the entries under the existing capture time; leaves every existing entry and the capture time byte-for-byte unchanged
    - Keep every other write check (all requests succeeded, no token value or `authorization` header serialized, scan of the merged fixture yields the expected verdicts for all 15 dependencies); on an existing key or failed check write nothing, print the key or check, exit non-zero
    - Add `ip: "dead"` to `EXPECTED_VERDICTS`
    - _Requirements: 20.3, 20.4, 20.15, 20.16, 20.17, 20.18_

  - [x] 18.5 Write unit tests for Merge_Mode in `scripts/record-haunted-fixture.test.ts`
    - Fake transport: only `ip` requests sent, existing entries unchanged, a duplicate key and a serialized token each abort without writing
    - _Requirements: 20.15, 20.16, 20.18_

  - [x] 18.6 Add `ip` to the Haunted_Example_Manifest and the manifest tests
    - Add `"ip": "2.0.1"` after `querystring` in `lib/haunted-example.json` `dependencies` (13 dependencies, 2 devDependencies)
    - Update `lib/haunted-example.test.ts` (dependency list, count 15) and the bundled-manifest name list in `app/api/scan/handler.test.ts`
    - _Requirements: 20.1, 20.14_

  - [x] 18.7 Run `npx tsx scripts/record-haunted-fixture.ts --merge ip` to merge the live `ip` responses
    - Requires network; `GITHUB_TOKEN` from `.env` is optional; the command must exit 0 and change `responses.json` only by adding `ip` and `indutny/node-ip` entries
    - _Requirements: 20.3, 20.5, 20.16_

  - [x] 18.8 Update `lib/scan.haunted.test.ts` for 15 dependencies
    - Add `ip: "dead"` to the expected verdicts and change the count to 15; assert Verdicts only, independent of the Revived_Registry
    - _Requirements: 20.4, 20.5, 20.9, 20.10, 20.14_

  - [x] 18.9 Add the `ip` Fixture_Check to `lib/scan.haunted-fixture.test.ts`
    - The recorded OSV.dev response for `ip@2.0.1` has an advisory with id or alias CVE-2024-29415 and no fixed version in the affected range containing `2.0.1`, otherwise fail naming `ip` and the advisory id
    - Separately, the recorded last publish of `ip` is at least 730 days before the capture time
    - _Requirements: 20.6, 20.7, 20.8_

  - [x] 18.10 Write the Fixture_Merge_Check in `lib/scan.haunted-merge.test.ts`
    - Compare the committed fixture to `pre-merge-baseline.json` with `checkFixtureMerge` and fail naming the key or capture time
    - _Requirements: 20.20, 20.21, 20.22_

  - [x] 18.11 Amend the `graveyard-scan` spec documents
    - `.kiro/specs/graveyard-scan/requirements.md` Requirement 18: criterion 3 lists `ip` `2.0.1` after `querystring` `0.2.1`, criterion 11 lists `ip` as `dead`, and a note refers to `resurrection` Requirement 20
    - Update the haunted example sections of `.kiro/specs/graveyard-scan/design.md` and `.kiro/specs/graveyard-scan/tasks.md` (15 dependencies, `ip` dead, Merge_Mode, Pre_Merge_Baseline)
    - _Requirements: 20.2, 20.14_

- [x] 19. Prove the demo end to end
  - [x] 19.1 Write the haunted revived render test in `components/graveyard/Graveyard.haunted-revived.test.tsx`
    - Scan the Haunted_Example_Manifest against the Haunted_Example_Fixture at the stored capture time, render `Graveyard` with the committed `registry.generated.json`, and assert Revived Graves for `ip` and `querystring` and Summary_Bar totals of 15 total, 6 dead, 5 at-risk, 2 healthy, 2 revived, 0 unscanned
    - The test fails when either certificate is missing, failing, or for a different original version
    - _Requirements: 20.10, 20.11, 20.12, 20.13_

- [x] 20. Final checkpoint - Ensure all tests and builds pass
  - Run `npx vitest --run`, `npm test -w revived/ip`, `npm test -w revived/querystring`, and `npm run build`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The differential properties of `ip` and `querystring` (Properties 34 to 38), the certificate builder properties (19 to 24), and the registry builder properties (25 to 28) are required.
- Tests that a requirement explicitly demands as repository content stay required: the scope tests (Req 24.3, 24.5, 24.9), the committed-registry test (Req 12.12), the `ip` Fixture_Check (Req 20.6), the Fixture_Merge_Check (Req 20.20), and the haunted revived render test (Req 20.13).
- Change_Predicates: Requirement 4.5 has the Exorcist write them, but the glossary places them in `test/`, which only the Witness may write (Req 1.3). This plan has the Exorcist state the exact predicate rule in `RESURRECTION.md` and the Witness implement it in `test/change-predicates.ts`.
- `revived/<folder>/README.md` (Req 6.5) has no Crew owner under Req 1.3, so the Orchestrator writes it in a non-Revival task.
- The differential helper lives once in `scripts/templates/differential-report.ts` and is copied by the Witness into each package's `test/report.ts`, because revived packages cannot import from the repository.
- Each task references requirements for traceability; checkpoints validate incrementally.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3", "1.4", "2.1", "2.2"] },
    { "id": 1, "tasks": ["2.3", "3.1", "4.1", "5.1", "8.1"] },
    { "id": 2, "tasks": ["3.2", "4.2", "4.7", "5.2", "5.3", "8.2"] },
    { "id": 3, "tasks": ["3.3", "3.4", "4.3", "4.8", "5.4", "5.8", "6.1", "7.1"] },
    { "id": 4, "tasks": ["3.5", "4.4", "4.9", "5.5", "5.9", "6.2", "6.6", "7.2"] },
    { "id": 5, "tasks": ["1.5", "4.5", "4.10", "5.6", "5.10", "6.3", "6.7", "7.3", "7.4", "7.5"] },
    { "id": 6, "tasks": ["4.6", "4.11", "5.7", "5.11", "6.4", "6.8", "7.6", "9.1"] },
    { "id": 7, "tasks": ["4.12", "4.13", "5.12", "6.5", "6.9", "7.7", "9.2"] },
    { "id": 8, "tasks": ["5.13", "5.16", "6.10", "6.11"] },
    { "id": 9, "tasks": ["5.14"] },
    { "id": 10, "tasks": ["5.15"] },
    { "id": 11, "tasks": ["10"] },
    { "id": 12, "tasks": ["11.1"] },
    { "id": 13, "tasks": ["11.2"] },
    { "id": 14, "tasks": ["11.3"] },
    { "id": 15, "tasks": ["11.4"] },
    { "id": 16, "tasks": ["11.5"] },
    { "id": 17, "tasks": ["11.6"] },
    { "id": 18, "tasks": ["11.7", "11.8"] },
    { "id": 19, "tasks": ["11.9"] },
    { "id": 20, "tasks": ["12"] },
    { "id": 21, "tasks": ["13.1"] },
    { "id": 22, "tasks": ["13.2"] },
    { "id": 23, "tasks": ["13.3"] },
    { "id": 24, "tasks": ["13.4"] },
    { "id": 25, "tasks": ["13.5"] },
    { "id": 26, "tasks": ["13.6"] },
    { "id": 27, "tasks": ["13.7", "13.10"] },
    { "id": 28, "tasks": ["13.8"] },
    { "id": 29, "tasks": ["13.9"] },
    { "id": 30, "tasks": ["13.11"] },
    { "id": 31, "tasks": ["14"] },
    { "id": 32, "tasks": ["15.1", "16.1", "16.2", "16.5"] },
    { "id": 33, "tasks": ["15.2", "15.3", "16.3", "16.6"] },
    { "id": 34, "tasks": ["15.4", "16.4", "16.7", "16.8"] },
    { "id": 35, "tasks": ["16.9", "16.10", "16.11"] },
    { "id": 36, "tasks": ["17"] },
    { "id": 37, "tasks": ["18.1", "18.6"] },
    { "id": 38, "tasks": ["18.2", "18.3"] },
    { "id": 39, "tasks": ["18.4"] },
    { "id": 40, "tasks": ["18.5", "18.7"] },
    { "id": 41, "tasks": ["18.8", "18.9", "18.10", "18.11"] },
    { "id": 42, "tasks": ["19.1"] },
    { "id": 43, "tasks": ["20"] }
  ]
}
```
