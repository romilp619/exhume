# Design Document

## Overview

Graveyard Scan is the free diagnosis path of Exhume. A user pastes a public GitHub repository URL or uploads a `package.json` on the landing page. The server reads `dependencies` and `devDependencies`, gathers signals from the npm registry, the npm downloads API, OSV.dev, and the GitHub REST API, scores and classifies each dependency, and returns a `Scan_Result`. The page renders the result as a themed graveyard held in client state. Nothing is stored on the server.

The design follows the layering in `structure.md`:

- **`app/`** holds the landing page (`app/page.tsx`) and the single scan endpoint. The endpoint's logic lives in `app/api/scan/handler.ts`, and `app/api/scan/route.ts` is a thin file that exports `POST` built from that handler. The handler is the trust boundary: it rate-limits, validates input, calls `lib/`, and returns a `Scan_Result`. It renders nothing itself.
- **`components/`** renders the `Scan_Result` it is handed. The graveyard visuals and the `DeathCertificateDrawer` live here. Components never call external APIs.
- **`lib/`** contains all scan logic and is framework-agnostic. `parsers/`, `validation/`, and `scoring/` are pure (no I/O); only `clients/` and `env.ts` touch the network or environment.

The design separates three kinds of code so each can be tested at the right level:

1. **Pure logic** (repo URL validator, package-name validator, manifest parser, npm repository URL extraction, version resolver, signal extraction, scoring engine, classifier, summary/data-gap/ordering helpers). Deterministic, total, no I/O. Verified with property-based tests (fast-check) plus example tests for edge cases.
2. **I/O clients** (npm, OSV, GitHub) behind a shared `fetchJson` wrapper that enforces a per-request timeout, a TTL cache, and typed results. Verified with mock-based unit tests.
3. **Orchestration and UI** (the `Scan_Orchestrator`, the route handler, the graveyard components). Verified with integration and component tests.

The core constraints that shape the design:

- A **10-second deadline** for 50 dependencies forces concurrent fetching, a **5-second per-request timeout**, and a graceful "return what we have" path when the deadline hits.
- **One GitHub request per repository**, shared across every dependency that resolves to the same source repo, keeps the scan inside GitHub's rate limit.
- **Partial results** are a first-class outcome: any data source can fail or be rate-limited, and the result must say exactly what is unknown rather than imply a clean bill of health.
- **No server-side persistence**: the `Scan_Result` exists only in the HTTP response and the browser's client state.

### Research summary

Findings from the external APIs that inform the client design:

- **npm registry** (`https://registry.npmjs.org/{name}`): the full packument returns `time` (a map of version to publish timestamp, plus `created`/`modified`), `versions` (each version document, which may carry a `deprecated` string), `dist-tags` (notably `latest`, naming the Latest_Version), `maintainers`, and `repository` (`{ type, url }`). The abbreviated form (`Accept: application/vnd.npm.install-v1+json`) also includes `time` and `deprecated` and is smaller, but the full document is simpler to read maintainers from. The design fetches the full packument once per package. Deprecation is per-version: a non-empty `deprecated` string on the version document of the `latest` dist-tag version means the **package** is deprecated (`Package_Deprecated`), while the same string on the Resolved_Version's document means only that **version** is deprecated (`Version_Deprecated`). A 404 means the package does not exist on the registry. Source: [npm registry package-metadata docs](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md). Content was rephrased for compliance with licensing restrictions.
- **npm downloads API** (`https://api.npmjs.org/downloads/point/last-week/{name}`): returns `{ downloads, start, end, package }`. Scoped packages are supported. A missing package yields an error object rather than a count.
- **OSV.dev** (`POST https://api.osv.dev/v1/query` with `{ version, package: { name, ecosystem: "npm" } }`): returns full advisory objects under `vulns`. Each advisory carries `id`, `summary`, `aliases`, `severity` (CVSS vectors) and/or `database_specific.severity` (a word like `HIGH`), and `affected[]` with `ranges[].events[]` containing `introduced`, `fixed`, or `last_affected`. The batch endpoint (`/v1/querybatch`) returns only ids and `modified`, so it would require a second round-trip per advisory to get severity and fix data; the design uses `/v1/query` per resolved version instead. A `fixed` event on the range that contains the resolved version yields the fixed version; a range with only `last_affected` (no `fixed`) means no fixed version exists. Source: [OSV.dev API](https://google.github.io/osv.dev/post-v1-querybatch/). Content was rephrased for compliance with licensing restrictions.
- **GitHub REST** (`GET /repos/{owner}/{repo}`): returns `archived` (boolean), `pushed_at` (ISO timestamp of the most recent push to any branch), and `full_name` (the canonical `owner/repo` of the repository actually served). A configured token raises the primary rate limit to 5,000 requests/hour; unauthenticated requests share a 60/hour per-IP budget. Exhaustion is signalled by a `403` or `429` with `x-ratelimit-remaining: 0`. Renamed or transferred repositories respond with a redirect — a `301`, `302`, or `307` — and a `Location` header pointing at the new API URL, for example `stevemao/left-pad` redirects to `left-pad/left-pad`. The design follows these redirects manually (`fetch` with `redirect: "manual"`) under a single `GitHub_Redirect_Policy` so it can enforce an allowlist (follow a `Location` only when it is an `https` URL on host `api.github.com`, on the default port, with no user credentials), a maximum of 3 hops, the single shared 5-second deadline across the whole chain, and the rule that the `Authorization` header (the `GITHUB_TOKEN`) is attached only to requests whose URL passes the allowlist — an SSRF guard that also keeps the token from leaking to another host. The `full_name` of the final response feeds the per-repository dedupe. Source: [GitHub REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). Content was rephrased for compliance with licensing restrictions.
- **GitHub contents endpoint** (`GET /repos/{owner}/{repo}/contents/package.json` with `Accept: application/vnd.github.raw+json` and no `ref`): returns the raw file from the repository's default branch. It returns `404` both when the repository does not exist or is private **and** when the repository exists but has no root `package.json`, so the two cases cannot be told apart from the contents response alone. The design disambiguates by issuing a `Repo_Lookup` for the scanned repository after a contents `404` (see Components). Source: [GitHub REST contents API](https://docs.github.com/en/rest/repos/contents). Content was rephrased for compliance with licensing restrictions.
- **Client IP on Vercel**: the `x-forwarded-for` header carries the public client IP; Vercel overwrites it to prevent spoofing. The route handler reads the first entry of this header for the `Scan_Rate_Limiter` key. Source: [Vercel request headers](https://vercel.com/docs/headers/request-headers). Content was rephrased for compliance with licensing restrictions.

## Architecture

```mermaid
flowchart TD
    subgraph Browser
        Page["app/page.tsx (client state)"]
        Form["Scan_Form\nRepoUrlForm / PackageJsonUpload / Haunted_Example_Button"]
        Graveyard["Graveyard + Summary_Bar"]
        Drawer["DeathCertificateDrawer"]
        Page --> Form
        Page --> Graveyard
        Graveyard --> Drawer
    end

    Form -->|POST /api/scan| Route["app/api/scan/route.ts (exports POST)"]

    subgraph Server
        Route --> Handler["app/api/scan/handler.ts (createScanHandler)"]
        Handler --> RL["Scan_Rate_Limiter (lib/rate-limit.ts, in-memory)"]
        Handler --> Valid["Repo_URL_Validator / Upload_Validator"]
        Handler --> Orch["Scan_Orchestrator (lib/scan.ts)"]
        Orch --> Parser["Manifest_Parser"]
        Orch --> Resolver["Version resolver + signals"]
        Orch --> NpmRepo["npm repository URL extraction (lib/parsers/npm-repository.ts)"]
        Orch --> Scoring["Scoring_Engine"]
        Orch --> Classify["Classifier"]
        Orch --> Summary["Summary / data gaps / ordering (lib/summary.ts)"]
        Orch --> NpmC["Npm_Client"]
        Orch --> OsvC["OSV_Client"]
        Orch --> GhC["GitHub_Client"]
        NpmC --> HTTP["fetchJson: timeout + typed result"]
        OsvC --> HTTP
        GhC --> HTTP
        HTTP --> Cache["TTL cache (1h, responses only)"]
    end

    NpmC -->|registry + downloads| NpmAPI[("npm APIs")]
    OsvC -->|/v1/query| OsvAPI[("OSV.dev")]
    GhC -->|GET /repos/:owner/:repo| GhAPI[("GitHub REST")]
    Route -->|Scan_Result JSON| Page
    GhC -.reads.-> Env["lib/env.ts (GITHUB_TOKEN, server only)"]
```

### Request lifecycle

```mermaid
sequenceDiagram
    participant U as Scan_Form
    participant R as Scan_API (route.ts → handler.ts)
    participant L as Scan_Rate_Limiter
    participant O as Scan_Orchestrator
    participant X as API_Clients (npm/osv/github)

    U->>R: POST /api/scan (repoUrl | upload | example)
    R->>L: check(Client_IP)
    alt over limit
        L-->>R: denied
        R-->>U: 429 "Too many scans, try again in a minute"
    else allowed
        R->>R: validate input (no network yet)
        alt invalid
            R-->>U: 4xx with plain-text reason (no external request)
        else valid
            R->>O: run(Dependency_Manifest)
            O->>O: start Scan_Deadline timer (10s)
            par concurrent per dependency / repo
                O->>X: fetch (<=5s each, cached, typed)
                X-->>O: ok | not_found | rate_limited | timeout | error
            end
            O->>O: resolve versions, extract signals, score, classify
            O->>O: sort certificates, build summary + data gaps (lib/summary.ts)
            Note over O: at deadline, mark pending sources "timeout"
            O-->>R: Scan_Result (no server copy kept)
            R-->>U: 200 Scan_Result
        end
    end
```

### The 10-second deadline

The `Scan_Orchestrator` creates one deadline `AbortSignal` (`AbortSignal.timeout(10_000)` combined with a settlement promise) at the start of the scan. Each dependency's fetches run concurrently (`Promise.allSettled` over a bounded pool so GitHub secondary limits are respected). Every individual request also carries its own `AbortSignal.timeout(5_000)`. When the deadline fires, any data source still pending is recorded with `Source_Status: "timeout"`, and the orchestrator assembles the `Scan_Result` from whatever has settled. The scan therefore always returns within roughly 10 seconds regardless of upstream latency.

Concurrency is bounded (for example, a pool of ~10) rather than fully unbounded: 50 dependencies can touch up to 150 endpoints, and GitHub's secondary limit caps concurrent requests. The GitHub layer additionally deduplicates by repository (Requirement 9.2), so the number of GitHub requests is the number of distinct source repos, not the number of dependencies.

### The shared GitHub_Redirect_Policy

Both GitHub request chains — a `Repo_Lookup` (`GET /repos/{owner}/{repo}`) and a `Manifest_Fetch` (`GET /repos/{owner}/{repo}/contents/package.json`) — follow redirects under one `GitHub_Redirect_Policy`. It is implemented **once** as a shared helper in `lib/clients/github.ts` (`followGithubRequest`) that both chains call, so the redirect rules cannot drift between them (Req 9.15, 2.7–2.13, 9.10–9.13). A `GitHub_Request_Chain` — the initial request plus every redirect the policy follows — counts as a single request against both the per-source budget (Req 10.5) and the GitHub rate limit (Req 10.1).

The helper uses `fetch(..., { redirect: "manual" })` and drives the hops itself so it keeps control of four guards:

- **Allowlist (SSRF guard).** A response is followed only when it has a Redirect_Status (`301`, `302`, or `307`) **and** a `Location` header, and the `Location` is followed only when it passes `isAllowedGithubUrl`: an `https` URL on host `api.github.com`, on the default port, with no embedded user credentials. A `Location` that fails the allowlist stops the chain **without requesting it**. Because the token is attached only to allowlist-passing URLs, the `GITHUB_TOKEN` can never leak to a redirected host (Req 9.16, 9.12).
- **Hop limit.** At most 3 redirects per chain; a 4th stops the chain (Req 9.11).
- **Shared deadline.** One `AbortSignal.timeout(5000)` covers the original request and every hop, so a chain cannot exceed the 5-second per-request budget (Req 9.13, 10.1).
- **Token scoping.** The `Authorization: Bearer <GITHUB_TOKEN>` header is computed per hop and attached only when the target URL passes `isAllowedGithubUrl`, on both the initial request and every followed redirect (Req 9.16).

`isAllowedGithubUrl(url)` is a **pure** function (scheme, host, port, credentials → boolean) with no I/O, so it is property-tested in isolation (Property 25) while the chaining behavior is tested through a counting transport.

How a policy violation surfaces differs by chain:

- In a `Repo_Lookup`, exceeding the hop limit or hitting a disallowed `Location` records the GitHub Source_Status as `error` (Req 9.11, 9.12); a chain that exceeds the deadline records `timeout` (Req 9.13). These become Data_Gaps, not form errors, because the GitHub signal is optional.
- In a `Manifest_Fetch`, the chain is the user's entry point, so a rate-limited response returns the `rate_limited` outcome and the Req 2.5 message (GitHub rate limit reached, upload the package.json instead), a hop-limit stop returns "GitHub redirected this repository too many times" (Req 2.9), a disallowed `Location` returns "GitHub redirected this repository to an unsupported location" (Req 2.11), and a timeout, network error, or 5xx returns "Could not reach GitHub, try again or upload your package.json instead" (Req 2.13).

The client keeps a per-scan **alias map** from each requested `owner/repo` (compared case-insensitively) to the `full_name` of the final response. Before issuing a Repo_Lookup it checks both the requested key and known `full_name`s, so several dependencies that resolve to the same repository — directly or after a rename — share one Repo_Lookup (Req 9.2, 9.14).

### Manifest_Fetch and the 404 disambiguation

The root `package.json` is fetched with one `Manifest_Fetch` to the contents endpoint, following redirects under the same policy so a renamed or transferred repository returns the current repository's root file (Req 2.1, 2.7). The contents endpoint returns `404` for two different causes — the repository does not exist or is private (Req 2.2), and the repository exists but has no root `package.json` (Req 2.3) — and the contents response alone cannot tell them apart.

**Decision:** on a contents `404`, the route handler issues a `Repo_Lookup` for the scanned repository through the **same per-scan GitHub client**. If the Repo_Lookup also 404s, the repository is absent or private → "Repository not found or not public" (Req 2.2); if the Repo_Lookup succeeds, the repository exists but lacks a root `package.json` → "No package.json found at the repository root" (Req 2.3). Reusing the same client means this lookup populates the alias map and the archived/`pushed_at` cache, so if the scanned repository is itself a dependency's source repository later in the scan, its signal is already resolved and no second GitHub request is spent (Req 9.2).

*Alternatives considered:* (a) treat every contents `404` as "no package.json" — rejected because it mislabels private/missing repositories and hides the real cause; (b) always do the Repo_Lookup first, then the contents fetch — rejected because it spends two GitHub requests on every successful scan instead of only on the `404` path. The chosen order costs the extra request only when the contents fetch fails.

### Scan_Time as an injected clock

`Scan_Time` is the instant the orchestrator starts a scan and the origin for every day count (days since publish, days since push, days before the scan). It is passed in as a parameter rather than read from `Date.now()` inside the pure logic, so the scoring engine, the classifier, and the orchestrator are deterministic functions of their inputs. In production the route handler passes `new Date()`; the haunted-example fixture test passes the fixture's recorded capture time (1 Dec 2026, Req 18.10), which makes every day-based weight and verdict reproducible.

### Rate limiting

The `Scan_Rate_Limiter` is a `Map<string, number[]>` keyed by `Client_IP`, holding the timestamps of recent requests. Its logic lives in `lib/rate-limit.ts` (`createRateLimiter`, with an injected `now`), and `app/api/scan/route.ts` creates one module-level instance and passes it to `createScanHandler`, so the counts persist across requests on the same server instance. On each request it drops timestamps older than 60 seconds, counts the remainder, and allows the request only if the count is below 10. It is checked before validation and before any external call. Because it lives in instance memory, separate server instances count independently and counts reset on restart; this is accepted as a best-effort abuse guard, not a global quota.

## Components and Interfaces

All shared domain types live in `lib/types.ts`. All `lib/` exports are named exports. Pure modules import only from `lib/types.ts` and standard libraries; they never import from `app/`, `components/`, or React.

### Validation layer (`lib/validation/`, `lib/parsers/`) — pure

```ts
// lib/parsers/repo-url.ts
export type RepoRef = { owner: string; repo: string };
export type RepoUrlResult =
  | { ok: true; ref: RepoRef }
  | { ok: false; reason: string };

/** Total: never throws. Accepts https://github.com/<owner>/<repo> with optional
 *  trailing ".git" and/or single trailing "/". Rejects everything else (Req 1). */
export function validateRepoUrl(input: string): RepoUrlResult;

/** Builds the canonical URL for an accepted ref, for the round-trip property. */
export function canonicalRepoUrl(ref: RepoRef): string; // https://github.com/<owner>/<repo>
```

```ts
// lib/validation/package-name.ts
export type NameResult = { ok: true } | { ok: false; reason: string };

/** Total: never throws. npm naming rules, legacy names (uppercase) accepted (Req 5). */
export function validatePackageName(name: string): NameResult;
```

```ts
// lib/validation/upload.ts
export type UploadResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

/** Checks size (<=512 KiB), non-empty, valid UTF-8 before parsing (Req 3). */
export function validateUpload(bytes: Uint8Array): UploadResult;
```

```ts
// lib/parsers/package-json.ts
export type DependencyKind = "runtime" | "dev";

export type Dependency = {
  name: string;
  /** specifier declared for each kind the package appears under */
  specifiers: Partial<Record<DependencyKind, string>>;
};

export type RejectedEntry = { name: string; reason: string };

export type DependencyManifest = {
  dependencies: Dependency[];
  rejected: RejectedEntry[];
};

export type ParseResult =
  | { ok: true; manifest: DependencyManifest }
  | { ok: false; reason: string };

/** Total: never throws on arbitrary strings. Merges a name present in both
 *  dependencies and devDependencies into one Dependency with both kinds (Req 4). */
export function parseManifest(text: string): ParseResult;
```

```ts
// lib/parsers/npm-repository.ts
/** Pure, total: never throws, no I/O. Reads the npm packument `repository`
 *  field (a string or `{ type, url }`) and returns the GitHub owner and repo,
 *  or null when the field is absent, malformed, or points to a host other than
 *  github.com (the caller then records GitHub as `not_applicable`, Req 7.6).
 *  Handles https://, git+https://, git://, git+ssh://git@github.com/,
 *  git@github.com:, github:owner/repo, and owner/repo shorthand, and strips
 *  a trailing `.git`. Every extracted ref is revalidated with
 *  validateRepoUrl(canonicalRepoUrl(ref)), so only refs that pass the
 *  Repo_URL_Validator rules reach the GitHub_Client (Req 7.5).
 *  Property-tested in isolation (Property 15). */
export function extractGithubRepo(repository: unknown): RepoRef | null;
```

`extractGithubRepo` sits in `lib/parsers/` rather than in the Npm_Client because it is a pure string-to-data transformation. The Npm_Client calls it while building `NpmMetadata.repoRef`, and Property 15 tests it without any network mock.

### Version resolution and specifier classification (`lib/scoring/signals.ts` or `lib/parsers/`) — pure

```ts
export type SpecifierClass = "registry" | "non-registry";

/** Registry_Specifier = semver version, semver range, or dist-tag.
 *  git+, http(s):, file:, link:, workspace:, and GitHub shorthand are non-registry. */
export function classifySpecifier(specifier: string): SpecifierClass;

/** Highest published version satisfying the specifier, or null if none match.
 *  Uses a semver library (node-semver); not reimplemented. */
export function resolveVersion(
  specifier: string,
  publishedVersions: string[],
  distTags: Record<string, string>,
): string | null;
```

### I/O clients (`lib/clients/`)

A single wrapper enforces the timeout, caching, and typed-result rules for every call (tech.md rule 2, Requirement 10).

```ts
// lib/clients/http.ts
export type SourceStatus =
  | "ok" | "not_found" | "not_applicable"
  | "rate_limited" | "timeout" | "error";

export type Fetched<T> =
  | { status: "ok"; data: T }
  | { status: Exclude<SourceStatus, "ok"> };

/** Wraps fetch with AbortSignal.timeout(5000), maps 404 -> not_found,
 *  429/403+ratelimit -> rate_limited, 5xx/network -> error, abort -> timeout.
 *  Never throws to the caller. Consults the TTL cache first. */
export function fetchJson<T>(
  key: string,
  url: string,
  init?: RequestInit,
): Promise<Fetched<T>>;
```

```ts
// lib/clients/cache.ts
/** Process-wide Map with per-entry expiry (Cache_TTL = 1h). Caches only "ok"
 *  and "not_found". Keys contain no secrets. */
export function cacheGet<T>(key: string): Fetched<T> | undefined;
export function cacheSet<T>(key: string, value: Fetched<T>, ttlMs: number): void;
```

```ts
// lib/clients/npm-registry.ts
/** Per-version deprecation: a version document carries a non-empty `deprecated`
 *  string. Absent/empty => { deprecated: false }. */
export type VersionDeprecation = { deprecated: boolean; message: string | null };

export type NpmMetadata = {
  lastPublish: string | null;        // most recent time across versions
  publishTimes: Record<string, string>;
  versions: string[];
  distTags: Record<string, string>;  // includes `latest` when present
  latestVersion: string | null;      // distTags.latest, if it names a known version
  maintainerCount: number | null;
  /** deprecation keyed by version, read from each version document */
  deprecationByVersion: Record<string, VersionDeprecation>;
  repoRef: RepoRef | null;           // extractGithubRepo(packument.repository)
};
export function fetchNpmMetadata(name: string): Promise<Fetched<NpmMetadata>>;
export function fetchWeeklyDownloads(name: string): Promise<Fetched<number>>;
```

The orchestrator derives the two deprecation signals from `NpmMetadata` (Req 7.8–7.13):
`Package_Deprecated` is `deprecationByVersion[latestVersion]` when `latestVersion` names a known version, and **unknown** when there is no `latest` dist-tag or it points to a version absent from the metadata. `Version_Deprecated` is `deprecationByVersion[resolvedVersion]` when a Resolved_Version exists, and **unknown** otherwise.

```ts
// lib/clients/osv.ts
export function fetchVulnerabilities(
  name: string,
  version: string,
): Promise<Fetched<VulnerabilityRecord[]>>;
```

```ts
// lib/clients/github.ts
export type GithubRepo = {
  archived: boolean;
  pushedAt: string;      // pushed_at of the final response
  fullName: string;      // full_name of the final response (canonical owner/repo)
};

/** Pure: no I/O, never throws. True when `url` is an https URL on host
 *  api.github.com, on the default port, with no embedded user credentials.
 *  The single allowlist used by the GitHub_Redirect_Policy for deciding both
 *  which redirect Locations to follow and which URLs may carry the token.
 *  Property-tested in isolation (Property 25). */
export function isAllowedGithubUrl(url: string): boolean;

export type ManifestFetchResult =
  | { status: "ok"; text: string }               // raw package.json text
  | { status: "not_found" }                       // contents endpoint 404 (repo-or-file)
  | { status: "rate_limited" }                    // 403/429 with exhausted limit (Req 2.5)
  | { status: "too_many_redirects" }              // Req 2.9
  | { status: "unsupported_redirect" }            // Req 2.11
  | { status: "unreachable" };                    // timeout / network / 5xx (Req 2.13)

/** A GitHub_Client bound to one scan. It owns the alias map so that repeated
 *  lookups of the same repository (directly or via a rename) issue one
 *  Repo_Lookup (Req 9.2, 9.14). Authenticates with GITHUB_TOKEN when present,
 *  sending it only to allowlist-passing URLs (Req 9.16). */
export interface GithubClient {
  /** One Repo_Lookup: GET /repos/{owner}/{repo} driven through the shared
   *  GitHub_Redirect_Policy (301/302/307, redirect:"manual", isAllowedGithubUrl
   *  allowlist, <=3 hops, one shared AbortSignal.timeout(5000)). A hop-limit or
   *  disallowed-Location stop yields `error`; a deadline stop yields `timeout`
   *  (Req 9.11-9.13). Once rate_limited, later lookups short-circuit to
   *  rate_limited (Req 9.8). Never throws. */
  lookupRepo(ref: RepoRef): Promise<Fetched<GithubRepo>>;

  /** One Manifest_Fetch: GET /repos/{owner}/{repo}/contents/package.json with
   *  Accept: application/vnd.github.raw+json and no `ref`, driven through the
   *  same GitHub_Redirect_Policy as lookupRepo (Req 2.1, 2.7, 9.15). Returns a
   *  typed outcome the route handler maps to the Req 2.x messages. A plain 404
   *  is reported as not_found for the caller to disambiguate via lookupRepo.
   *  A rate-limited response is reported as rate_limited so the handler can
   *  return the Req 2.5 message; like lookupRepo, it also marks the client
   *  rate-limited so no further GitHub request is sent in this scan (Req 9.8). */
  fetchRootManifest(ref: RepoRef): Promise<ManifestFetchResult>;
}
export function createGithubClient(token: string | undefined): GithubClient;
```

Both methods call one private helper, `followGithubRequest(url, init, { token })`, that implements the `GitHub_Redirect_Policy` end to end: it issues the request with `redirect: "manual"`, attaches the token only when `isAllowedGithubUrl(url)` holds, and on a Redirect_Status with an allowed `Location` recurses within the shared deadline and hop budget. This is the single place the policy lives, so Repo_Lookups and Manifest_Fetches follow identical rules (Req 9.15).

The per-scan client keeps `aliases: Map<string, GithubRepo>` keyed by a lower-cased `owner/repo`. `lookupRepo` first checks the requested key and every known `fullName`; on a miss it performs the Repo_Lookup, then records both the requested key and the final `full_name` so a later dependency pointing at either name reuses the response. The 404 disambiguation path (route handler) calls `fetchRootManifest` then, only on a plain `not_found`, `lookupRepo` on the same client, so the fallback lookup also warms this alias map and the archived/`pushed_at` cache.

```ts
// lib/env.ts  (server only)
/** Reads process.env.GITHUB_TOKEN. Never exposed to the client, never logged. */
export function getGithubToken(): string | undefined;
```

### Scoring and classification (`lib/scoring/`) — pure

```ts
// lib/scoring/signals.ts
/** Extracts RiskSignals from collected per-source data. `scanTime` is the
 *  injected clock origin for the day counts; nothing here reads Date.now(). */
export function extractSignals(
  data: CollectedData,
  scanTime: Date,
): RiskSignals;

/** Riskier_Or_Equal partial order used by monotonicity property tests. */
export function riskierOrEqual(a: RiskSignals, b: RiskSignals): boolean;

// lib/scoring/score.ts
export function computeDeadScore(signals: RiskSignals): {
  score: number;              // integer 0..100
  reasons: ScoreReason[];
};

// lib/scoring/classify.ts
export function classify(
  signals: RiskSignals,
  score: number,
  /** Optional. Used only to fill <latest> in the reason text
   *  "This version is deprecated, upgrade to <latest>" (Req 12.9).
   *  Never read when choosing the Verdict. */
  latestVersion?: string | null,
): {
  verdict: Verdict;           // "dead" | "at-risk" | "healthy"
  reason: string;             // which condition fired, plain text
};
```

`computeDeadScore` and `classify` are pure functions of `RiskSignals` (and the score). All day counts are already resolved against `Scan_Time` by `extractSignals`, so neither function reads a clock; this is what makes the fixture test deterministic.

#### The Dead_Score weight table

`computeDeadScore` is **table-driven**. Each entry is a named, pure step function `RiskSignals → { weight, reason }`; unknown signals contribute 0 and emit no reason. The engine sums the weights of every entry whose weight is > 0, keeps one Score_Reason per such entry, and applies the 100 cap **last** (Req 11.9, 11.23).

| # | Signal | Condition → Signal_Weight | Req |
| --- | --- | --- | --- |
| W1 | `deprecated` (Package_Deprecated) | true → 40 | 11.10 |
| W2 | `versionDeprecated` (Version_Deprecated) | true **and** `deprecated` is known-false → 10; otherwise 0 | 11.11, 11.12 |
| W3 | `archived` | true → 35 | 11.13 |
| W4 | `vulnsNoFix` = n | min(30, 15 × n) | 11.14 |
| W5 | `vulnsWithFix` = n | min(10, 5 × n) | 11.15 |
| W6 | `highestSeverity` | critical→10, high→6, moderate→3, low→1, none→0 | 11.16 |
| W7 | `daysSincePublish` = d | d≥1460→30, 730≤d<1460→20, 365≤d<730→10, else 0 | 11.17 |
| W8 | `daysSincePush` = d | d≥730→10, 365≤d<730→5, else 0 | 11.18 |
| W9 | `weeklyDownloads` | < 100 → 5, else 0 | 11.19 |
| W10 | `maintainerCount` | 0 → 6, 1 → 3, ≥2 → 0 | 11.20, 11.21 |

```text
computeDeadScore(signals):
  reasons = []
  sum = 0
  for each entry W in [W1..W10]:
    w, reason = W(signals)          # 0 when the signal is unknown or least-risky
    if w > 0:
      sum += w
      reasons.push(reason)          # reason names the signal, value, and "(+w)"
  return { score: min(100, sum), reasons }   # cap applied last (Req 11.9, 11.23)
```

Score_Reason text embeds the value and the points, e.g. `"Deprecated on npm: 'use x instead' (+40)"` or `"Last published 2,340 days ago (+30)"` (Req 11.22). The baseline where every signal is unknown or least-risky yields score 0 and no reasons (Req 11.4).

**Why every entry is monotone under Riskier_Or_Equal.** Each `Wi` is a non-decreasing step function of a single signal's risk order (true riskier than false; higher counts, more severe severity, more days, fewer downloads, fewer maintainers all riskier; any known value riskier than unknown), so raising any one signal never lowers its own weight and never changes another's. The one coupling is W1/W2: making `deprecated` go unknown/false → true both adds 40 (W1) and forces W2 to 0, a net change of +40 − 10 = +30 ≥ 0, so the package-over-version deprecation swap is still monotone. Summation preserves monotonicity, and `min(100, ·)` is itself non-decreasing, so the capped score is monotone (supports Property for Req 11.3).

#### Classifier decision order

`classify` evaluates conditions top to bottom and returns the first match, so the `dead` conditions always take precedence over the version-deprecation `at-risk` rule (Req 12.10). An unknown signal satisfies no condition that depends on it (Req 12.6).

```text
classify(signals, score):
  # dead conditions (Req 12.2, 12.3) — checked first
  if signals.deprecated == known(true):        return dead,  "Package is deprecated on npm"
  if signals.archived == known(true):          return dead,  "Source repository is archived"
  if score >= 70:                              return dead,  "Dead score is {score} (>= 70)"
  if signals.vulnsNoFix known and > 0
     and signals.daysSincePublish known
     and signals.daysSincePublish >= 730:      return dead,  "Unfixed vulnerability on a package unpublished for {d} days"
  # at-risk conditions (Req 12.4, 12.9)
  if signals.versionDeprecated == known(true)
     and signals.deprecated == known(false):   return at-risk, "This version is deprecated, upgrade to {latest}"
  if (score >= 30 and score <= 69)
     or (signals.vulnsNoFix + signals.vulnsWithFix) > 0:
                                               return at-risk, "<which at-risk condition fired>"
  return healthy, "No abandonment signals"
```

Note that `deprecated` (Package_Deprecated) drives the `dead` verdict; a package whose **latest** version is deprecated is dead, whereas a package that is not itself deprecated but whose **resolved** version is deprecated is only `at-risk` with the exact reason `"This version is deprecated, upgrade to <latest>"` where `<latest>` is the Latest_Version (Req 12.9). The orchestrator passes `NpmMetadata.latestVersion` as the optional `latestVersion` argument, and the classifier uses it only to fill `<latest>` in that reason string. When Version_Deprecated is known-true and Package_Deprecated is known-false, the Latest_Version is necessarily known (Package_Deprecated is unknown without it, Req 7.12), so in a real scan the argument is always present on this branch; a direct caller that omits it gets the same Verdict with the reason "This version is deprecated, upgrade to the latest version".

`latestVersion` affects reason text only. No condition in the decision order reads it, so for any signals and score, `classify(signals, score, a).verdict` equals `classify(signals, score, b).verdict` for every `a` and `b`, including omission. Classifier totality (Property 36) and classifier monotonicity (Property 43) are therefore stated over RiskSignals and Dead_Score alone and hold for any `latestVersion`; their generators may pass any value or omit it. Property 40, which checks the reason text, passes a generated `latestVersion` and asserts that it appears in the reason.

Because the `dead` conditions are checked first, a version-only-deprecated package that is also archived or stale-with-unfixed-vuln is still `dead` (Req 12.10).

The verdict order `healthy < at-risk < dead` combined with the monotone score makes `classify` monotone under Riskier_Or_Equal (supports Property for Req 12.7): raising any signal can only move a condition from unmatched to matched at the same or higher severity tier, never the reverse.

### Orchestrator (`lib/scan.ts`)

```ts
export type ScanInput =
  | { kind: "manifest"; text: string }       // from upload or GitHub fetch or example
  ;
export type ScanOptions = {
  deadlineMs: number;      // 10_000 in production
  scanTime: Date;          // Scan_Time clock origin, injected for determinism
  clients: ClientBundle;   // injected so tests can pass mocks / Fixture_Transport
};
export function runScan(
  manifest: DependencyManifest,
  options: ScanOptions,
): Promise<ScanResult>;
```

The orchestrator: resolves each dependency's version, deduplicates and dispatches fetches concurrently under the deadline, extracts `RiskSignals` via `extractSignals(data, options.scanTime)`, calls `computeDeadScore` then `classify` (passing `NpmMetadata.latestVersion` for the reason text), assembles one `Death_Certificate` (or one `Unscanned_Dependency`) per dependency, orders the certificates with `sortCertificates`, computes the `Summary_Bar` totals with `buildSummary` and the `Data_Gap` list with `collectDataGaps` (all from `lib/summary.ts`), and returns the `Scan_Result` with `scanTime` set to `options.scanTime.toISOString()`. Both the clients and `scanTime` are injected so the orchestrator can be driven by mocks (and by the `Fixture_Transport` with the fixture's capture time) in tests. The GitHub client in the `ClientBundle` is per-scan (it owns the redirect alias map), so a fresh one is created for each `runScan`.

### Summary, data gaps, and ordering (`lib/summary.ts`) — pure

```ts
// lib/summary.ts
/** Summary_Bar totals. totalDependencies = certificates + unscanned;
 *  vulnerabilityTotalIsMinimum is true when any certificate's OSV source
 *  is not "ok" (Req 16.1–16.5). */
export function buildSummary(
  certificates: DeathCertificate[],
  unscanned: UnscannedDependency[],
): SummaryTotals;

/** One DataGap per distinct (source, cause) pair with the number of affected
 *  certificates; "ok" and "not_applicable" are excluded (Req 14.1). */
export function collectDataGaps(certificates: DeathCertificate[]): DataGap[];

/** Display order: VERDICT_RANK descending (dead, at-risk, healthy), then
 *  Dead_Score descending, then package name ascending (Req 15.5).
 *  Returns a new array; the input is not mutated. */
export function sortCertificates(certificates: DeathCertificate[]): DeathCertificate[];
```

These helpers are pure functions of the assembled certificates, with no I/O and no clock. Keeping them out of `lib/scan.ts` lets Properties 45–48 run on generated `Scan_Result` data without driving the orchestrator or mocking any client. The orchestrator calls all three, and the `Graveyard` component renders `ScanResult.certificates` in the order they arrive. `sortCertificates` uses `VERDICT_RANK` from `lib/types.ts`, the same ordering the classifier-monotonicity property uses.

### Route handler (`app/api/scan/handler.ts` and `app/api/scan/route.ts`)

Next.js route files may only export route fields (HTTP method handlers and route segment config such as `runtime`), so the logic is split across two files:

- **`app/api/scan/handler.ts`** exports `createScanHandler(deps)`, which returns a `(request: Request) => Promise<Response>`. Its dependencies are injected: the rate limiter, a per-scan client bundle factory, the token getter (`getGithubToken` from `lib/env.ts`), the clock, and the haunted-manifest loader. Integration tests call the handler directly with mocks and no network.
- **`app/api/scan/route.ts`** is thin. It creates one module-level rate limiter, builds the handler with the real dependencies, and exports only `POST` and `runtime = "nodejs"`.

The handler: reads `Client_IP` from `x-forwarded-for`; checks the `Scan_Rate_Limiter` (429 on failure); branches on request kind (repo URL, upload, or haunted example); validates input; for a repo URL fetches the root `package.json` via the GitHub client's `fetchRootManifest` (which follows redirects under the shared policy, so a renamed repository still resolves), and on a plain `not_found` runs the 404 disambiguation — a `Repo_Lookup` on the **same** client decides between "Repository not found or not public" (Req 2.2) and "No package.json found at the repository root" (Req 2.3), while `rate_limited`, `too_many_redirects`, `unsupported_redirect`, and `unreachable` map to the Req 2.5, 2.9, 2.11, and 2.13 messages; for the haunted example reads the bundled `Haunted_Example_Manifest` from disk and accepts no user-supplied path or content (Req 18.5); parses; enforces the 300-dependency cap; runs the orchestrator with `scanTime: new Date()` and the same freshly created per-scan GitHub client; returns the `Scan_Result` as JSON and retains no copy.

### UI components (`components/`, `app/page.tsx`)

- `app/page.tsx` ("use client"): holds `scanResult` and `selectedDependency` in state, renders `Scan_Form`, and on success renders `Graveyard` + `Summary_Bar` on the same route. On error keeps the form input.
- `components/scan/RepoUrlForm.tsx`, `PackageJsonUpload.tsx`, and the `Haunted_Example_Button`.
- `components/graveyard/Graveyard.tsx` renders ordered `Grave`s; `Tombstone.tsx` (dead), `CrackedGrave.tsx` (at-risk), and undisturbed ground (healthy). Each `Grave` is a focusable, keyboard-activatable control whose accessible name is the package name plus verdict.
- `components/graveyard/DeathCertificateDrawer.tsx`: an accessible side drawer (`role="dialog"`, labelled by the package name) that traps focus while open, restores focus to the originating `Grave` on close, and closes on Esc. It receives `ScanResult.scanTime` and shows each date's days before the scan relative to it, never the browser's current time (Req 17.3).
- `components/graveyard/Summary_Bar` (part of `Graveyard.tsx` or its own file) shows totals.

All external text (deprecation messages, vulnerability summaries) is rendered through React's default escaping; no `dangerouslySetInnerHTML`.

## Data Models

```ts
// lib/types.ts

export type DependencyKind = "runtime" | "dev";
export type Verdict = "dead" | "at-risk" | "healthy";

/** The single verdict ordering healthy < at-risk < dead (Req 12.7, 15.5). */
export const VERDICT_RANK: Record<Verdict, number> = { healthy: 0, "at-risk": 1, dead: 2 };

/** Per-advisory severity. "unknown" means the advisory carried no data that
 *  maps to a known level. */
export type Severity = "critical" | "high" | "moderate" | "low" | "unknown";

/** Highest_Known_Severity across a dependency's advisories, ordered
 *  none < low < moderate < high < critical. "none" means no advisory, or no
 *  advisory with a known severity. This is distinct from a single advisory's
 *  "unknown": "unknown" advisories simply do not raise the known maximum. */
export type HighestSeverity = "none" | "low" | "moderate" | "high" | "critical";

export type SourceStatus =
  | "ok" | "not_found" | "not_applicable"
  | "rate_limited" | "timeout" | "error";

export type SourceName = "npm" | "downloads" | "osv" | "github";

export type VulnerabilityRecord = {
  id: string;                 // e.g. GHSA-... ; links to osv.dev/<id>
  severity: Severity;
  summary: string;            // rendered as escaped plain text
  fixedVersion: string | null; // null => "No fixed version"
};

/** Every signal is a known value or "unknown". "unknown" never satisfies a
 *  classification condition and contributes 0 to the Dead_Score. */
export type Known<T> = { known: true; value: T } | { known: false };

export type RiskSignals = {
  deprecated: Known<boolean>;         // Package_Deprecated: latest dist-tag version is deprecated
  versionDeprecated: Known<boolean>;  // Version_Deprecated: Resolved_Version is deprecated
  archived: Known<boolean>;
  vulnsNoFix: Known<number>;          // count of vulns with no fixed version
  vulnsWithFix: Known<number>;        // count of vulns with a fixed version
  highestSeverity: Known<HighestSeverity>;
  daysSincePublish: Known<number>;    // measured from Scan_Time
  daysSincePush: Known<number>;       // measured from Scan_Time
  weeklyDownloads: Known<number>;
  maintainerCount: Known<number>;
};

export type ScoreReason = string; // plain-text sentence naming one signal + value

export type DeathCertificate = {
  name: string;
  kinds: DependencyKind[];
  specifiers: Partial<Record<DependencyKind, string>>;
  resolvedVersion: string | null;   // null => "No published version matches <specifier>"
  latestVersion: string | null;     // from the `latest` dist-tag (Req 7.8)
  lastPublish: string | null;
  lastPushDate: string | null;
  vulnerabilities: VulnerabilityRecord[];
  packageDeprecated: boolean | null;   // Package_Deprecated; null => unknown (Req 7.12)
  packageDeprecationMessage: string | null;  // message of the Latest_Version (Req 7.2)
  versionDeprecated: boolean | null;   // Version_Deprecated; null => unknown (Req 7.13)
  versionDeprecationMessage: string | null;  // message of the Resolved_Version (Req 7.11)
  archived: boolean | null;
  weeklyDownloads: number | null;
  maintainerCount: number | null;
  deadScore: number;                 // 0..100
  scoreReasons: ScoreReason[];
  unknownSignals: string[];          // names listed under "Not checked"
  verdict: Verdict;
  verdictReason: string;             // the classification condition that fired
  sources: Record<SourceName, SourceStatus>;
};

export type UnscannedDependency = {
  name: string;
  kinds: DependencyKind[];
  reason: string;                    // names the specifier type
};

export type RejectedEntry = { name: string; reason: string };

export type DataGap = {
  source: SourceName;
  cause: Exclude<SourceStatus, "ok" | "not_applicable">;
  affectedCount: number;
};

export type SummaryTotals = {
  totalDependencies: number;         // certificates + unscanned
  dead: number;
  atRisk: number;
  healthy: number;
  unscanned: number;
  vulnerabilityTotal: number;
  vulnerabilityTotalIsMinimum: boolean; // true if any cert has unknown vuln data
};

export type ScanResult = {
  scanTime: string;                  // Scan_Time as an ISO 8601 string, serialized to the client (Req 17.3)
  certificates: DeathCertificate[];  // ordered for display by sortCertificates
  unscanned: UnscannedDependency[];
  rejected: RejectedEntry[];
  summary: SummaryTotals;
  dataGaps: DataGap[];
};
```

### Key modelling decisions

- **`Known<T>` for every risk signal.** The requirements repeatedly distinguish "unknown" from a least-risky value and require unknown signals to be listed under "Not checked" (Req 11.8), to contribute 0 to the score (Req 11.7), and to never satisfy a classification condition (Req 12.6). Encoding "known-or-not" in the type forces every scoring and classification branch to handle the unknown case, and makes the monotonicity properties expressible (any known value is `Riskier_Or_Equal` to unknown).
- **Two deprecation signals.** `deprecated` (Package_Deprecated, from the `latest` dist-tag version) and `versionDeprecated` (Version_Deprecated, from the Resolved_Version) are kept separate because they drive different verdicts: Package_Deprecated makes a package `dead`, while version-only deprecation makes it `at-risk` with an upgrade message (Req 12.2, 12.9). `latestVersion` is stored so the classifier reason `"This version is deprecated, upgrade to <latest>"` can be filled in, and so the score can apply the W1/W2 swap (Req 11.12).
- **`sources` map per certificate.** A `Death_Certificate` records the `Source_Status` of each data source so the UI can render a `Data_Gap` per source and the orchestrator can roll up `dataGaps`.
- **`scanTime` on the result.** The drawer must show each date as days before the scan (Req 17.3), and the client cannot recompute that from its own clock without drifting from the server's day counts. The orchestrator therefore copies the injected Scan_Time into `ScanResult.scanTime` as an ISO 8601 string, which survives JSON serialization unchanged. The client parses it once and measures every displayed date against it.
- **`vulnerabilityTotalIsMinimum`.** When any certificate has unknown vulnerability data, the summary vulnerability total is a lower bound and the `Summary_Bar` labels it "at least N" (Req 16.5).
- **One entry per dependency.** Each parsed dependency becomes exactly one `DeathCertificate` or one `UnscannedDependency` (Req 13.4), preserving the manifest-count invariants.
- **Verdict ordering** `healthy < at-risk < dead` is encoded as one helper, `VERDICT_RANK` in `lib/types.ts` (`healthy` 0, `at-risk` 1, `dead` 2), so the classifier-monotonicity property and the display ordering in `sortCertificates` (Req 15.5) share one definition.

## Testing Strategy assessment (PBT applicability)

Graveyard Scan contains a large body of **pure logic with universal properties over a large input space**: the repo URL validator, the package-name validator, the manifest parser (a parser — round-trips and totality apply), the version resolver, the scoring engine (monotonic, deterministic, bounded), and the classifier (total, monotonic). These are the ideal case for property-based testing, and the steering docs (tech.md rule 5) explicitly call for it.

Other parts are **not** suitable for PBT and use other strategies: the I/O clients (external services, mapped with mock-based unit tests), the route handler and orchestrator wiring (integration tests with 1–3 examples), and the graveyard/drawer UI (accessibility and rendering — component tests and example-based interaction tests). The `Scan_Rate_Limiter` behavior over a time window is covered by example-based unit tests with a controllable clock.

PBT therefore **applies**, so the Correctness Properties section is included below, derived from the acceptance-criteria prework.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These properties are derived from the acceptance-criteria prework. Each is universally quantified and maps to the requirements it validates. Acceptance criteria classified as EXAMPLE, EDGE_CASE, INTEGRATION, or SMOKE in the prework are covered by the unit, integration, and component tests described in the Testing Strategy, not by the properties below.

### Repo URL validator

### Property 1: Well-formed GitHub URLs are accepted with the right owner and repo

*For any* valid owner and repo name combined into `https://github.com/<owner>/<repo>` with any combination of an optional trailing `.git` and a single optional trailing `/`, the validator accepts the string and returns that owner and repo.

**Validates: Requirements 1.1**

### Property 2: Component rules decide acceptance

*For any* candidate URL, the validator accepts it only when the owner satisfies the owner rules (1–39 chars, ASCII letters/digits/single non-edge hyphens), the repo satisfies the name rules (1–100 chars, letters/digits/`.`/`_`/`-`, not `.` or `..`), and the URL carries no disallowed component (non-`https` scheme, non-`github.com` host, port, credentials, query, fragment, percent-encoding, or extra path segment); otherwise it rejects with a plain-text reason.

**Validates: Requirements 1.2, 1.3, 1.4**

### Property 3: Canonical round-trip

*For any* accepted Repo_URL, building the canonical URL `https://github.com/<owner>/<repo>` from the returned owner and name and validating that canonical URL yields the same owner and name.

**Validates: Requirements 1.7**

### Property 4: Validator totality

*For any* string, including arbitrary Unicode, the validator returns an accepted or rejected result and never throws.

**Validates: Requirements 1.6, 1.5**

### Manifest parser

### Property 5: Parser totality

*For any* string, the parser returns either a Dependency_Manifest or a parse error and never throws.

**Validates: Requirements 4.8, 4.2, 4.3, 4.4**

### Property 6: Valid entries become Dependencies

*For any* JSON object whose `dependencies` and `devDependencies` are objects, every entry whose name is accepted by the Package_Name_Validator and whose value is a string appears as a Dependency in the manifest with its declared specifier.

**Validates: Requirements 4.1**

### Property 7: Invalid entries become Rejected_Entries

*For any* JSON object, every entry in `dependencies` or `devDependencies` whose name is rejected by the Package_Name_Validator, or whose value is not a string, is excluded from the Dependencies and recorded as a Rejected_Entry with a reason.

**Validates: Requirements 4.5, 4.6**

### Property 8: Dependency count invariant

*For any* valid JSON object, the number of Dependencies plus the number of Rejected_Entries equals the number of unique package names across `dependencies` and `devDependencies`.

**Validates: Requirements 4.9**

### Property 9: Dual-kind merge

*For any* package name that appears in both `dependencies` and `devDependencies`, the manifest contains exactly one Dependency for that name recording both Dependency_Kinds and both declared specifiers.

**Validates: Requirements 4.7**

### Package-name validator

### Property 10: Name validity rules (scoped and unscoped)

*For any* string, the validator accepts it as an unscoped name only when it is 1–214 chars, does not start with `.` or `_`, has no leading or trailing whitespace, and uses only URL-safe characters; and accepts it as a scoped name `@<scope>/<name>` only when both parts satisfy the unscoped rules and the whole is at most 214 chars (legacy uppercase names included); otherwise it rejects.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 11: Name validator totality

*For any* string, the validator returns an accepted or rejected result and never throws.

**Validates: Requirements 5.4**

### Property 12: Request URLs encode names and versions

*For any* accepted package name and any version string, the URL an API_Client builds contains the name and version URL-encoded, so reserved characters never alter the request target.

**Validates: Requirements 5.5**

### Version resolution

### Property 13: Resolved version is the highest match

*For any* set of published versions, dist-tags, and a Registry_Specifier, when at least one published version satisfies the specifier the Resolved_Version is the highest such version; when none satisfy it the result is "no match".

**Validates: Requirements 6.1, 6.2**

### Property 14: Non-registry specifiers are unscanned

*For any* Dependency whose every specifier is a non-Registry_Specifier (such as `git+`, `http(s):`, `file:`, `link:`, `workspace:`, or GitHub shorthand), the orchestrator records it as an Unscanned_Dependency with a reason naming the specifier type.

**Validates: Requirements 6.4**

### Property 15: npm repository URL extraction

*For any* npm repository URL that points to `github.com` in any common form (https, `git+`, `ssh`, shorthand), the orchestrator extracts an owner and repo that pass the Repo_URL_Validator rules before the GitHub_Client is called; for any URL that is absent or points elsewhere, the GitHub source is `not_applicable`.

**Validates: Requirements 7.5, 7.6**

### npm metadata

### Property 16: Last publish is the most recent

*For any* non-empty map of version to publish time, the reported last publish date is the maximum timestamp in the map.

**Validates: Requirements 7.1**

### Property 17: Package and version deprecation extraction

*For any* npm metadata, Package_Deprecated is true exactly when the `latest` dist-tag names a known version whose document carries a non-empty `deprecated` string, false when that version carries none, and unknown when there is no `latest` dist-tag or it names a version absent from the metadata; and Version_Deprecated is derived the same way from the Resolved_Version, and is unknown when no Resolved_Version exists.

**Validates: Requirements 7.2, 7.8, 7.9, 7.10, 7.12, 7.13**

### API client wrapper

### Property 18: Client wrapper totality

*For any* simulated outcome (resolved JSON, 404, 403/429 with exhausted rate limit, 5xx, network throw, or abort past the time limit), the client wrapper returns a typed `Fetched` result with the corresponding Source_Status and never propagates an exception to the orchestrator.

**Validates: Requirements 10.4, 10.2, 10.3**

### Property 19: Cache policy

*For any* sequence of client outcomes, only `ok` and `not_found` results are written to the cache, and a cached result within one Cache_TTL is returned without a network request.

**Validates: Requirements 10.7, 10.6**

### Property 20: Secrets never leak into keys, logs, or errors

*For any* scan run with a configured GITHUB_TOKEN, the token string appears in no cache key, log line, or error message produced by the clients.

**Validates: Requirements 10.8**

### Vulnerabilities (OSV)

### Property 21: Advisory mapping

*For any* list of OSV advisories returned for a Resolved_Version, the Death_Certificate contains exactly one Vulnerability_Record per advisory, each carrying the advisory id, a Severity, a summary, and a fixed-version indication.

**Validates: Requirements 8.2**

### Property 22: Fixed-version extraction

*For any* advisory and Resolved_Version, the Vulnerability_Record shows the fixed version when the affected range containing the Resolved_Version has a `fixed` event, and shows "No fixed version" when that range has no `fixed` event.

**Validates: Requirements 8.3, 8.4**

### Property 23: Severity mapping

*For any* advisory whose severity data does not map to `critical`, `high`, `moderate`, or `low`, the Vulnerability_Record Severity is `unknown`; otherwise it is the mapped level.

**Validates: Requirements 8.5**

### GitHub repository signals and deduplication

### Property 24: One Repo_Lookup per repository

*For any* Dependency_Manifest in which several Dependencies resolve to the same source repository — whether the repository names match directly (case-insensitively) or match after a rename redirect — the GitHub_Client performs at most one Repo_Lookup for that repository and reuses the response for every such Dependency.

**Validates: Requirements 9.2, 9.14**

### Property 25: Redirect policy — allowlist, hop limit, and allowed-hop following, over both chains

*For any* GitHub_Request_Chain (a Repo_Lookup or a Manifest_Fetch) and any redirect chain GitHub returns, the GitHub_Client follows a response only when it has a Redirect_Status (`301`, `302`, or `307`) and a `Location`; follows that `Location` only when `isAllowedGithubUrl` holds (an `https` URL on host `api.github.com`, on the default port, with no embedded user credentials); stops the chain when it exceeds 3 redirects; and stops the chain whose `Location` fails the allowlist **without requesting that `Location`**. The pure `isAllowedGithubUrl` accepts exactly the URLs meeting those four conditions and rejects all others. (How a stop surfaces is per-chain: `error` for a Repo_Lookup per Req 9.11/9.12, the Req 2.9/2.11 messages for a Manifest_Fetch.)

**Validates: Requirements 9.10, 9.11, 9.12, 9.15, 2.7, 2.8, 2.10**

### Property 26: The token is attached only to allowlist-passing URLs

*For any* GitHub_Request_Chain run with a configured GITHUB_TOKEN, every individual HTTP request the GitHub_Client issues — the initial request and every followed redirect — carries the `Authorization` header only when its target URL passes `isAllowedGithubUrl`, and the client issues no request at all to a URL that fails the allowlist, so the token never leaves `api.github.com`.

**Validates: Requirements 9.16**

### Property 27: One request per source per name and version

*For any* Dependency_Manifest, during a single scan each data source is requested at most once per package name and version, counting a GitHub_Request_Chain (a Repo_Lookup or a Manifest_Fetch) and its followed redirects as one request.

**Validates: Requirements 10.5, 10.1**

### Scoring engine

### Property 28: Score is a bounded integer

*For any* RiskSignals, the Dead_Score is an integer in the inclusive range 0 to 100.

**Validates: Requirements 11.1**

### Property 29: Score determinism

*For any* RiskSignals, computing the Dead_Score and Score_Reasons twice yields identical results.

**Validates: Requirements 11.2**

### Property 30: Score monotonicity

*For any* RiskSignals A and B where B is Riskier_Or_Equal to A, the Dead_Score of B is greater than or equal to the Dead_Score of A.

**Validates: Requirements 11.3**

### Property 31: Dead_Score equals the capped weight-table sum

*For any* RiskSignals, the Dead_Score equals the smaller of 100 and the sum of the ten named Signal_Weights (W1 Package_Deprecated 40; W2 Version_Deprecated 10 when applicable; W3 archived 35; W4 vulns-no-fix min(30, 15n); W5 vulns-with-fix min(10, 5n); W6 highest severity 10/6/3/1/0; W7 days-since-publish 30/20/10/0 by highest tier reached; W8 days-since-push 10/5/0 by highest tier reached; W9 weekly downloads 5; W10 maintainers 6/3/0), each computed as its step function of the corresponding signal.

**Validates: Requirements 11.9, 11.10, 11.13, 11.14, 11.15, 11.16, 11.17, 11.18, 11.19, 11.20, 11.21, 11.23**

### Property 32: Version-deprecation weight does not stack with package deprecation

*For any* RiskSignals, the Version_Deprecated weight (W2) is 10 exactly when Version_Deprecated is known-true and Package_Deprecated is known-false, and is 0 whenever Package_Deprecated is true or unknown, so the 40-point package-deprecation weight replaces rather than adds to the 10-point version-deprecation weight.

**Validates: Requirements 11.11, 11.12**

### Property 33: Score implies reasons

*For any* RiskSignals, when the Dead_Score is greater than 0 the list of Score_Reasons is non-empty, and each risk signal that contributes to the score has a Score_Reason naming it and stating its value and its Signal_Weight.

**Validates: Requirements 11.6, 11.5, 11.22**

### Property 34: Unknown signals are neutral to the score

*For any* risk signal, a RiskSignals set in which that signal is unknown produces the same Dead_Score as the otherwise-identical set in which that signal holds its least-risky known value.

**Validates: Requirements 11.7**

### Property 35: Unknown signals are reported

*For any* RiskSignals, the set of names listed under "Not checked" is exactly the set of signals that are unknown.

**Validates: Requirements 11.8**

### Classifier

### Property 36: Classifier totality and reason

*For any* RiskSignals and Dead_Score, the Classifier returns exactly one Verdict and a non-empty plain-text reason naming the classification condition that produced it, and never throws.

**Validates: Requirements 12.1, 12.8**

### Property 37: Dead by package deprecation, archive, or high score

*For any* RiskSignals that are known Package_Deprecated, known-archived, or paired with a Dead_Score of 70 or higher, the Verdict is `dead`.

**Validates: Requirements 12.2**

### Property 38: Dead by unfixed vulnerability on a stale package

*For any* RiskSignals with at least one Vulnerability_Record with no fixed version and a known days-since-last-publish greater than or equal to the Stale_Publish_Threshold (730 days), the Verdict is `dead`.

**Validates: Requirements 12.3**

### Property 39: At-risk and healthy partition

*For any* RiskSignals that meet no `dead` condition, the Verdict is `at-risk` when the Dead_Score is 30–69 or at least one Vulnerability_Record is present, and `healthy` otherwise.

**Validates: Requirements 12.4, 12.5**

### Property 40: At-risk on version-only deprecation with upgrade reason

*For any* RiskSignals whose Version_Deprecated is known-true and Package_Deprecated is known-false and that meet no `dead` condition, the Verdict is `at-risk` and the verdict reason is "This version is deprecated, upgrade to <latest>" naming the Latest_Version.

**Validates: Requirements 12.4, 12.9**

### Property 41: Dead takes precedence over version-only deprecation

*For any* RiskSignals whose Version_Deprecated is known-true and Package_Deprecated is known-false but that also meet a `dead` condition of criterion 12.2 or 12.3, the Verdict is `dead`.

**Validates: Requirements 12.10**

### Property 42: Unknown signals satisfy no condition

*For any* classification condition that depends on a risk signal, making that signal unknown prevents that condition from firing on account of that signal.

**Validates: Requirements 12.6**

### Property 43: Classifier monotonicity

*For any* RiskSignals A and B where B is Riskier_Or_Equal to A, with each Dead_Score computed by the Scoring_Engine from the same signals, the Verdict for B is equal to or more severe than the Verdict for A in the order `healthy` < `at-risk` < `dead`.

**Validates: Requirements 12.7**

### Orchestration

### Property 44: One outcome per dependency

*For any* Dependency_Manifest, the Scan_Result contains exactly one Death_Certificate or one Unscanned_Dependency for each Dependency, and no Dependency produces both or neither.

**Validates: Requirements 13.4**

### Partial results and summary

### Property 45: Data gaps produce notices

*For any* Scan_Result, there is exactly one Partial_Data_Notice per distinct affected data source and cause, and each notice reports the number of affected Dependencies.

**Validates: Requirements 14.1**

### Property 46: Verdict counts partition the certificates

*For any* Scan_Result, the numbers of `dead`, `at-risk`, and `healthy` Verdicts sum to the number of Death_Certificates.

**Validates: Requirements 16.2**

### Property 47: Total dependency count invariant

*For any* Scan_Result, the total Dependencies count equals the number of Death_Certificates plus the number of Unscanned_Dependencies.

**Validates: Requirements 16.3**

### Property 48: Summary totals are correct

*For any* Scan_Result, the Summary_Bar's displayed totals equal the computed aggregates (total Dependencies, `dead` count, `at-risk` count, and total Vulnerability_Records), and the vulnerability total is labelled a minimum exactly when some Death_Certificate has unknown vulnerability data.

**Validates: Requirements 16.1, 16.5**

### Rate limiter

### Property 49: Window allow invariant

*For any* sequence of request timestamps from one Client_IP, a request is allowed exactly when fewer than 10 requests fall within the trailing 60-second window ending at that request.

**Validates: Requirements 19.3**

### Property 50: Window eviction

*For any* limiter state and advancing clock, every recorded request older than 60 seconds is discarded and never counts toward a later window.

**Validates: Requirements 19.6**

Rendering and drawer behavior (Req 15.2–15.5, 15.10, 17.2–17.6) are verified by example-based component tests rather than properties; see the Testing Strategy.

## Error Handling

The system treats failure as expected, not exceptional. Every external failure becomes a typed value that flows to the UI as partial results; only genuinely unprocessable input produces an error response to the form.

### Trust-boundary rejections (4xx to the form)

Handled in `app/api/scan/handler.ts` before any scan work, returned as a plain-text reason the `Scan_Form` displays while preserving the user's input:

| Condition | Response | Requirement |
| --- | --- | --- |
| Over the per-IP rate limit | HTTP 429, "Too many scans, try again in a minute" | 19.4, 19.7 |
| Invalid Repo_URL | 4xx + validator reason, no external request | 1.9 |
| Manifest_Fetch 404 **and** Repo_Lookup 404 (repo absent/private) | "Repository not found or not public" | 2.2 |
| Manifest_Fetch 404 **and** Repo_Lookup ok (repo exists, no root file) | "No package.json found at the repository root" | 2.3 |
| GitHub rate limit while fetching the manifest (`ManifestFetchResult` `rate_limited`) | message stating that the GitHub rate limit was reached and suggesting a package.json upload | 2.5 |
| Manifest_Fetch exceeds 3 redirects | "GitHub redirected this repository too many times" | 2.9 |
| Manifest_Fetch redirect `Location` off the allowlist | "GitHub redirected this repository to an unsupported location" (the `Location` is never requested) | 2.11 |
| Manifest_Fetch chain times out, network error, or 5xx | "Could not reach GitHub, try again or upload your package.json instead" | 2.13 |
| Manifest larger than 512 KiB (fetched or uploaded) | message stating the 512 KiB limit | 2.4, 3.2 |
| Empty upload | "The uploaded file is empty" | 3.3 |
| Upload not valid UTF-8 | plain-text reason | 3.4 |
| Not valid JSON / not an object / bad deps field | parse error from the Manifest_Parser | 4.2, 4.3, 4.4 |
| More than 300 Dependencies | message stating the 300-dependency limit | 4.10 |

### Per-source failures during a scan (partial results)

Each API_Client maps every failure mode to a `Source_Status` through the `fetchJson` wrapper and never throws to the orchestrator (Req 10.4):

| Failure | Source_Status | Downstream effect |
| --- | --- | --- |
| Request exceeds 5 s | `timeout` | signal unknown; Data_Gap; "Not checked" |
| 404 | `not_found` | package/repo-specific message; cached |
| 403/429 with exhausted limit | `rate_limited` | GitHub stops further requests this scan (Req 9.8); Data_Gap |
| 5xx or network error | `error` | signal unknown; Data_Gap |
| Repo_Lookup exceeds 3 redirects, or a redirect `Location` fails `isAllowedGithubUrl` (not `https`, not `api.github.com`, non-default port, or embedded credentials) | `error` | lookup stopped before the bad hop; the off-allowlist `Location` is never requested; signal unknown; Data_Gap (Req 9.11, 9.12) |
| GitHub repo 404 | `not_found` | "Source repository not found on GitHub" (Req 9.9) |
| No GitHub repo / non-GitHub host | `not_applicable` | not a Data_Gap; "Source repository is not on GitHub" |

Unknown signals contribute 0 to the Dead_Score (Req 11.7), satisfy no classification condition (Req 12.6), and are listed under "Not checked" (Req 11.8). The orchestrator rolls per-certificate statuses into the `Scan_Result.dataGaps` list, from which the Graveyard_Page renders one Partial_Data_Notice per source and cause (Req 14.1–14.6). Certificates always render from whatever data was collected (Req 14.6).

### Deadline

If the 10-second Scan_Deadline is reached with data still pending, the orchestrator marks each pending source `timeout` and returns the assembled `Scan_Result` (Req 13.3). The scan never hangs.

### Catastrophic failure

If the orchestrator throws before producing a `Scan_Result` (an unexpected bug), the route handler returns a generic plain-text error and the `Scan_Form` keeps the user's input (Req 14.7). No secret or stack detail is exposed (tech.md rule 3).

## Testing Strategy

The feature uses a dual approach: **property-based tests** (fast-check, run through Vitest) for the pure logic with universal properties, and **example-based unit, integration, and component tests** for specific scenarios, I/O mapping, wiring, and UI. This matches tech.md (Vitest + fast-check) and the file conventions in structure.md (`*.test.ts` beside unit code, `*.prop.test.ts` beside property-tested code).

### Property-based tests

- **Library**: fast-check, through Vitest. Property-based testing is not reimplemented.
- **Iterations**: each property test runs a minimum of 100 iterations (`fc.assert(..., { numRuns: 100 })` or higher).
- **Tagging**: each property test carries a comment referencing its design property, in the format **Feature: graveyard-scan, Property {number}: {property_text}**.
- **One test per property**: each of the 50 correctness properties above is implemented by a single property-based test. (The former rendering and drawer properties are now example-based component tests, below.)
- **Placement**: `lib/parsers/repo-url.prop.test.ts`, `lib/parsers/package-json.prop.test.ts`, `lib/parsers/npm-repository.prop.test.ts` (Property 15), `lib/validation/package-name.prop.test.ts`, `lib/clients/npm-registry.prop.test.ts` (Property 17), `lib/scoring/score.prop.test.ts` (Properties 28–35), `lib/scoring/classify.prop.test.ts` (Properties 36–43), `lib/scoring/signals.prop.test.ts`, `lib/clients/http.prop.test.ts`, `lib/clients/cache.prop.test.ts`, `lib/clients/osv.prop.test.ts`, `lib/clients/github.prop.test.ts` (Properties 24, 25, 26 — including the pure `isAllowedGithubUrl` and the token-scoping property), `lib/scan.prop.test.ts` (Property 44), `lib/summary.prop.test.ts` (Properties 45–48, run on generated `Scan_Result` data against the pure `lib/summary.ts` helpers), and `lib/rate-limit.prop.test.ts` (Properties 49, 50).

Generators needed:
- Owner/repo strings (valid and invalid), full GitHub URLs with injected disallowed components.
- Arbitrary strings and structured JSON objects with random `dependencies`/`devDependencies` maps, including overlapping names, invalid names, and non-string values.
- Package names (scoped, unscoped, legacy uppercase) and version strings with reserved characters.
- Published-version lists with dist-tags and semver ranges.
- `RiskSignals` with a `Known<T>` wrapper per field (including `versionDeprecated` and `highestSeverity` over `none`/`low`/`moderate`/`high`/`critical`), plus a `riskierOrEqual` derivation that produces a B that dominates a generated A (for the monotonicity properties). Include generators that drive the weight sum above 100 (for the cap, Property 31) and that toggle `deprecated` among true/false/unknown with `versionDeprecated` true (for the non-stacking, Property 32).
- npm packuments with varied `dist-tags.latest`, per-version `deprecated` strings, publish times, and repository URLs (for Properties 16, 17).
- npm `repository` field values (string or `{ type, url }`) in every supported GitHub form, plus absent, malformed, and non-`github.com` values, fed straight to the pure `extractGithubRepo` (for Property 15).
- OSV advisory lists with varied `affected` ranges and severity encodings.
- URL strings for `isAllowedGithubUrl` spanning scheme (`https`/other), host (`api.github.com`/other), port (default/non-default), and embedded credentials (present/absent), for Property 25.
- GitHub redirect chains of varied Redirect_Status (`301`, `302`, `307`), length, host, scheme, and port, for **both** a Repo_Lookup and a Manifest_Fetch, driven through a counting transport that records each request's target URL and whether it carried the `Authorization` header (for Properties 24, 25, 26).
- `Scan_Result` fixtures (varied verdict mixes, unscanned/rejected entries, data gaps) for the summary properties.
- Request-timestamp sequences with a controllable clock for the rate limiter.

The monotonicity properties (30, 43) are the highest-value tests: generate a base `RiskSignals` A, derive a B that is `Riskier_Or_Equal` by raising one or more fields along the risk order, and assert the score and verdict do not decrease. They exercise the W1/W2 deprecation swap, which is the one non-obvious monotone case.

### Unit tests (example and edge case)

Beside each module, covering the EXAMPLE and EDGE_CASE criteria from the prework: boundary lengths (200/201-char URLs, 512 KiB, 214-char names, 300/301 dependencies), the specific error messages (Req 2.2, 2.3, 3.3, 6.2, 7.6, 7.7, 8.6, 9.9), client field mappings (deprecation, maintainers, downloads, archived, pushed_at), invalid UTF-8 bytes, and the "all least-risky" scoring baseline (Req 11.4). Keep these focused; the property tests carry the broad input coverage.

### Integration tests (mock-based)

For the orchestrator (`lib/scan.test.ts`) and the route handler (`app/api/scan/handler.test.ts`, calling `createScanHandler` directly rather than going through `route.ts`), with injected mock clients (no real network):
- Validation precedes any network call (Req 1.8, 3.1, 19.1); rejected input triggers zero external requests.
- Concurrent fetching and the 10-second deadline: slow/never-resolving mocks assert the result returns on time with pending sources marked `timeout` (Req 13.1–13.3).
- GitHub auth header present/absent by `GITHUB_TOKEN` (Req 9.5, 9.6), token read only via `lib/env.ts` (Req 9.7), rate-limit exhaustion halts further GitHub calls (Req 9.8).
- Per-source and per-repo deduplication call counts, including repositories reached through a rename redirect (support for Properties 24, 27).
- GitHub redirects for **both** chains via the shared policy: a `301`/`302`/`307` to `api.github.com` is followed; a Repo_Lookup's final `full_name` dedupes later lookups (Req 9.1, 9.14); the whole chain shares the 5-second deadline (Req 9.13, 10.1); more than 3 hops or an off-allowlist `Location` (wrong scheme, host, non-default port, or embedded credentials) yields `error` for a Repo_Lookup (Req 9.11, 9.12) and the Req 2.9/2.11 messages for a Manifest_Fetch, in both cases with no request to the bad `Location`; and the `GITHUB_TOKEN` is attached only to allowlist-passing URLs on every hop (Req 9.16).
- Manifest_Fetch end to end: it follows redirects so a renamed repository returns the current root `package.json` (Req 2.1, 2.7); a contents `404` triggers the 404 disambiguation — a `Repo_Lookup` on the same client separates "Repository not found or not public" (Req 2.2) from "No package.json found at the repository root" (Req 2.3) — and that fallback lookup warms the alias map and archived/`pushed_at` cache; a rate-limited contents response yields `rate_limited` and the Req 2.5 message; a timeout, network error, or 5xx returns the Req 2.13 message.
- The haunted example scans the bundled manifest through the same pipeline and ignores any user-supplied path or content (Req 18.2, 18.5).
- No `Scan_Result` is retained in server module state after the response (Req 13.6, 3.6).
- Rate limiter: the 11th request in 60 s returns 429 with the exact message and makes no external call (Req 19.4); undetermined IP uses a shared key (Req 19.5); mixed request kinds all count (Req 19.2).

### Component tests (example-based, React Testing Library through Vitest)

Per tech.md, the Graveyard_Page, Grave, Summary_Bar, and DeathCertificateDrawer are covered by example-based component tests (`components/graveyard/*.test.tsx`). These replace the former rendering/drawer properties (change request item 5) while keeping the same requirement coverage; each test renders representative certificates rather than generated inputs:

- **Grave renders its certificate**: render `dead`, `at-risk`, and `healthy` certificates and assert the correct visual variant (tombstone / cracked grave / undisturbed ground), the package name, the verdict as a plain-text label, the Dead_Score, the first Score_Reason, and the accessible name containing name + verdict (Req 15.2, 15.3, 15.4, 15.8).
- **Grave ordering**: render a mixed `Scan_Result` and assert the DOM order is verdict (`dead`, `at-risk`, `healthy`), then Dead_Score descending, then name ascending (Req 15.5).
- **External text is escaped**: render a certificate whose deprecation message and vulnerability summary contain markup (e.g. `<img onerror=...>`); assert the text appears escaped and no element was injected (Req 15.10).
- **Drawer completeness**: render the drawer for a certificate and assert every field — each Vulnerability_Record, each Score_Reason, and each data source's Source_Status — is present (Req 17.2).
- **Dates absolute and relative**: assert each date shows both the absolute date and days-before-scan, computed from the `ScanResult.scanTime` ISO string passed to the drawer rather than the test machine's clock (Req 17.3).
- **Advisory links**: assert each advisory id links to its `osv.dev` page (Req 17.4).
- **Drawer dialog semantics**: assert `role="dialog"` and an accessible name containing the package name (Req 17.6).

Plus the remaining UI EXAMPLE criteria and accessibility behavior: empty-result message (Req 4.11), result renders on the landing page without navigation (Req 15.1), progress indicator text "Digging up your dependencies…" (Req 13.5), unscanned/rejected section (Req 15.6), verdict conveyed with text (Req 15.9), keyboard focus and activation of a Grave (Req 15.7), the drawer's focus move/trap/restore and Esc-to-close (Req 17.1, 17.5, 17.7–17.9), and the partial-data notices including the no-token case that reveals only the token's absence (Req 14.2–14.5, 14.7).

### The haunted example manifest and fixture

**Manifest.** A static `package.json` bundled with Exhume at `lib/haunted-example.json`, read by the route handler from disk with no user-supplied path or content (Req 18.5). Its contents are fixed by Req 18.3–18.4:

- `dependencies`: `request` `2.88.2`, `left-pad` `1.3.0`, `node-uuid` `1.4.8`, `querystring` `0.2.1`, `ip` `2.0.1`, `har-validator` `5.1.5`, `lodash` `4.17.15`, `minimist` `1.2.0`, `express` `4.17.1`, `moment` `2.29.1`, `axios` `0.21.0`, `react` `^19.0.0`, `zod` `^4.0.0`.
- `devDependencies`: `tslint` `6.1.3`, `node-sass` `9.0.0`.

That is 13 `dependencies` and 2 `devDependencies`, 15 Dependencies in total. `ip` `2.0.1` was added by the `resurrection` spec (Requirement 20, amending Req 18.3 and 18.11).

**Fixture.** `lib/__fixtures__/haunted-example/` holds the `Haunted_Example_Fixture`: the recorded npm registry metadata, npm weekly-download counts, OSV.dev responses, and GitHub Repo_Lookup responses (including the `stevemao/left-pad` → `left-pad/left-pad` redirect response) captured from the live services on 1 Dec 2026, plus a `captureTime` field holding that instant (Req 18.6). Responses are stored as JSON keyed by HTTP method + request URL so the transport can look each one up exactly. The caret ranges `react` `^19.0.0` and `zod` `^4.0.0` are pinned by whatever the recorded registry metadata resolved to on the capture date (Req 18.7).

**Merge_Mode and Pre_Merge_Baseline** (`resurrection` Requirement 20). The `ip` entries were not part of the original recording. The Fixture_Recorder's Merge_Mode takes a list of package names (here `ip`), sends live requests only for those packages, and adds the recorded responses to `responses.json` under the existing `captureTime` of 1 Dec 2026, leaving every pre-existing entry and the `captureTime` byte-for-byte unchanged. It writes no file and exits non-zero when a recorded request key already exists or a write check fails (every request succeeded, no token value or `authorization` header, expected verdicts for all 15 Dependencies). The committed `lib/__fixtures__/haunted-example/pre-merge-baseline.json` holds the pre-merge `captureTime` and the SHA-256 hash of each pre-merge response, and a Fixture_Merge_Check test verifies that the merged fixture kept every pre-merge entry unchanged and that every added request key belongs to `ip` or to the repository of `ip`.

**Fixture_Transport.** A test double injected in place of `fetchJson`'s underlying `fetch` (through the `ClientBundle`), it serves every API_Client response from the fixture and makes no live request (Req 18.8). A request whose method+URL is not in the fixture fails the test with an error naming the missing request (Req 18.9), so the fixture cannot silently drift from the code's request shape.

**Haunted verdict test** (`lib/scan.haunted.test.ts`, example-based). Runs `runScan` on the parsed manifest with `scanTime` set to the fixture's `captureTime` (Req 18.10) and the `Fixture_Transport` as the client bundle, then asserts the verdicts of Req 18.11–18.13:

- `dead`: `request`, `left-pad`, `node-uuid`, `querystring`, `ip`, `har-validator`, `tslint`, `node-sass`.
- `at-risk`: `lodash`, `minimist`, `express`, `moment`, `axios`.
- `healthy`: `react`, `zod`.

Fixing `scanTime` to the capture time makes the day-based weights and therefore these verdicts deterministic no matter when the test runs. This test, not the live service, is the source of truth for the example's behavior.

**Fixture_Check** (`lib/scan.haunted-fixture.test.ts`, a test separate from the verdict assertions, Req 18.15). It inspects the recorded `Haunted_Example_Fixture` directly — not the scan output — and asserts criterion 18.14: for `lodash`, `minimist`, `moment`, `express`, and `axios`, every recorded OSV.dev advisory has a **fixed** version for the affected range that contains that package's recorded Resolved_Version. If any advisory for one of those packages has no such fixed version, the Fixture_Check fails with an error that names the offending package and advisory id (Req 18.16). This isolates a faulty re-recording from the verdict logic: a bad capture fails here with a precise cause instead of producing a confusing verdict mismatch in the haunted verdict test.

**Confirmed recorded facts** (verified live on 1 Dec 2026, the capture date; informative — they explain why the verdicts above hold):

- `lodash` `4.17.15` was last published 243 days before the capture time and `moment` `2.29.1` 77 days before, so neither is past the Stale_Publish_Threshold (730 days). Each has at least one advisory, every recorded advisory carries a fixed version, and neither is Package_Deprecated or archived, so each is `at-risk` from the present vulnerability and/or a 30–69 score, not `dead`.
- `minimist` `1.2.0` was last published about 1,375 days before the capture time, which **is** past the Stale_Publish_Threshold, but every recorded `minimist` advisory has a fixed version, so `vulnsNoFix` is 0 and the `dead` condition of Req 12.3 does not apply; `minimist` stays `at-risk` with a score of roughly 40.
- `express` `4.17.1` and `axios` `0.21.0` likewise have advisories that all carry a fixed version and are neither deprecated nor archived, so they are `at-risk`.
- `react` and `zod` record **no** advisories on their pinned resolved versions and are neither deprecated nor archived nor stale enough to reach a 30+ score, so they classify `healthy`.
- The `dead` set reaches `dead` through Package_Deprecated (`request`, `node-uuid`, `querystring`, `tslint`, `node-sass` are deprecated on npm), an archived source repo, a score ≥ 70, or an unfixed advisory on a package stale ≥ 2 years (`left-pad`'s repo redirect `stevemao/left-pad` → `left-pad/left-pad` must resolve so its push date is read). `ip` `2.0.1` is in the last group: its recorded advisory CVE-2024-29415 has no fixed version and its last publish is at least 730 days before the capture time (Req 12.3).
- The Revived_Registry of the `resurrection` spec does not change these verdicts (`resurrection` Requirement 20, criterion 9). With both revivals applied, the Summary_Bar of the haunted example shows 15 total, 6 dead, 5 at-risk, 2 healthy, and 2 revived, because `ip` and `querystring` are counted as revived instead of dead.

The verdict assertions in Req 18.11–18.13 are the requirement; no exact Dead_Score is required. The Fixture_Check (Req 18.14–18.16) guards the one recorded fact those verdicts most depend on.

**Live-button caveat.** The one-click "Try a haunted example" button runs against the live npm/OSV/GitHub services, so its verdicts can drift over time as packages are deprecated, advisories are added, or repositories are archived. That drift is expected; the recorded-fixture test above is the deterministic contract for the example.
