# Design Document

## Overview

Graveyard MCP is a local, stdio-only Model Context Protocol server in the npm workspace `mcp/graveyard-mcp/`. It wraps Exhume's existing scan and revival logic (`lib/`) in four tools so Kiro agents get the same verdicts as the web app without a web server or an open port.

The design has three moving parts:

1. **A shared manifest pipeline in `lib/`.** The repository-URL and upload manifest logic now inside `app/api/scan/handler.ts` (`manifestFromBytes`, `fetchRepoManifest`, `manifestFetchFailure`, the `MESSAGES` those steps use, `MAX_DEPENDENCIES`, and `SCAN_DEADLINE_MS`) moves to a new `lib/` module. It returns typed `ManifestFailure` values. The web handler maps a failure to an HTTP status; the MCP server maps it to a plain-text `Tool_Error`. `app/api/scan/handler.test.ts` keeps passing unchanged.
2. **The MCP server** in `mcp/graveyard-mcp/`, built on `@modelcontextprotocol/sdk`: `src/server.ts` composes the tools, `src/index.ts` only starts it over stdio, and each tool lives in its own file under `src/tools/`. Both network tools share one `Tool_Limiter`, and every verdict comes from `lib/`.
3. **Workspace wiring**: `.kiro/settings/mcp.json` registering the server, a "Dependency watchdog" `PostFileSave` agent hook, and an edit to `.kiro/agents/exorcist.md` so the Exorcist reads advisory ids from `death_certificate`.

The server imports only from the workspace root `lib/`, never from `app/` or `components/`, so the shared pipeline is the only code the two entry points hold in common.

## Architecture

```
┌──────────────┐     stdio (JSON-RPC)      ┌──────────────────────────────┐
│  MCP_Client  │◀─────────────────────────▶│  Graveyard_MCP_Server         │
│  (Kiro)      │                           │  src/index.ts + src/server.ts │
└──────────────┘                           │  - Env_Loader (.env.local)    │
                                           │  - one Tool_Limiter           │
                                           │  - Revived_Registry (startup) │
                                           └───────────────┬───────────────┘
                                                           │ registerTool
                   ┌───────────────────────────────────────┼───────────────────────────────┐
                   │                      │                 │                 │              │
            ┌──────▼──────┐        ┌──────▼──────┐   ┌──────▼──────┐   ┌──────▼──────┐
            │scan_manifest│        │death_cert.  │   │check_revival│   │list_revived │
            │ (network)   │        │ (network)   │   │ (offline)   │   │ (offline)   │
            └──────┬──────┘        └──────┬──────┘   └──────┬──────┘   └──────┬──────┘
                   │                      │                 │                 │
       ┌───────────┴──────────┐    ┌──────┴──────┐    ┌─────┴─────────────────┴─────┐
       │ src/tools/* (pure     │    │ Scan_Engine │    │ lib/revived/registry.ts     │
       │  input mapping,       │    │ runScan     │    │  matchRevival,              │
       │  output shaping)      │    └──────┬──────┘    │  resolveGraveState          │
       └───────────┬──────────┘           │           │ lib/revived/install-snippet │
                   │              ┌────────▼────────┐  └─────────────────────────────┘
       ┌───────────▼──────────┐   │ Client_Bundle    │
       │ lib/manifest-pipeline│   │ (OSV, npm, GitHub)│──▶ external APIs (timeouts, cache)
       │  (shared with web)   │   └──────────────────┘
       └──────────────────────┘
```

### Request lifecycle of a Network_Tool (`scan_manifest`, `death_certificate`)

Order mirrors the web handler's rule "rate limit, then validate, then any external call" (Req 8.2). The SDK's schema check runs before step 1; it makes no network request and does not count against the limiter.

1. **Rate limit.** Check the single shared `Tool_Limiter` with the fixed key. On rejection, return the `Tool_Error` "Too many scans, try again in a minute" and make zero network requests (Req 8.1–8.3).
2. **Validate input** with the tool's pure input mapper. On failure, return a `Tool_Error` carrying the mapper's reason and make zero network requests (Req 3.2–3.6, 5.2–5.4).
3. **Build one `Client_Bundle`** with the Github_Token (read only through `getGithubToken`, Req 10.4) and an `AbortController` signal. The controller is aborted when the call ends and when the `Scan_Deadline` (10 000 ms) passes. As in the web handler, the deadline timer starts immediately before `runScan`, so the repository manifest fetch is bounded by the clients' per-request timeouts and the scan itself gets the full deadline (Req 8.6).
4. **Fetch + scan** through the Manifest_Pipeline (for `scan_manifest` with `repoUrl`) and `runScan`, passing the bundle as `clients`. `runScan` ignores its own `token` option when `clients` is given, so the token reaches GitHub only through the bundle.
5. **Shape the output** with a pure function and return it as MCP text content holding one JSON document.

### Offline tools (`check_revival`, `list_revived`)

Handled entirely from the in-memory `Revived_Registry`. They never touch the `Tool_Limiter` and make zero network requests (Req 6.7, 7.4, 8.4).

### Server startup

1. **Env_Loader** reads `.env.local` from the workspace root and sets each key into `process.env` only when that key is absent, so an already-set variable keeps its value (Req 10.1, 10.2). A missing or unreadable file is ignored (Req 10.3).
2. Read the bundled `lib/revived/registry.generated.json` and parse it with `parseRegistryResult`. (`parseRegistry` never reports a failure; it returns an empty registry, so it cannot drive Req 9.6.) On a read or parse failure the offline tools answer with an "unavailable" `Tool_Error` and the network tools run with an empty registry (Req 9.6).
3. Create one `Tool_Limiter` (`createRateLimiter`, 10/60 s).
4. Register the four tools and connect the stdio transport.

## Shared manifest pipeline (`lib/manifest-pipeline.ts`)

The pipeline is the only logic the web handler and the MCP server share directly. It is pure except for the GitHub fetch, which it performs through an injected `ClientBundle` (Req 2.3).

### Typed failure instead of a `Response`

Today `handler.ts` builds a `Response` at each failure. The pipeline instead returns a `ManifestFailure` that names the failure kind and carries the plain-text message; each caller maps that to its own transport (Req 2.2).

```ts
// lib/manifest-pipeline.ts

/** Largest Dependency_Manifest the scan accepts (moved from handler.ts). */
export const MAX_DEPENDENCIES = 300;

/** Scan_Deadline in milliseconds (moved from handler.ts). */
export const SCAN_DEADLINE_MS = 10_000;

/** Failure kinds, each tied to one HTTP status in the web handler. */
export type ManifestFailureKind =
  | "too_large"          // 413: over the 512 KiB Upload_Limit (validateUpload reason)
  | "invalid_upload"     // 400: empty or non-UTF-8 (validateUpload reason)
  | "invalid_manifest"   // 422: parseManifest rejected the text (parseManifest reason)
  | "too_many_dependencies" // 422: over MAX_DEPENDENCIES
  | "repo_not_found"     // 404: repository missing or not public
  | "no_package_json"    // 404: repo exists but has no root package.json
  | "github_rate_limited"// 429
  | "too_many_redirects" // 502
  | "unsupported_redirect"// 502
  | "github_unreachable";// 502

export type ManifestFailure = { kind: ManifestFailureKind; message: string };

export type ManifestResult =
  | { ok: true; manifest: DependencyManifest }
  | { ok: false; failure: ManifestFailure };

/** Kinds whose message is fixed. The other three carry the validator's own reason. */
export type FixedMessageKind = Exclude<ManifestFailureKind, "too_large" | "invalid_upload" | "invalid_manifest">;

/** The plain-text message for every fixed-message pipeline failure, defined once (Req 2.7). */
export const MANIFEST_MESSAGES: Record<FixedMessageKind, string>;

/** Upload/haunted-example path: size + UTF-8 check, parse, Dependency_Cap. */
export function manifestFromBytes(bytes: Uint8Array): ManifestResult;

/** Repository path: fetch root package.json, disambiguate missing repo vs file. */
export function fetchRepoManifest(
  clients: ClientBundle,
  ref: RepoRef,
): Promise<ManifestResult>;
```

`manifestFromBytes` and `fetchRepoManifest` keep the exact control flow they have in `handler.ts` today, including the "a contents 404 cannot tell a missing repository from a missing file, so a Repo_Lookup decides" step. Only the return type changes from `Response`/`ManifestOutcome` to `ManifestResult`.

`MANIFEST_MESSAGES` holds the strings that are currently in `handler.ts`'s `MESSAGES` for these steps: `tooManyDependencies` (built from `MAX_DEPENDENCIES`), `repoNotFound`, `noPackageJson`, `githubRateLimited`, `tooManyRedirects`, `unsupportedRedirect`, `githubUnreachable`. `too_large` and `invalid_upload` carry the reason from `validateUpload` (for example "The uploaded file is larger than the 512 KiB limit"), and `invalid_manifest` carries the reason from `parseManifest`, exactly as `handler.ts` does today. `MESSAGES.tooLarge` is not a pipeline message: the handler uses it for its request-body cap, so it stays in `handler.ts`. `MAX_DEPENDENCIES` and `SCAN_DEADLINE_MS` are defined here and nowhere else; `handler.ts` only re-exports them (Req 2.7).

### Web handler after the move

`handler.ts` imports `SCAN_DEADLINE_MS` and `MAX_DEPENDENCIES` from the pipeline and re-exports them, so `handler.test.ts` keeps importing `MAX_DEPENDENCIES` from `./handler`. It keeps its own `MESSAGES` for request-level concerns the pipeline does not own (rate limit, request body over the cap, unsupported content type, invalid JSON body, missing `repoUrl`, missing file, unexpected). For `tooManyDependencies` and the GitHub/repo messages it re-exports or references `MANIFEST_MESSAGES`, so the literals stay in one place and the test file's `MESSAGES.tooManyDependencies` etc. still resolve to the same strings.

A thin adapter maps a `ManifestFailure` to the handler's existing `(status, message)` response:

```ts
// in handler.ts
const STATUS_BY_KIND: Record<ManifestFailureKind, number> = {
  too_large: 413, invalid_upload: 400, invalid_manifest: 422,
  too_many_dependencies: 422, repo_not_found: 404, no_package_json: 404,
  github_rate_limited: 429, too_many_redirects: 502,
  unsupported_redirect: 502, github_unreachable: 502,
};
function failureResponse(f: ManifestFailure): Response {
  return fail(STATUS_BY_KIND[f.kind], f.message);
}
```

Because every status and message is preserved, `app/api/scan/handler.test.ts` passes without a change to its assertions (Req 2.5, 2.6). The `invalid_upload` kind carries the exact reason from `validateUpload`, and the 413-vs-400 split for an oversized upload is preserved: `manifestFromBytes` returns `too_large` when `bytes.byteLength > MAX_UPLOAD_BYTES` and `invalid_upload` otherwise, matching today's `status = bytes.byteLength > MAX_UPLOAD_BYTES ? 413 : 400`.

The MCP server maps the same `ManifestFailure` straight to `toolError(f.message)`.

## Components and Interfaces

### `src/server.ts` (composition) and `src/index.ts` (entry point)

`src/server.ts` exports `ServerDeps` and `createGraveyardServer`. `src/index.ts` holds only `main()` and calls it at module load, so tests import `src/server.ts` and never start the stdio transport.

```ts
// src/server.ts
export type ServerDeps = {
  rateLimiter: RateLimiter;            // one Tool_Limiter per process
  registry: RevivedRegistry | null;    // null => parse failed at startup
  getToken?: () => string | undefined;  // defaults to getGithubToken
  now?: () => Date;                      // Scan_Time clock, defaults to () => new Date()
  deadlineMs?: number;                   // defaults to SCAN_DEADLINE_MS (10_000)
  createClients?: (o: { token: string | undefined; signal: AbortSignal }) => ClientBundle;
  transport?: Transport;                 // injected into the default client factory for tests
};

/** Builds and wires the McpServer without connecting a transport. */
export function createGraveyardServer(deps: ServerDeps): McpServer;

// src/index.ts
/** Production composition: load env, parse registry, create limiter, connect stdio. */
export async function main(): Promise<void>;
```

`createGraveyardServer` is the seam the integration tests use: they pass a mocked `createClients` or `transport`, an injected clock, and a prebuilt registry, then connect an in-process client over a linked transport pair. `main` is the only code that reads `.env.local`, the real registry file, and `process.stdout`. Nothing but MCP protocol messages reaches stdout; startup diagnostics go to stderr (Req 1.7).

The `SCAN_DEADLINE_MS` constant is imported from `lib/manifest-pipeline.ts`, so the MCP deadline equals the web deadline (Req 3.9, 5.5, 8.6, 8.7).

### Tool files under `src/tools/`

One file per tool (kebab-case), each exporting a pure input mapper, a pure output shaper where applicable, and a `register(server, ctx)` function. Splitting the pure mapping/shaping from the SDK registration is what makes the property tests possible without the SDK.

```
src/tools/scan-manifest.ts
src/tools/death-certificate.ts
src/tools/check-revival.ts
src/tools/list-revived.ts
src/tools/errors.ts        // toolError(), the unexpected-error message, result helpers
src/tool-context.ts        // ToolContext passed to every register()
```

```ts
// src/tool-context.ts
export type ToolContext = {
  rateLimiter: RateLimiter;
  registry: RevivedRegistry | null;
  getToken: () => string | undefined;
  now: () => Date;
  deadlineMs: number;
  createClients: (o: { token: string | undefined; signal: AbortSignal }) => ClientBundle;
};
```

### Input schemas and validation

Each tool declares a Zod input schema so the SDK rejects a structurally wrong call before the handler runs, returning a `Tool_Error` that names the invalid argument (Req 9.4). Business validation (repo URL shape, registry specifier, exact version, package name) runs inside the handler through the pure mapper, because those rules live in `lib/` and produce the project's own messages.

```ts
// scan_manifest: exactly one of manifest / repoUrl
const scanManifestSchema = z.object({
  manifest: z.string().optional(),
  repoUrl: z.string().optional(),
});

// death_certificate
const deathCertificateSchema = z.object({ name: z.string(), version: z.string() });

// check_revival
const checkRevivalSchema = z.object({ name: z.string(), version: z.string() });

// list_revived
const listRevivedSchema = z.object({}).strict();
```

The "exactly one of manifest or repoUrl" rule (Req 3.2) is enforced in the mapper, not the schema, so the message is the project's own.

How `McpServer` reports a schema mismatch depends on the SDK version: some versions throw a JSON-RPC `InvalidParams` error, others return an `isError` result whose text embeds the raw Zod issue JSON. Neither is guaranteed to be the single plain-text `Tool_Error` Req 9.4 asks for. Task 3.1 records what the installed version does. If it does not meet Req 9.4, the server registers its tools on the SDK's low-level `Server` instead, with explicit `tools/list` and `tools/call` handlers that publish the same JSON Schemas and pass the raw arguments to the mappers. The mappers are total over `unknown` and already name the wrong argument (for example "name must be a string"), so they produce the Req 9.4 message in both cases.

### Pure input mappers

Each mapper is total: for any argument object it returns either a validated request or a `ToolError`, and never throws (Req 14.1).

```ts
export type ToolError = { message: string };  // single-line plain text

export type ScanManifestRequest =
  | { source: "manifest"; manifest: DependencyManifest }
  | { source: "repo"; ref: RepoRef };
export function mapScanManifest(args: unknown): ScanManifestRequest | ToolError;

export type DeathCertificateRequest = { name: string; version: string };
export function mapDeathCertificate(args: unknown): DeathCertificateRequest | ToolError;

export type CheckRevivalRequest = { name: string; version: string };
export function mapCheckRevival(args: unknown): CheckRevivalRequest | ToolError;
```

- Every mapper first checks that its arguments are an object and that each present field is a string, and on failure returns a message that names the argument (Req 9.4).
- `mapScanManifest`: reject when both or neither of `manifest`/`repoUrl` are present. For `manifest`, run `manifestFromBytes(new TextEncoder().encode(text))` and surface a `ManifestFailure` message. For `repoUrl`, run `validateRepoUrl` and carry its reason on failure; the repo fetch itself happens later with the scan's `Client_Bundle` (Req 3.7).
- `mapDeathCertificate`: `validatePackageName(name)`; then the version gate — reject empty, `> 256` chars, or `classifySpecifier(version) !== "registry"` with "a version, range, or dist-tag from the npm registry is required" (Req 5.4).
- `mapCheckRevival`: `validatePackageName(name)`; then `isExactVersion(version)`; on failure the message names an example such as `1.3.0` (Req 6.3).

### Exact_Version predicate

```ts
// src/tools/check-revival.ts
import * as semver from "semver";
/** True iff `v` is a valid semver version equal to its own normalized form. */
export function isExactVersion(v: string): boolean {
  return typeof v === "string" && semver.valid(v) === v;
}
```

`semver.valid(v)` returns the normalized version string or null, so `semver.valid(v) === v` accepts exactly the normalized versions and rejects ranges, wildcards, a leading `v` or `=`, and dist-tags (Req 6.3, 14.2).

### Output shaping

```ts
// scan_manifest
export type CompactCertificate = {
  name: string;
  resolvedVersion: string | null;
  verdict: Verdict;
  graveState: GraveState;
  deadScore: number;
  verdictReason: string;
  scoreReasons: string[];
  vulnerabilities: { id: string; severity: Severity; fixedVersion: string | null }[];
};
export type ScanManifestResult = {
  scanTime: string;
  summary: GraveSummaryTotals;        // buildGraveSummary(certs, unscanned, registry)
  certificates: CompactCertificate[]; // same order as ScanResult.certificates
  unscanned: UnscannedDependency[];
  rejected: RejectedEntry[];
  dataGaps: DataGap[];
  notices: string[];                  // describeDataGap per gap (Req 4.6)
};
export function shapeScanManifest(result: ScanResult, registry: RevivedRegistry): ScanManifestResult;
```

`shapeScanManifest` copies each `CompactCertificate` field verbatim from the source `DeathCertificate` and sets `graveState = resolveGraveState(cert.verdict, matchRevival(registry, cert.name, cert.resolvedVersion))` (Req 4.2–4.4). `notices` reuses `describeDataGap`. Today it lives in `components/graveyard/PartialDataNotices.tsx`, which the server must not import, so `describeDataGap` and its `SOURCE_LABEL`, `UNKNOWN_FIELDS`, and `CAUSE_PHRASE` tables move to the pure module `lib/scoring/data-gap-notice.ts`. `PartialDataNotices.tsx` imports it from there, so the web UI and the MCP notices read identically.

```ts
// death_certificate
export type FullCertificateResult = {
  certificate: DeathCertificate;      // every field unchanged from the Scan_Engine
  graveState: GraveState;             // resolveGraveState(verdict, revival)
  revival: RevivalEntry | null;       // matchRevival against the registry
  dataGaps: DataGap[];
};
export function shapeDeathCertificate(result: ScanResult, registry: RevivedRegistry): FullCertificateResult;
```

`death_certificate` builds a one-dependency manifest `{ dependencies: [{ name, specifiers: { runtime: version } }], rejected: [] }`, runs `runScan`, takes the single certificate (null `resolvedVersion` preserved when no version matches, Req 5.7), and attaches `matchRevival` and the scan's data gaps (Req 5.6–5.8).

```ts
// check_revival
export type CheckRevivalResult =
  | { revived: true; entry: RevivalEntryView; install: InstallSnippet }
  | { revived: false; message: string };  // "No revival available for <name>@<version>"
export function shapeCheckRevival(
  registry: RevivedRegistry, name: string, version: string,
): CheckRevivalResult;

// list_revived
export type ListRevivedResult = { count: number; entries: ListRevivedView[]; message?: string };
export function shapeListRevived(registry: RevivedRegistry): ListRevivedResult;
```

`shapeCheckRevival` uses `matchRevival`; on a hit it returns the entry fields plus `buildInstallSnippet(entry)` (Req 6.5), on a miss a non-error result with the exact sentence (Req 6.6). `shapeListRevived` returns `registry.entries` in order with the declared subset of fields and `count = entries.length`; an empty registry yields `count: 0` and the "no packages have been revived" statement (Req 7.2, 7.3).

### Result encoding and error channel

A shaped result becomes `{ content: [{ type: "text", text: JSON.stringify(shaped) }] }`. A failure becomes `{ content: [{ type: "text", text: message }], isError: true }` (Req 4.5, 5.6, 9.1). The server does not rely on the SDK's handling of thrown exceptions, which varies by version and can include the exception message: every handler wraps its body in a try/catch that returns the fixed "Something went wrong while scanning, please try again" message so no stack, exception text, upstream body, path, or token can leak (Req 9.2, 9.3). A `Tool_Error` leaves the server running for the next call (Req 9.5).

## Data models

The server defines no new domain types beyond the request/result shapes above; it reuses `DependencyManifest`, `ScanResult`, `DeathCertificate`, `Verdict`, `Severity`, `DataGap`, `UnscannedDependency`, `RejectedEntry` from `lib/types.ts`, and `RevivedRegistry`, `RevivalEntry`, `GraveState`, `InstallSnippet`, `GraveSummaryTotals` from `lib/revived/`. The `ManifestFailure`/`ManifestResult` model lives in the shared pipeline.

## Workspace configuration

### `mcp/graveyard-mcp/package.json`

A workspace package (covered by the root `workspaces: ["revived/*", "mcp/*"]`), `"type": "module"`, with:

- `dependencies`: `@modelcontextprotocol/sdk`, `zod`, `semver`.
- `devDependencies`: `tsx`, `vitest`, `fast-check`, `@types/node`, `@types/semver`, at the same version ranges as the root `package.json`, so npm hoists one copy of each.
- scripts: `"start": "tsx src/index.ts"`, `"test": "vitest --run"`.

### `@/lib` alias under tsx and Vitest (Req 1.5, 14.10)

`tsx` reads `paths` from the `tsconfig.json` in its current working directory (or the one named by `--tsconfig`). Started from the workspace root, it uses the root `tsconfig.json`, whose `@/*` already maps to the root. Started from `mcp/graveyard-mcp/`, it uses this package's `tsconfig.json`, which extends the root and maps `@/*` to the workspace root, so the alias resolves to the same `lib/` either way:

```jsonc
{
  "extends": "../../tsconfig.json",
  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["../../*"] } },
  "include": ["src/**/*.ts"]
}
```

Vitest resolves the alias through a `resolve.alias` in `mcp/graveyard-mcp/vitest.config.ts` pointing `@` at the workspace root, matching the root `vitest.config.ts` pattern:

```ts
import path from "node:path";
import { defineConfig } from "vitest/config";
const root = path.resolve(import.meta.dirname, "../..");
export default defineConfig({
  resolve: { alias: { "@": root } },
  test: { environment: "node", include: ["src/**/*.test.ts"], exclude: ["**/node_modules/**"] },
});
```

Running `vitest --run` from the workspace root also picks up `mcp/**/*.test.ts` through the root config's node project (its `include` is `**/*.test.ts`); the alias resolves identically because both configs point `@` at the same root (Req 14.10).

### `.kiro/settings/mcp.json` (Req 11)

```jsonc
{
  "mcpServers": {
    "graveyard-mcp": {
      "command": "npx",
      "args": ["-y", "tsx", "mcp/graveyard-mcp/src/index.ts"],
      "env": {},
      "disabled": false
    }
  }
}
```

No environment variable values are declared (Req 11.2); the server reads the token itself from `.env.local`. Committed under `.kiro/settings/` (Req 11.3). The registration calls `tsx` directly rather than `npm start -w mcp/graveyard-mcp`, because `npm run` prints a script banner to stdout, which would corrupt the stdio protocol (Req 1.7). The relative entry path assumes Kiro starts workspace MCP servers from the workspace root; task 10.1 checks this.

### Dependency watchdog hook (Req 12)

A v1 `PostFileSave` agent hook. The matcher is anchored so it matches only the workspace root `package.json` and no nested one (`revived/*/package.json`, `mcp/*/package.json`):

```jsonc
// .kiro/hooks/dependency-watchdog.json
{
  "version": "v1",
  "hooks": [{
    "name": "Dependency watchdog",
    "trigger": "PostFileSave",
    "matcher": "^package\\.json$",
    "action": {
      "type": "agent",
      "prompt": "... call the graveyard-mcp scan_manifest tool with the text of the root package.json; report each dead/at-risk dependency (name, resolved version, verdict, verdict reason, score reasons, vulnerability ids, whether Grave_State is revived); if none, reply with one line; state any data gaps; on a Tool_Error report the message and stop; report findings only and change zero files."
    }
  }]
}
```

The hook runtime tests the matcher against the saved file's path. `^package\.json$` assumes that path is workspace-relative: it then matches the root file while `revived/ip/package.json` and `mcp/graveyard-mcp/package.json` do not (Req 12.2). If the runtime passes an absolute path (for example `c:\dev\exhume\package.json`), this matcher never fires. Task 10.2 confirms the form; for absolute paths the fallback anchors on the workspace folder, `(?:^|[\\/])exhume[\\/]package\.json$`, which still rejects every nested `package.json`. If neither form works, the task stops and asks the user. The existing `test-guard.json` and `security-reviewer.json` hooks are untouched (Req 12.9).

### Exorcist change (Req 13)

`.kiro/agents/exorcist.md` is edited to:

- Add the `graveyard-mcp` `death_certificate` tool to the Exorcist's tools, and instruct it to call `death_certificate` with the Original_Package name and the exact version from the Original_Alias, taking advisory ids, severities, summaries, and fixed versions from the returned `vulnerabilities` (Req 13.1, 13.2).
- Narrow the `web_fetch` permission to `https://api.osv.dev/v1/vulns/*` only, replacing the `https://api.osv.dev/**` and `https://osv.dev/**` rules (Req 13.3, 13.5).
- Replace "Step 1: Query OSV.dev" and the `POST https://api.osv.dev/v1/query` instructions/shell command with instructions to fetch `https://api.osv.dev/v1/vulns/<id>` only for ids returned by `death_certificate` (Req 13.4, 13.5).
- Reword the other places that tell the Exorcist to query OSV.dev itself: the "OSV.dev responses" item under Inputs, "Query OSV.dev and record every advisory id" in the advisory-review first run, and "the query date" in the Resurrection_Record's "Advisories found" section (Req 13.5).
- Handle the incomplete case: a `Tool_Error` or a certificate whose OSV source status is not `ok` means "record the advisory lookup was incomplete and stop before recording that none were found"; status `ok` with zero vulnerabilities means "record that OSV.dev returned no advisory for that exact version, with the lookup date" (Req 13.6, 13.7).

The Archaeologist, Surgeon, and Witness definitions stay unchanged (Req 13.8).

## Error handling

| Failure | Where | Result |
| --- | --- | --- |
| Rate limit exceeded (network tool) | before validation | `Tool_Error` "Too many scans, try again in a minute", zero requests (Req 8.3) |
| Schema mismatch (wrong types/shape) | SDK | `Tool_Error` naming the invalid argument (Req 9.4) |
| Both/neither of `manifest`/`repoUrl` | `mapScanManifest` | `Tool_Error` "exactly one ... is required" (Req 3.2) |
| `validateRepoUrl` / `validatePackageName` reject | mapper | `Tool_Error` with the validator's reason, zero requests (Req 3.4, 5.3, 6.2) |
| Non-registry / out-of-range version | mapper | `Tool_Error` naming the required form, zero requests (Req 5.4) |
| Non-exact version (`check_revival`) | mapper | `Tool_Error` with example `1.3.0` (Req 6.3) |
| `ManifestFailure` (upload or repo) | pipeline | `Tool_Error` with the pipeline message (Req 3.6, 3.8) |
| Deadline reached mid-scan | `runScan` | partial result with its data gaps, not an error (Req 8.7) |
| Registry unparseable at startup | offline tool | `Tool_Error` "revived registry is unavailable"; network tools use empty registry (Req 9.6) |
| Unexpected exception | handler try/catch + SDK | `Tool_Error` "Something went wrong while scanning, please try again" (Req 9.2) |

No stack trace, exception message, upstream body, filesystem path, or Github_Token ever appears in a result or `Tool_Error` (Req 9.3, 10.5). The server keeps running after any `Tool_Error` (Req 9.5).

## Testing strategy

Tests sit next to code: `*.test.ts` for example/integration, `*.prop.test.ts` for property tests (≥100 iterations each, tagged `Feature: graveyard-mcp, Property <n>: <text>`). No live network (Req 14.9). The client cache in `lib/clients/cache.ts` is module-global, so every test that uses a Transport calls `clearCache()` in `beforeEach`; otherwise a cached response from an earlier test could hide a request and make a zero-request assertion pass for the wrong reason.

- **Property tests** (below) cover input mapping totality, the Exact_Version predicate, output shaping field-copying and Grave_State, summary sum, secret safety, env-merge, and the watchdog matcher.
- **Integration tests** connect an in-process MCP `Client` to `createGraveyardServer` over a linked transport pair, with a `Test_Transport` (`createCountingTransport`) or a mocked `ClientBundle`. They cover: `listTools` returns the four tools (Req 1.6); each tool end to end (Req 14.6); the parity test comparing `scan_manifest` with `createScanHandler` on the same manifest, scan time, and `Test_Transport` (Req 4.7, 14.7), which lives in `app/api/scan/mcp-parity.test.ts` so that nothing under `mcp/graveyard-mcp/` imports from `app/` (structure.md) and which clears the cache between the two runs; invalid and rate-limited network calls make zero Transport requests while offline calls never consume the limiter (Req 8.1–8.4, 14.8); and the degraded-registry startup (Req 9.6).
- **Regression**: `app/api/scan/handler.test.ts` runs unchanged after the pipeline move (Req 2.6).

Generators reuse `lib/revived/revived.arbitraries.ts` (`arbRevivedRegistry`, `arbRevivalEntry`, `arbDeathCertificate`, `arbSemver`, `arbPackageName`) so MCP property tests draw the same shapes as the resurrection suite.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties bridge human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Input mappers are total and well-shaped

For any tool in {`scan_manifest`, `death_certificate`, `check_revival`} and any argument value, the tool's input mapper returns either a validated request or a `ToolError` whose message is a non-empty single-line string, and never throws. For `death_certificate`, a version that is empty, longer than 256 characters, or not classified `registry` by `classifySpecifier` yields a `ToolError`; for `scan_manifest`, exactly one of `manifest`/`repoUrl` present yields a validated request and zero-or-both yields a `ToolError`.

**Validates: Requirements 3.2, 3.4, 3.6, 5.2, 5.3, 5.4, 6.2, 9.1, 14.1**

### Property 2: Exact_Version accepts exactly normalized semver

For any string `v`, `isExactVersion(v)` is true if and only if `semver.valid(v) === v`; equivalently, it accepts exactly the valid, normalized semver versions and rejects every range, wildcard, dist-tag, and leading-`v`/`=` form.

**Validates: Requirements 6.3, 14.2**

### Property 3: Compact certificates copy fields and carry the resolver's Grave_State

For any `ScanResult` and any `RevivedRegistry`, `shapeScanManifest` produces one `CompactCertificate` per source certificate, in the same order, each copying `name`, `resolvedVersion`, `verdict`, `deadScore`, `verdictReason`, `scoreReasons`, and every vulnerability's `id`, `severity`, and `fixedVersion` unchanged from the source `DeathCertificate`, and each with `graveState` equal to `resolveGraveState(verdict, matchRevival(registry, name, resolvedVersion))`.

**Validates: Requirements 4.2, 4.3, 4.4, 14.3**

### Property 4: Shaped summary totals partition the dependencies

For any `ScanResult` and any `RevivedRegistry`, the shaped summary's `dead`, `atRisk`, `healthy`, `revived`, and `unscanned` counts are each non-negative and sum to `totalDependencies`.

**Validates: Requirements 4.1, 14.4**

### Property 5: check_revival and list_revived shape the registry faithfully

For any `RevivedRegistry`: `shapeListRevived` returns `count` equal to the number of entries and lists every entry in registry order with the declared fields (and the empty-registry statement when there are none); and for any name and exact version, `shapeCheckRevival` returns the matched entry's fields together with `buildInstallSnippet(entry)` when `matchRevival` finds an entry, and otherwise a non-error result whose message is exactly `No revival available for <name>@<version>`.

**Validates: Requirements 6.4, 6.5, 6.6, 7.2, 7.3**

### Property 6: No tool output leaks a secret or a stack trace

For any tool, any argument value, and any generated Github_Token (a distinctive value such as `ghp_` followed by 36 random alphanumerics, so it cannot appear in a result by chance), no string in the tool's result or `Tool_Error` contains the token value or a stack-trace marker.

**Validates: Requirements 9.3, 10.5, 14.5**

### Property 7: Env_Loader merge keeps existing variables

For any map of pre-existing environment variables and any map of variables parsed from `.env.local`, the merged environment keeps the existing value for every variable already set and takes the file's value only for variables not already present.

**Validates: Requirements 10.1, 10.2**

### Property 8: Watchdog matcher matches only the root package.json

For any candidate file path, the Dependency_Watchdog matcher matches the path if and only if the path is the workspace root `package.json`; in particular it matches no `revived/<folder>/package.json`, no `mcp/<folder>/package.json`, and no other file.

**Validates: Requirements 12.2, 12.3**
