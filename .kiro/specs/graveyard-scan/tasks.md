# Implementation Plan: Graveyard Scan

## Overview

The plan builds Graveyard Scan in TypeScript (Next.js App Router, `strict: true`, Tailwind, Vitest, fast-check), following `design.md` and the steering docs. Work proceeds from the inside out:

1. Project scaffolding and shared types.
2. Pure modules with their property tests: validators, manifest parser, specifier resolution, signal extraction, scoring engine, classifier, summary helpers, rate limiter.
3. I/O clients behind the shared `fetchJson` wrapper and TTL cache: npm, OSV, and GitHub (one shared `followGithubRequest` helper for both the Repo_Lookup and the Manifest_Fetch).
4. The `Scan_Orchestrator` (`lib/scan.ts`) with the 10-second deadline and partial results.
5. The `POST /api/scan` route handler (rate limit, validation, 404 disambiguation).
6. The UI: scan form, graveyard, summary bar, notices, and the Death_Certificate drawer.
7. The haunted example fixture (15 dependencies, with `ip` merged in through Merge_Mode), the Fixture_Transport, the haunted verdict test, and the separate Fixture_Check.

Each step builds on the previous ones and ends wired into the app. Tests sit next to the code: `*.test.ts(x)` for example tests and `*.prop.test.ts` for property tests. Every property test runs at least 100 iterations and carries the tag comment `Feature: graveyard-scan, Property {n}: {property text}`. Run tests once with `npx vitest --run`.

## Tasks

- [x] 1. Set up the project and shared types
  - [x] 1.1 Scaffold the Next.js project and test tooling
    - Create `package.json` with `next`, `react`, `react-dom`, `semver`, and dev dependencies `typescript`, `@types/node`, `@types/react`, `@types/semver`, `tailwindcss`, `vitest`, `fast-check`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`, `tsx`; add scripts `dev`, `build`, `start`, `test` (`vitest --run`)
    - Create `tsconfig.json` with `strict: true` and the `@/*` path alias, `next.config.ts`, `vitest.config.ts` (node environment by default, jsdom for `*.test.tsx`), Tailwind setup, `app/layout.tsx`, `app/globals.css`, and a placeholder `app/page.tsx`
    - Create `.env.example` documenting `GITHUB_TOKEN=` with a placeholder value; confirm `.gitignore` ignores `.env*` except `.env.example` and does not ignore `.kiro`
    - _Requirements: 9.5, 9.6, 9.7_

  - [x] 1.2 Define the shared domain types in `lib/types.ts`
    - Write every type from the design's Data Models section: `DependencyKind`, `Verdict`, `Severity`, `HighestSeverity`, `SourceStatus`, `SourceName`, `VulnerabilityRecord`, `Known<T>`, `RiskSignals`, `ScoreReason`, `DeathCertificate`, `UnscannedDependency`, `RejectedEntry`, `DataGap`, `SummaryTotals`, `ScanResult`, plus `RepoRef`, `Dependency`, `DependencyManifest`, `Fetched<T>`, and the `CollectedData` input of `extractSignals`
    - Add `scanTime: string` (ISO) to `ScanResult` so the drawer can show days before the scan (Req 17.3)
    - Export the single verdict ordering helper (`VERDICT_RANK`: `healthy` 0, `at-risk` 1, `dead` 2) shared by classifier monotonicity tests and grave ordering
    - _Requirements: 11.8, 12.7, 13.4, 15.5, 17.3_

  - [x] 1.3 Implement server-only env access in `lib/env.ts`
    - `getGithubToken(): string | undefined` reads `process.env.GITHUB_TOKEN`, treats empty strings as undefined, never logs the value, and is never imported by client components
    - _Requirements: 9.5, 9.6, 9.7, 10.8_

- [x] 2. Implement the Repo_URL_Validator
  - [x] 2.1 Implement `validateRepoUrl` and `canonicalRepoUrl` in `lib/parsers/repo-url.ts`
    - Total function, never throws; accepts only `https://github.com/<owner>/<repo>` with an optional `.git`, single trailing `/`, or both
    - Enforce owner rules (1–39 chars, ASCII letters/digits/single non-edge hyphens) and repo rules (1–100 chars, letters/digits/`.`/`_`/`-`, not `.` or `..`)
    - Reject inputs over 200 characters, non-`https` schemes, other hosts, ports, credentials, query strings, fragments, percent-encoding, and extra path segments, each with a plain-text reason
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

  - [x] 2.2 Write property test for well-formed URLs in `lib/parsers/repo-url.prop.test.ts`
    - **Property 1: Well-formed GitHub URLs are accepted with the right owner and repo**
    - **Validates: Requirements 1.1**

  - [x] 2.3 Write property test for component rules
    - **Property 2: Component rules decide acceptance**
    - **Validates: Requirements 1.2, 1.3, 1.4**

  - [x] 2.4 Write property test for the canonical round-trip
    - **Property 3: Canonical round-trip**
    - **Validates: Requirements 1.7**

  - [x] 2.5 Write property test for validator totality
    - **Property 4: Validator totality**
    - **Validates: Requirements 1.6, 1.5**

  - [x] 2.6 Write unit tests in `lib/parsers/repo-url.test.ts`
    - 200 vs 201 character boundary, `.git/` suffix, each disallowed component (port, credentials, query, fragment, `%2e`, `/tree/main`)
    - _Requirements: 1.4, 1.5_

- [x] 3. Implement the Package_Name_Validator and Upload_Validator
  - [x] 3.1 Implement `validatePackageName` in `lib/validation/package-name.ts`
    - Total function; unscoped rules (1–214 chars, no leading `.` or `_`, no leading/trailing whitespace, URL-safe characters only), scoped `@<scope>/<name>` rules with a 214-char total, legacy uppercase accepted
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

  - [x] 3.2 Write property test for name validity rules in `lib/validation/package-name.prop.test.ts`
    - **Property 10: Name validity rules (scoped and unscoped)**
    - **Validates: Requirements 5.1, 5.2, 5.3**

  - [x] 3.3 Write property test for name validator totality
    - **Property 11: Name validator totality**
    - **Validates: Requirements 5.4**

  - [x] 3.4 Write unit tests in `lib/validation/package-name.test.ts`
    - 214/215-char boundaries, `@scope/` with empty name, `__proto__`, legacy uppercase names such as `JSONStream`
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 3.5 Implement `validateUpload` in `lib/validation/upload.ts`
    - Reject bytes over 512 KiB with a message naming the 512 KiB limit, empty input with "The uploaded file is empty", and invalid UTF-8 (`TextDecoder` with `fatal: true`) with a plain-text reason; return the decoded text on success
    - _Requirements: 2.4, 3.2, 3.3, 3.4_

  - [x] 3.6 Write unit tests in `lib/validation/upload.test.ts`
    - Exactly 512 KiB accepted, 512 KiB + 1 rejected, empty, invalid UTF-8 byte sequences, valid multi-byte UTF-8
    - _Requirements: 3.2, 3.3, 3.4_

- [x] 4. Implement the Manifest_Parser
  - [x] 4.1 Implement `parseManifest` in `lib/parsers/package-json.ts`
    - Total function: `JSON.parse` inside try/catch, then shape checks with "not valid JSON", "package.json must be a JSON object", and an error naming an invalid `dependencies`/`devDependencies` field
    - Iterate own entries only (`Object.entries`) so keys like `__proto__` cannot pollute prototypes; validate each name with `validatePackageName`; record invalid names and non-string values as Rejected_Entries
    - Merge a name declared in both fields into one Dependency with both kinds and both specifiers
    - _Requirements: 2.6, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9_

  - [x] 4.2 Write property test for parser totality in `lib/parsers/package-json.prop.test.ts`
    - **Property 5: Parser totality**
    - **Validates: Requirements 4.8, 4.2, 4.3, 4.4**

  - [x] 4.3 Write property test for valid entries
    - **Property 6: Valid entries become Dependencies**
    - **Validates: Requirements 4.1**

  - [x] 4.4 Write property test for invalid entries
    - **Property 7: Invalid entries become Rejected_Entries**
    - **Validates: Requirements 4.5, 4.6**

  - [x] 4.5 Write property test for the dependency count invariant
    - **Property 8: Dependency count invariant**
    - **Validates: Requirements 4.9**

  - [x] 4.6 Write property test for the dual-kind merge
    - **Property 9: Dual-kind merge**
    - **Validates: Requirements 4.7**

  - [x] 4.7 Write unit tests in `lib/parsers/package-json.test.ts`
    - Exact error messages for invalid JSON, top-level array/string/null, `dependencies: []`; `__proto__` key handling; manifest with no dependency fields
    - _Requirements: 4.2, 4.3, 4.4_

- [x] 5. Implement specifier resolution and npm repository extraction
  - [x] 5.1 Implement `classifySpecifier`, `resolveVersion`, and `selectSpecifier` in `lib/parsers/specifier.ts`
    - `classifySpecifier` returns `registry` for semver versions, ranges, and dist-tags, and `non-registry` for `git+`, `http(s):`, `file:`, `link:`, `workspace:`, and GitHub shorthand; export a label function naming the specifier type for Unscanned_Dependency reasons
    - `resolveVersion` uses `semver.maxSatisfying` over published versions, resolves dist-tags through `distTags`, returns `null` when nothing matches or the range is invalid, and never throws
    - `selectSpecifier` picks the `runtime` specifier when a Dependency has both kinds
    - _Requirements: 6.1, 6.2, 6.4, 6.5_

  - [x] 5.2 Write property test for highest-match resolution in `lib/parsers/specifier.prop.test.ts`
    - **Property 13: Resolved version is the highest match**
    - **Validates: Requirements 6.1, 6.2**

  - [x] 5.3 Write unit tests in `lib/parsers/specifier.test.ts`
    - Each non-registry form, dist-tag `latest`/`next`, invalid range, runtime-over-dev precedence
    - _Requirements: 6.1, 6.4, 6.5_

  - [x] 5.4 Implement `extractGithubRepo` in `lib/parsers/npm-repository.ts`
    - Accept the npm `repository` field as a string or `{ type, url }`; handle `https://`, `git+https://`, `git://`, `git+ssh://git@github.com/`, `git@github.com:`, `github:owner/repo`, and `owner/repo` shorthand; strip `.git`
    - Revalidate the result by running `validateRepoUrl(canonicalRepoUrl(ref))`; return `null` for absent, malformed, or non-`github.com` URLs (caller records `not_applicable`)
    - _Requirements: 7.5, 7.6_

  - [x] 5.5 Write property test for repository URL extraction in `lib/parsers/npm-repository.prop.test.ts`
    - **Property 15: npm repository URL extraction**
    - **Validates: Requirements 7.5, 7.6**

- [x] 6. Implement signal extraction
  - [x] 6.1 Implement `extractSignals`, `deriveDeprecation`, and `riskierOrEqual` in `lib/scoring/signals.ts`
    - `deriveDeprecation(metadata, resolvedVersion)` returns Package_Deprecated from the `latest` dist-tag version document (unknown when `latest` is missing or names an absent version) and Version_Deprecated from the Resolved_Version document (unknown when there is no Resolved_Version)
    - `extractSignals(data, scanTime)` builds `RiskSignals` with `Known<T>` per field: vuln counts split by fixed/no fixed, Highest_Known_Severity ignoring `unknown` advisories, whole days since publish and push measured from the injected `scanTime`, downloads, maintainers; a non-`ok` source makes its signals unknown; nothing reads `Date.now()`
    - `riskierOrEqual(a, b)` implements the Riskier_Or_Equal order from the glossary
    - _Requirements: 7.9, 7.10, 7.12, 7.13, 11.7, 12.6_

  - [x] 6.2 Write unit tests in `lib/scoring/signals.test.ts`
    - Day counts across the injected Scan_Time, Highest_Known_Severity with mixed `unknown` advisories, deprecation unknown when `latest` is missing, timed-out sources yield unknown signals
    - _Requirements: 7.12, 7.13, 11.7_

  - [x] 6.3 Create shared fast-check arbitraries in `lib/scoring/risk-signals.arbitraries.ts`
    - `arbKnown`, `arbRiskSignals`, `arbRiskierThan(a)` that raises one or more fields along the risk order, a generator whose weight sum exceeds 100, and a generator toggling `deprecated` among true/false/unknown with `versionDeprecated` true
    - Include a sanity check that every generated pair satisfies `riskierOrEqual`
    - _Requirements: 11.3, 12.7_

- [x] 7. Implement the Scoring_Engine
  - [x] 7.1 Implement `computeDeadScore` and `listUnknownSignals` in `lib/scoring/score.ts`
    - Table-driven weights W1–W10 exactly as in the design table; unknown signals contribute 0 and emit no reason; W2 is 10 only when `versionDeprecated` is known-true and `deprecated` is known-false
    - One Score_Reason per entry with weight > 0, stating the value and `(+w)` (for example "Last published 2,340 days ago (+30)", numbers formatted with `en-US` grouping); apply `min(100, sum)` last
    - `listUnknownSignals` returns the names of unknown signals for the "Not checked" list
    - _Requirements: 11.1, 11.2, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11, 11.12, 11.13, 11.14, 11.15, 11.16, 11.17, 11.18, 11.19, 11.20, 11.21, 11.22, 11.23_

  - [x] 7.2 Write property test for score bounds in `lib/scoring/score.prop.test.ts`
    - **Property 28: Score is a bounded integer**
    - **Validates: Requirements 11.1**

  - [x] 7.3 Write property test for score determinism
    - **Property 29: Score determinism**
    - **Validates: Requirements 11.2**

  - [x] 7.4 Write property test for score monotonicity
    - **Property 30: Score monotonicity**
    - **Validates: Requirements 11.3**

  - [x] 7.5 Write property test for the capped weight-table sum
    - **Property 31: Dead_Score equals the capped weight-table sum**
    - **Validates: Requirements 11.9, 11.10, 11.13, 11.14, 11.15, 11.16, 11.17, 11.18, 11.19, 11.20, 11.21, 11.23**

  - [x] 7.6 Write property test for non-stacking deprecation weights
    - **Property 32: Version-deprecation weight does not stack with package deprecation**
    - **Validates: Requirements 11.11, 11.12**

  - [x] 7.7 Write property test for score reasons
    - **Property 33: Score implies reasons**
    - **Validates: Requirements 11.6, 11.5, 11.22**

  - [x] 7.8 Write property test for unknown-signal neutrality
    - **Property 34: Unknown signals are neutral to the score**
    - **Validates: Requirements 11.7**

  - [x] 7.9 Write property test for unknown-signal reporting
    - **Property 35: Unknown signals are reported**
    - **Validates: Requirements 11.8**

  - [x] 7.10 Write unit tests in `lib/scoring/score.test.ts`
    - All-unknown and all-least-risky baselines give 0 with no reasons; tier boundaries 364/365, 729/730, 1459/1460 days; 99/100 downloads; 0/1/2 maintainers; cap at 100 with all reasons kept; exact reason text
    - _Requirements: 11.4, 11.17, 11.18, 11.19, 11.20, 11.21, 11.22, 11.23_

- [x] 8. Implement the Classifier
  - [x] 8.1 Implement `classify` in `lib/scoring/classify.ts`
    - Evaluate the design's decision order top to bottom: dead conditions (Package_Deprecated, archived, score ≥ 70, unfixed vuln with days since publish ≥ 730) before the at-risk conditions (version-only deprecation, score 30–69, any vulnerability), else `healthy`
    - Unknown signals satisfy no condition; return a non-empty plain-text reason naming the condition
    - Take an optional `latestVersion` argument used only in the reason text "This version is deprecated, upgrade to <latest>"; when it is omitted the reason is "This version is deprecated, upgrade to the latest version"; it never affects the verdict
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.8, 12.9, 12.10_

  - [x] 8.2 Write property test for classifier totality in `lib/scoring/classify.prop.test.ts`
    - **Property 36: Classifier totality and reason**
    - **Validates: Requirements 12.1, 12.8**

  - [x] 8.3 Write property test for dead by deprecation, archive, or score
    - **Property 37: Dead by package deprecation, archive, or high score**
    - **Validates: Requirements 12.2**

  - [x] 8.4 Write property test for dead by unfixed vulnerability on a stale package
    - **Property 38: Dead by unfixed vulnerability on a stale package**
    - **Validates: Requirements 12.3**

  - [x] 8.5 Write property test for the at-risk/healthy partition
    - **Property 39: At-risk and healthy partition**
    - **Validates: Requirements 12.4, 12.5**

  - [x] 8.6 Write property test for version-only deprecation
    - **Property 40: At-risk on version-only deprecation with upgrade reason**
    - **Validates: Requirements 12.4, 12.9**

  - [x] 8.7 Write property test for dead precedence
    - **Property 41: Dead takes precedence over version-only deprecation**
    - **Validates: Requirements 12.10**

  - [x] 8.8 Write property test for unknown signals in classification
    - **Property 42: Unknown signals satisfy no condition**
    - **Validates: Requirements 12.6**

  - [x] 8.9 Write property test for classifier monotonicity
    - **Property 43: Classifier monotonicity**
    - **Validates: Requirements 12.7**

  - [x] 8.10 Write unit tests in `lib/scoring/classify.test.ts`
    - Score boundaries 29/30, 69/70; days 729/730 with an unfixed vuln; archived plus version-only deprecation is `dead`; exact upgrade reason text with and without `latestVersion`
    - _Requirements: 12.2, 12.3, 12.4, 12.9, 12.10_

- [x] 9. Implement summary, data-gap, and ordering helpers
  - [x] 9.1 Implement `buildSummary`, `collectDataGaps`, and `sortCertificates` in `lib/summary.ts`
    - `buildSummary` computes `SummaryTotals`, with `vulnerabilityTotalIsMinimum` true when any certificate's OSV source is not `ok`
    - `collectDataGaps` emits one `DataGap` per distinct source and cause with the affected count, excluding `ok` and `not_applicable`
    - `sortCertificates` orders by `VERDICT_RANK` descending, then Dead_Score descending, then name ascending, returning a new array without mutating the input
    - _Requirements: 14.1, 15.5, 16.1, 16.2, 16.3, 16.4, 16.5_

  - [x] 9.2 Write property test for data-gap notices in `lib/summary.prop.test.ts`
    - **Property 45: Data gaps produce notices**
    - **Validates: Requirements 14.1**

  - [x] 9.3 Write property test for the verdict partition
    - **Property 46: Verdict counts partition the certificates**
    - **Validates: Requirements 16.2**

  - [x] 9.4 Write property test for the total dependency count
    - **Property 47: Total dependency count invariant**
    - **Validates: Requirements 16.3**

  - [x] 9.5 Write property test for summary totals
    - **Property 48: Summary totals are correct**
    - **Validates: Requirements 16.1, 16.5**

  - [x] 9.6 Write unit tests in `lib/summary.test.ts`
    - `sortCertificates` on a mixed set with ties on score; empty result; minimum-label flag
    - _Requirements: 15.5, 16.5_

- [x] 10. Implement the Scan_Rate_Limiter
  - [x] 10.1 Implement `createRateLimiter` and `clientKeyFromHeaders` in `lib/rate-limit.ts`
    - Sliding window over a `Map<string, number[]>` with an injected `now`: drop timestamps older than 60 s, allow only when fewer than 10 remain, then record
    - `clientKeyFromHeaders` returns the trimmed first `x-forwarded-for` entry, or one shared key when the IP cannot be determined
    - _Requirements: 19.2, 19.3, 19.5, 19.6_

  - [x] 10.2 Write property test for the window allow invariant in `lib/rate-limit.prop.test.ts`
    - **Property 49: Window allow invariant**
    - **Validates: Requirements 19.3**

  - [x] 10.3 Write property test for window eviction
    - **Property 50: Window eviction**
    - **Validates: Requirements 19.6**

  - [x] 10.4 Write unit tests in `lib/rate-limit.test.ts`
    - 10 allowed then the 11th denied; request exactly 60 s old is evicted; missing header uses the shared key; separate IPs count independently
    - _Requirements: 19.3, 19.5, 19.6_

- [x] 11. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 12. Implement the HTTP wrapper and TTL cache
  - [x] 12.1 Implement the TTL cache in `lib/clients/cache.ts`
    - Process-wide `Map` with per-entry expiry (Cache_TTL 1 hour) and an injectable clock; `cacheSet` stores only `ok` and `not_found` values; keys never contain secrets
    - _Requirements: 10.6, 10.7, 10.8_

  - [x] 12.2 Implement `fetchJson` in `lib/clients/http.ts`
    - Accept an injected transport (defaults to global `fetch`) so tests and the Fixture_Transport can replace the network
    - Combine `AbortSignal.timeout(5000)` with an optional caller signal (the scan deadline) via `AbortSignal.any`
    - Map 404 → `not_found`; 429, or 403 with `x-ratelimit-remaining: 0` → `rate_limited`; 5xx, network errors, and invalid JSON → `error`; aborts → `timeout`; never throw
    - Consult the cache before the network and write only `ok`/`not_found` results
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.6, 10.7, 10.8_

  - [x] 12.3 Write property test for wrapper totality in `lib/clients/http.prop.test.ts`
    - **Property 18: Client wrapper totality**
    - **Validates: Requirements 10.4, 10.2, 10.3**

  - [x] 12.4 Write property test for the cache policy in `lib/clients/cache.prop.test.ts`
    - **Property 19: Cache policy**
    - **Validates: Requirements 10.7, 10.6**

  - [x] 12.5 Write unit tests in `lib/clients/http.test.ts`
    - 403 without the rate-limit header is `error`; expired entries refetch; a timeout using fake timers resolves to `timeout`
    - _Requirements: 10.1, 10.2, 10.3, 10.6_

- [x] 13. Implement the Npm_Client
  - [x] 13.1 Implement `parsePackument`, `fetchNpmMetadata`, and `fetchWeeklyDownloads` in `lib/clients/npm-registry.ts`
    - `parsePackument(raw: unknown)` is pure: narrows the unknown JSON, computes `lastPublish` as the max version publish time (excluding `created`/`modified`), `versions`, `distTags`, `latestVersion`, `maintainerCount`, `deprecationByVersion`, and `repoRef` via `extractGithubRepo`
    - Fetch `https://registry.npmjs.org/{encoded name}` and `https://api.npmjs.org/downloads/point/last-week/{encoded name}` through `fetchJson`; treat a downloads error object as `not_found`
    - Expose the client through a factory that takes the injected transport
    - _Requirements: 5.5, 7.1, 7.3, 7.4, 7.5, 7.7, 7.8_

  - [x] 13.2 Write property test for last publish in `lib/clients/npm-registry.prop.test.ts`
    - **Property 16: Last publish is the most recent**
    - **Validates: Requirements 7.1**

  - [x] 13.3 Write property test for deprecation extraction (`parsePackument` composed with `deriveDeprecation`)
    - **Property 17: Package and version deprecation extraction**
    - **Validates: Requirements 7.2, 7.8, 7.9, 7.10, 7.12, 7.13**

  - [x] 13.4 Write unit tests in `lib/clients/npm-registry.test.ts`
    - Field mapping from a sample packument, 404 → `not_found`, scoped-name URL encoding, empty `deprecated` string treated as not deprecated
    - _Requirements: 7.3, 7.4, 7.7, 7.9_

- [x] 14. Implement the OSV_Client
  - [x] 14.1 Implement `mapAdvisory` and `fetchVulnerabilities` in `lib/clients/osv.ts`
    - `fetchVulnerabilities` POSTs `{ version, package: { name, ecosystem: "npm" } }` to `https://api.osv.dev/v1/query` through `fetchJson`; a missing `vulns` array means no advisories
    - Pure `mapAdvisory(advisory, resolvedVersion)`: id, summary, Severity from `database_specific.severity`, falling back to the CVSS v3 base score bands (≥9 critical, ≥7 high, ≥4 moderate, >0 low), else `unknown`
    - Find the affected range that contains the Resolved_Version (`introduced`/`fixed`/`last_affected` events compared with `semver`); `fixedVersion` is that range's `fixed` event, or `null` when there is none
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_

  - [x] 14.2 Write property test for advisory mapping in `lib/clients/osv.prop.test.ts`
    - **Property 21: Advisory mapping**
    - **Validates: Requirements 8.2**

  - [x] 14.3 Write property test for fixed-version extraction
    - **Property 22: Fixed-version extraction**
    - **Validates: Requirements 8.3, 8.4**

  - [x] 14.4 Write property test for severity mapping
    - **Property 23: Severity mapping**
    - **Validates: Requirements 8.5**

  - [x] 14.5 Write unit tests in `lib/clients/osv.test.ts`
    - Request body shape, empty response, `last_affected`-only range, multiple ranges where only one contains the version
    - _Requirements: 8.1, 8.3, 8.4, 8.6_

- [x] 15. Implement the GitHub_Client with the shared redirect policy
  - [x] 15.1 Implement the pure `isAllowedGithubUrl` in `lib/clients/github.ts`
    - Parse with `URL` inside try/catch; true only for `https:`, host `api.github.com`, empty port, and no username or password
    - _Requirements: 9.12, 9.16, 2.10_

  - [x] 15.2 Implement `followGithubRequest` and `createGithubClient` in `lib/clients/github.ts`
    - `followGithubRequest(url, init, { token, transport, signal })` is the single `GitHub_Redirect_Policy` helper: `redirect: "manual"`, one `AbortSignal.timeout(5000)` for the whole chain, follow only 301/302/307 with a `Location` that passes `isAllowedGithubUrl`, at most 3 hops, `Authorization: Bearer` attached per hop only to allowlist-passing URLs, disallowed `Location`s never requested; returns a typed outcome (final response, `too_many_redirects`, `unsupported_redirect`, `timeout`, `error`)
    - `lookupRepo` calls the helper for `GET /repos/{owner}/{repo}`, maps policy stops to `error` and deadline stops to `timeout`, reads `archived`, `pushed_at`, `full_name`, keeps the per-scan alias map (requested key and `full_name`, lower-cased), dedupes in-flight lookups, and short-circuits to `rate_limited` after the first rate-limited response
    - `fetchRootManifest` calls the same helper for `GET /repos/{owner}/{repo}/contents/package.json` with `Accept: application/vnd.github.raw+json` and no `ref`; returns `ok` (raw text), `not_found`, `rate_limited` (added so the route can show the Req 2.5 message), `too_many_redirects`, `unsupported_redirect`, or `unreachable`
    - Owner and repo are URL-encoded; the token comes from the caller (`getGithubToken()`), never from `process.env` inside the client
    - _Requirements: 2.1, 2.5, 2.7, 2.8, 2.10, 2.12, 5.5, 9.1, 9.2, 9.5, 9.6, 9.8, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 9.16, 10.1_

  - [x] 15.3 Create a counting transport test helper in `lib/clients/counting-transport.ts`
    - Scripted responses per URL (including redirect chains with `Location` headers); records each request's method, URL, and whether it carried `Authorization`
    - _Requirements: 9.2, 9.16, 10.5_

  - [x] 15.4 Write property test for the redirect policy over both chains in `lib/clients/github.prop.test.ts`
    - Cover the pure `isAllowedGithubUrl` and generated 301/302/307 chains for both `lookupRepo` and `fetchRootManifest`
    - **Property 25: Redirect policy — allowlist, hop limit, and allowed-hop following, over both chains**
    - **Validates: Requirements 9.10, 9.11, 9.12, 9.15, 2.7, 2.8, 2.10**

  - [x] 15.5 Write property test for token scoping
    - **Property 26: The token is attached only to allowlist-passing URLs**
    - **Validates: Requirements 9.16**

  - [x] 15.6 Write property test for per-repository dedupe
    - **Property 24: One Repo_Lookup per repository**
    - **Validates: Requirements 9.2, 9.14**

  - [x] 15.7 Write unit tests in `lib/clients/github.test.ts`
    - Auth header present/absent by token; rate-limit exhaustion halts further requests; repo 404 → `not_found`; the 5-second deadline is shared across hops (fake timers); `stevemao/left-pad` → `left-pad/left-pad` redirect resolves and dedupes; each `fetchRootManifest` outcome
    - _Requirements: 2.7, 2.9, 2.11, 2.12, 9.5, 9.6, 9.8, 9.9, 9.13, 9.14_

  - [x] 15.8 Write property test for request URL encoding in `lib/clients/request-urls.prop.test.ts`
    - **Property 12: Request URLs encode names and versions**
    - **Validates: Requirements 5.5**

  - [x] 15.9 Write property test for secret handling in `lib/clients/secrets.prop.test.ts`
    - Spy on `console` methods, capture error values and cache keys while running the clients with a generated token
    - **Property 20: Secrets never leak into keys, logs, or errors**
    - **Validates: Requirements 10.8**

- [x] 16. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 17. Implement the Scan_Orchestrator
  - [x] 17.1 Implement `createClientBundle` in `lib/clients/bundle.ts`
    - Build `{ npm, osv, github }` from an injected transport and optional token; create a fresh GitHub client per call so each scan has its own alias map
    - _Requirements: 9.2, 9.5, 9.6_

  - [x] 17.2 Implement `runScan` in `lib/scan.ts`
    - For each Dependency: choose the specifier with `selectSpecifier`; record an Unscanned_Dependency when every specifier is non-registry; pass only validated names to clients
    - Fetch npm metadata, then resolve the version (fall back to the latest published version for OSV when nothing matches) and fetch downloads, OSV, and the GitHub Repo_Lookup concurrently through a bounded pool (about 10)
    - Dedupe requests per source per name and version with an in-flight promise map
    - Enforce the Scan_Deadline (`options.deadlineMs`) with one deadline signal; when it fires, mark pending sources `timeout` and assemble from what has settled
    - Derive signals with `deriveDeprecation` and `extractSignals(data, options.scanTime)`, then `computeDeadScore`, `listUnknownSignals`, and `classify` (with `latestVersion`); build each Death_Certificate with its `sources` map and messages ("No published version matches <specifier>", "Package not found on the npm registry", "Source repository is not on GitHub", "Source repository not found on GitHub")
    - Return `ScanResult` with sorted certificates, `buildSummary`, `collectDataGaps`, and `scanTime`; keep no module-level copy
    - _Requirements: 5.6, 6.1, 6.2, 6.3, 6.4, 6.5, 7.6, 7.7, 7.11, 8.1, 9.1, 9.2, 9.8, 9.9, 10.5, 11.8, 12.8, 12.9, 13.1, 13.2, 13.3, 13.4, 13.6, 14.6_

  - [x] 17.3 Write property test for non-registry specifiers in `lib/scan.prop.test.ts`
    - **Property 14: Non-registry specifiers are unscanned**
    - **Validates: Requirements 6.4**

  - [x] 17.4 Write property test for request dedupe across sources
    - **Property 27: One request per source per name and version**
    - **Validates: Requirements 10.5, 10.1**

  - [x] 17.5 Write property test for one outcome per dependency
    - **Property 44: One outcome per dependency**
    - **Validates: Requirements 13.4**

  - [x] 17.6 Write integration tests in `lib/scan.test.ts` with mock clients
    - Never-resolving mocks return by the deadline with `timeout` sources (fake timers); fetches run concurrently; GitHub rate limiting propagates to later dependencies; no-match falls back to the latest version for OSV; runtime specifier wins; mixed failures still produce every certificate
    - _Requirements: 6.3, 6.5, 9.8, 13.1, 13.2, 13.3, 14.6_

- [x] 18. Implement the Scan_API route handler
  - [x] 18.1 Create the Haunted_Example_Manifest at `lib/haunted-example.json`
    - Exactly the `dependencies` and `devDependencies` listed in Requirement 18.3 and 18.4
    - _Requirements: 18.3, 18.4_

  - [x] 18.2 Implement `createScanHandler(deps)` in `app/api/scan/handler.ts`
    - Dependencies are injected (rate limiter, client bundle factory, token getter, clock, haunted-manifest loader) so tests run without network
    - Order: `clientKeyFromHeaders` → rate limiter (429 "Too many scans, try again in a minute") → branch on request kind → validate → fetch/parse → 300-dependency cap → `runScan` with `deadlineMs: 10_000` and `scanTime: new Date()`
    - Repo URL (JSON body): `validateRepoUrl`, then `fetchRootManifest`; on `not_found`, `lookupRepo` on the same per-scan client decides "Repository not found or not public" vs "No package.json found at the repository root"; map `rate_limited`, `too_many_redirects`, `unsupported_redirect`, and `unreachable` to the Req 2.5, 2.9, 2.11, and 2.13 messages; run fetched bytes through `validateUpload` for the 512 KiB limit
    - Upload (`multipart/form-data` field `file`): reject an oversized `Content-Length` early, then `validateUpload` and `parseManifest`
    - Haunted example: read `lib/haunted-example.json` from a fixed path, ignore any user-supplied path or content, and use the upload pipeline
    - Return JSON `{ error }` with plain-text messages for every rejection; catch unexpected errors and return a generic message with no stack or secret
    - _Requirements: 1.8, 1.9, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.9, 2.11, 2.13, 3.1, 3.5, 3.6, 4.10, 13.1, 13.6, 14.7, 18.2, 18.5, 19.1, 19.2, 19.4_

  - [x] 18.3 Wire `app/api/scan/route.ts`
    - Export only `POST` (built from `createScanHandler` with the real dependencies and a module-level rate limiter) and `runtime = "nodejs"`; include `lib/haunted-example.json` in the deployment output if file tracing misses it
    - _Requirements: 19.1, 19.6_

  - [x] 18.4 Write integration tests in `app/api/scan/handler.test.ts`
    - Invalid input makes zero external requests; 11th request returns 429 with the exact message and no external call; mixed request kinds share one count; missing IP uses the shared key
    - Both 404 disambiguation branches, and the fallback lookup warms the alias map; Req 2.5, 2.9, 2.11, 2.13 messages; 512 KiB fetched manifest; 300 vs 301 dependencies; haunted request ignores a supplied body; thrown orchestrator error yields the generic message; no result retained in module state
    - _Requirements: 1.8, 1.9, 2.2, 2.3, 2.4, 2.5, 2.9, 2.11, 2.13, 3.1, 3.6, 4.10, 13.6, 14.7, 18.5, 19.1, 19.2, 19.4, 19.5_

- [x] 19. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 20. Build the graveyard UI
  - [x] 20.1 Implement the scan form components in `components/scan/`
    - `RepoUrlForm.tsx`, `PackageJsonUpload.tsx`, and `HauntedExampleButton.tsx` (label "Try a haunted example"), each posting to `/api/scan` through a callback from the page
    - Show "Digging up your dependencies…" while a scan runs; show error messages (including the 429 message) as plain text and keep the user's input
    - _Requirements: 13.5, 14.7, 18.1, 19.7_

  - [x] 20.2 Implement the Grave components in `components/graveyard/`
    - `Grave.tsx` renders a focusable `<button>` whose accessible name is the package name plus verdict; it shows the verdict as text, the Dead_Score, the first Score_Reason, and "Incomplete data" when the certificate has a Data_Gap
    - `Tombstone.tsx` (dead), `CrackedGrave.tsx` (at-risk), and `UndisturbedGround.tsx` (healthy) are decorative visuals marked `aria-hidden`
    - _Requirements: 14.4, 15.3, 15.4, 15.7, 15.8, 15.9, 15.10_

  - [x] 20.3 Implement `SummaryBar.tsx`, `PartialDataNotices.tsx`, and `UnscannedList.tsx` in `components/graveyard/`
    - Summary totals with the unscanned count when non-zero and "at least N vulnerabilities" when the total is a minimum
    - One notice per `DataGap` naming the source, the cause, the unknown fields, and the affected count (for example "GitHub rate limit reached, archived status and last push date unknown for 23 packages"), with no configuration detail beyond the absence of a token
    - Unscanned_Dependencies and Rejected_Entries with reasons, and "No dependencies found in this package.json" for an empty manifest
    - _Requirements: 4.11, 14.1, 14.2, 14.3, 15.6, 16.1, 16.4, 16.5_

  - [x] 20.4 Implement `DeathCertificateDrawer.tsx` in `components/graveyard/`
    - `role="dialog"`, `aria-modal`, labelled by the package name; moves focus in on open, traps Tab/Shift+Tab, closes on Esc or the close button, and calls back so the opener can restore focus
    - Shows every certificate field: kinds, specifiers, resolved and latest versions, package and version deprecation messages, archived status, downloads, maintainers, Dead_Score, each Score_Reason, the verdict reason, "Not checked" signals, each Source_Status with its Partial_Data_Notice, and each Vulnerability_Record (severity, summary, fixed version or "No fixed version", id linked to `https://osv.dev/vulnerability/<encoded id>`), or "No known vulnerabilities"
    - Shows each date as an absolute date and as days before `scanTime`; renders all external text through React escaping only
    - _Requirements: 6.2, 7.2, 7.11, 8.3, 8.4, 8.6, 9.3, 9.4, 11.8, 12.8, 12.9, 14.5, 15.10, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8_

  - [x] 20.5 Implement `Graveyard.tsx` in `components/graveyard/`
    - Composes the Summary_Bar, notices, Graves in `ScanResult.certificates` order, and the unscanned list; tracks the selected certificate, opens the drawer, and returns focus to the originating Grave on close
    - _Requirements: 15.2, 15.5, 15.6, 17.1, 17.5, 17.9_

  - [x] 20.6 Wire `app/page.tsx` as the client landing page
    - `"use client"`; hold `scanResult` in state, render the forms and, on success, the Graveyard on the same route without navigation
    - _Requirements: 15.1, 13.5, 14.7_

  - [x] 20.7 Write component tests in `components/graveyard/Grave.test.tsx`
    - Variant per verdict, name, verdict text, score, first reason, accessible name, "Incomplete data", and escaped markup in a reason
    - _Requirements: 14.4, 15.2, 15.3, 15.4, 15.8, 15.9, 15.10_

  - [x] 20.8 Write component tests in `components/graveyard/DeathCertificateDrawer.test.tsx`
    - Every field present; absolute and relative dates from an injected `scanTime`; osv.dev links; dialog role and name; focus moves in and stays trapped; Esc closes; deprecation message and vulnerability summary containing `<img onerror=...>` render as text with no injected element
    - _Requirements: 15.10, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8_

  - [x] 20.9 Write component tests in `components/graveyard/Graveyard.test.tsx`
    - Grave DOM order for a mixed result; keyboard activation opens the drawer; closing keeps the result and restores focus; summary totals and minimum label; one notice per source and cause including GitHub rate limiting; unscanned/rejected section; empty-manifest message
    - _Requirements: 4.11, 14.1, 14.2, 14.3, 15.5, 15.6, 15.7, 16.1, 16.4, 16.5, 17.1, 17.5, 17.9_

  - [x] 20.10 Write component tests in `components/scan/ScanForm.test.tsx` and `app/page.test.tsx`
    - Progress text while pending; error and 429 messages keep the input; haunted button label; results render on the same page with no navigation
    - _Requirements: 13.5, 14.7, 15.1, 18.1, 19.7_

- [x] 21. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 22. Build the haunted example fixture and tests
  - [x] 22.1 Implement the Fixture_Transport in `lib/__fixtures__/haunted-example/transport.ts`
    - Load recorded responses keyed by HTTP method + URL (status, headers including `Location`, body) and serve them through the injected transport; make no live request
    - Throw an error naming the missing method and URL for any unrecorded request
    - _Requirements: 18.8, 18.9_

  - [x] 22.2 Write the recorder and record the Haunted_Example_Fixture
    - `scripts/record-haunted-fixture.ts` (run with `tsx`) runs the real clients over `lib/haunted-example.json` with a recording transport and writes `lib/__fixtures__/haunted-example/responses.json` plus `captureTime`
    - Record npm metadata, weekly downloads, OSV responses, and GitHub Repo_Lookups including the `stevemao/left-pad` → `left-pad/left-pad` redirect; pin the versions `react ^19.0.0` and `zod ^4.0.0` resolve to through the recorded metadata
    - Store no `Authorization` header or token value in the fixture
    - If the recording is not made on 1 Dec 2026, or the recorded data contradicts the facts in design.md, stop and ask the user before changing `captureTime` or the expected verdicts
    - Amendment (`resurrection` Requirement 20): the `ip` `2.0.1` entries are added with the recorder's Merge_Mode (`ip` only, live requests for `ip` and its repository, existing `captureTime` and every existing entry unchanged), checked against the committed Pre_Merge_Baseline (`lib/__fixtures__/haunted-example/pre-merge-baseline.json`); the recorder's expected verdicts cover all 15 Dependencies with `ip` expected `dead`
    - _Requirements: 10.8, 18.6, 18.7_

  - [x] 22.3 Write unit tests in `lib/__fixtures__/haunted-example/transport.test.ts`
    - Recorded request served with its status and headers; an unrecorded request fails with an error naming it
    - _Requirements: 18.8, 18.9_

  - [x] 22.4 Write a manifest content test in `lib/haunted-example.test.ts`
    - Parsed manifest equals exactly the Req 18.3 and 18.4 entries (13 `dependencies` including `ip` `2.0.1`, 2 `devDependencies`, 15 Dependencies in total)
    - _Requirements: 18.3, 18.4_

  - [x] 22.5 Write the haunted verdict test in `lib/scan.haunted.test.ts`
    - Run `runScan` on the parsed haunted manifest with the Fixture_Transport client bundle (no token) and `scanTime` set to the fixture's `captureTime`
    - Assert `dead` for `request`, `left-pad`, `node-uuid`, `querystring`, `ip`, `har-validator`, `tslint`, `node-sass`; `at-risk` for `lodash`, `minimist`, `express`, `moment`, `axios`; `healthy` for `react`, `zod`
    - _Requirements: 18.8, 18.10, 18.11, 18.12, 18.13_

  - [x] 22.6 Write the Fixture_Check in `lib/scan.haunted-fixture.test.ts`
    - Read the recorded OSV responses and npm metadata directly (not scan output); for `lodash`, `minimist`, `moment`, `express`, and `axios`, assert every advisory has a `fixed` event in the range containing the recorded Resolved_Version, failing with a message naming the package and advisory id
    - Amendment (`resurrection` Requirement 20): also assert that the recorded OSV response for `ip` `2.0.1` has CVE-2024-29415 with no fixed version for the range containing `2.0.1`, and that the last publish of `ip` is at least the Stale_Publish_Threshold before `captureTime`; a separate Fixture_Merge_Check compares the fixture with the Pre_Merge_Baseline
    - _Requirements: 18.14, 18.15, 18.16_

- [x] 23. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- All tasks are required, including every property test, unit test, integration test, and component test. No task is optional.
- Each task references specific requirements; property sub-tasks name their design property number.
- `ScanResult.scanTime`, the `rate_limited` Manifest_Fetch outcome, `classify`'s optional `latestVersion`, `lib/summary.ts`, `lib/parsers/npm-repository.ts`, and the `handler.ts`/`route.ts` split are specified in design.md.
- Property tests in the same file are placed in separate waves of the dependency graph to avoid write conflicts.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "3.1", "3.5", "5.1", "6.1", "7.1", "8.1", "9.1", "10.1"] },
    { "id": 3, "tasks": ["2.2", "2.6", "3.2", "3.4", "3.6", "4.1", "5.2", "5.3", "5.4", "6.2", "6.3", "7.10", "8.10", "9.2", "9.6", "10.2", "10.4"] },
    { "id": 4, "tasks": ["2.3", "3.3", "4.2", "4.7", "5.5", "7.2", "8.2", "9.3", "10.3"] },
    { "id": 5, "tasks": ["2.4", "4.3", "7.3", "8.3", "9.4"] },
    { "id": 6, "tasks": ["2.5", "4.4", "7.4", "8.4", "9.5"] },
    { "id": 7, "tasks": ["4.5", "7.5", "8.5"] },
    { "id": 8, "tasks": ["4.6", "7.6", "8.6"] },
    { "id": 9, "tasks": ["7.7", "8.7"] },
    { "id": 10, "tasks": ["7.8", "8.8"] },
    { "id": 11, "tasks": ["7.9", "8.9"] },
    { "id": 12, "tasks": ["11"] },
    { "id": 13, "tasks": ["12.1", "15.1", "15.3"] },
    { "id": 14, "tasks": ["12.2"] },
    { "id": 15, "tasks": ["13.1", "14.1", "15.2", "12.3", "12.4", "12.5"] },
    { "id": 16, "tasks": ["13.2", "13.4", "14.2", "14.5", "15.4", "15.7"] },
    { "id": 17, "tasks": ["13.3", "14.3", "15.5", "15.8", "15.9"] },
    { "id": 18, "tasks": ["14.4", "15.6"] },
    { "id": 19, "tasks": ["16"] },
    { "id": 20, "tasks": ["17.1", "18.1"] },
    { "id": 21, "tasks": ["17.2"] },
    { "id": 22, "tasks": ["17.3", "17.6", "18.2"] },
    { "id": 23, "tasks": ["17.4", "18.3"] },
    { "id": 24, "tasks": ["17.5", "18.4"] },
    { "id": 25, "tasks": ["19"] },
    { "id": 26, "tasks": ["20.1", "20.2", "20.3", "20.4"] },
    { "id": 27, "tasks": ["20.5"] },
    { "id": 28, "tasks": ["20.6", "20.7", "20.8"] },
    { "id": 29, "tasks": ["20.9", "20.10"] },
    { "id": 30, "tasks": ["21"] },
    { "id": 31, "tasks": ["22.1", "22.4"] },
    { "id": 32, "tasks": ["22.2", "22.3"] },
    { "id": 33, "tasks": ["22.5", "22.6"] },
    { "id": 34, "tasks": ["23"] }
  ]
}
```
