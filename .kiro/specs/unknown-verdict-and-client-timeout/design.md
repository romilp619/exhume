# Unknown Verdict and Client Timeout Bugfix Design

## Overview

Two defects remain after the `npm-packument-timeout-fix` spec. Both let the user see a wrong answer without a signal that anything went wrong.

1. **Client timeout.** `postScan` aborts after `CLIENT_TIMEOUT_MS = 30_000`, but the scan route now runs up to `maxDuration = 60` s (45 s scan deadline, up to 10 s for the manifest fetch, 5 s headroom). A scan that the server finishes between 30 s and 60 s is reported as "The scan took too long, please try again". The fix sets `CLIENT_TIMEOUT_MS = 60_000` and adds a test that ties it to the server limits, so the client can never give up before the server's own limit.
2. **An npm lookup without data reads as healthy.** When the npm packument request ends as `not_found` (404), `timeout`, `rate_limited` or `error`, `runScan` resolves no version, and every signal that comes from npm is unknown. OSV and GitHub are not queried in any of these cases (they need the version list and the repository URL from npm). `runScan` records their sources differently depending on the npm status: after `timeout`, `rate_limited` or `error` they are `timeout` or `error`, and after `not_found` they are `not_applicable`, as is the downloads source. `classify` then finds no condition that fires and falls through to `healthy` with the reason "No abandonment signals". The grave, the Summary_Bar and both MCP tools show a safe verdict that no data supports.

The fix for (2) adds a fourth verdict, `unknown`, and carries it through every consumer: the domain types, the classifier, the certificate built in `lib/scan.ts`, the summary and sort order, the Grave_State resolver, the client-side response parser, the web components, both MCP tools, the MCP README and the steering files.

The classifier change is one added branch at the end of the existing chain. Every earlier branch is untouched, so a dependency that has any dead or at-risk signal, or whose npm lookup succeeded, is classified exactly as before. This is the main argument for preservation, and a differential property test against a frozen copy of the old `classify` checks it.

### Decisions

| Decision | Choice | Reason |
| --- | --- | --- |
| What makes a dependency `unknown` | npm source status is `not_found`, `timeout`, `rate_limited` or `error`, **and** no version was resolved, **and** no dead or at-risk condition fired from the signals that are known | In each of these cases the classifier is blind to every npm signal and has nothing else to go on. A 404 is a definitive answer from the registry, but it still leaves no data that supports a safe verdict (the package may be private, removed or misspelled) |
| `not_found` from npm | `unknown`, with its own fixed reason: "Not found on the npm registry (private, removed or misspelled package)" | Requirements 2.2 and 2.3. The reason names the real cause instead of the "request failed" sentence, because nothing failed |
| Known evidence versus missing data | Known evidence wins. `unknown` replaces only the final `healthy` fall-through | `unknown` must never hide a real problem, and must never claim `healthy`. Precedence: dead, then at-risk, then unknown, then healthy |
| Display and sort rank | `healthy` 0, `unknown` 1, `at-risk` 2, `dead` 3 | An unassessed dependency (lookup failed, or the package was not found) needs attention before a checked healthy one, and it is less alarming than a confirmed at-risk one |
| Revived | `unknown` is never `revived` | The Revival_Matcher needs an exact resolved version, and an unknown dependency has none. The resolver also makes this explicit |
| Fail-closed defaults | Every `else` or fall-through that treats "not dead, not at-risk" as healthy is replaced by an exhaustive map or switch | Three places do this today (`buildSummary`, `buildGraveSummary`, `Grave`'s `Visual`). A new verdict would silently fall into healthy in all three |
| Client parsing | Strict validation of the fields the UI reads. An unrecognized verdict makes the response a `badResponse` | A newer server must not be rendered as healthy by an older client |

## Glossary

- **Bug_Condition (C)**: Two conditions. `C_client`: the server would return a result after more than 30 s and no later than the route limit, and the client aborts first. `C_unknown`: the npm lookup ended as `not_found`, `timeout`, `rate_limited` or `error`, no version is resolved, and the classifier has no dead or at-risk signal.
- **Property (P)**: For `C_client`, the client returns the result. For `C_unknown`, the verdict is `unknown` with a reason that names the npm registry and the cause, and it is never `healthy`.
- **Preservation**: Every input outside the bug conditions produces exactly the same output as before the fix.
- **Verdict**: The scan classification. After the fix: `dead`, `at-risk`, `unknown`, `healthy`.
- **Grave_State**: The display state. After the fix: `dead`, `at-risk`, `unknown`, `healthy`, `revived`.
- **Metadata gap**: The condition "npm lookup returned no data (404 or failure) and no version resolved", represented by the value `{ cause: "not_found" | "timeout" | "rate_limited" | "error" }`, or `null` when there is no gap.
- **Resolved_Version**: The published version that matches the declared specifier. It is set only when the npm lookup succeeded.
- **Known evidence**: A known signal that fires a dead or at-risk condition in `classify` (deprecated, archived, a dead score of 30 or more, a known vulnerability, a known deprecated version).
- **`classify`**: The pure classifier in `lib/scoring/classify.ts`.
- **`buildCertificate`**: The function in `lib/scan.ts` that assembles one Death_Certificate from the collected sources. It is not the Equivalence_Certificate builder in `lib/revived/certificate.ts`.
- **`CLIENT_TIMEOUT_MS`**: The browser-side limit in `components/scan/scan-client.ts`.
- **Route limit**: The `maxDuration` literal in `app/api/scan/route.ts`, in seconds.

## Bug Details

### Bug Condition

**Part 1, client timeout.** `postScan` passes `AbortSignal.timeout(30_000)` to `fetch`. The server is allowed 60 s. Any request whose server time falls in that gap is cut off by the client while the server is still working or about to answer.

**Part 2, unknown verdict.** `collectDependency` in `lib/scan.ts` stores the npm status and leaves `resolvedVersion` as `null`. It then takes one of two paths, and in both OSV and GitHub are never queried:
- npm `not_found`: it sets `downloads`, `osv` and `github` to `not_applicable` and returns. The downloads request is not made either.
- npm `timeout`, `rate_limited` or `error`: it sets `osv` and `github` to a failure status derived from the npm status (`timeout` stays `timeout`, anything else becomes `error`). The downloads request still runs, so `downloads` may be `ok`. `extractSignals` then returns unknown for `deprecated`, `versionDeprecated`, `daysSincePublish` and `maintainerCount` (npm), `vulnsNoFix`, `vulnsWithFix` and `highestSeverity` (OSV), `archived` and `daysSincePush` (GitHub). After a `not_found`, `weeklyDownloads` is unknown too. After the other three statuses it may still be known, because the downloads request runs in parallel. `classify` has no rule for "nothing is known", so the final `return` produces `healthy`.

**Formal Specification:**

```
FUNCTION isClientTimeoutBug(input)
  INPUT: input of type ScanRequestTiming { serverRespondsAtMs: number }
  OUTPUT: boolean

  RETURN input.serverRespondsAtMs > 30_000
         AND input.serverRespondsAtMs <= ROUTE_MAX_DURATION_MS
         AND clientAbortedBefore(input.serverRespondsAtMs)
END FUNCTION

FUNCTION isUnknownBug(input)
  INPUT: input of type CollectedData
  OUTPUT: boolean

  RETURN input.npm.status IN { "not_found", "timeout", "rate_limited", "error" }
         AND input.resolvedVersion = null
         AND NOT classifiesDeadOrAtRiskFromKnownSignals(extractSignals(input, scanTime))
         AND classifyOld(input) = "healthy"
END FUNCTION

FUNCTION metadataGapOf(npmStatus, resolvedVersion)
  IF resolvedVersion != null THEN RETURN null
  IF npmStatus IN { "not_found", "timeout", "rate_limited", "error" } THEN RETURN { cause: npmStatus }
  RETURN null
END FUNCTION
```

`metadataGapOf` is the precise definition of "unknown". `ok` and `not_applicable` never produce a gap. A non-null `resolvedVersion` never produces a gap, so a dependency with a resolved version is never `unknown`.

### Interaction with OSV and GitHub data

The orchestrator and the classifier are separate, and the rule is stated for the classifier so it stays total over any input.

| Situation | What the orchestrator does today | Verdict after the fix |
| --- | --- | --- |
| npm fails (`timeout`, `rate_limited` or `error`), OSV and GitHub never run | `osv` and `github` are set to `timeout` or `error`. Their signals are unknown. The downloads request still runs, so `downloads` may be `ok` | `unknown`. Downloads alone cannot justify `healthy` |
| npm answers `not_found`, OSV and GitHub never run | `downloads`, `osv` and `github` are all set to `not_applicable` and no request is made for them. Every signal is unknown | `unknown`, with the fixed not_found reason. Because the other sources are `not_applicable`, they add no Data_Gap; the only gap is `npm: not_found` |
| npm fails or answers `not_found`, but a caller supplies OSV or GitHub data (an injected client bundle, a future change) and it fires a dead or at-risk condition | Not reachable in `runScan` today, which skips OSV and GitHub after both | The known evidence wins: `dead` or `at-risk`, with that condition's reason. The source statuses still show the npm gap |
| npm fails or answers `not_found`, supplied OSV or GitHub data is known but fires nothing (no vulnerabilities, not archived) | Not reachable in `runScan` today | `unknown`. Clean OSV and GitHub results do not cover deprecation, publish date or maintainers, and no version was resolved to check the OSV result against |
| npm succeeds, no version matches the specifier | OSV runs against the latest version. `resolvedVersion` is `null` | Unchanged. Not a gap, because the lookup succeeded |
| Deadline fires while npm is pending | `state.npm` is unset and is read as `timeout` | `unknown`, by the same rule |

The reason text is chosen by the classifier. When known evidence wins, the reason is that condition's reason, as today, and the gap stays visible through `sources.npm` and the Data_Gap notices.

### Interaction with the revived state

`matchRevival` returns a match only for an exact name and a non-null Resolved_Version. An unknown dependency has no Resolved_Version, so it never matches. `resolveGraveState` is also changed to be explicit and total:

```
FUNCTION resolveGraveState(verdict, match)
  IF verdict IN { "dead", "at-risk" } AND match != null THEN RETURN "revived"
  RETURN verdict
END FUNCTION
```

Consequence, stated so it is not a surprise: a package that Exhume has revived at an exact pinned version (for example `ip` at `2.0.1`) shows `Unknown - data unavailable` when the npm lookup for it fails, not `Revived`. Resolving an exact pin without the registry is out of scope.

### Examples

- **Client, slow scan.** The server answers after 42 s. Before: `{ ok: false, status: 0, message: "The scan took too long, please try again" }` at 30 s. After: `{ ok: true, result }`.
- **Client, still bounded.** The server does not answer within 60 s. After: `{ ok: false, status: 0, message: "The scan took too long, please try again" }` at 60 s. The request is never unbounded.
- **Timeout.** `next` with the packument request timed out. Before: `healthy`, "No abandonment signals". After: `unknown`, "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed".
- **Rate limit.** The registry answers 429. After: `unknown`, "npm registry metadata is unavailable because the registry rate limit was reached, so this dependency could not be assessed".
- **Request error.** The registry answers 503 or the body is malformed JSON. After: `unknown`, "npm registry metadata is unavailable because the request failed, so this dependency could not be assessed".
- **Known evidence wins (classifier input only).** npm `error`, no version, GitHub data with `archived: true`. After: `dead`, "Source repository is archived".
- **Unchanged, lookup succeeded.** npm `ok`, no version matches the specifier, no signal fires. Still `healthy`, "No abandonment signals".
- **Not found.** The registry answers 404 for a private, removed or misspelled name. `runScan` sets downloads, OSV and GitHub to `not_applicable`. Before: `healthy`, "No abandonment signals". After: `unknown`, "Not found on the npm registry (private, removed or misspelled package)".
- **Revived.** `ip@2.0.1` is in the Revived_Registry. The npm lookup for `ip` times out. After: `unknown`, Grave_State `unknown`, no revival badge.
- **Client parsing.** A response holds a certificate with `verdict: "mystery"`. After: `{ ok: false, message: "Exhume sent an unexpected response, please try again" }`. Before: the grave rendered as healthy ground.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Every dependency whose npm lookup returned data (`ok`) or whose version was resolved gets the same verdict, reason, Dead_Score, score reasons and unknown-signal list.
- Every dependency with a dead or at-risk condition fired by a known signal keeps that verdict and reason, even when npm failed.
- The Dead_Score arithmetic and the "unknown signal contributes 0" rule are unchanged. `unknown` does not change `deadScore` or `scoreReasons`.
- `dead` and `at-risk` dependencies that match the Revived_Registry still resolve to `revived`.
- Unscanned dependencies (non-registry specifiers, invalid names) stay in the `unscanned` list and are not counted as `unknown`.
- Source statuses, Data_Gaps and `describeDataGap` notices are unchanged.
- The web route and `scan_manifest` still return identical verdicts for the same manifest.
- `postScan` keeps its outcomes and messages for network errors, non-2xx responses and malformed bodies, and keeps the `timeoutMs` override.

**Scope:**
All inputs that do NOT involve an npm lookup that ended without data (`not_found`, `timeout`, `rate_limited` or `error`) and no resolved version, and all client requests that finish within 30 s, are unaffected. This includes:
- Scans where npm returned data (`ok`), for any signal combination
- Scans where OSV, GitHub or downloads failed but npm returned data
- Client requests that fail by network error, HTTP status or malformed body

## Hypothesized Root Cause

1. **Missing branch in `classify` (confirmed by reading the code).** The classifier's last statement returns `healthy` for "nothing fired". It cannot tell "nothing fired because everything is fine" from "nothing fired because nothing is known". The input `RiskSignals` carries no information about why a signal is unknown, and `classify` is not given the source status.
2. **Fail-open defaults in consumers (confirmed).** `buildSummary` and `buildGraveSummary` use `else { healthy += 1 }`. `Grave`'s `Visual` returns `UndisturbedGround` for anything that is not `dead` or `at-risk`. `looksLikeScanResult` checks only `scanTime` and `certificates`. Adding a verdict without fixing these would count and render it as healthy.
3. **Stale client constant (confirmed).** `CLIENT_TIMEOUT_MS = 30_000` and its comment ("The server's own deadline is 10 s") date from before the scan deadline went to 45 s and `maxDuration` to 60 s. No test links the client value to the server values, so it drifted.
4. **A hard-coded three-verdict vocabulary.** `Verdict`, `VERDICT_RANK`, `VERDICT_LABEL` (two copies, in `Grave.tsx` and `drawer-format.ts`), `GraveState`, `SummaryTotals`, `arbVerdict` and several tests list exactly three verdicts. TypeScript catches the `Record<Verdict, ...>` maps, but not the `else` branches in cause 2.

## Correctness Properties

Property 1: Bug Condition - Client waits as long as the server may take

_For any_ scan request whose server response time `t` satisfies `30_000 < t <= 60_000` (isClientTimeoutBug returns true), the fixed `postScan` SHALL return `{ ok: true, result }` for a valid response, and `CLIENT_TIMEOUT_MS` SHALL equal 60_000 and SHALL be at least the route limit and at least the scan deadline plus two per-request limits plus 5 s, so that the client never aborts before the server's own limit.

**Validates: Requirements 2.1**

Property 2: Bug Condition - An npm lookup without data is classified unknown

_For any_ collected data where the npm status is `not_found`, `timeout`, `rate_limited` or `error`, no version is resolved, and no dead or at-risk condition fires from the known signals (isUnknownBug returns true), the fixed `classify` and `buildCertificate` SHALL produce the verdict `unknown` with a non-empty reason that names the npm registry and the cause (exactly "Not found on the npm registry (private, removed or misspelled package)" for `not_found`), and the Death_Certificate SHALL keep its source statuses and `unknownSignals`.

**Validates: Requirements 2.2, 2.3, 2.4**

Property 3: Bug Condition - Classification is total

_For any_ `RiskSignals`, any integer score from 0 to 100, any `latestVersion` (string, `null` or absent) and any metadata gap (`null`, absent or one of the four causes), the fixed `classify` SHALL return exactly one verdict from `dead`, `at-risk`, `unknown`, `healthy` and a non-empty plain-text reason, and SHALL NOT throw.

**Validates: Requirements 2.2, 2.10**

Property 4: Bug Condition - Unknown is never reported as healthy

_For any_ input with a non-null metadata gap, the fixed `classify` SHALL NOT return `healthy`, and _for any_ Death_Certificate produced by `runScan` whose `sources.npm` is `not_found`, `timeout`, `rate_limited` or `error` and whose `resolvedVersion` is `null`, the verdict SHALL NOT be `healthy` and the Grave_State SHALL NOT be `healthy`.

**Validates: Requirements 2.2, 2.8, 2.10**

Property 5: Bug Condition - Known evidence outranks missing data, and unknown is never revived

_For any_ input with a non-null metadata gap where a dead or at-risk condition fires from the known signals, the fixed `classify` SHALL return that dead or at-risk verdict with that condition's reason, and _for any_ verdict and any Revival_Entry (or `null`), `resolveGraveState` SHALL return `revived` if and only if the verdict is `dead` or `at-risk` and the entry is not `null`, and SHALL return `unknown` for the verdict `unknown`.

**Validates: Requirements 2.2, 2.5, 3.2, 3.4**

Property 6: Bug Condition - The summary counts unknown separately

_For any_ list of Death_Certificates, list of unscanned dependencies and Revived_Registry, `buildSummary` SHALL count each certificate in exactly one of `dead`, `atRisk`, `unknown`, `healthy`, and `buildGraveSummary` SHALL count each certificate in exactly one of `dead`, `atRisk`, `unknown`, `healthy`, `revived`, so that those counts plus `unscanned` equal `totalDependencies`, and `sortCertificates` SHALL order verdicts `dead`, `at-risk`, `unknown`, `healthy`.

**Validates: Requirements 2.4, 2.7**

Property 7: Bug Condition - The client parser accepts the new verdict and rejects unrecognized ones

_For any_ valid `ScanResult`, including certificates with the verdict `unknown`, `isScanResult` SHALL return true for the value after a JSON round trip, _for any_ response in which a certificate verdict is outside `dead`, `at-risk`, `unknown`, `healthy` it SHALL return false, and _for any_ input value it SHALL return a boolean without throwing.

**Validates: Requirements 2.6**

Property 8: Bug Condition - Every verdict has a plain-text label and reason on screen

_For any_ Death_Certificate, `Grave` SHALL render the plain-text label for its verdict (exactly "Unknown - data unavailable" for `unknown`, never "Healthy"), an accessible name that contains that label, a visible reason, and no visual that belongs to another verdict, and the Summary_Bar SHALL show a separate Unknown count when any certificate is unknown.

**Validates: Requirements 2.7**

Property 9: Bug Condition - The web response and the MCP tools agree on the new verdict

_For any_ manifest scanned with the same data, the web route and the `scan_manifest` tool SHALL return the same verdict, Dead_Score and reasons per dependency, `scan_manifest` and `death_certificate` SHALL return `verdict` and `graveState` equal to `unknown` for the dependency of Property 2, and `scan_manifest` SHALL return `summary.unknown` equal to the number of such dependencies.

**Validates: Requirements 2.8, 3.6**

Property 10: Preservation - Fetched metadata is classified exactly as before

_For any_ `RiskSignals`, score and `latestVersion` where the metadata gap is `null` or absent, the fixed `classify` SHALL return a result deep-equal to the result of the original `classify`, and _for any_ collected data whose npm status is `ok` or `not_applicable`, or whose `resolvedVersion` is not `null`, the fixed `buildCertificate` SHALL produce a certificate deep-equal to the original one, preserving the verdict, reason, Dead_Score, score reasons and unknown-signal list.

**Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.7**

Property 11: Preservation - Client behavior outside the timeout gap

_For any_ request where the server finishes within 30 s, or the request fails by network error, HTTP status or malformed body, or the caller passes `timeoutMs`, the fixed `postScan` SHALL return the same outcome and message as the original `postScan`.

**Validates: Requirements 3.8**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct. File paths are relative to the workspace root.

#### Part 1: Client timeout

**File**: `components/scan/scan-client.ts`

1. Export the constant: `export const CLIENT_TIMEOUT_MS = 60_000;`.
2. Replace the comment with the reason: the browser waits as long as the route may take, so it never gives up before the server. Fix the `timeoutMs` doc comment ("default 30 s" becomes "default `CLIENT_TIMEOUT_MS`").
3. Keep the `timeoutMs` option, the `AbortSignal.timeout` call and every message. `CLIENT_MESSAGES.timeout` keeps its wording.

**File**: `app/api/scan/limits.test.ts` (extended, one place for all limit invariants)

1. Import `CLIENT_TIMEOUT_MS` from `@/components/scan/scan-client`.
2. New `describe("Property 1: the client waits as long as the server may take")` with three checks: `CLIENT_TIMEOUT_MS >= routeMaxDurationSeconds() * 1000`, `CLIENT_TIMEOUT_MS >= SCAN_DEADLINE_MS + 2 * REQUEST_TIMEOUT_MS + 5_000`, and `CLIENT_TIMEOUT_MS === 60_000`.
3. Add `clientTimeoutMs: 60_000` to the existing "pins the chosen values" object, and a `["CLIENT_TIMEOUT_MS", "60 s"]` entry to the steering table check.

The value equals the route limit, not more. At exactly 60 s the platform's cutoff and the client's abort coincide, and both end in the same user message.

#### Part 2: Unknown verdict

**File**: `lib/types.ts`

1. `export type Verdict = "dead" | "at-risk" | "unknown" | "healthy";`
2. `VERDICT_RANK`: `healthy: 0, unknown: 1, "at-risk": 2, dead: 3`. Update the comment to "healthy < unknown < at-risk < dead".
3. Add `export const VERDICTS: readonly Verdict[] = ["dead", "at-risk", "unknown", "healthy"];` and `export function isVerdict(value: unknown): value is Verdict`. `Object.keys(VERDICT_RANK)` is not used because it loses the `Verdict` type. A small test asserts that `VERDICTS` and the keys of `VERDICT_RANK` are the same set.
4. `SummaryTotals`: add `unknown: number`, between `atRisk` and `healthy`.
5. Doc comment on `DeathCertificate.verdict` and `verdictReason`: `unknown` means the npm lookup failed or found no such package, and the dependency could not be assessed; `deadScore` is then a lower bound from the known signals and is not a health score.

No new field is added to `DeathCertificate`. The shape of the JSON the API returns is unchanged apart from the new enum member and `summary.unknown`.

**File**: `lib/scoring/classify.ts`

1. Add and export the gap type and the gap derivation (pure, total):

```ts
export type MetadataGap = { cause: "not_found" | "timeout" | "rate_limited" | "error" };

export function metadataGapOf(
  npm: SourceStatus,
  resolvedVersion: string | null,
): MetadataGap | null { /* see isUnknownBug definition */ }
```

2. Change the signature to `classify(signals, score, latestVersion?, gap?: MetadataGap | null)`. Existing three-argument callers compile and behave as before.
3. Leave every existing branch as it is. Replace only the final `return { verdict: "healthy", ... }` with: if `gap` is non-null, return `{ verdict: "unknown", reason: unknownReason(gap.cause) }`, otherwise the existing healthy result.
4. `unknownReason(cause)` is an exhaustive map over the four causes and returns one of four fixed sentences. Three of them read "npm registry metadata is unavailable because <the request timed out | the registry rate limit was reached | the request failed>, so this dependency could not be assessed". The fourth, for `not_found`, is exactly "Not found on the npm registry (private, removed or misspelled package)".
5. Update the file header comment: the precedence is dead, then at-risk, then unknown, then healthy.

**File**: `lib/scan.ts`

1. In `buildCertificate`, compute `const gap = metadataGapOf(npm.status, state.resolvedVersion);` and pass it as the fourth argument to `classify`.
2. Nothing else changes. `collectDependency` keeps recording `osv` and `github` as `timeout` or `error` after an npm failure, so Data_Gaps and notices are unchanged.

**File**: `lib/summary.ts`

1. `buildSummary` counts with `const counts: Record<Verdict, number> = { dead: 0, "at-risk": 0, unknown: 0, healthy: 0 }` and `counts[certificate.verdict] += 1`. There is no `else`, so a verdict that is not in the record is a compile error.
2. Return `unknown: counts.unknown`. `sortCertificates` needs no code change; it follows `VERDICT_RANK`.

**File**: `lib/revived/types.ts`

1. `GraveState = "dead" | "at-risk" | "unknown" | "healthy" | "revived"`.

**File**: `lib/revived/registry.ts`

1. `resolveGraveState` returns `revived` only for `dead` or `at-risk` with a match; otherwise the verdict. Update the doc comment (it currently says "not healthy").

**File**: `lib/revived/summary.ts`

1. `buildGraveSummary` counts with a `Record<GraveState, number>` instead of the `if/else` chain, and returns `{ ...base, dead, atRisk, unknown, healthy, revived }`.

**File**: `lib/parsers/scan-result.ts` (new, pure)

1. `export function isScanResult(value: unknown): value is ScanResult`. It never throws. It checks the fields the UI reads without a guard:
   - the root is a plain object with a string `scanTime`, a `certificates` array, an `unscanned` array, a `rejected` array, a `dataGaps` array, and a `summary` object (counts inside `summary` are not read by the UI, which recomputes them, so they are not required);
   - each certificate has a string `name`, a `verdict` for which `isVerdict` is true, a finite number `deadScore`, a string `verdictReason`, string arrays `scoreReasons`, `unknownSignals` and `kinds`, an object `specifiers`, an array `vulnerabilities` of objects with string `id`, string `summary`, a known `severity` and a string or `null` `fixedVersion`, nullable strings and numbers for the date, version and count fields, and a `sources` object whose four values are valid `SourceStatus` strings;
   - each unscanned entry has `name`, `kinds` and `reason`; each data gap has a valid `source`, a valid `cause` and a numeric `affectedCount`.

**File**: `components/scan/scan-client.ts`

1. Replace `looksLikeScanResult` with `isScanResult` from `@/lib/parsers/scan-result`. A response that fails it returns `CLIENT_MESSAGES.badResponse`, as today.

**File**: `components/graveyard/UnknownGrave.tsx` (new)

1. A decorative 64 by 64 SVG: a flat grey mound with a dashed outline and a question mark. `aria-hidden="true"`, `focusable="false"`, same default size class as the other graves. Colors are greys from the Tailwind zinc scale. The verdict is carried by text in `Grave`, as for the other visuals.

**File**: `components/graveyard/drawer-format.ts`

1. `VERDICT_LABEL.unknown = "Unknown - data unavailable"`. This is the single source of the label.
2. Add the pure helper `unknownReasons(certificate): string[]`: the first item is `certificate.verdictReason`. When the npm source is `timeout`, `rate_limited` or `error` and the OSV and GitHub sources are not `ok`, a second item reads "Vulnerability, archive and maintenance checks depend on the npm result, so they could not run". For `not_found` there is no second item, because the first reason already says that nothing is published under the name, and `runScan` records OSV and GitHub as `not_applicable`. The `scoreReasons` follow, so partial signals that did arrive stay visible.

**File**: `components/graveyard/Grave.tsx`

1. Re-export the label map: `export { VERDICT_LABEL } from "./drawer-format";` and import it for local use, so the grave, the accessible name and the drawer share one string. The exported name and shape stay the same for existing imports.
2. `VERDICT_STYLE.unknown`: `border-dashed border-zinc-500 bg-zinc-900/70 text-zinc-100`. `BADGE_STYLE.unknown`: `bg-zinc-300 text-zinc-900`.
3. `Visual` becomes an exhaustive `switch` over `Verdict` with a final `never` check, and returns `<UnknownGrave />` for `unknown`.
4. For `unknown`: the reason shown and used for `aria-describedby` is `certificate.verdictReason`; the score line reads "Dead score unavailable" instead of "Dead score: 0"; the "Incomplete data" chip is omitted because the label already says it.
5. The accessible name stays `${name}, ${label}`, so it reads "next, Unknown - data unavailable". `data-verdict="unknown"` is set as for the other verdicts. The `revived` branch is untouched.

**File**: `components/graveyard/DeathCertificateDrawer.tsx`

1. The verdict line shows `VERDICT_LABEL[certificate.verdict]` (now "Unknown - data unavailable"). For `unknown`, the score span reads "Dead score unavailable".
2. For `unknown`, the section titled "Why this score" is titled "Why unknown" and lists `unknownReasons(certificate)`. Other verdicts are unchanged.

**File**: `components/graveyard/SummaryBar.tsx`

1. Add `<Stat label="Unknown (data unavailable)" value={String(summary.unknown)} />` after "At risk", rendered only when `summary.unknown > 0`, like "Unscanned". It is a separate `dt`/`dd` pair, not folded into any other count.

**File**: `components/graveyard/Graveyard.tsx`

1. No logic change. It already derives the Grave_State and the summary from the shared functions, so it picks up the new state through the types.

**File**: `lib/revived/revived.arbitraries.ts`

1. `arbVerdict` gains `"unknown"`, and the generated `sources` and `resolvedVersion` of `arbDeathCertificate` are left as they are (the arbitrary does not need to keep the verdict consistent with them).

**MCP**

**File**: `mcp/graveyard-mcp/src/tools/scan-manifest.ts`

1. `CompactCertificate.verdict` and `graveState` take the new members through the `Verdict` and `GraveState` types. `toCompact` needs no code change.
2. `summary` comes from `buildGraveSummary`, so it gains `unknown`.
3. `SCAN_MANIFEST_DESCRIPTION` adds one sentence: a dependency whose npm lookup failed or returned 404 is reported as `unknown`, never `healthy`.

**File**: `mcp/graveyard-mcp/src/tools/death-certificate.ts`

1. `shapeDeathCertificate` needs no code change; `graveState` comes from the updated resolver.
2. `DEATH_CERTIFICATE_DESCRIPTION` states that `verdict` and `graveState` can be `unknown` when the npm lookup failed or the package was not found, and that `deadScore` is then not a health score.

**File**: `mcp/graveyard-mcp/README.md`

1. `scan_manifest` example: add `"unknown": 0` to `summary`, between `atRisk` and `healthy`.
2. Replace "`graveState` is `dead`, `at-risk`, `healthy`, or `revived`" with the five values, and `dead + atRisk + healthy + revived + unscanned` with `dead + atRisk + unknown + healthy + revived + unscanned`.
3. Add a short "Unknown verdict" subsection after the `scan_manifest` description: when it applies (the npm lookup ended as `not_found`, `timeout`, `rate_limited` or `error` and no version resolved), that known evidence still wins, that it is never `revived`, that `deadScore` is a lower bound, and a three-line example certificate.
4. In the GitHub token section, replace the sentence "An unknown signal counts as zero in the dead score and never satisfies a classification condition, so a gap can hide a dead package but never invents one." with a version that adds: a dependency with no npm data is reported as `unknown` and not `healthy`.
5. In the "Host tool timeout" bullet, no change is needed. The web client timeout is documented in `tech.md`.

#### Steering

**File**: `.kiro/steering/product.md`

1. Add a row to the Theme table, after "At risk": `| Unknown | Grey grave | Not assessed: the npm registry lookup failed or the package was not found there, so no verdict can be given. Never shown as healthy |`.
2. Add a bullet to "Product principles": "Never show a safe verdict that no data supports. A dependency that could not be checked is shown as unknown, with the reason."
3. Add one line under the theme table: the plain-text label for the unknown state is "Unknown - data unavailable".

**File**: `.kiro/steering/tech.md`

1. Add a row to the limits table: `| Client scan timeout | 60 s | `CLIENT_TIMEOUT_MS` in `components/scan/scan-client.ts` | The browser waits as long as the scan route may take, so it never gives up before the server does. |`. The row must not mention any of the constants or paths that other rows use as markers (`PACKUMENT_TIMEOUT_MS`, `REQUEST_TIMEOUT_MS`, `SCAN_DEADLINE_MS`, `PACKUMENT_CONCURRENCY`, `DEFAULT_CONCURRENCY`, `app/api/scan/route.ts`), because `limits.test.ts` requires exactly one row per marker.
2. Extend the paragraph after the table: the test also checks that `CLIENT_TIMEOUT_MS` is at least the route `maxDuration` and at least the scan deadline plus two 5 s calls plus 5 s.
3. In rule 2, "Error state", add: a failed or empty npm lookup (including a 404) is never classified as healthy; classification returns `unknown` and the UI says so.

### Order of work

Each step leaves the tree compiling and the tests passing.

1. Write the exploratory tests (they fail on the current code) and the preservation tests (they pass on the current code), including the frozen copy of the old `classify`.
2. Part 1: constant, export, limits test, tech.md row.
3. Types (`Verdict`, `VERDICT_RANK`, `SummaryTotals`, `GraveState`, `VERDICTS`, `isVerdict`) together with every `Record<Verdict, ...>` map and the exhaustive counting in the summaries, because the compiler forces these to move together.
4. Classifier and `buildCertificate` wiring.
5. Resolver, `isScanResult` and `scan-client`.
6. Components.
7. MCP descriptions and README, then the steering files.
8. Update the tests that pin the old three-verdict sets (listed in the Testing Strategy), then run the full suite once.

## Testing Strategy

### Validation Approach

The strategy has two phases. First, surface counterexamples on the unfixed code to confirm the root cause. Then check that the fix works for all bug inputs and that nothing else changed. No test uses a live network. Part 1 uses the virtual clock fixture in `lib/clients/virtual-clock.fixture.ts`, because Node's own `AbortSignal.timeout` is not driven by fake timers. Part 2 uses injected client bundles that return `{ status: "not_found" | "timeout" | "rate_limited" | "error" }` and the scripted transports the MCP tests already use.

### Exploratory Bug Condition Checking

**Goal**: Show the failures on the unfixed code, and confirm or refute the root causes before changing anything.

**Test Plan**: Write the tests below first and run them on the unfixed code. They are expected to fail now and pass after the fix. Assertions on the new verdict use `expect<string>(certificate.verdict).toBe("unknown")`, so the file type-checks before the union is widened.

**Test Cases**:
1. **Slow server** (`components/scan/scan-client.timeout.test.ts`): with `useVirtualClock`, a `fetchImpl` that resolves a valid `ScanResult` after 42 s of virtual time and rejects when its `signal` aborts. `postScan` with no `timeoutMs` must return `ok: true` (will fail on unfixed code with "The scan took too long").
2. **Limit tie** (`app/api/scan/limits.test.ts`): `CLIENT_TIMEOUT_MS >= routeMaxDuration * 1000` (will fail on unfixed code: 30 000 against 60 000).
3. **Failed or missing npm lookup** (`lib/scan.unknown.test.ts`): `runScan` with a client bundle whose npm calls return `timeout`, then `rate_limited`, then `error`, then `not_found`. Expect verdict `unknown` and a reason that contains "npm registry" and the cause; for `not_found` the reason equals "Not found on the npm registry (private, removed or misspelled package)", and the OSV, GitHub and downloads clients are never called (will fail on unfixed code: `healthy`, "No abandonment signals").
4. **Deadline with npm pending** (`lib/scan.unknown.test.ts`): a never-settling npm request and a short deadline. Expect `unknown` (will fail on unfixed code).
5. **MCP** (`mcp/graveyard-mcp/src/tools/scan-manifest.test.ts`, `death-certificate.test.ts`): scripted transport with a failing registry. Expect `verdict` and `graveState` `unknown` and `summary.unknown === 1` (will fail on unfixed code).
6. **UI** (`components/graveyard/Grave.test.tsx`): a certificate with verdict `unknown`. Expect the label "Unknown - data unavailable" and no undisturbed-ground visual (will fail on unfixed code: the fall-through renders healthy ground and the label is `undefined`).
7. **Client parser** (`lib/parsers/scan-result.test.ts`): a response with `verdict: "mystery"` is rejected (will fail on unfixed code: accepted).
8. **Edge: known evidence with a gap** (`lib/scoring/classify.unknown.test.ts`): `classify` with `archived` known true and a gap returns `dead` (may fail on unfixed code only because the fourth argument does not exist; it must pass after the fix).

**Expected Counterexamples**:
- `postScan` returns the timeout message for a 42 s response, and `CLIENT_TIMEOUT_MS` is 30 000.
- `classify` returns `healthy` with every npm-fed signal unknown, and the certificate keeps `sources.npm` as `timeout` while the verdict says healthy.
- Possible other causes if these do not reproduce: the cache or `fetchJson` converting the failure into another status before `buildCertificate`, or the verdict being set somewhere other than `classify`. The reading of the code says neither happens.

### Fix Checking

**Goal**: For all inputs where the bug condition holds, the fixed code produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isClientTimeoutBug(input) DO
  result := postScan_fixed(input)
  ASSERT result.ok = true
END FOR

FOR ALL input WHERE isUnknownBug(input) DO
  cert := buildCertificate_fixed(input)
  ASSERT cert.verdict = "unknown"
  ASSERT cert.verdictReason mentions "npm registry" AND the cause of input.npm.status
  ASSERT cert.sources = statusesOf(input)
  ASSERT resolveGraveState(cert.verdict, matchRevival(registry, cert.name, cert.resolvedVersion)) = "unknown"
END FOR
```

### Preservation Checking

**Goal**: For all inputs where the bug condition does NOT hold, the fixed code produces the same result as the original code.

**Pseudocode:**
```
FOR ALL input WHERE NOT isUnknownBug(input) DO
  ASSERT classify_original(signals, score, latest) = classify_fixed(signals, score, latest, gapOf(input))
  ASSERT buildCertificate_original(input) = buildCertificate_fixed(input)
END FOR

FOR ALL request WHERE NOT isClientTimeoutBug(request) DO
  ASSERT postScan_original(request) = postScan_fixed(request)
END FOR
```

**Testing Approach**: Property-based testing, because the input space (signal combinations, source statuses, response shapes) is large and the preservation argument is "nothing else changed".

**Test Plan**: Before changing code, commit a frozen copy of the current `classify` as `lib/scoring/classify.legacy.fixture.ts` (test-only, never imported by production code). Write the differential properties against it, and run them on the unfixed code, where they pass trivially. Keep them after the fix.

**Test Cases**:
1. **classify differential**: for arbitrary signals, score, `latestVersion`, and a gap that is `null`, absent, or non-null (any of `not_found`, `timeout`, `rate_limited`, `error`) with known evidence, the fixed result equals the legacy result. Inputs with a non-null gap and no known evidence are the bug condition and are excluded; this now includes the `not_found` cause.
2. **Certificate differential**: for `runScan` over generated source results with npm `ok`, or with a resolved version, the certificates equal those from the previous implementation. Inputs with npm `not_found` are excluded, because they are now `unknown` and are covered by the fix checks. The existing haunted-example test (`lib/scan.haunted.test.ts`) and the preservation tests of the packument spec cover the recorded cases and must pass unchanged.
3. **Client outcomes**: network error, 4xx and 5xx, 429, malformed JSON, and a caller-supplied `timeoutMs` produce the same outcome and message as before.
4. **Data gaps**: `collectDataGaps` and `describeDataGap` output for a timed-out dependency and for a `not_found` dependency (one `npm: not_found` gap, none for the `not_applicable` sources) is identical before and after.

### Unit Tests

- `classify.unknown.test.ts`: the four reason sentences (three "metadata is unavailable" sentences and the exact not_found sentence); `metadataGapOf` for every `SourceStatus` and for a null and non-null `resolvedVersion`; precedence (archived with a gap gives dead; a score of 30 or more with a gap gives at-risk; clean OSV and GitHub data with a gap gives unknown); `ok` and `not_applicable` give no gap, and `not_found` gives `{ cause: "not_found" }` only without a resolved version.
- `scan.unknown.test.ts`: the examples in "Bug Details" through `runScan`, including a dependency listed twice, a dev and runtime specifier, and downloads `ok` with npm failed.
- `lib/summary.test.ts`: `unknown` counted apart; sort order dead, at-risk, unknown, healthy.
- `lib/revived/registry.test.ts` and `summary.test.ts`: `unknown` is not revived even with a match passed in.
- `lib/parsers/scan-result.test.ts`: the haunted-example result round-trips through `JSON.stringify` and is accepted; one case per rejected field.
- `components/graveyard/Grave.test.tsx`: label, accessible name "next, Unknown - data unavailable", reason, "Dead score unavailable", `data-verdict="unknown"`, no "Incomplete data" chip, the grey visual present and `aria-hidden`.
- `components/graveyard/DeathCertificateDrawer.test.tsx`: "Verdict: Unknown - data unavailable", the "Why unknown" heading and list.
- `components/graveyard/SummaryBar.test.tsx` (new): the Unknown stat appears only when the count is above 0 and holds the right number.
- `components/graveyard/Graveyard.timeout.test.tsx`: add that the grave of the timed-out `next` reads "Unknown - data unavailable" and is listed before a healthy grave.
- `components/scan/scan-client.timeout.test.ts`: 42 s answers `ok`; 61 s returns the timeout message; `AbortSignal.timeout` is called with 60 000; a caller `timeoutMs` still wins.
- Documentation drift test (`lib/unknown-docs.test.ts`): `product.md` contains the Unknown row and the exact label, `tech.md` contains the client timeout row, and the MCP README lists `unknown` among the `graveState` values.
- Updates to tests that pin the old vocabulary: `lib/types.test.ts` (`VERDICT_RANK`), `lib/scoring/classify.prop.test.ts` (closed set of verdicts), `lib/summary.prop.test.ts` and `lib/summary.test.ts` (partition sum), `lib/revived/grave-state.prop.test.ts` (Property 29 reads "verdict is dead or at-risk"), `lib/revived/summary.prop.test.ts`, `mcp/graveyard-mcp/src/tools/scan-summary.prop.test.ts`, `components/graveyard/Grave.test.tsx` (`VERDICT_LABEL` equality), `components/graveyard/DeathCertificateDrawer.test.tsx` (grave-state tables), `components/scan/ScanForm.test.tsx` and `app/page.test.tsx` (summary fixtures gain `unknown: 0`), and `lib/scan.packument-preservation.prop.test.ts` (the inline snapshot's summary gains `unknown: 0`).

### Property-Based Tests

Files follow the repo convention (`*.prop.test.ts`, fast-check, run through Vitest). Reuse `arbRiskSignals` from `lib/scoring/risk-signals.arbitraries.ts` and `arbDeathCertificate`, `arbRevivedRegistry` from `lib/revived/revived.arbitraries.ts`.

1. **Classification is total** (`lib/scoring/classify.unknown.prop.test.ts`, Property 3). Generate `arbRiskSignals`, an integer score 0 to 100 (with the edges 0, 29, 30, 69, 70, 100 weighted in), `latestVersion` as string, `null` or `undefined`, and a gap from `fc.option(fc.constantFrom("not_found", "timeout", "rate_limited", "error").map(cause => ({ cause })))`. Assert no throw, the verdict is in the closed four-element set, and the reason is a non-empty string.
2. **Unknown is never healthy** (same file, Property 4). Generate the same inputs with a non-null gap. Assert the verdict is not `healthy`. Add the equivalence "verdict is `unknown` if and only if the gap is non-null and the legacy verdict is `healthy`", which also proves Property 5's precedence: when the legacy verdict is dead or at-risk, the result equals the legacy result. At the certificate level (`lib/scan.unknown.prop.test.ts`), generate source results with npm drawn from `not_found`, `timeout`, `rate_limited`, `error` and arbitrary OSV, GitHub and downloads results, run `runScan` over an injected bundle, and assert the verdict is never `healthy` and, through `resolveGraveState`, the Grave_State is never `healthy`.
3. **No change for fetched metadata** (`lib/scoring/classify.legacy.prop.test.ts`, Property 10). Differential test of the fixed `classify` against `classify.legacy.fixture.ts` with `gap` generated as absent or `null`, and again with a non-null gap of any of the four causes, restricted to inputs whose legacy verdict is not `healthy` (a gap of cause `not_found` on a legacy `healthy` input is the bug condition and is excluded like the other causes). At the certificate level (`lib/scan.unknown.prop.test.ts`), generate `ok` npm metadata (arbitrary versions, dates, deprecation, maintainers, with and without a matching version) and compare against the same pipeline with the gap forced to `null`; the certificates must be deep-equal. `not_found` is not in this generator, because a 404 now yields `unknown` and no longer matches the old pipeline.
4. **`metadataGapOf` is exact** (same file as 1). Over every `SourceStatus` value (`ok`, `not_found`, `not_applicable`, `rate_limited`, `timeout`, `error`) and both a `null` and a non-null `resolvedVersion`, the result equals `{ cause: status }` for `not_found`, `timeout`, `rate_limited` and `error` with a `null` version, and equals `null` in every other combination; it never throws.
5. **Resolver and summaries** (extend `lib/revived/grave-state.prop.test.ts`, `lib/summary.prop.test.ts`, `lib/revived/summary.prop.test.ts`, Properties 5 and 6). With `arbVerdict` including `unknown`: `resolveGraveState` is total, returns `revived` if and only if the verdict is dead or at-risk and the match is not `null`, and returns `unknown` for `unknown`; the six counts sum to `totalDependencies`; `summary.unknown` equals the number of unknown certificates; `sortCertificates` is a permutation ordered by the new rank.
6. **Client parser** (`lib/parsers/scan-result.prop.test.ts`, Property 7). Valid results generated from `arbDeathCertificate` (verdict from all four) wrapped in a `ScanResult` are accepted after a JSON round trip; replacing one verdict with a string outside the set is rejected; `fc.anything()` and `fc.jsonValue()` never throw.
7. **Client timeout limits** (`components/scan/scan-client.timeout.prop.test.ts`, Properties 1 and 11). Generate a server delay from 0 to 70 000 ms and a body; with the virtual clock, `postScan` returns `ok: true` when the delay is below 60 000 ms and the timeout message when above; it never stays pending past `CLIENT_TIMEOUT_MS`; a generated caller `timeoutMs` overrides the default.
8. **Grave rendering** (`components/graveyard/Grave.unknown.prop.test.tsx`, Property 8). For `arbDeathCertificate` with each of the four verdicts (a small `numRuns`, because each run renders a component), assert the accessible name ends with the label for that verdict, the label text is on screen, a reason is on screen, and the label "Healthy" appears only when the verdict is `healthy`.
9. **Web and MCP agree** (extend `app/api/scan/mcp-parity.test.ts`, Property 9). Add a dependency whose registry request fails to the scripted fixture. Both the handler and `scan_manifest` return `unknown`, the MCP `graveState` is `unknown`, and `summary.unknown` is 1.

### Integration Tests

- **Handler** (`app/api/scan/handler.unknown.test.ts`): the Scan_Handler with a transport that makes the registry fail for one dependency returns HTTP 200 with that certificate's `verdict` `unknown` and `summary.unknown` of 1, and the response passes `isScanResult` after JSON parsing.
- **End to end in the page** (`app/page.test.tsx`): a mocked `fetch` returns a result that contains an unknown certificate. The page shows the grey grave, "Unknown - data unavailable", the Unknown count in the Summary_Bar, and opens the drawer with "Why unknown". A second case returns a response with an unrecognized verdict and shows the "unexpected response" message with no graveyard.
- **Revived interaction** (`components/graveyard/Graveyard.haunted-revived.test.tsx` or a new file): a scan of `ip@2.0.1` with the registry request failing, against the real generated registry, shows `unknown` and no Resurrection badge; with the request succeeding it still shows `revived`.
- **MCP** (`mcp/graveyard-mcp/src/server.test.ts` style, through the in-memory transport): `scan_manifest` and `death_certificate` against a failing scripted registry return the `unknown` verdict and Grave_State, and a notice for the npm gap.
- **Accessibility**: in the component tests, assert that the state is not conveyed by color alone: the label text, the dashed border class, and the visual being `aria-hidden` with the information in the accessible name. Check the badge and text color pairs against 4.5:1 (zinc-300 on zinc-900 and zinc-100 on the zinc-900 background are above 10:1). The dialog and focus-trap behavior of the drawer are covered by the existing drawer tests and are unchanged.
