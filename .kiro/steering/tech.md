---
inclusion: always
---

# Tech Stack and Rules

## Stack

- **Framework**: Next.js with the App Router.
- **Language**: TypeScript with `strict: true`. Avoid `any`; use `unknown` and narrow it.
- **Styling**: Tailwind CSS.
- **Hosting**: Vercel.
- **Unit tests**: Vitest. Run once with `vitest --run`, never in watch mode from automation.
- **Property-based tests**: fast-check, run through Vitest.

## Data sources

| Source | Used for | Auth |
| --- | --- | --- |
| OSV.dev API | Known vulnerabilities per package and version | None |
| npm registry API | Versions, publish dates, deprecation, maintainers, repo URL | None |
| GitHub REST API | Archived status, last commit, issue activity | Optional `GITHUB_TOKEN` from `.env` |

The app must work without a GitHub token. Without one it hits lower rate limits, so degrade gracefully and tell the user when GitHub data is incomplete.

## No paid AI at runtime

The deployed app makes no calls to paid AI or LLM APIs. The resurrection agents run during development (in Kiro); the runtime only scans, scores, and displays results.

## Rules

### 1. Never change a revived package's public API

- Keep every export, function signature, default export shape, and module format (CJS/ESM) the original exposes.
- Keep observable behavior identical, including return values, thrown errors, and edge-case quirks. Fixing a CVE is the only accepted reason to change behavior, and that change must be documented in the package's `RESURRECTION.md`.
- Equivalence is proven with differential property tests. Install the original under an npm alias (for example `"original-left-pad": "npm:left-pad@1.3.0"`), generate inputs with fast-check, and assert that both versions produce the same result or throw the same error.

### 2. Every external API call has a timeout, caching, and a friendly error state

- **Timeout**: pass `AbortSignal.timeout(ms)` to every `fetch`. No call may hang indefinitely.
- **Caching**: cache responses, through the Next.js fetch cache (`next: { revalidate }`) or a TTL cache in `lib/clients/cache.ts`. Don't refetch the same package data within a scan.
- **Error state**: map failures (timeout, rate limit, 404, network) to typed results, not raw exceptions. The UI shows a clear message, such as "GitHub rate limit reached, archived status unknown", and keeps rendering partial results. A failed or empty npm lookup (including a 404) is never classified as healthy: classification returns `unknown` and the UI says so.
- All external calls go through the clients in `lib/clients/`. Components and route handlers never call external APIs directly.

#### Timeouts and limits

| Limit | Value | Where it lives | Why |
| --- | --- | --- | --- |
| Packument timeout (per request) | 30 s | `PACKUMENT_TIMEOUT_MS` in `lib/clients/npm-registry.ts` | The full npm document for `next` is about 31 MB uncompressed, and 30 s allows a sustained rate of about 1 MB/s of JSON while still capping slower transfers as `timeout`. |
| Other per-request timeout (OSV, GitHub, downloads) | 5 s | `REQUEST_TIMEOUT_MS` in `lib/clients/http.ts` | These responses are a few KB, so 5 s is generous and a stuck request is reported quickly. |
| Scan deadline | 45 s | `SCAN_DEADLINE_MS` in `lib/manifest-pipeline.ts` | The longest chain is one packument (30 s) followed by OSV or GitHub (5 s), and the extra 10 s covers queueing and parsing. Anything unsettled at 45 s is recorded as `timeout`. |
| Packument concurrency | 4 | `PACKUMENT_CONCURRENCY` in `lib/scan.ts` | Each 31 MB document becomes a heap object of well over 100 MB, so four at a time bounds serverless memory and parse work. |
| Shared request pool (OSV, GitHub, downloads) | 10 | `DEFAULT_CONCURRENCY` in `lib/scan.ts` | Packuments use their own lane, so small requests never queue behind large documents. |
| Route `maxDuration` | 60 s | `app/api/scan/route.ts` | The 45 s scan plus the manifest fetch (two 5 s GitHub calls) plus 5 s of headroom is 60 s, which is also the highest value the default Vercel Hobby configuration accepts. |
| Client scan timeout | 60 s | `CLIENT_TIMEOUT_MS` in `components/scan/scan-client.ts` | The browser waits as long as the scan route may take, so it never gives up before the server does. |

The packument limit is the only per-request limit above 5 s. Do not raise any other request to a longer limit without adding a reason here. A test enforces the invariants between these numbers (`app/api/scan/limits.test.ts`, added in task 6 of the `npm-packument-timeout-fix` spec): the packument timeout exceeds the 5 s limit, the scan deadline is at least the packument timeout plus 5 s plus 10 s, `maxDuration` covers the scan deadline plus two 5 s calls plus 5 s, and the packument concurrency does not exceed the shared pool. The test also checks that `CLIENT_TIMEOUT_MS` is at least the route `maxDuration` and at least the scan deadline plus two 5 s calls plus 5 s. The same test checks that this file contains each value.

> **Measured parse time (manual, one-off).** `JSON.parse` of a ~31 MB packument-shaped string took about 17 to 28 ms for a document in the style of `lib/clients/large-packument.fixture.ts` (few objects, long `readme` strings), and about 100 to 140 ms for a 34 MB document made of roughly 30 000 versions with small nested objects (dependency maps, `dist` blocks), which is closer to a real packument. Five runs each, Node 24.14.0 on Windows x64, Intel i7-14650HX, warm process. The numbers are from one fast desktop machine and will be several times higher on a small serverless instance. They cover only `JSON.parse`, not download, decompression or garbage collection. The virtual clock used in tests cannot measure this, so the tests prove the structural guarantee (small requests are not queued behind packuments) and not that event-loop blocking is gone.

### 3. Secrets only in `.env`, never committed

- Read secrets only on the server, through `lib/env.ts`. Never expose them with a `NEXT_PUBLIC_` prefix.
- Document required variables in `.env.example` with placeholder values.
- Never log secrets or include them in error messages.
- Never add `.kiro` to `.gitignore`. Steering docs, specs, and hooks are part of the repo.

### 4. Security first

- No `eval`, `new Function`, `vm` with untrusted code, or dynamic `require`/`import` of user-supplied names.
- Validate all user input at the trust boundary (route handlers and server actions):
  - **Repo URLs**: allow only `https://github.com/<owner>/<repo>` with a strict pattern. Reject other hosts, credentials in URLs, and path traversal. This also prevents SSRF.
  - **Uploaded `package.json`**: enforce a size limit, parse with `JSON.parse` inside try/catch, validate the shape, and validate every package name against npm naming rules before using it in an API call.
- Sanitize anything rendered. Rely on React escaping. Don't use `dangerouslySetInnerHTML`. If package READMEs or descriptions are ever rendered as Markdown, sanitize the HTML first.
- URL-encode package names and versions when building API URLs.

### 5. Prefer small pure functions

- Keep parsing, validation, scoring, and classification as pure functions that take data in and return data out, with no I/O.
- Keep I/O (fetching, caching, env access) in thin wrappers at the edges.
- Write property tests for pure logic. Examples: scoring is monotonic in risk signals, parsers never throw on arbitrary input, classification is total.

## Conventions

- Place tests next to the code: `foo.test.ts` for unit tests and `foo.prop.test.ts` for property tests.
- Prefer Server Components. Add `"use client"` only for interactive pieces.
- Use named exports in `lib/`.
