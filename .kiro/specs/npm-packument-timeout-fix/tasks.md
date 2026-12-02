# Implementation Plan

- [ ] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Large packuments time out and starve small requests
  - **CRITICAL**: This test MUST FAIL on unfixed code. Failure confirms the bug exists.
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior. It validates the fix when it passes after implementation.
  - **GOAL**: Surface counterexamples that show the bug exists and separate the root causes (uniform 5 s limit, 10 s scan deadline, shared pool of 10)
  - **Scoped PBT Approach**: The bug is deterministic on a virtual clock, so scope the property to concrete failing cases: packument transfer time between 5 s and 30 s, and 12 large packuments queued in front of small requests
  - Add test helpers next to the code, with no live network and nothing large committed:
    - `lib/clients/large-packument.fixture.ts` with `buildLargePackument({ name, versions, bytesApprox })`, which generates a valid packument (`versions`, `time`, `dist-tags`, `maintainers`, `repository` with a `github.com` URL) padded to the target size at test time
    - `createSlowTransport({ routes, clock })`, a `Transport` that serves each route after `latencyMs` of virtual time and streams the body at `bytesPerSecond`. It rejects with an `AbortError` when `init.signal` aborts, and records per request the URL, start time, end time and the number of packument requests in flight
    - `useVirtualClock()`, which fakes `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval` and `Date`, replaces `AbortSignal.timeout` with a version built on the faked `setTimeout`, and restores everything in `afterEach`
  - Write `lib/scan.packument-timeout.test.ts`, which runs `runScan` with the default `SCAN_DEADLINE_MS` and clients from `createClientBundle({ transport })` over the slow transport:
    - Case 1: manifest with `next` only, a 31 MB packument that takes 8 s to transfer. Assert npm, OSV and GitHub are `ok`.
    - Case 2: Exhume-shaped manifest of 19 dependencies, 8 with 5 to 31 MB packuments (4 to 12 s transfer) and 11 small. Assert no source is `timeout`.
    - Case 3: 12 large packuments plus 3 small dependencies. Assert each small dependency's OSV request starts within 1 s of its npm result, and that at most 4 packuments are in flight.
    - Case 4: a 20 s packument followed by OSV and GitHub at 300 ms. Assert the scan finishes with all sources `ok`.
    - Case 5 (edge case): a 60 s packument. Assert npm is `timeout` at 30 s, OSV and GitHub are `timeout`, and the verdict is not a healthy verdict backed by data. This case may pass in kind on unfixed code and guards the cap after the fix.
  - Add the 31 MB reproduction test (`next`-sized, 8 s virtual transfer, 18 other dependencies, defaults). It also asserts that the OSV, GitHub and downloads requests finished within their own 5 s limit while the large documents were still downloading.
  - Run with `vitest --run lib/scan.packument-timeout.test.ts` on UNFIXED code
  - **EXPECTED OUTCOME**: Cases 1 to 4 and the reproduction test FAIL (npm `timeout` at 5 s of virtual time, OSV and GitHub `timeout`, small requests starting only after packuments finish)
  - Document the counterexamples found. If case 3 passes on unfixed code, root cause 3 (shared pool) is refuted and task 3.3 must be re-evaluated.
  - Mark the task complete when the tests are written, run, and the failures are documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.8_

- [ ] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Behavior outside the bug condition is unchanged
  - **IMPORTANT**: Follow the observation-first methodology
  - Observe on UNFIXED code, for inputs where `isBugCondition` is false (small documents, no packument over 5 s, scan under 10 s, small requests not queued behind packuments):
    - A 6 s OSV or GitHub response yields `timeout`, and the `AbortSignal.timeout` spy sees 5000 for those calls
    - With a small `deadlineMs`, in-flight requests abort, queued ones are skipped, and a partial result is assembled with the rest as `timeout`
    - A package listed as both runtime and dev dependency causes one packument request, and a second scan within the TTL causes none
    - 404, 429, network error and malformed JSON map to `not_found`, `rate_limited`, `error` and `error` for packument and other requests
    - A scan without `GITHUB_TOKEN` still works and reports incomplete GitHub data
  - Write `lib/scan.packument-preservation.prop.test.ts` with fast-check. Fix `deadlineMs` to 10_000 and use the counting transport so no packument exceeds 5 s:
    - Arbitrary manifests of 1 to 30 dependencies with duplicates, mixed failure statuses and cache hits produce results equal to the outputs recorded from the unfixed code (record them as inline snapshots or stored expected values before the fix)
    - Arbitrary status codes and bodies produce identical typed `Fetched` results
    - The certificate built from a small packument is identical, including versions, publish dates, deprecation, maintainers and repository URL
  - Add example tests for the five observations above in `lib/clients/http.test.ts`-style cases where they are not already covered
  - Run the new tests and the existing suite on UNFIXED code with `vitest --run`
  - **EXPECTED OUTCOME**: Tests PASS (this confirms the baseline behavior to preserve)
  - Mark the task complete when the tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11_

- [ ] 3. Fix for npm packument timeouts, short scan deadline and shared request pool

  - [ ] 3.1 Add the optional `reduce` hook to `fetchJson`
    - In `lib/clients/http.ts`, add `reduce?: (data: unknown) => T | null` to `FetchJsonOptions`
    - Apply it to the parsed body before caching and return the reduced value. A `null` result becomes `{ status: "error" }`.
    - Without the option, behavior is unchanged. Keep `REQUEST_TIMEOUT_MS` at 5000 and the call signature compatible.
    - _Bug_Condition: isBugCondition(input) where the raw packument (up to about 31 MB) is retained in the TTL cache_
    - _Expected_Behavior: only the reduced `NpmMetadata` is cached; the raw document can be garbage collected_
    - _Preservation: calls without `reduce` return and cache exactly what they did before_
    - _Requirements: 2.2, 3.4, 3.5, 3.6_

  - [ ] 3.2 Add the packument timeout to the npm client
    - In `lib/clients/npm-registry.ts`, export `PACKUMENT_TIMEOUT_MS = 30_000` with a comment giving the sizing (31 MB at about 1 MB/s)
    - Pass `timeoutMs: PACKUMENT_TIMEOUT_MS` and `reduce: parsePackument` to the packument `fetchJson` call only
    - Leave `fetchWeeklyDownloads` on the default 5 s limit
    - _Bug_Condition: isBugCondition(input) where transferMs(packumentUrl) is greater than 5_000 and at most 30_000_
    - _Expected_Behavior: npm `ok` for packuments within 30 s, `timeout` beyond it, always bounded by `AbortSignal.timeout`_
    - _Preservation: OSV, GitHub and downloads keep the 5 s limit_
    - _Requirements: 2.1, 2.2, 2.5, 3.1, 3.2_

  - [ ] 3.3 Add a separate packument limiter to the scan
    - In `lib/scan.ts`, export `PACKUMENT_CONCURRENCY = 4`
    - Build a second limiter in `createContext`, and give `request` a `lane: "packument" | "shared"` argument that defaults to `"shared"`
    - Use `lane: "packument"` for the npm packument call in `collectDependency`. Downloads, OSV and GitHub stay on the shared pool of 10 (`DEFAULT_CONCURRENCY`).
    - Add optional `packumentConcurrency?: number` to `ScanOptions`, normalized by the same function as `concurrency`
    - Keep deduplication by key, the `signal.aborted` check before sending and the catch-to-`error` mapping identical for both lanes
    - Update the "10_000 in production" comment
    - _Bug_Condition: isBugCondition(input) where queuedBehindPackuments(r) and waitTime(r) + r.transferMs is greater than 5_000_
    - _Expected_Behavior: at most `PACKUMENT_CONCURRENCY` packuments in flight; small requests start without waiting for packument slots_
    - _Preservation: deduplication, deadline skip and error mapping behave as before_
    - _Requirements: 2.4, 3.3, 3.5_

  - [ ] 3.4 Raise the scan deadline
    - In `lib/manifest-pipeline.ts`, set `SCAN_DEADLINE_MS = 45_000` and update its comment
    - Confirm `app/api/scan/handler.ts` and `mcp/graveyard-mcp/src/server.ts` import the constant and need no other edit
    - _Bug_Condition: isBugCondition(input) where estimatedScanTime(input) is greater than 10_000 and at most 45_000_
    - _Expected_Behavior: scans finish with settled sources; anything unsettled at 45 s is recorded as `timeout`_
    - _Preservation: deadline abort semantics (in-flight aborted, queued skipped, partial result)_
    - _Requirements: 2.3, 3.3_

  - [ ] 3.5 Raise the route `maxDuration`
    - In `app/api/scan/route.ts`, set `export const maxDuration = 60;` as a literal, because Next.js reads it statically
    - Update the comment to "45 s Scan_Deadline + manifest fetch (two 5 s GitHub calls) + 5 s headroom"
    - _Bug_Condition: route maxDuration (30 s) is below the new scan deadline plus the manifest fetch_
    - _Expected_Behavior: maxDuration * 1000 >= SCAN_DEADLINE_MS + 2 * REQUEST_TIMEOUT_MS + 5_000_
    - _Requirements: 2.6_

  - [ ] 3.6 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Large packuments complete with real data
    - **IMPORTANT**: Re-run the SAME tests from task 1. Do NOT write new tests.
    - Run `vitest --run lib/scan.packument-timeout.test.ts`
    - **EXPECTED OUTCOME**: Tests PASS (confirms the bug is fixed). Case 5 shows npm `timeout` at 30 s and no data-backed healthy verdict.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8_

  - [ ] 3.7 Verify preservation tests still pass
    - **Property 2: Preservation** - Behavior outside the bug condition is unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2. Do NOT write new tests.
    - Run `vitest --run lib/scan.packument-preservation.prop.test.ts`
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11_

- [ ] 4. Update existing tests for the new values
  - `lib/manifest-pipeline.test.ts`: change the assertion to `SCAN_DEADLINE_MS === 45_000`
  - `lib/clients/npm-registry.test.ts`: assert `PACKUMENT_TIMEOUT_MS` is 30 000, `fetchNpmMetadata` passes 30 000 to `AbortSignal.timeout`, and `fetchWeeklyDownloads` passes 5000
  - `lib/clients/http.test.ts`: assert the `reduce` hook runs before caching, a `null` reduction yields `error`, no hook keeps current behavior, and `REQUEST_TIMEOUT_MS` stays 5000
  - `lib/scan.test.ts`: assert `PACKUMENT_CONCURRENCY` is 4, a packument never holds a shared slot (10 packuments in flight, a small request still starts immediately), at most 4 packuments are in flight, and the lane keeps deduplication and the deadline skip. Keep `DEADLINE_MS = 10_000` where tests pass it explicitly.
  - Check `app/api/scan/handler.test.ts`, `app/api/scan/mcp-parity.test.ts`, `lib/scan.haunted.test.ts` and `mcp/graveyard-mcp/src/tools/network-call.test.ts` for assumptions about the 10 s deadline, and update only what the new defaults break
  - _Requirements: 2.1, 2.3, 2.4, 2.6, 3.1, 3.10_

- [ ] 5. Update documentation
  - [ ] 5.1 Update steering `tech.md`
    - In `.kiro/steering/tech.md` under rule 2, add a "Timeouts and limits" table with the packument timeout (30 s), other per-request timeout (5 s), scan deadline (45 s), packument concurrency (4), shared pool (10) and route `maxDuration` (60 s), with one sentence of reasoning for each
    - State that the packument limit is the only per-request limit above 5 s and that a test enforces the invariants
    - Add a note with the manually measured parse time of a 31 MB document (run it once, since the virtual clock cannot measure it)
    - _Requirements: 2.7_

  - [ ] 5.2 Update the `graveyard-mcp` README
    - In `mcp/graveyard-mcp/README.md`, replace "10 000 ms" in the Deadline paragraph with 45 000 ms
    - Mention the 30 s packument limit and the packument concurrency of 4
    - Note that hosts with a tool timeout under 45 s will cut the call off first
    - _Requirements: 2.3, 2.7_

  - [ ] 5.3 Update the root README if it lists scan limits
    - The root `README.md` currently has no timeout or deadline text, so add a short "Scan limits" note only if one exists by now. Otherwise skip this sub-task and record that in the commit message.
    - _Requirements: 2.7_

- [ ] 6. Write limit consistency and extra property tests
  - **Property 3: Configuration** - Limits are consistent and documented
  - Add `app/api/scan/limits.test.ts`:
    - Read `route.ts`, extract the `maxDuration` literal, and assert `maxDuration * 1000 >= SCAN_DEADLINE_MS + 2 * REQUEST_TIMEOUT_MS + 5_000`
    - Assert `PACKUMENT_TIMEOUT_MS > REQUEST_TIMEOUT_MS`
    - Assert `SCAN_DEADLINE_MS >= PACKUMENT_TIMEOUT_MS + REQUEST_TIMEOUT_MS + 10_000`
    - Assert `PACKUMENT_CONCURRENCY <= DEFAULT_CONCURRENCY`
    - Read `.kiro/steering/tech.md` and assert it contains each of the four values (30 s, 45 s, 4, 60 s)
  - Add a test in `mcp/graveyard-mcp` that the server's default `deadlineMs` equals `SCAN_DEADLINE_MS`, and one that `app/api/scan/handler.ts` uses the same constant
  - Add `lib/scan.packument-timeout.prop.test.ts` with fast-check:
    - Manifests of 1 to 30 dependencies with transfer times of 0 to 60 s: every packument that transfers within 30 s is `ok`, every one over 30 s is `timeout`, in-flight packuments never exceed 4, small requests start within 1 s of becoming ready, and the scan ends by 45 s of virtual time
    - Monotonicity: increasing a packument's transfer time never turns a `timeout` into `ok`
    - For any `packumentConcurrency` from 1 to 20 passed through the option, in-flight packuments never exceed it
  - Add a route test that calls the scan handler with the injected slow transport and asserts the response has data for the large packages
  - Add a UI check that a result with a timed-out source still shows the plain-text "timed out" reason and no healthy-with-data verdict
  - Confirm `scan.haunted.test.ts`, `Graveyard.haunted-revived.test.tsx` and `mcp-parity.test.ts` pass unchanged
  - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.9, 3.10_

- [ ] 7. Checkpoint - Ensure all tests pass
  - Run `vitest --run` for the whole workspace (single run, never watch mode) and confirm no test uses live network
  - Ensure all tests pass, ask the user if questions arise.
