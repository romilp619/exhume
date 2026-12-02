# npm Packument Timeout Bugfix Design

## Overview

Scanning a project that depends on popular packages (`next`, `typescript`, `react`, `react-dom`, `@types/node`, `tailwindcss`) reports the npm, OSV and GitHub sources of those packages as timed out, and each of them is classified "healthy" with no data behind it. The cause is size. The full npm registry document (packument) for `next` is about 31 MB uncompressed, `typescript` about 16 MB and `react` about 7 MB. Every packument request is bounded by the 5 s default per-request limit, and the whole scan by a 10 s deadline, so these documents cannot finish. Because OSV and GitHub depend on the npm result (version list and repository URL), they are recorded as timed out too. Several large documents also share the scan's single pool of 10 request slots with the small OSV, GitHub and download requests, so those small requests queue behind them and time out.

The fix has four parts, all in `lib/` so the web app and `graveyard-mcp` share them:

1. A longer, capped per-request limit for packument requests only (`PACKUMENT_TIMEOUT_MS = 30_000`).
2. A longer, capped scan deadline (`SCAN_DEADLINE_MS = 45_000`).
3. A separate concurrency limit for packument requests (`PACKUMENT_CONCURRENCY = 4`) that does not use the shared 10-slot pool, so small requests are never queued behind large documents.
4. A route `maxDuration` of 60 s, enough for the new deadline plus the manifest fetch that runs before it.

The steering file `.kiro/steering/tech.md` records the values and the reason for them. A reproduction test uses a generated large packument and a slow injected transport on a virtual clock, with no live network.

### Chosen values

| Setting | Old | New | Where it lives |
| --- | --- | --- | --- |
| Packument per-request timeout | 5 000 ms | **30 000 ms** | `PACKUMENT_TIMEOUT_MS` in `lib/clients/npm-registry.ts` |
| Other per-request timeout (OSV, GitHub, downloads) | 5 000 ms | 5 000 ms (unchanged) | `REQUEST_TIMEOUT_MS` in `lib/clients/http.ts` |
| Scan deadline | 10 000 ms | **45 000 ms** | `SCAN_DEADLINE_MS` in `lib/manifest-pipeline.ts` (used by `app/api/scan/handler.ts` and `mcp/graveyard-mcp`) |
| Packument concurrency | none (shared pool of 10) | **4**, separate from the shared pool | `PACKUMENT_CONCURRENCY` in `lib/scan.ts` |
| Shared request pool (non-packument) | 10 | 10 (unchanged) | `DEFAULT_CONCURRENCY` in `lib/scan.ts` |
| Route `maxDuration` | 30 s | **60 s** | `app/api/scan/route.ts` |

### Why these numbers

- **30 s per packument.** The registry serves gzip, and `fetch` decompresses it, so the limit applies to download plus decompression of up to about 31 MB of JSON. 30 s allows a sustained rate of about 1 MB/s of uncompressed JSON (roughly 0.2 MB/s on the wire for a typical 5:1 gzip ratio). That is a slow connection, yet the largest known document still completes. Anything slower is reported as `timeout`, which is the intended cap. A 30 s cap also leaves at least 15 s of the scan for the OSV and GitHub requests that follow the npm result.
- **4 packuments at once.** A typical Next.js project has about six documents of 5 MB or more, roughly 80 MB of JSON in total. Four at a time bounds peak memory and parse work (each 31 MB document becomes a JS heap object of well over 100 MB, so unbounded parallelism risks the serverless memory limit). It also leaves the registry link shared by at most four large transfers instead of every dependency. Four is also enough that a single slow document does not hold up the rest.
- **45 s deadline.** The longest dependency chain is one packument (up to 30 s) followed by OSV or GitHub (up to 5 s each, in parallel), which is 35 s. The extra 10 s covers queueing behind the packument limit and parsing. A 20 to 30 dependency Next.js project normally completes far sooner. The deadline stays a hard cap, and anything unsettled at 45 s is still recorded as `timeout`.
- **60 s route maximum.** The route first fetches `package.json` from GitHub (up to two 5 s calls, 10 s), then runs the 45 s scan. 45 + 10 = 55 s, plus 5 s of headroom for response assembly, gives 60 s. 60 s is also the highest value accepted on the default Vercel Hobby configuration, so it is the sensible cap. Raising any of the other numbers would require a plan with a higher limit, and this design does not do that.
- **MCP hosts.** `graveyard-mcp` uses the same `SCAN_DEADLINE_MS`. 45 s stays under the 60 s default tool-call timeout that common MCP hosts apply. A host configured with a shorter timeout will cut the call off first, which the README notes.

### Invariants between the numbers

These are asserted by a unit test (see Testing Strategy) so the values cannot drift apart.

```
PACKUMENT_TIMEOUT_MS  >  REQUEST_TIMEOUT_MS
SCAN_DEADLINE_MS      >= PACKUMENT_TIMEOUT_MS + REQUEST_TIMEOUT_MS + 10_000
maxDuration * 1000    >= SCAN_DEADLINE_MS + 2 * REQUEST_TIMEOUT_MS + 5_000
PACKUMENT_CONCURRENCY <= DEFAULT_CONCURRENCY
```

## Glossary

- **Bug_Condition (C)**: A scan includes at least one dependency whose packument cannot be downloaded within 5 s but can be within the new cap, or a scan where large packument work delays small requests past their own limits.
- **Property (P)**: Such a scan returns real npm, OSV and GitHub data for the dependency, keeps every request bounded, and does not delay small requests.
- **Preservation**: Behavior that must not change: 5 s limit for non-packument requests, deadline abort semantics, deduplication and caching, typed failures, validation, verdict parity between web and MCP.
- **Packument**: The full npm registry document for a package (`GET https://registry.npmjs.org/<name>`), containing every version.
- **Scan_Deadline**: The single abort signal covering one scan (`SCAN_DEADLINE_MS`).
- **PACKUMENT_TIMEOUT_MS**: The per-request limit for packument requests only.
- **PACKUMENT_CONCURRENCY**: The maximum number of packument requests in flight at once within one scan.
- **Shared pool**: The scan's existing FIFO limiter (`DEFAULT_CONCURRENCY = 10`) used for OSV, GitHub and download requests.
- **`fetchJson`**: The wrapper in `lib/clients/http.ts` that applies `AbortSignal.timeout`, the cache and typed failures. It already accepts a `timeoutMs` override.
- **`runScan`**: The orchestrator in `lib/scan.ts` that builds the per-scan context, the limiter and the deadline.
- **Virtual clock**: Test setup that fakes `setTimeout`, `Date` and `AbortSignal.timeout` so a 30 s scenario runs in milliseconds of real time.

## Bug Details

### Bug Condition

The bug manifests when a scan includes a dependency with a large packument. `createNpmClient().fetchNpmMetadata` calls `fetchJson` without a `timeoutMs`, so the packument shares the 5 s default. `createDeadline(10_000)` in `runScan` caps the whole scan at 10 s. All requests, large or small, run through one shared limiter of 10, so packuments occupy slots that small requests need.

**Formal Specification:**

```
FUNCTION isBugCondition(input)
  INPUT: input of type ScanInput { manifest, network }
         // network gives, for each URL, the time needed to download and
         // decompress its body (transferMs) and the size in bytes
  OUTPUT: boolean

  LET largeSlow = EXISTS d IN input.manifest.registryDependencies WHERE
                    input.network.transferMs(packumentUrl(d.name)) > 5_000
                    AND input.network.transferMs(packumentUrl(d.name)) <= 30_000
  LET deadlineHit = estimatedScanTime(input) > 10_000
                    AND estimatedScanTime(input) <= 45_000
  LET starvation = EXISTS r IN smallRequests(input.manifest) WHERE
                    queuedBehindPackuments(r) AND waitTime(r) + r.transferMs > 5_000

  RETURN largeSlow OR deadlineHit OR starvation
END FUNCTION
```

### Examples

- **`next` (about 31 MB), 40 Mbit/s link.** Download and parse take about 8 s. Expected: npm `ok`, OSV and GitHub `ok`. Actual: npm `timeout` at 5 s, OSV and GitHub `timeout`, verdict "healthy" with no data.
- **Exhume's own `package.json` (19 dependencies).** Expected: all 19 scored from real signals. Actual: 8 packages report timeout for all three sources: `next`, `react`, `react-dom`, `typescript`, `@types/node`, `tailwindcss`, `tsx`, `@testing-library/user-event`.
- **`tsx` (small packument).** Expected: `ok`. Actual: its npm request or its follow-up OSV request waits for a free slot while ten large documents hold the pool, then hits the 10 s scan deadline and is recorded as timeout.
- **Scan of 25 dependencies, 6 of them large.** Expected: finishes in roughly 20 s with every source settled. Actual: at 10 s the deadline aborts everything still in flight.
- **Packument slower than the cap (for example 60 s).** Expected, and unchanged in kind: npm `timeout`, OSV and GitHub `timeout`, verdict not presented as healthy-with-data (the existing "no data" handling, Req 2.5).

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**

- OSV, GitHub and npm downloads requests are still bounded by `REQUEST_TIMEOUT_MS = 5000` and return `timeout` when exceeded (3.1).
- Every request still passes `AbortSignal.timeout` to `fetch`, combined with the scan deadline signal via `AbortSignal.any` (3.2).
- At the scan deadline, in-flight requests are aborted, queued requests are skipped, and the result is assembled from what settled with the rest as `timeout` (3.3).
- Small packuments complete as fast as before and parse to the same `NpmMetadata` (3.4).
- In-flight deduplication by request key and the 1-hour TTL cache still apply, so package data is not refetched within a scan (3.5).
- `rate_limited`, `not_found`, `error` mapping and partial rendering are unchanged (3.6).
- Manifest and repo URL validation, size limits and URL encoding are unchanged (3.7).
- Scans without `GITHUB_TOKEN` still work and report incomplete GitHub data (3.8).
- The web route and `graveyard-mcp` return identical verdicts for the same data (3.9).
- All existing tests pass with no live network (3.10). Tests that pass explicit `deadlineMs: 10_000` keep passing, because the deadline is an option.
- Secrets are read only through `lib/env.ts` and never logged (3.11).

**Scope:**

All inputs where no packument takes between 5 s and 30 s to transfer, the scan finishes within 10 s, and small requests are never queued behind packuments are unaffected. This includes:

- Scans of small packages and cached packages.
- Failures of any kind other than the 5 s packument timeout (404, 429, network error, malformed JSON).
- Requests to OSV, GitHub and the downloads endpoint.

## Hypothesized Root Cause

1. **Single 5 s limit for every request kind.** `fetchNpmMetadata` calls `fetchJson` with no `timeoutMs`, so a 31 MB document gets the same bound as a 2 KB OSV response. This is confirmed by reading `lib/clients/npm-registry.ts` and `lib/clients/http.ts`; `fetchJson` already supports `timeoutMs` but nothing passes it.
2. **Scan deadline sized for small documents.** `SCAN_DEADLINE_MS = 10_000` cannot hold one 30 s packument plus the OSV and GitHub lookups that follow it.
3. **One shared limiter for all request kinds.** `createContext` wraps every request in one limiter of 10, so up to 10 packuments can be downloaded and parsed at once and consume every slot. Small requests wait in the FIFO queue, and if they wait long enough the deadline fires before they are sent. `await response.json()` on a large body also holds the event loop while it parses, which delays timers and other responses.
4. **Failure cascade by design.** When npm fails, `collectDependency` records OSV and GitHub as the same status because their inputs come from npm. This explains why all three sources fail together. It is correct behavior (Req 2.5, 3.6) and is not changed.
5. **Route `maxDuration = 30` is sized for the 10 s deadline** and would cut a 45 s scan off.
6. **Secondary risk: raw packuments are cached.** `fetchJson` stores the raw parsed JSON in the TTL cache before `parsePackument` reduces it. Once large documents succeed, up to several hundred MB of heap objects would be retained for an hour on a serverless instance. The fix stores the reduced `NpmMetadata` instead (see Fix Implementation, item 6).

Hypotheses 1 to 3 and 5 are each sufficient to cause timeouts on their own; the exploratory tests below separate them.

## Correctness Properties

Property 1: Bug Condition - Large packuments complete with real data

_For any_ scan input where the bug condition holds (isBugCondition returns true), the fixed `runScan` SHALL record the npm source of every dependency whose packument transfers within `PACKUMENT_TIMEOUT_MS` as `ok`, SHALL return real OSV and GitHub results for it, SHALL keep every request bounded by `AbortSignal.timeout` (30 s for packuments, never longer), SHALL fetch at most `PACKUMENT_CONCURRENCY` packuments at the same time, SHALL start small requests without waiting for packument slots, and SHALL report any source that exceeds its limit or the scan deadline as `timeout` rather than as a healthy verdict backed by data.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8**

Property 2: Preservation - Behavior outside the bug condition is unchanged

_For any_ scan input where the bug condition does NOT hold (isBugCondition returns false), the fixed code SHALL produce the same `ScanResult` as the original code, preserving the 5 s limit for OSV, GitHub and downloads requests, deadline abort semantics, deduplication and caching, typed failure mapping, validation, and identical verdicts between the web route and `graveyard-mcp`.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11**

Property 3: Configuration - Limits are consistent and documented

_For any_ build of the repository, the constants `PACKUMENT_TIMEOUT_MS`, `SCAN_DEADLINE_MS`, `PACKUMENT_CONCURRENCY` and the route `maxDuration` SHALL satisfy the invariants listed in the Overview, SHALL be the single values used by the web handler and `graveyard-mcp`, and SHALL appear in `.kiro/steering/tech.md` with the reason for each.

**Validates: Requirements 2.1, 2.3, 2.4, 2.6, 2.7**

## Fix Implementation

### Changes Required

Assuming the root cause analysis holds:

**File**: `lib/clients/npm-registry.ts`

**Function**: `createNpmClient` (`fetchNpmMetadata`)

1. **Add `PACKUMENT_TIMEOUT_MS`.** Export `PACKUMENT_TIMEOUT_MS = 30_000` with a comment giving the sizing (31 MB at about 1 MB/s). Pass `timeoutMs: PACKUMENT_TIMEOUT_MS` to the `fetchJson` call for the packument only. `fetchWeeklyDownloads` keeps the default 5 s.
2. **Pass the reducer.** The packument call passes `reduce: parsePackument` so the reduced `NpmMetadata`, not the raw document, is cached (see item 6 under `http.ts`).

**File**: `lib/clients/http.ts`

**Function**: `fetchJson` and `FetchJsonOptions`

6. **Optional `reduce` hook (additive).** Add `reduce?: (data: unknown) => T | null` to `FetchJsonOptions`. When present, `fetchJson` applies it to the parsed body before caching and returns the reduced value; a `null` result becomes `{ status: "error" }`. The npm client passes `parsePackument` so the 31 MB object is garbage collected after parsing and only `NpmMetadata` is cached. Without the option, behavior is unchanged. The call signature stays compatible, and `REQUEST_TIMEOUT_MS` stays 5000.

**File**: `lib/scan.ts`

**Function**: `createContext`, `ScanOptions`, `runScan`

3. **Separate packument limiter.** Export `PACKUMENT_CONCURRENCY = 4`. `createContext` builds a second limiter and `request` gains a `lane: "packument" | "shared"` argument (default `"shared"`). The npm packument call in `collectDependency` uses `lane: "packument"`. Downloads, OSV and GitHub use the shared pool. A packument therefore never occupies a shared slot, so small requests start immediately. Deduplication by key, the `signal.aborted` check before sending, and the catch-to-`error` mapping stay identical for both lanes.
4. **Option for tests.** Add optional `packumentConcurrency?: number` to `ScanOptions` (default `PACKUMENT_CONCURRENCY`), normalized by the same function as `concurrency`.
5. **Update comments** that say "10_000 in production".

**File**: `lib/manifest-pipeline.ts`

7. **Deadline.** Set `SCAN_DEADLINE_MS = 45_000` and update its comment. `app/api/scan/handler.ts` and `mcp/graveyard-mcp/src/server.ts` already import this constant, so both pick it up without edits.

**File**: `app/api/scan/route.ts`

8. **Route duration.** Set `export const maxDuration = 60;` (a literal, because Next.js reads it statically and does not allow an imported value) and update the comment: "45 s Scan_Deadline + manifest fetch (two 5 s GitHub calls) + 5 s headroom". A unit test reads the file and checks the literal against `SCAN_DEADLINE_MS`.

**File**: `.kiro/steering/tech.md`

9. **Document the values.** Under rule 2 (timeouts), add a "Timeouts and limits" table with the values from the Overview and one sentence of reasoning each, and state that the packument limit is the only per-request limit above 5 s and that the invariants are enforced by a test.

**File**: `mcp/graveyard-mcp/README.md`

10. **Deadline paragraph.** Replace "10 000 ms" with 45 000 ms, mention the 30 s packument limit and the packument concurrency, and note that hosts with a tool timeout under 45 s will cut the call first.

**Out of scope.** No change to the verdict logic, to the cascade of OSV and GitHub statuses after an npm failure, to request headers, or to how the registry is queried (the abbreviated document is still about 25 MB for `next`, and `/<name>/<range>` is not resolved by the registry).

## Testing Strategy

### Validation Approach

First surface counterexamples on the unfixed code with tests that use a generated large packument and a slow injected transport on a virtual clock. Then run the same tests after the fix, and run the existing suite to check preservation. No test touches the network (Req 3.10).

### Test fixtures and helpers

Placed next to the code under test, following the repo's naming (`*.test.ts`, `*.prop.test.ts`).

- **`buildLargePackument({ name, versions, bytesApprox })`** (in a shared test helper, for example `lib/clients/large-packument.fixture.ts`). Generates a valid packument object in memory: `versions`, `time`, `dist-tags`, `maintainers`, `repository` (a `github.com` URL), with per-version padding (long `description`, `readme`, `dependencies` maps) until the serialized size reaches the target. Nothing is committed; the 31 MB fixture is generated at test time, and a 31 MB case is used only in the single reproduction test. Other tests use 2 to 5 MB documents to keep runs fast.
- **`createSlowTransport({ routes, clock })`**. A `Transport` that serves each route after `latencyMs` of virtual time and delivers the body as a `ReadableStream` whose chunks are released at `bytesPerSecond`. It listens to `init.signal` and rejects with an `AbortError` (or errors the stream) when aborted, as real `fetch` does. It records, per request, the URL, start time, end time, and the number of packument requests in flight, so tests can assert concurrency and start delays.
- **`useVirtualClock()`**. Calls `vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] })` and replaces `AbortSignal.timeout` with an implementation built on an `AbortController` and the faked `setTimeout`, so the 30 s and 45 s limits run on the virtual clock. Tests advance time with `vi.advanceTimersByTimeAsync`. It restores everything in `afterEach`. This works with `runScan`, whose deadline already uses `setTimeout` and `AbortSignal.any`.
- Small routes (OSV `POST https://api.osv.dev/v1/query`, GitHub repo, downloads) are served from the existing `createCountingTransport` or the same slow transport with 100 to 300 ms latency and a few KB of body.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Write tests in `lib/scan.packument-timeout.test.ts` that run `runScan` with the default `SCAN_DEADLINE_MS` and the default clients over the slow transport, then assert real data for the large packages. Run them on the UNFIXED code to observe failures and understand the root cause.

**Test Cases**:

1. **Single 31 MB packument, 8 s transfer**: manifest with `next` only; assert npm, OSV and GitHub are `ok` (will fail on unfixed code: npm `timeout` at 5 s, OSV and GitHub `timeout`).
2. **Exhume-shaped manifest**: 19 dependencies, 8 with 5 to 31 MB packuments at 4 to 12 s of transfer, 11 small; assert no source is `timeout` (will fail on unfixed code at the 10 s deadline).
3. **Starvation of small requests**: 12 large packuments plus 3 small dependencies on the default pool of 10; assert the small dependencies' OSV request starts within 1 s of its npm result (will fail on unfixed code: it waits for a free slot behind packuments).
4. **Deadline arithmetic**: a 20 s packument followed by OSV and GitHub at 300 ms; assert the scan finishes with all sources `ok` (will fail on unfixed code at the 10 s deadline, which isolates root cause 2 from root cause 1 when run with a per-request override).
5. **Packument slower than the cap (edge case)**: a 60 s transfer; assert the npm source is `timeout` at 30 s after the fix, and that OSV and GitHub are `timeout` and the verdict is not a data-backed healthy one (passes in kind on unfixed code, and guards the cap after the fix).

**Expected Counterexamples**:

- npm source `timeout` at exactly 5 s of virtual time, with OSV and GitHub `timeout`.
- Small requests recorded as starting only after packument requests finish.
- Possible causes: uniform per-request limit, short scan deadline, shared pool, as listed in Hypothesized Root Cause. If test case 3 passes on unfixed code, root cause 3 is refuted and item 3 of the fix is re-evaluated.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed code produces the expected behavior.

**Pseudocode:**

```
FOR ALL input WHERE isBugCondition(input) DO
  result := runScan_fixed(input.manifest, input.options)
  ASSERT FOR EACH d IN input.manifest WHERE transferMs(d) <= 30_000:
           result.cert(d).sources.npm = "ok"
           AND result.cert(d).sources.osv IN {"ok", "not_applicable", "not_found"}
         AND maxPackumentsInFlight(input.network.log) <= PACKUMENT_CONCURRENCY
         AND FOR EACH r IN smallRequests: startDelay(r) <= 1_000 ms of virtual time
         AND FOR EACH packument request p: duration(p) <= 30_000
         AND result completes by 45_000 ms of virtual time
         AND FOR EACH d WHERE transferMs(d) > 30_000:
               result.cert(d).sources.npm = "timeout" AND result.cert(d).verdict is not backed by data
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed code produces the same result as the original code.

**Pseudocode:**

```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT runScan_original(input) = runScan_fixed(input)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:

- It generates many manifests and failure mixes automatically.
- It catches combinations (duplicate packages, mixed failures, cache hits) that hand-written cases miss.
- It gives a strong guarantee that outside the bug condition the result does not change.

**Test Plan**: Observe behavior on UNFIXED code first, then capture it. Because the original code is replaced, preservation is checked two ways: the existing suite (`scan.test.ts`, `scan.haunted.test.ts`, `http.test.ts`, `npm-registry*.test.ts`, `handler.test.ts`, `mcp-parity.test.ts`) runs unchanged, and a new property test fixes `deadlineMs` and the transports to the pre-fix regime (small documents, no packument over 5 s) and compares results against recorded outputs from the unfixed code.

**Test Cases**:

1. **Non-packument limit**: Observe that a 6 s OSV or GitHub response yields `timeout` on unfixed code, then assert it still does after the fix; the 5 s `AbortSignal.timeout` spy still sees 5000 for those calls and 30000 only for packuments.
2. **Deadline semantics**: Observe that with `deadlineMs` set to a small value, in-flight requests abort, queued ones are skipped and partial results are assembled; assert the same after the fix.
3. **Deduplication and caching**: Observe that a package listed as both runtime and dev dependency causes one packument request, and that a second scan within the TTL causes none; assert the same, and assert the cached value is the `NpmMetadata` (the `reduce` hook) and produces an identical certificate.
4. **Typed failures**: Observe 404, 429, network error and malformed JSON on packument and other requests (fast-check over status codes and bodies); assert identical `Fetched` results.
5. **Web and MCP parity**: Run the existing `mcp-parity.test.ts` with the new defaults and assert identical verdicts.

### Unit Tests

- `npm-registry.test.ts`: `fetchNpmMetadata` passes 30 000 to `AbortSignal.timeout`, and `fetchWeeklyDownloads` passes 5000. `PACKUMENT_TIMEOUT_MS` is 30 000.
- `http.test.ts`: the `reduce` hook is applied before caching, a `null` reduction yields `error`, and no hook keeps current behavior. The default `REQUEST_TIMEOUT_MS` stays 5000.
- `scan.test.ts`: `PACKUMENT_CONCURRENCY` is 4; a packument never holds a shared slot (10 packuments in flight, a small request still starts immediately); at most 4 packuments are in flight; the lane does not break deduplication or the deadline skip.
- `manifest-pipeline.test.ts`: update the existing assertion to `SCAN_DEADLINE_MS === 45_000`.
- `app/api/scan/limits.test.ts` (new): reads `route.ts`, extracts the `maxDuration` literal and asserts the invariants from the Overview. Reads `.kiro/steering/tech.md` and asserts it contains each of the four values.
- `mcp/graveyard-mcp`: a test that the server's default `deadlineMs` equals `SCAN_DEADLINE_MS`.

### Property-Based Tests

- `scan.packument-timeout.prop.test.ts`: generate manifests of 1 to 30 dependencies with fast-check, each with a transfer time between 0 and 60 s, and assert: every packument that transfers within 30 s is `ok`, every one over 30 s is `timeout`, in-flight packuments never exceed 4, small requests start within 1 s of becoming ready, and the scan ends by 45 s of virtual time.
- Monotonicity: increasing a packument's transfer time never turns a `timeout` into `ok`.
- Preservation property from the Preservation Checking section (arbitrary failure mixes, duplicates, cache hits).
- Invariants: for any value of `packumentConcurrency` from 1 to 20 supplied through the option, the limiter never exceeds it.

### Integration Tests

- **Reproduction test (large fixture, slow transport, no live network).** Generate the `next`-sized packument (about 31 MB serialized) with `buildLargePackument`, serve it over `createSlowTransport` at a rate that takes 8 s of virtual time, together with 18 other dependencies, and run `runScan` with defaults through `createClientBundle({ transport })`. It fails on the unfixed code (npm `timeout`, cascade, "healthy" with no data) and passes after the fix. The assertion also checks that the small OSV, GitHub and downloads requests finished within their own 5 s limit while the large documents were still downloading.
- **Route test.** Call the scan handler with the injected slow transport and assert the response contains data for the large packages and that `maxDuration >= 60`.
- **Haunted example regression.** `scan.haunted.test.ts` and `Graveyard.haunted-revived.test.tsx` pass unchanged.
- **UI check.** A result with a timed-out source still shows the plain-text "timed out" reason and no healthy-with-data verdict, so users can see the gap (Req 2.5).
- **Wall-clock note.** The virtual clock does not measure the real cost of `JSON.parse` on a 31 MB document, so the test cannot prove event-loop blocking is gone. It proves the structural guarantee: small requests are not queued behind packuments. Real parse time is bounded by the 4-document concurrency limit. It should be measured once manually on a 31 MB document and the result noted in `tech.md`.
