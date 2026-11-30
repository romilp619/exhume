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
- **Error state**: map failures (timeout, rate limit, 404, network) to typed results, not raw exceptions. The UI shows a clear message, such as "GitHub rate limit reached, archived status unknown", and keeps rendering partial results.
- All external calls go through the clients in `lib/clients/`. Components and route handlers never call external APIs directly.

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
