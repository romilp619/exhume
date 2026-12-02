# Design Document

## Overview

Resurrection is the paid-tier core of Exhume, built as a **development-time workflow** plus a **read-only display** in the deployed app. It has two halves that meet at one artifact, the `certificate.json`:

1. **Development time, inside Kiro.** A crew of four custom agents (Archaeologist, Surgeon, Exorcist, Witness) revives a dead npm package into a workspace package under `revived/<folder>/` with the same Public_API. Each agent runs as a Kiro subagent started by the Orchestrator (the default agent executing `tasks.md`), owns a fixed set of output paths, and appends one `CREW-LOG.md` entry per run. A `certify` script then runs the package's differential property tests, which execute the original package (installed under an npm alias) and the revived package on the same fast-check inputs, and writes `revived/<folder>/certificate.json` from the test run plus the crew log.
2. **Build and run time, in the app.** A `build-registry` script turns the passing `certificate.json` files into a static `Revived_Registry` bundled into the source tree. The Graveyard_Page reads only that registry. A dependency whose Resolved_Version matches a passing certificate is shown as a Revived Grave with a "Resurrection available" badge, and its Death_Certificate_View gains a Resurrection_Section with the evidence and a copy-paste install snippet.

The design keeps the two halves strictly separated by trust and by data flow:

- Nothing about resurrection runs in the deployed app except reading bundled JSON. No paid AI, no external calls, no server storage (Requirement 19).
- Every number a user sees (`properties`, `totalInputs`, `passed`, CVEs, behavior changes) originates in a test run and flows through a **pure** `Certificate_Builder`, so a certificate cannot overstate its evidence (Requirement 9).
- The npm scope of every published revived package lives in **one constant**, `REVIVED_PACKAGE_SCOPE` in `lib/revived/config.ts`, so the registry, the install snippet, and every `revived/*/package.json` agree (Requirement 24).

This feature revives two packages:

- `ip@2.0.1` — fixes CVE-2024-29415 (`isPublic`/`isPrivate`/`isLoopback` misclassify non-canonical address forms); all other behavior identical.
- `querystring@0.2.1` — identical behavior to the original, changed only if a demonstrated prototype-pollution issue is found and then documented.

The haunted-example demo gains `ip@2.0.1` and shows both `ip` and `querystring` as Revived Graves (Requirement 20).

### Layering (follows `structure.md`)

```
lib/revived/            Pure resurrection logic (NO I/O, NO React). New home for this feature's core.
  config.ts             Scope_Constant REVIVED_PACKAGE_SCOPE
  published-name.ts     Published_Name_Builder (toPublishedName)
  crew-log.ts           Crew_Log_Formatter, Crew_Log_Parser, Crew_Log_Check
  certificate.ts        Equivalence_Certificate type, Certificate_Parser, Certificate_Printer, Certificate_Builder
  run-report.ts         Run_Report type + pure parse of the test run's JSONL report
  registry.ts           Registry_Builder (pure), Revival_Matcher, Grave_State_Resolver, Revived_Registry parse/print
  install-snippet.ts    Install_Snippet_Builder
  summary.ts            buildGraveSummary (revived-aware Summary_Bar totals)
  types.ts              Shared resurrection domain types (GraveState, RevivalEntry, ...)
  registry.generated.json   Static Revived_Registry (generated, committed)

scripts/
  certify.ts            Certifier (I/O: runs tests, reads git, writes certificate.json)
  build-registry.ts     Registry_Builder script (reads revived/*/certificate.json, writes registry.generated.json)
  record-haunted-fixture.ts   gains Merge_Mode (existing file, amended)

revived/<folder>/       Self-contained workspace packages (ip, querystring). No import from lib/, app/, components/.
  package.json src/ test/ RESURRECTION.md README.md behavior-changes.json CREW-LOG.md certificate.json
  src/tsconfig.json     Per-package compiler config (strict), used by tsup dts, tsc fallback, and type-check
  src/build/dual-dts.mjs   Fallback path only: mirrors tsc's .d.ts output to .d.cts
  dist/                 Build output (gitignored): index.js, index.cjs, index.d.ts, index.d.cts

components/graveyard/
  RevivedGrave.tsx      New Revived Grave visual
  ResurrectionBadge.tsx "Resurrection available" badge
  ResurrectionSection.tsx  Section inside DeathCertificateDrawer
  (Grave.tsx, Graveyard.tsx, SummaryBar.tsx, DeathCertificateDrawer.tsx amended)

.kiro/agents/           archaeologist.md, surgeon.md, exorcist.md, witness.md (committed)
```

`lib/revived/*` obeys the same boundary as the rest of `lib/`: pure modules import only from `lib/types.ts`, `lib/revived/*`, and standard libraries; only the two `scripts/` entry points and the recorder touch the filesystem, git, child processes, or the clock. `revived/*` packages import nothing from `lib/` (Req 3.6, 6.8, 24.9).

### Research summary

**Kiro custom agents and subagents** (sources: [Kiro configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference/), [Invoking as sub-agents](https://kiro.dev/docs/custom-agents/subagents/), [Permissions](https://kiro.dev/docs/permissions/); content rephrased for compliance with licensing restrictions):

- An Agent_Definition is a JSON file or a Markdown file with YAML front matter in `.kiro/agents/`. In Markdown, the front matter holds config fields and the document body is the system prompt. Fields used here: `name`, `description`, `tools`, and `permissions`. We use the **Markdown** form so the long system prompts read as prose.
- **Per-path write restriction is supported** through the `permissions` field: capability-based rules (`capability: fs_write`, `match: [...]`, `effect: allow`) using glob patterns, scoped to that agent. This directly expresses Requirement 1, criterion 3 (each agent's writes limited to the paths it owns). `**` matches across path separators for filesystem patterns.
- Any committed custom agent can run as a subagent with its own isolated context, tools, and permissions. The orchestrator selects an agent by its `description` or by an explicit request ("Use the surgeon agent to ..."). This is how the Orchestrator runs each Revival_Task through its Assigned_Agent (Requirement 21).
- **Important constraint for enforcement:** a subagent's own `allow` rules do not widen the parent session's policy; Kiro checks each subagent tool call against both the parent and the subagent policy, and the stricter result wins. A subagent's `deny` rules do bind it. So to actually *restrict* an agent to its paths we rely on (a) `fs_write` `deny` rules for the paths it must never write, plus (b) an `allow` list for the paths it owns, and (c) the committed workspace steering. Because `allow` rules alone cannot guarantee exclusivity when the parent session is permissive, the design treats the per-path rules as the **primary** control and adds the `test-guard`/`security-reviewer` hooks and the Certifier's `Crew_Log_Check` and record checks as the **enforcing backstop**: a package cannot be certified unless each agent's first log entry appears in Crew_Order and the manifest/record agree. This matches the requirements' own fallback posture (Req 1.3 phrasing "limit ... to the paths that agent owns").
- Kiro always asks before writing to `.kiro/agents`, `.kiro/hooks`, `.kiro/specs` (the directory itself), and similar, regardless of allow rules. The Archaeologist writes under `.kiro/specs/revive-*/`; those writes prompt, which is acceptable for a development-time workflow.

**`ip@2.0.1` source** (fetched from unpkg; CJS single module `lib/ip.js`, `main: "lib/ip"`, exports assigned onto `exports`): the exports are `toBuffer`, `toString`, `isV4Format`, `isV6Format`, `fromPrefixLen`, `mask`, `cidr`, `subnet`, `cidrSubnet`, `not`, `or`, `isEqual`, `isPrivate`, `isPublic`, `isLoopback`, `loopback`, `address`, `toLong`, `fromLong`, `normalizeToLong`. The CVE-2024-29415 defect lives in `isLoopback`/`isPrivate`: `isLoopback` converts an integer-form address with `fromLong(Number(addr))` and then string-matches canonical patterns, and the private/loopback regexes do not recognize shorthand (`127.1`), hex (`0x7f.1`), octal (`012.1.2.3`), integer (`01200034567` as a long), zero-padded IPv6 (`000:0:0000::01`), or IPv4-mapped IPv6 (`::ffff:127.0.0.1` with non-canonical casing). The package already contains `normalizeToLong`, which correctly parses decimal/hex/octal/integer IPv4 forms; the revived fix routes the three predicates through a normalization step that canonicalizes the address before the existing range checks.
- `address` reads `os.networkInterfaces()` (host-dependent, not deterministic) and so is excluded from differential equivalence generation; it is covered by an example test that both versions return the same value on the same mocked interfaces.

**`querystring@0.2.1` source** (fetched from unpkg; CJS, `main: "index.js"`, four exports): `decode` === `parse` (the `decode.js` module), and `encode` === `stringify`. The version exposes **only** `decode`, `parse`, `encode`, `stringify` — no `escape`/`unescape` — so the revived package adds none. `decode` guards assignment with `Object.prototype.hasOwnProperty.call` and assigns `obj[k] = v` onto a plain object literal. The prototype-pollution probe (Req 11.3) empirically determines whether `__proto__`/`constructor`/`prototype` keys mutate `Object.prototype` or replace the returned object's prototype; the design handles both outcomes.

**TypeScript versions and the dual-format build** (sources: [moduleResolution docs](https://www.typescriptlang.org/tsconfig/moduleResolution.html), [TypeScript 6.0 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-6-0.html), [tsup `src/rollup.ts`](https://github.com/egoist/tsup/blob/main/src/rollup.ts); content rephrased for compliance):

- **Root, checked in the workspace:** the root `package.json` declares `"typescript": "^7.0.2"` and `node_modules/typescript` is **7.0.2** (Next is 16.4.6). The root `tsconfig.json` is `noEmit` with `moduleResolution: bundler`, so Next only type-checks. A production build has completed with this setup (`.next/BUILD_ID` is present; not re-run for this change). The root stays on `^7` and is not changed.
- **TypeScript 7 has no JS compiler API here:** in the installed 7.0.2, `require("typescript").createProgram` and `.transpileModule` are `undefined`. tsup's `.d.ts` step is a Rollup build with `rollup-plugin-dts`, and both tsup's dts worker and `rollup-plugin-dts` call that JS API through `import ts from "typescript"` / `require("typescript")`. tsup's own check (`resolveFrom(process.cwd(), "typescript")`) only tests that *some* TypeScript is reachable from the package folder; the module actually loaded is resolved from tsup's and `rollup-plugin-dts`'s install location.
- **Decision:** each revived package pins `"typescript": "~6"` as its own devDependency, builds JS with tsup (esbuild, no TypeScript involved), and produces declarations with TypeScript 6. **Primary path:** tsup `dts: true`. **Fallback:** tsup with `dts: false` plus `tsc` (the package's pinned `~6`) emitting declarations into the same `dist/` layout. There is no third path. Details are in [Revived package build tooling](#revived-package-build-tooling).
- The `exports` map in each `package.json` provides nested `import`/`require` conditions, each with its own `types` (`.d.ts` for ESM, `.d.cts` for CJS), matching what tsup emits for a `"type": "module"` package.

## Architecture

### Two pipelines, one certificate

```mermaid
flowchart TD
    subgraph Dev["Development time (inside Kiro, never deployed)"]
        Tasks["tasks.md Revival_Tasks"]
        Orch["Orchestrator (default agent)"]
        subgraph Crew["Crew subagents"]
            Arch["Archaeologist\n.kiro/specs/revive-*/"]
            Surg["Surgeon\nrevived/*/src + package.json"]
            Exor["Exorcist\nrevived/*/src + behavior-changes.json + RESURRECTION.md"]
            Witn["Witness\nrevived/*/test"]
        end
        CrewLog["revived/*/CREW-LOG.md (append-only)"]
        Certify["npm run certify -- <name>\nscripts/certify.ts"]
        Cert["revived/*/certificate.json"]

        Tasks --> Orch
        Orch -->|subagent per task, Crew_Order| Arch --> Surg --> Exor --> Witn
        Arch -. append .-> CrewLog
        Surg -. append .-> CrewLog
        Exor -. append .-> CrewLog
        Witn -. append .-> CrewLog
        Orch -->|Workspace_Check: real npm install| Orch
        Certify -->|run differential tests| Witn
        Certify -->|read CREW-LOG, behavior-changes, RESURRECTION, git, clock| Cert
    end

    subgraph BuildRun["Build + run time (deployed app)"]
        Builder["npm run build-registry\nscripts/build-registry.ts"]
        Registry["lib/revived/registry.generated.json\n(static Revived_Registry)"]
        Scan["Scan pipeline (graveyard-scan, unchanged)"]
        Resolver["Grave_State_Resolver + Revival_Matcher"]
        Page["Graveyard_Page: Revived_Grave, badge,\nResurrection_Section, Summary_Bar"]

        Cert --> Builder --> Registry
        Registry --> Resolver
        Scan -->|ScanResult verdicts| Resolver --> Page
    end
```

### Certificate data flow (why a certificate cannot lie)

```mermaid
sequenceDiagram
    participant C as Certifier (scripts/certify.ts, I/O)
    participant V as vitest (revived/<folder>)
    participant RR as Run_Report (JSONL, test output)
    participant M as behavior-changes.json
    participant R as RESURRECTION.md
    participant G as git + clock
    participant B as Certificate_Builder (pure)
    participant P as Certificate_Printer (pure)

    C->>V: build package, run differential + behavior-change tests (non-watch)
    V->>RR: each property appends {name, runs, passed}
    C->>RR: read + parse into Run_Report
    C->>M: read cvesFixed + behaviorChanges
    C->>R: verify every CVE / change appears in the record
    C->>C: read CREW-LOG.md, parseCrewLog, checkCrewLog
    C->>G: read gitCommit, workingTreeClean, testedAt
    C->>B: build(RunReport, crewEntries, crewCheck, recordCheck, metadata)
    B-->>C: Equivalence_Certificate (passed + failureReasons)
    C->>P: print(certificate)
    P-->>C: certificate.json text
    C->>C: write revived/<folder>/certificate.json, exit 0/non-zero
```

The Certifier does I/O and sequencing only. Every field that is *evidence* (`properties`, `totalInputs`, `passed`, `failureReasons`, `cvesFixed`, `behaviorChanges`, `crew`) is computed by the pure `Certificate_Builder` from the Run_Report, the parsed Crew_Log, the Crew_Log_Check, and the Resurrection_Record check. The Certifier has no code path that writes `properties`, `totalInputs`, or `passed` from any other source (Req 8.12).

### Orchestration and the Workspace_Check

The Orchestrator executes `tasks.md` top to bottom. Revival_Tasks are grouped per package in Crew_Order (Archaeologist → Surgeon → Exorcist → Witness), each naming exactly one Assigned_Agent (Req 21.1, 21.2). For each Revival_Task:

1. The Orchestrator invokes the Assigned_Agent as a subagent, passing the task description and the agent's declared input files. It does not write the task's output files itself (Req 21.3). If the subagent cannot start, the Orchestrator stops the task and reports the cause; it never substitutes the default agent or another Crew agent (Req 21.4).
2. A task is marked complete only after the package's `CREW-LOG.md` contains a new entry from the Assigned_Agent that was not present before the task started (Req 21.5).

Because npm workspaces only match folders that contain a `package.json`, the very first Archaeologist task leaves `revived/<folder>/` holding only `CREW-LOG.md`. After that task returns, and while no `revived/*/package.json` exists, the Orchestrator runs the **Workspace_Check** — a real `npm install` at the workspace root with no error- or warning-suppressing flag (Req 25.1, 25.2) — and records the Workspace_Check_Outcome (exit status plus every npm error/warning line mentioning `revived/<folder>` or the `revived/*` pattern) under that task in `tasks.md` (Req 25.3, 25.4). The recorded outcome is passed to the Surgeon task's description (Req 25.5). The Surgeon then either writes a Placeholder_Manifest first and replaces it with the real `package.json` before logging (Req 25.6–25.8), or writes the real `package.json` directly when the outcome is clean (Req 25.9).

**Build verification in the first Surgeon task.** The first Surgeon Revival_Task in `tasks.md` (whichever package comes first) runs `npm install` at the root, then a real build and type-check with `npm run build -w revived/<folder>` and `npm run typecheck -w revived/<folder>`, then the checks of [Build verification](#build-verification) (TypeScript resolution, `dist/` contents against the exports map, loading both entry points). It tries the primary path first and switches to the fallback only when a primary-path check fails. The Surgeon records the path it used in its Crew_Log_Entry (marker in `summary`, files in `outputs`, see below). The Orchestrator reads that entry and passes the build path in the description of every later package's Surgeon task, and those packages start with that path. They still run the same build and checks before logging. The Surgeon's tools therefore include shell execution for `npm install`, `npm run build`, `npm run typecheck`, `npx tsc -v`, and `node -p`. The Exorcist runs twice for `querystring`: an advisory-only first run (records advisory ids, changes nothing) before the Witness writes the prototype-pollution probe, then a second run that applies any fix the probe demands (Req 21.7).

### Grave_State at display time

The scan pipeline is unchanged and still produces `Verdict ∈ {dead, at-risk, healthy}`. The Revived state is derived only at display time:

```mermaid
flowchart LR
    DC["DeathCertificate\n(name, resolvedVersion, verdict)"] --> RM
    REG["Revived_Registry (static)"] --> RM["Revival_Matcher"]
    RM -->|entry or no-match| GSR["Grave_State_Resolver"]
    DC -->|verdict| GSR
    GSR --> GS["GraveState ∈ {dead, at-risk, healthy, revived}"]
```

`Grave_State_Resolver(verdict, matchResult)` returns `revived` iff `verdict !== "healthy"` and the matcher found an entry; otherwise it returns the verdict unchanged (Req 13.4–13.8). The matcher compares package name and `resolvedVersion` to the entry's name and original version as exact, case-sensitive strings (Req 13.1–13.3). An empty registry leaves every grave at its verdict (Req 13.11).

## Components and Interfaces

All `lib/revived/*` exports are named exports; pure modules never import from `app/`, `components/`, React, or Next.

### Scope constant and Published_Name (Req 24)

```ts
// lib/revived/config.ts
/** The npm scope of every Published_Name, including the leading "@". Single source of truth. */
export const REVIVED_PACKAGE_SCOPE = "@exhume";
```

```ts
// lib/revived/published-name.ts
/** A Valid_Scope: "@" then 1..100 chars of [a-z0-9-_.], first not "." or "_". */
export function isValidScope(scope: string): boolean;

/**
 * Published_Name_Builder. Unscoped original name -> "<scope>/<name>".
 * Scoped original name "@<scope>/<name>" -> "<scope>/<scope>__<name>".
 * `scope` defaults to REVIVED_PACKAGE_SCOPE (Req 24.4). Pure, never throws for
 * names accepted by the Package_Name_Validator.
 */
export function toPublishedName(originalName: string, scope?: string): string;
```

No source file in `lib/`, `app/`, `components/`, or `scripts/` other than `config.ts` and test files contains the literal `@exhume` (Req 24.5); every Published_Name is obtained from `toPublishedName`.

### Crew log (Req 22, 23)

```ts
// lib/revived/types.ts
export type CrewAgent = "Archaeologist" | "Surgeon" | "Exorcist" | "Witness";
export const CREW_ORDER: readonly CrewAgent[] = ["Archaeologist", "Surgeon", "Exorcist", "Witness"];

export type CrewLogEntry = {
  agent: CrewAgent;
  date: string;      // calendar date YYYY-MM-DD (UTC)
  inputs: string[];  // >= 1 non-empty single-line paths
  outputs: string[]; // >= 1 non-empty single-line paths
  summary: string;   // non-empty single-line, <= 200 chars
};

export type CrewLogProblem =
  | { kind: "missing-agent"; agent: CrewAgent }
  | { kind: "out-of-order"; earlier: CrewAgent; later: CrewAgent };

export type CrewLogCheck =
  | { ok: true }
  | { ok: false; problems: CrewLogProblem[] };
```

```ts
// lib/revived/crew-log.ts
export function formatCrewLogEntry(entry: CrewLogEntry): string;       // one block, "\n" endings, leading blank line
export function formatCrewLog(entries: CrewLogEntry[]): string;        // "# Crew Log" header + each block
export function appendCrewLogEntry(existing: string, entry: CrewLogEntry): string;
export function parseCrewLog(text: string): CrewLogEntry[];            // total: never throws, only Valid entries
export function checkCrewLog(entries: CrewLogEntry[]): CrewLogCheck;   // first-entry positions strictly increasing in Crew_Order
```

The block layout is exactly Req 22, criterion 4:

```
## Crew entry
Agent: <agent>
Date: <YYYY-MM-DD>
Inputs:
- <input path>
Outputs:
- <output path>
Summary: <summary>
```

`parseCrewLog` strips one trailing `\r` per line, splits into blocks starting at `## Crew entry`, and keeps only blocks whose lines are exactly the heading, `Agent:`, `Date:`, `Inputs:` + one-or-more `- ` lines, `Outputs:` + one-or-more `- ` lines, `Summary:`, then blank lines, and whose values form a Valid_Crew_Log_Entry (Req 22.5). `checkCrewLog` uses each agent's **first-entry position** (zero-based index of its first entry), ignores all later entries (Req 23.3), returns one `missing-agent` per absent agent in Crew_Order, and one `out-of-order` per adjacent pair (among present agents) whose first positions invert (Req 23.4, 23.5). Both modules are pure (Req 22.11, 23.15).

### Equivalence certificate (Req 7, 9)

```ts
// lib/revived/types.ts
export type FailureCode =
  | "run-incomplete" | "no-properties" | "property-failed" | "no-inputs"
  | "record-mismatch" | "crew-log-missing" | "crew-log-missing-agent" | "crew-log-out-of-order";
export type FailureReason = { code: FailureCode; detail: string };

export type CveFixed = { id: string; summary: string };
export type BehaviorChange = {
  cve: string; function: string; exampleInputs: unknown[];
  originalOutput: unknown; revivedOutput: unknown;
};
export type CrewContribution = { agent: CrewAgent; firstEntryDate: string };

export type EquivalenceCertificate = {
  schemaVersion: 1;
  package: string;            // original npm name
  originalVersion: string;
  revivedVersion: string;
  properties: number;         // >= 0 integer
  totalInputs: number;        // >= 0 integer
  passed: boolean;
  cvesFixed: CveFixed[];
  behaviorChanges: BehaviorChange[];
  testedAt: string;           // ISO 8601 UTC
  gitCommit: string;          // 40-hex
  workingTreeClean: boolean;
  crew: CrewContribution[];   // Crew_Order, at most one per agent
  failureReasons: FailureReason[];
};
```

```ts
// lib/revived/certificate.ts
export type CertificateParseError = { field: string; message: string };
export function parseCertificate(text: string):
  | { ok: true; certificate: EquivalenceCertificate }
  | { ok: false; error: CertificateParseError };          // total: never throws (Req 7.5)
export function printCertificate(c: EquivalenceCertificate): string;  // fixed field order, 2-space indent, trailing newline

export type RunReport = { properties: { name: string; runs: number; passed: boolean }[]; completed: boolean };
export type RecordCheckFinding = { item: string };        // a CVE id / change missing from RESURRECTION.md
export type BuildInputs = {
  runReport: RunReport;
  crewEntries: CrewLogEntry[];
  crewCheck: CrewLogCheck;        // "crew-log-missing" is signalled by a dedicated flag below
  crewLogReadable: boolean;
  recordFindings: RecordCheckFinding[];
  cvesFixed: CveFixed[];
  behaviorChanges: BehaviorChange[];
  meta: { package: string; originalVersion: string; revivedVersion: string;
          testedAt: string; gitCommit: string; workingTreeClean: boolean };
};
export function buildCertificate(input: BuildInputs):
  | { ok: true; certificate: EquivalenceCertificate }
  | { ok: false; error: { property: string; message: string } };  // typed error on bad run count (Req 9.5)
```

`parseCertificate` validates: `schemaVersion === 1` (else error naming `schemaVersion`, Req 7.9); `passed`/`failureReasons` consistency (Req 7.10); `crew` well-formed, in Crew_Order, no repeats, valid dates (Req 7.11); integer ranges. It names the **first** offending field (Req 7.4). `printCertificate` is deterministic with a fixed field order; parse∘print is identity and print∘parse∘print is stable (Req 7.6–7.8).

`buildCertificate` sets `properties` = count, `totalInputs` = sum of runs, and `passed` true **iff** the report completed with ≥ 1 property, every property passed, `totalInputs ≥ 1`, no record findings, the crew log is readable, and the Crew_Log_Check is ok. It emits exactly one `FailureReason` per failing cause and sets `failureReasons` empty when `passed` (Req 9.3, 9.9, 9.10). It performs no I/O and reads no clock/env (Req 9.8), is deterministic (Req 9.4), never throws (Req 9.7, returns a typed error for a negative/non-integer run count, Req 9.5), and is monotonic: adding a failing property or a crew problem never flips `passed` to true (Req 9.6, 9.11). `crew` is built from the entries, one contribution per agent with at least one entry, in Crew_Order, `firstEntryDate` from that agent's first entry (Req 9.12).

### Run report helper (test side)

Because `revived/*` cannot import `lib/`, each package's `test/` contains a tiny helper the Witness writes:

```ts
// revived/<folder>/test/report.ts  (authored by the Witness; no lib import)
import fc from "fast-check";
import { it } from "vitest";
/**
 * Declares one differential property, runs >= 1000 fast-check iterations, counts
 * predicate invocations, and appends {name, runs, passed} as one JSON line to
 * process.env.RESURRECTION_RUN_REPORT (set by the Certifier). Rethrows on failure
 * so vitest marks the test failed.
 */
export function differentialProperty<T>(
  name: string, arbitrary: fc.Arbitrary<T>, predicate: (t: T) => void,
  numRuns?: number,
): void;
```

The Certifier sets `RESURRECTION_RUN_REPORT` to a fresh temp path, truncates it, runs vitest, then `parseRunReport(jsonlText)` (pure, in `lib/revived/run-report.ts`) aggregates the lines into a `RunReport`. A missing/empty file or a non-zero vitest exit maps to `completed: false` (→ `run-incomplete`) or zero properties (→ `no-properties`). Keeping the counter in a JSONL file avoids cross-worker aggregation problems in Vitest.

### Registry, matcher, grave state (Req 12, 13)

```ts
// lib/revived/types.ts
export type RevivalEntry = {
  package: string; originalVersion: string; revivedVersion: string; publishedName: string;
  properties: number; totalInputs: number;
  cvesFixed: CveFixed[]; behaviorChanges: BehaviorChange[];
  crew: CrewContribution[]; testedAt: string; gitCommit: string;
};
export type RevivedRegistry = { entries: RevivalEntry[] };  // ordered by package name, code-point order
export type GraveState = "dead" | "at-risk" | "healthy" | "revived";
```

```ts
// lib/revived/registry.ts
export function buildRegistry(certs: EquivalenceCertificate[], scope?: string): RevivedRegistry; // pure, total (Req 12.11)
export function printRegistry(r: RevivedRegistry): string;
export function parseRegistry(text: string): RevivedRegistry;  // round-trips with print (Req 12.10)

export function matchRevival(registry: RevivedRegistry, name: string, resolvedVersion: string | null): RevivalEntry | null;
export function resolveGraveState(verdict: Verdict, match: RevivalEntry | null): GraveState;
```

`buildRegistry` includes an entry only for a certificate with `passed` true, drops any package whose name appears on two certificates (Req 12.3, 12.5), derives `publishedName` via `toPublishedName`, copies the `crew` field, orders by package name in code-point order (so input order and permutations do not matter, Req 12.7–12.9), and performs no I/O (Req 12.11). The build-registry **script** parses each `revived/*/certificate.json` with `parseCertificate`, prints the exclusions and duplicates, and writes `registry.generated.json`; a committed test fails when the committed registry differs from rebuilding it from the committed certificates (Req 12.12).

### Install snippet (Req 17)

```ts
// lib/revived/install-snippet.ts
export type InstallSnippet = { dependencyLine: string; command: string };
/** Pure, never throws (Req 17.4). dependencyLine: "<name>": "npm:<Published>@<Revived>";
 *  command: npm install <name>@npm:<Published>@<Revived>. Published from toPublishedName. */
export function buildInstallSnippet(entry: RevivalEntry, scope?: string): InstallSnippet;
```

The dependency line is written with JSON string escaping so that, wrapped in `{ }`, it parses to an object with exactly one key equal to the original name whose value contains the Published_Name and Revived_Version (Req 17.2, 17.3).

### Revived-aware summary (Req 18)

```ts
// lib/revived/summary.ts
export type GraveSummaryTotals = SummaryTotals & { revived: number };
export function buildGraveSummary(
  certificates: DeathCertificate[], unscanned: UnscannedDependency[], registry: RevivedRegistry,
): GraveSummaryTotals;
```

Each certificate is counted in exactly one of dead/at-risk/healthy/revived by its Grave_State; unscanned stay unscanned; the five buckets sum to the total (Req 18.2, 18.3). The vulnerability total is unchanged from `buildSummary` (Req 18.4). An empty registry reproduces the existing counts with `revived: 0` (Req 18.5).

### UI components (Req 14, 15, 16)

- `components/graveyard/RevivedGrave.tsx` — a tombstone "coming back to life", distinct in shape and color from Tombstone/CrackedGrave/UndisturbedGround, `aria-hidden` SVG. Renders the plain-text label "Revived", the original verdict label (e.g. "Original verdict: Dead") and the first verdict reason as text, and no animation when `prefers-reduced-motion` is set (Req 14.2, 14.3, 14.5, 14.7). Its button's accessible name is `"<package name> Revived"` (Req 14.4); activation opens the drawer and returns focus on close (handled by the existing Graveyard focus machinery, Req 14.6).
- `components/graveyard/ResurrectionBadge.tsx` — renders the text "Resurrection available"; shown on a Grave and in the drawer heading only when Grave_State is `revived` (Req 15).
- `Grave.tsx` is amended to take a `graveState` and render `RevivedGrave` + badge for `revived`, otherwise unchanged. `Graveyard.tsx` computes each certificate's Grave_State (via `matchRevival`/`resolveGraveState` against the bundled registry passed down from `app/page.tsx`) and renders `SummaryBar` from `buildGraveSummary`.
- `components/graveyard/ResurrectionSection.tsx` — rendered inside `DeathCertificateDrawer` when Grave_State is `revived`. Shows original version, Revived_Version, Published_Name, property count, `totalInputs` with thousands separators, test date, git commit; each fixed CVE as a link to `https://osv.dev/vulnerability/<id>` (id URL-encoded, `target="_blank"`, `rel="noopener noreferrer"`) with its summary, or "No CVEs fixed"; each Behavior_Change as escaped plain text, or the "No behavior changes" sentence; "Revived by:" + each Crew_Contribution as `<agent> (<firstEntryDate>)` in Crew_Order; the `revived/<folder>/RESURRECTION.md` path; and the Install_Snippet in a preformatted selectable block with a "Copy snippet" button, a "Copied" live region on success and the manual-copy message on failure (Req 16, 17.5–17.8). All values go through React escaping; no `dangerouslySetInnerHTML` (Req 16.10). When not `revived`, the drawer renders exactly as today (Req 16.9) and keeps its focus trap, Esc-to-close, and focus restoration (Req 16.11).

`app/page.tsx` imports the static `registry.generated.json` (bundled, no network) and passes the `RevivedRegistry` to `Graveyard`. The registry is read as static data only (Req 12.13, 19.1, 19.2).

### Certifier script (Req 8)

`scripts/certify.ts` exposes `npm run certify -- <name>`:

1. Validate `<name>` with the Package_Name_Validator and resolve `revived/<folder>/` by the folder rule (`scope__name` for scoped names); a missing/invalid name or absent folder prints the problem, writes no file, exits non-zero (Req 8.9, 8.11).
2. Build the package (`npm run build -w revived/<folder>`, which runs whichever build path the package's `package.json` declares) and run its tests as **child processes started with a fixed command and an argument list** (no shell, `<name>` never interpolated into a shell string), with `RESURRECTION_RUN_REPORT` pointing at a fresh temp file (Req 8.2, 8.11). A failed build maps to `run-incomplete`.
3. Read `originalVersion` from the installed Original_Alias `package.json`, `revivedVersion` from the package `package.json`, `gitCommit`/`workingTreeClean` from git (fixed-argument `git` calls), `testedAt` from the clock (Req 8.3). If git is unavailable or there is no commit, print the cause, write no file, exit non-zero (Req 8.10).
4. Read `cvesFixed`/`behaviorChanges` from `behavior-changes.json`; verify each appears in `RESURRECTION.md`; collect missing items as record findings (Req 8.4, 8.5).
5. Read `CREW-LOG.md`; if unreadable, build a certificate with `passed` false, empty `crew`, a `crew-log-missing` reason, print, exit non-zero (Req 23.7). Otherwise `parseCrewLog` + `checkCrewLog` (Req 8.13, 23.1, 23.8).
6. Call `buildCertificate`, `printCertificate`, write `certificate.json`. Exit 0 only when `passed` is true (Req 8.6); otherwise print the failing property names / reasons and exit non-zero (Req 8.7, 8.8). The `crew` field is written whether `passed` is true or false (Req 23.9). The Certifier reads no env var whose value it writes into the certificate (Req 19.4).

### Revived package layout (Req 3, 6, 10, 11)

Each `revived/<folder>/package.json`:

```jsonc
{
  "name": "@exhume/ip",              // Published_Name from toPublishedName (Surgeon, Req 1.12)
  "version": "1.0.0",                 // Revived_Version (semver)
  "type": "module",
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "import":  { "types": "./dist/index.d.ts",  "default": "./dist/index.js" },
      "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
    }
  },
  "files": ["dist"],
  "scripts": {
    "build": "tsup",                                   // primary path; fallback script below
    "typecheck": "tsc -p src/tsconfig.json --noEmit",
    "test": "vitest --run"
  },
  "tsup": {
    "entry": ["src/index.ts"],
    "format": ["cjs", "esm"],
    "outDir": "dist",
    "tsconfig": "src/tsconfig.json",
    "dts": true,                                       // false on the fallback path
    "clean": true
  },
  "devDependencies": {
    "original-ip": "npm:ip@2.0.1",    // Original_Alias, exact pin (Req 6.3)
    "typescript": "~6",               // pinned compiler for dts, fallback tsc, and type-check
    "@types/node": "...",             // ip uses os/Buffer; querystring may omit it and "types"
    "fast-check": "...", "vitest": "...", "tsup": "..."
  },
  "private": false
}
```

The tsup options live in the `"tsup"` field of `package.json` and the compiler options in `src/tsconfig.json`, so every build file stays inside the paths the Surgeon owns (`revived/*/src/` and `revived/*/package.json`, Req 1.3). No `tsup.config.ts` or package-root `tsconfig.json` is written.

The root `package.json` declares `"workspaces": ["revived/*", "mcp/*"]` (Req 6.1).

### Revived package build tooling

**Per-package compiler config.** `revived/<folder>/src/tsconfig.json` (paths are relative to the file):

```jsonc
{
  "compilerOptions": {
    "strict": true,
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rootDir": ".",
    "declaration": true,
    "emitDeclarationOnly": true,
    "declarationDir": "../dist",
    "isolatedModules": true,
    "skipLibCheck": false,
    "types": ["node"]
  },
  "include": ["./**/*.ts"],
  "exclude": ["./build/**"]
}
```

`emitDeclarationOnly` makes a plain `tsc -p src/tsconfig.json` emit only `.d.ts` files (the fallback), `--noEmit` on the command line turns the same config into the type-check, and tsup reads it through the `"tsconfig"` option (tsup's dts step forces `declaration`/`emitDeclarationOnly` itself). `module: NodeNext` with `"type": "module"` requires `.js` extensions on relative imports in `src/`, which keeps the ESM output resolvable by Node.

**How `typescript ~6` resolves under npm workspaces.** The root occupies `node_modules/typescript` with 7.0.2, and `~6` does not satisfy `^7`, so npm cannot hoist the pinned version. It installs a separate copy into each workspace: `revived/ip/node_modules/typescript` and `revived/querystring/node_modules/typescript`. Two consequences:

- `tsc` in the package's npm scripts and `npx tsc` run from `revived/<folder>` resolve `revived/<folder>/node_modules/.bin/tsc` first (npm puts the package's own `.bin` ahead of the root's), so the fallback build and the type-check always use `~6`.
- **Hoisting risk for tsup.** `tsup` and its dependency `rollup-plugin-dts` have no version conflict with the root, so npm normally hoists them to the root `node_modules/`. Node resolves `require("typescript")` from the requiring file's location, so a hoisted tsup or `rollup-plugin-dts` loads the root's **7.0.2**, not the workspace pin, and the dts step fails because 7.0.2 has no `createProgram`. The workspace pin alone does not guarantee what tsup loads. Forcing nesting through root `overrides` or a root `install-strategy` would change the root and is out of scope. The resolution check below decides which path a package can use.

**Primary path: tsup dts.** `"tsup".dts` is `true` and the script is:

```json
"build": "tsup"
```

Output: `dist/index.js` (ESM), `dist/index.cjs` (CJS), `dist/index.d.ts` (ESM types), `dist/index.d.cts` (CJS types). These are tsup's default names for a `"type": "module"` package and match the exports map.

**Fallback path: tsup JS + `tsc --emitDeclarationOnly`.** Used when any primary-path check fails, including tsup resolving a TypeScript outside `revived/<folder>/node_modules`. `"tsup".dts` becomes `false` and the script is:

```json
"build": "tsup && tsc -p src/tsconfig.json --emitDeclarationOnly && node src/build/dual-dts.mjs"
```

1. `tsup` cleans `dist/` and writes `index.js` and `index.cjs`.
2. `tsc` (the package's pinned `~6`) emits `dist/index.d.ts` and one `.d.ts` per other source module, mirroring `src/`. The `--emitDeclarationOnly` flag repeats the config so the script reads correctly on its own.
3. `src/build/dual-dts.mjs` (dependency-free, `node:fs` and `node:path` only) writes a `.d.cts` sibling for every `dist/**/*.d.ts`. The content is identical except that relative specifiers ending in `.js` are rewritten to `.cjs`, so the CJS declaration tree only references CJS-format declarations. It exits non-zero if `dist/index.d.ts` is missing.

The result has the same `dist/` names as the primary path, so the exports map, `main`/`module`/`types`, and every consumer are identical whichever path built the package. The helper sits under `src/` because that is a Surgeon-owned path. It is excluded from `src/tsconfig.json`, it is not a tsup entry, and `"files": ["dist"]` keeps it out of the published package.

**Type-check.** `npm run typecheck -w revived/<folder>` runs `tsc -p src/tsconfig.json --noEmit` with the pinned `~6` and `strict: true` (Req 3.1). It is the authoritative type-check for revived sources. The root `tsconfig.json` currently includes `**/*.ts`, which would also pull `revived/**` into Next's TypeScript 7 check with `bundler` resolution. The root `exclude` therefore gains `"revived"` (the only root edit; the root TypeScript version is unchanged).

### Build verification

The Surgeon runs these checks in the first Surgeon Revival_Task, and again in later packages' Surgeon tasks, before appending its Crew_Log_Entry. Commands run with `cwd` set to `revived/<folder>` unless they use `-w`:

1. **Pinned compiler installed in the workspace.** `revived/<folder>/node_modules/typescript/package.json` exists and its `version` starts with `6.` (`node -p "require('./node_modules/typescript/package.json').version"`), and `npx tsc -v` prints `Version 6.x`. `npm ls typescript -w revived/<folder>` shows the `6.x` copy under the workspace.
2. **What tsup actually loads (primary path only).** Print the TypeScript module paths that tsup and `rollup-plugin-dts` resolve:
   `node -p "const {createRequire}=require('node:module');const t=createRequire(require.resolve('tsup'));const d=createRequire(t.resolve('rollup-plugin-dts'));[t.resolve('typescript'),d.resolve('typescript')].join('\n')"`
   Both paths must be inside `revived/<folder>/node_modules/typescript/`. A path under the root `node_modules/typescript/` means tsup would load 7.0.2, so the primary path fails this check even if the build happened to exit 0.
3. **Build and type-check exit 0.** `npm run build -w revived/<folder>` and `npm run typecheck -w revived/<folder>`.
4. **`dist/` matches the exports map.** Every path named by `main`, `module`, `types`, and each `exports` condition exists: `dist/index.js`, `dist/index.cjs`, `dist/index.d.ts`, `dist/index.d.cts`.
5. **Both entry points load.** `node -p "Object.keys(require('<Published_Name>')).sort().join(',')"` and `node --input-type=module -e "import('<Published_Name>').then(m=>console.log(Object.keys(m).sort().join(',')))"` (package self-reference through the exports map) both succeed. Export-name equality with the Reverse_Spec is the Witness's differential tests' job, not this check's.

**Recording the path.** The Surgeon's Crew_Log_Entry `summary` contains `build: tsup-dts (ts 6.x.y)` or `build: tsc-dts fallback (ts 6.x.y)`, and its `outputs` list `revived/<folder>/package.json` and `revived/<folder>/src/tsconfig.json`, plus `revived/<folder>/src/build/dual-dts.mjs` on the fallback path. The marker is short so that the `summary` stays within 200 characters alongside the `placeholder package.json` phrase when Req 25.7 also applies. `dist/` is gitignored build output and is not listed. For a CJS-only original, the ESM entry provides every export as a named export **and** as the default export, with the same values as CJS (Req 3.3, 3.4). The revived source reproduces every Quirk including thrown error types/messages (Req 3.5) and contains no `eval`/`new Function`/`vm`/dynamic `require` (Req 3.7).

**Revived ip** routes `isPublic`/`isPrivate`/`isLoopback` through a canonicalization step (using the existing `normalizeToLong` for IPv4 decimal/hex/octal/integer forms, plus IPv6 zero-pad and IPv4-mapped handling) before the original range checks, so the six example inputs classify as loopback/private per Req 10.3–10.6, while every other export and every non-matching input stays byte-identical to `ip@2.0.1` (Req 10.8). The **Change_Predicate** `changedByCve2024_29415(input)` returns true exactly for Non_Canonical_Address inputs that resolve to an address whose canonical-form classification differs from the original's classification of the raw input; the metamorphic reference is "classify the canonical form of the resolved address" (Req 10.7). `behavior-changes.json` lists CVE-2024-29415 with the six example inputs, original output, and revived output (Req 10.9).

**Revived querystring** exposes only `decode`/`parse` (same function) and `encode`/`stringify` (same function) (Req 11.2). The Witness writes the prototype-pollution probe (Req 11.3); if it shows pollution, the Exorcist's second run adds the fix and documents the Behavior_Change (Req 11.4); if not, behavior stays identical and RESURRECTION.md records the tested keys and the "no change needed" finding (Req 11.5). Differential properties cover `parse` (incl. `sep`/`eq`/`maxKeys` and the `URIError` on malformed percent-encoding), `stringify`, and the parse∘stringify round trip (Req 11.6–11.8).

### Haunted example merge (Req 20)

`scripts/record-haunted-fixture.ts` gains a **Merge_Mode** selected by a `--merge <name...>` option:

- It sends live requests **only** for the named packages (here `ip`) and for the GitHub repo named in `ip`'s npm metadata (`indutny/node-ip`); it sends no request for any other dependency (Req 20.15).
- It adds the recorded `ip` entries (npm metadata, weekly downloads, OSV.dev response, GitHub Repo_Lookup incl. any redirect) to the existing fixture under the **existing** capture time (1 Dec 2026), leaving every pre-existing entry and the capture time byte-for-byte unchanged (Req 20.3, 20.16). Today's date is 1 Dec 2026, so the live `ip` capture naturally falls on the stored capture date.
- It keeps every other write check of the default recording except the capture-date rule: every request succeeded, no token value or `authorization` header in the serialized fixture, and the scan of the merged fixture yields the expected verdicts for all 15 dependencies (Req 20.17). If a recorded key already exists, or any write check fails, it writes no file, prints the key/check, and exits non-zero (Req 20.18).

A **Pre_Merge_Baseline** `lib/__fixtures__/haunted-example/pre-merge-baseline.json` is generated from the committed fixture *before* the merge: it stores the capture time and, for every pre-merge request key, the SHA-256 (lowercase hex) of that entry's response serialized as in `responses.json`. The **Fixture_Merge_Check** test verifies the capture time is unchanged, every baseline key is present with a matching hash, and every added key is a request for `ip` or its repo; otherwise it fails naming the key or capture time (Req 20.19–20.21).

`lib/haunted-example.json` gains `"ip": "2.0.1"` under `dependencies` (13 deps + 2 devDeps = 15). Every place that hard-codes the manifest list, the count of 14, the fixture contents, or the `dead` list is amended (Req 20.14, 20.22): `lib/haunted-example.test.ts` (adds `ip`, count → 15), `lib/scan.haunted.test.ts` (adds `ip: "dead"`, count → 15), `scripts/record-haunted-fixture.ts` (`EXPECTED_VERDICTS` gains `ip: "dead"`, plus Merge_Mode), `lib/scan.haunted-fixture.test.ts` (adds the `ip` CVE/stale checks of Req 20.6–20.8), and `app/api/scan/handler.test.ts` (the bundled-manifest name list gains `ip`). The amended `graveyard-scan` design.md and tasks.md haunted sections are updated. A new render test asserts the haunted Scan_Result against the committed registry shows `ip` and `querystring` as Revived Graves and the Summary_Bar totals 15/6/5/2/2/0 (Req 20.11–20.13).

## Data Models

The feature adds the types above (`CrewLogEntry`, `CrewLogProblem`, `EquivalenceCertificate`, `FailureReason`, `CrewContribution`, `RevivalEntry`, `RevivedRegistry`, `GraveState`, `InstallSnippet`, `RunReport`) in `lib/revived/types.ts`. It reuses `Verdict`, `DeathCertificate`, `UnscannedDependency`, and `SummaryTotals` from `lib/types.ts` unchanged.

**`behavior-changes.json`** (one per revived package):

```jsonc
{
  "cvesFixed": [{ "id": "CVE-2024-29415", "summary": "..." }],
  "behaviorChanges": [
    { "cve": "CVE-2024-29415", "function": "isLoopback",
      "exampleInputs": ["127.1"], "originalOutput": false, "revivedOutput": true }
    // ... one per documented example input (ip: six inputs x affected predicates)
  ]
}
```

**`certificate.json`** is the `EquivalenceCertificate` shape, printed with a fixed field order (as declared in the type), two-space indentation, and a trailing newline.

**`registry.generated.json`** is the `RevivedRegistry` shape — `{ "entries": RevivalEntry[] }` ordered by package name — printed deterministically so the committed file is reproducible (Req 12.12).

The shared verdict ordering `VERDICT_RANK` stays in `lib/types.ts`; `GraveState` extends the display vocabulary without touching the scan's `Verdict` type, so `sortCertificates` and the classifier are unaffected (Req 13.9).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property below is implemented by a single fast-check property test (minimum 1,000 runs for the differential tests of revived packages per Req 5.9, minimum 100 runs for the `lib/revived/*` logic per the testing strategy) and tagged `Feature: resurrection, Property <n>: <text>`.

### Published_Name (Req 24)

### Property 1: Published_Name has the scope prefix and exactly one slash

*For any* Valid_Scope and any original name accepted by the Package_Name_Validator, `toPublishedName(name, scope)` returns a string that starts with the scope followed by `/` and contains exactly one `/`.

**Validates: Requirements 24.8**

### Property 2: Registry and install snippet agree on the Published_Name

*For any* Valid_Scope and any original name accepted by the Package_Name_Validator, the Published_Name written into the install-snippet dependency line equals the `publishedName` of the Revival_Entry the Registry_Builder produces for the same name and scope.

**Validates: Requirements 24.7**

### Install snippet (Req 17)

### Property 3: The dependency line is valid single-key JSON naming the original package

*For any* Revival_Entry, wrapping the install-snippet dependency line in braces and parsing it as JSON yields an object with exactly one key equal to the entry's original package name, whose value contains the Published_Name and the Revived_Version.

**Validates: Requirements 17.2, 17.3**

### Property 4: The install snippet builder is total

*For any* Revival_Entry, the Install_Snippet_Builder returns a result without throwing.

**Validates: Requirements 17.4**

### Crew log formatter and parser (Req 22)

### Property 5: The crew log parser is total

*For all* strings, `parseCrewLog` returns a list of Valid_Crew_Log_Entries without throwing.

**Validates: Requirements 22.6**

### Property 6: Formatting then parsing one entry round-trips

*For any* Valid_Crew_Log_Entry `e`, `parseCrewLog(formatCrewLogEntry(e))` is a list containing exactly `e`.

**Validates: Requirements 22.7**

### Property 7: Formatting then parsing a list round-trips

*For any* list of Valid_Crew_Log_Entries, `parseCrewLog(formatCrewLog(list))` equals the input list in the same order.

**Validates: Requirements 22.8**

### Property 8: Format and parse are idempotent over arbitrary text

*For all* strings `s`, `parseCrewLog(formatCrewLog(parseCrewLog(s)))` equals `parseCrewLog(s)`.

**Validates: Requirements 22.9**

### Property 9: Appending an entry preserves earlier entries

*For all* strings `s` and Valid_Crew_Log_Entries `e`, `parseCrewLog(appendCrewLogEntry(s, e))` equals `parseCrewLog(s)` followed by `e`.

**Validates: Requirements 22.10**

### Crew log check (Req 23)

### Property 10: The crew log check is total

*For all* lists of Crew_Log_Entries, including the empty list and lists with arbitrary agents, dates, and orders, `checkCrewLog` returns either an ok result or a non-empty list of Crew_Log_Problems, and never throws.

**Validates: Requirements 23.10**

### Property 11: Every absent agent yields a missing-agent problem

*For all* lists of Crew_Log_Entries in which at least one Crew agent has no entry, `checkCrewLog` does not return ok and returns a `missing-agent` problem for each absent agent.

**Validates: Requirements 23.11, 23.4**

### Property 12: All four agents in Crew_Order pass, with any later entries

*For all* lists of Crew_Log_Entries that contain all four Crew agents with first-entry positions strictly increasing in Crew_Order, `checkCrewLog` returns ok, including when the list contains additional entries after any agent's first entry.

**Validates: Requirements 23.12, 23.3**

### Property 13: All four present but out of order yields only out-of-order problems

*For all* lists of Crew_Log_Entries that contain all four Crew agents with first-entry positions not in Crew_Order, `checkCrewLog` returns at least one `out-of-order` problem and no `missing-agent` problem.

**Validates: Requirements 23.13**

### Property 14: Later entries from an already-present agent do not change the result

*For all* lists `L` and Crew_Log_Entries `e` whose agent already has an entry in `L`, `checkCrewLog(L followed by e)` equals `checkCrewLog(L)`.

**Validates: Requirements 23.14**

### Equivalence certificate parser and printer (Req 7)

### Property 15: The certificate parser is total

*For all* strings, `parseCertificate` returns either a certificate or a typed parse error, and never throws.

**Validates: Requirements 7.5**

### Property 16: Parsing the printed certificate round-trips

*For all* valid Equivalence_Certificates, `parseCertificate(printCertificate(c))` yields a certificate equal to `c`.

**Validates: Requirements 7.7**

### Property 17: Printing is idempotent

*For all* valid Equivalence_Certificates, `printCertificate(parseCertificate(printCertificate(c)))` equals `printCertificate(c)`.

**Validates: Requirements 7.8**

### Property 18: Invalid certificates return a typed error naming the first offending field

*For all* certificates mutated to violate a single field constraint (bad `schemaVersion`, missing/typed/out-of-range field, inconsistent `passed`/`failureReasons`, or malformed `crew`), `parseCertificate` returns a parse error naming that field.

**Validates: Requirements 7.4, 7.9, 7.10, 7.11**

### Certificate builder (Req 9)

### Property 19: properties and totalInputs follow the Run_Report

*For all* Run_Reports with non-negative integer run counts, the built certificate's `properties` equals the number of properties and `totalInputs` equals the sum of the executed run counts.

**Validates: Requirements 9.1, 9.2**

### Property 20: passed holds exactly when there are no failure reasons

*For all* build inputs, the built certificate has `passed` true if and only if `failureReasons` is empty, which happens exactly when the report completed with at least one property, every property passed, `totalInputs` is at least 1, there are no record findings, the crew log is readable, and the Crew_Log_Check is ok.

**Validates: Requirements 9.3, 9.10**

### Property 21: The builder is deterministic

*For all* build inputs, building twice from the same inputs produces equal certificates.

**Validates: Requirements 9.4**

### Property 22: Adding any failing cause never flips passed to true

*For all* build inputs, adding one more failing property or one more Crew_Log_Problem does not change `passed` from false to true, and such crew problems always name every agent and agent pair involved.

**Validates: Requirements 9.6, 9.11**

### Property 23: The builder is total

*For all* build inputs, `buildCertificate` returns a result (a certificate or a typed error) without throwing.

**Validates: Requirements 9.7**

### Property 24: crew is derived from the entries in Crew_Order

*For all* lists of Crew_Log_Entries, the built certificate's `crew` has one Crew_Contribution per agent that has at least one entry, ordered by Crew_Order, with `firstEntryDate` taken from that agent's first entry in file order.

**Validates: Requirements 9.12**

### Registry builder (Req 12)

### Property 25: Only passed certificates become entries, each faithful to its certificate

*For all* lists of Equivalence_Certificates, every Revival_Entry in the result corresponds to exactly one input certificate with `passed` true and carries field values equal to that certificate (and no two certificates with the same package name produce any entry).

**Validates: Requirements 12.3, 12.5, 12.8**

### Property 26: The registry is independent of input order

*For all* lists of Equivalence_Certificates, building the registry from any permutation of the list produces the same registry (entries in package-name code-point order).

**Validates: Requirements 12.7, 12.9**

### Property 27: Printing then parsing the registry round-trips

*For all* Revived_Registries, `parseRegistry(printRegistry(r))` equals `r`.

**Validates: Requirements 12.10**

### Property 28: The registry builder is total

*For all* lists of Equivalence_Certificates, including the empty list, `buildRegistry` returns a result without throwing.

**Validates: Requirements 12.11**

### Revival matching and grave state (Req 13)

### Property 29: Revived exactly when not healthy and matched

*For all* verdicts and Revival_Matcher results, the Grave_State_Resolver returns `revived` if and only if the verdict is not `healthy` and the matcher result is a Revival_Entry.

**Validates: Requirements 13.4, 13.8**

### Property 30: The resolver is total

*For all* verdicts and Revival_Matcher results, the Grave_State_Resolver returns exactly one Grave_State.

**Validates: Requirements 13.7**

### Property 31: Matching requires an exact name and resolved-version match

*For all* registries, names, and resolved versions, the Revival_Matcher returns an entry only when some entry has the exact case-sensitive package name and an original version equal to a non-null resolved version, and returns no match otherwise.

**Validates: Requirements 13.1, 13.2, 13.3**

### Property 32: Grave state derivation leaves the certificate unchanged

*For all* Death_Certificates and matcher results, resolving the Grave_State leaves the certificate's verdict, dead score, and score reasons unchanged.

**Validates: Requirements 13.9**

### Summary counts (Req 18)

### Property 33: Every dependency is counted in exactly one bucket and the buckets sum to the total

*For all* Scan_Results and Revived_Registries, `buildGraveSummary` counts each dependency in exactly one of dead, at-risk, healthy, revived, or unscanned by its Grave_State, and the five counts sum to the total dependency count.

**Validates: Requirements 18.2, 18.3**

### Revived ip (Req 10)

### Property 34: Non-canonical addresses classify like their canonical resolved form (metamorphic)

*For all* Non_Canonical_Address inputs that resolve to an address in the Behavior_Change class, the Revived_IP `isPublic`, `isPrivate`, and `isLoopback` return the same results as `ip@2.0.1` returns for the canonical form of the resolved address.

**Validates: Requirements 10.7**

### Property 35: Revived ip is identical to the original off the change class

*For all* generated inputs that match no Change_Predicate, and for every export other than `isPublic`/`isPrivate`/`isLoopback`, the Revived_IP returns the same result, or throws an Identical_Error, as `ip@2.0.1`.

**Validates: Requirements 10.8, 5.3, 5.4**

### Revived querystring (Req 11)

### Property 36: Revived querystring parse matches the original

*For all* generated input strings and options (including `sep`, `eq`, and `maxKeys`), the Revived_Querystring `parse` returns a deeply equal result, or throws an Identical_Error (including the `URIError` for malformed percent-encoding), as `querystring@0.2.1`.

**Validates: Requirements 11.6, 5.3**

### Property 37: Revived querystring stringify matches the original

*For all* generated objects, separators, and equals strings, the Revived_Querystring `stringify` returns the same string, or throws an Identical_Error, as `querystring@0.2.1`.

**Validates: Requirements 11.7**

### Property 38: Revived querystring parse∘stringify round-trips like the original

*For all* generated objects whose values are strings, numbers, booleans, and arrays of those, the Revived_Querystring `parse` of `stringify` output equals the original `parse` of the original `stringify` output.

**Validates: Requirements 11.8**

## Error Handling

The feature treats failure as data, consistent with `graveyard-scan` and `tech.md` rule 2.

- **Certificate as the failure sink.** Any shortfall in the dev-time workflow becomes a `passed: false` certificate with one typed `FailureReason` per cause (`run-incomplete`, `no-properties`, `property-failed`, `no-inputs`, `record-mismatch`, `crew-log-missing`, `crew-log-missing-agent`, `crew-log-out-of-order`). The `Certificate_Builder` never throws (Property 23); it returns a typed error only for a structurally impossible Run_Report (a negative/non-integer run count, Req 9.5), which the Certifier reports and treats as `run-incomplete`.
- **Certifier exits.** The Certifier prints the cause and exits non-zero whenever `passed` is false, `<name>` is missing/invalid/unmatched, git is unavailable, or the test run cannot complete, and writes no file in the name/git failure cases (Req 8.7–8.10). Child processes are started with fixed commands and argument lists; `<name>` is validated and never passed through a shell, and the resolved folder is constrained to stay inside `revived/` (Req 8.11).
- **Parsers are total.** `parseCrewLog`, `parseCertificate`, `parseRegistry`, and `buildRegistry`/`buildCertificate` never throw on arbitrary input (Properties 5, 10, 15, 23, 28); malformed input yields a typed error or is skipped. The Registry_Builder script prints the folder name and reason for every excluded or duplicate certificate (Req 12.4, 12.5).
- **Revived build failures.** If the primary tsup dts build fails or tsup resolves a TypeScript outside the workspace, the Surgeon switches to the tsc fallback and records it. If the fallback also fails a [Build verification](#build-verification) check, the Surgeon task is not complete: the Surgeon reports the failing command and its output, and the Orchestrator stops that package's Revival_Tasks without marking the task done.
- **Recorder refuses on any doubt.** Merge_Mode writes no file and exits non-zero if a recorded key already exists, any request failed, the merged scan verdicts are wrong, or a credential would be serialized (Req 20.17, 20.18). The Fixture_Merge_Check fails loudly, naming the offending key or capture time (Req 20.21).
- **UI degrades to the current behavior.** An empty or missing registry leaves every grave at its verdict and the summary at its pre-feature counts (Req 13.11, 18.5). A failed clipboard write shows the manual-copy message and keeps the snippet selectable (Req 17.8). All revival text is escaped by React; no `dangerouslySetInnerHTML` (Req 16.10).
- **Offline and secret-safe.** The app makes no resurrection-related external call and stores nothing (Req 19.1, 19.2); the build succeeds with no `GITHUB_TOKEN` and no extra network access (Req 19.5); no secret appears in any generated artifact, and the Certifier/Registry_Builder/recorder read no env var they would write to a file (Req 19.3, 19.4).

## Testing Strategy

The feature uses the dual approach from `tech.md`: **property-based tests** (fast-check through Vitest) for the pure logic and the differential equivalence claims, and **example, integration, and component tests** for configuration, scripts, processes, and UI. Tests sit beside the code: `*.test.ts(x)` for unit/component tests, `*.prop.test.ts` for property tests, and `revived/<folder>/test/*.prop.test.ts` for the differential tests.

### PBT applicability

PBT **applies** to a large body of pure logic with universal properties over big input spaces: the Published_Name builder, the crew-log formatter/parser (a parser — round-trips and totality apply), the crew-log check, the certificate parser/printer/builder, the registry builder/matcher/resolver, the install-snippet builder, the summary counter, and the revived packages' behavioral equivalence to their originals. These are exactly the parser/serializer/transformation/business-logic cases PBT is built for, so the Correctness Properties above are included and each is implemented by one property test.

PBT **does not apply** to: the Agent_Definitions (static configuration — example tests), the Certifier/Registry_Builder/recorder scripts' I/O and process orchestration (integration tests with mocked child processes, git, and filesystem), the Orchestrator/subagent/Workspace_Check workflow (a development-time process, exercised by the Crew_Log_Check and record checks at certification time rather than a runtime property), the Fixture_Check / Fixture_Merge_Check (example comparisons against recorded data and the Pre_Merge_Baseline), the graveyard UI (component tests and snapshot-style assertions), and the offline-build guarantee (a smoke test).

### Property test configuration

- `lib/revived/*` property tests run a minimum of **100** fast-check iterations each.
- `revived/<folder>/test/differential.prop.test.ts` runs a minimum of **1,000** iterations per property (Req 5.9), configured through the `differentialProperty` helper, which also records each property's name, outcome, and executed run count into the Run_Report the Certifier reads (Req 5.8).
- Each property test carries a comment tag `Feature: resurrection, Property <n>: <property text>`.
- A chosen property-based testing library (fast-check, already a devDependency) is used; property testing is never reimplemented from scratch.
- The differential tests import the original through the Original_Alias and the revived package through its built entry point, so the real Public_API (CJS and ESM) is what gets compared.

### Unit, integration, and component tests

- **Agent definitions:** parse each `.kiro/agents/*.md`, assert `name`/`description`/`tools`/prompt, the path-scoped `fs_write` rules per agent, and the required prompt phrases (Public_API invariance, behavior-change recording, Crew_Log template, Surgeon's Published_Name and Placeholder_Manifest instructions). A test also asserts `.gitignore` does not exclude `.kiro` (Req 1.7).
- **Certifier / Registry_Builder / recorder:** integration tests inject a fake child-process runner, git reader, and filesystem so the scripts are driven without real network or subprocesses; they assert exit codes, the written certificate/registry contents, the `passed: false` + FailureReason paths, and that `<name>` is never shell-interpolated. The pure builders they call are already property-tested.
- **Behavior-change examples:** one example test per `behavior-changes.json` input asserts the original returns the documented original output and the revived returns the documented revived output (Req 5.6); the six ip inputs of Req 10.3–10.6 are asserted explicitly.
- **Haunted example:** the amended `scan.haunted.test.ts`, `haunted-example.test.ts`, `scan.haunted-fixture.test.ts`, and `handler.test.ts` cover the 15-dependency manifest and `ip`'s `dead` verdict; the Fixture_Check asserts `ip`'s recorded CVE-2024-29415 has no fixed version in the range containing `2.0.1` and that `ip`'s last publish is ≥ 730 days before capture (Req 20.6–20.8); the Fixture_Merge_Check compares against the Pre_Merge_Baseline (Req 20.20); and a render test asserts the haunted Scan_Result + committed registry shows `ip` and `querystring` as Revived Graves with the 15/6/5/2/2/0 summary (Req 20.13).
- **UI components:** component tests (jsdom) assert the Revived_Grave's label, accessible name, reduced-motion rendering, and keyboard activation (Req 14); the badge's presence only when `revived` (Req 15); and the Resurrection_Section's fields, CVE links, behavior-change rendering, "Revived by:" line, RESURRECTION.md path, install snippet, and copy button with its live-region messages (Req 16, 17.5–17.8), plus that the drawer is unchanged when not `revived`.
- **Revived package build and type-check:** not property-tested (build configuration, no input space). Each revived package's `npm run typecheck` (`tsc --noEmit`, pinned `~6`, `strict: true`) and `npm run build` must exit 0; the Surgeon runs them with the [Build verification](#build-verification) checks, and the Certifier's build step fails the certificate (`run-incomplete`) when the build fails. An example test per package reads its `package.json` and asserts that `devDependencies.typescript` is `~6`, that the exports map has the nested `import`/`require` conditions with `.d.ts`/`.d.cts` types, and that `scripts.build` is exactly the primary or the fallback script, with `"tsup".dts` matching it (`true` for `tsup`, `false` for the fallback).
- **Smoke:** a build/offline test asserting `next build` (and the Registry_Builder it runs first) needs no `GITHUB_TOKEN` and no resurrection network access (Req 19.5), and that the registry is read as bundled static data (Req 12.13, 19.1).
