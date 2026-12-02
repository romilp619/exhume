# Bugfix Requirements Document

## Introduction

Scanning Exhume's own root `package.json`, through the web app or the `graveyard-mcp` `scan_manifest` tool, reports 8 of 19 dependencies as "timed out" for all three sources (npm, OSV and GitHub). The affected packages are `next`, `react`, `react-dom`, `typescript`, `@types/node`, `tailwindcss`, `tsx` and `@testing-library/user-event`. Each of them is classified "healthy" with no data behind the verdict, so a dead or vulnerable dependency can be reported as safe.

The measured cause is the size of the npm registry documents for popular packages. The full document for `next` is about 31 MB uncompressed, `typescript` about 16 MB and `react` about 7 MB. `@types/node`, `tailwindcss` and `react-dom` are several MB each. The abbreviated install document is still about 25 MB for `next`, and the registry does not resolve semver ranges on `/<name>/<range>`, so a smaller per-version request is not available. Downloading and parsing these documents does not fit in the 5 s per-request limit or the 10 s scan deadline. The JSON parsing also delays the small OSV, GitHub and download requests that run at the same time. A failed npm lookup then marks the OSV and GitHub results for that package as timed out, which explains why all three sources fail together.

The fix lives in `lib/` so the web app and `graveyard-mcp` both benefit. It must keep every timeout bounded and keep all existing tests passing, with no live network in tests.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN a manifest includes a dependency whose npm registry document is very large (for example `next`, `typescript`, `react`, `react-dom`, `@types/node` or `tailwindcss`) THEN the system aborts the npm request at the 5 s per-request limit and records the npm source as timed out.

1.2 WHEN the npm lookup for a dependency times out THEN the system also records the OSV and GitHub sources for that dependency as timed out, so no source has data for the package.

1.3 WHEN a typical Next.js project of about 20 to 30 dependencies is scanned THEN the system reaches the 10 s scan deadline before the large npm requests finish, and every request still unsettled is recorded as timed out.

1.4 WHEN several large npm documents are downloaded and parsed at the same time THEN the system lets that work delay the small OSV, GitHub and download requests running in the same scan, which causes those requests to time out as well (this is how `tsx` and `@testing-library/user-event` time out).

1.5 WHEN every source for a dependency is timed out THEN the system classifies the dependency as "healthy" with no data, and the result shows a safe verdict that nothing supports.

1.6 WHEN the scan route runs on Vercel THEN the route's maximum duration is sized for the current 10 s deadline, so it cannot cover a longer scan deadline.

### Expected Behavior (Correct)

2.1 WHEN a manifest includes a dependency whose npm registry document is very large THEN the system SHALL allow that npm packument request a per-request limit longer than the 5 s default, up to a fixed upper cap, so a document of the sizes listed above (up to about 31 MB) can finish on a typical connection. The request SHALL still be bounded by `AbortSignal.timeout`, and a request that exceeds the cap SHALL be reported as timed out.

2.2 WHEN the npm lookup for a dependency succeeds within its limit THEN the system SHALL return real npm, OSV and GitHub data for that dependency, so `next`, `react`, `react-dom`, `typescript`, `@types/node`, `tailwindcss`, `tsx` and `@testing-library/user-event` are scored from actual signals.

2.3 WHEN a typical Next.js project of about 20 to 30 dependencies is scanned THEN the system SHALL use a scan deadline long enough for those scans to finish, with a fixed upper cap, and SHALL still abort and report unsettled sources as timed out once that cap is reached.

2.4 WHEN several large npm documents are requested in one scan THEN the system SHALL limit how many npm packuments are fetched and parsed at the same time, so that OSV, GitHub and download requests are not delayed by that work and finish within their own limits.

2.5 WHEN a source times out or fails for a dependency THEN the system SHALL keep reporting that gap as incomplete data in the result (a timed-out or unknown source, with the plain-text reason), and SHALL NOT present the dependency as a healthy verdict backed by data.

2.6 WHEN the scan route runs on Vercel THEN the system SHALL set the route's maximum duration to cover the new scan deadline plus the manifest fetch that runs before it, with headroom, so the platform does not cut the scan off first.

2.7 WHEN the new per-request limit, scan deadline, packument concurrency limit or route maximum duration is documented THEN the steering file `.kiro/steering/tech.md` SHALL state the new values and the reason for them.

2.8 WHEN the problem is reproduced in a test THEN the test SHALL use a large packument fixture and a slow, injected transport (no live network) and SHALL fail before the fix and pass after it. The test SHALL also show that parsing or downloading large packuments does not delay small requests beyond their own limits.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a request goes to OSV, GitHub, or the npm downloads endpoint THEN the system SHALL CONTINUE TO bound it by the 5 s per-request limit and report a typed `timeout` when it is exceeded.

3.2 WHEN any external request is made THEN the system SHALL CONTINUE TO pass `AbortSignal.timeout` to `fetch`, combine it with the scan deadline signal, and never wait without a bound.

3.3 WHEN the scan deadline is reached THEN the system SHALL CONTINUE TO abort in-flight requests, skip requests still queued, and return a result assembled from the sources that settled, with the rest recorded as timed out.

3.4 WHEN a small package's npm packument is fetched THEN the system SHALL CONTINUE TO complete it as quickly as before and return the same metadata (versions, publish dates, deprecation, maintainers, repository URL).

3.5 WHEN a scan makes the same request more than once, or the same package appears more than once THEN the system SHALL CONTINUE TO deduplicate in-flight requests and serve repeats from the cache, without refetching package data within a scan.

3.6 WHEN a request fails with rate limiting, 404, a network error or malformed JSON THEN the system SHALL CONTINUE TO map it to the existing typed result (`rate_limited`, `not_found`, `error`) and keep rendering partial results.

3.7 WHEN a manifest or repo URL is validated, or a package name is used in an API URL THEN the system SHALL CONTINUE TO apply the existing validation, size limits and URL encoding.

3.8 WHEN a scan runs without a `GITHUB_TOKEN` THEN the system SHALL CONTINUE TO work and tell the user that GitHub data is incomplete.

3.9 WHEN the web app route and `graveyard-mcp` scan the same manifest with the same data THEN the system SHALL CONTINUE TO return identical verdicts.

3.10 WHEN the existing unit, property-based and integration tests run THEN the system SHALL CONTINUE TO pass without any live network access.

3.11 WHEN secrets such as `GITHUB_TOKEN` are read or logged THEN the system SHALL CONTINUE TO read them only on the server through `lib/env.ts` and never expose them in logs or error messages.
