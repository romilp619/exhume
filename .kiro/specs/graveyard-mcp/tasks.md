# Implementation Plan: Graveyard MCP

## Overview

The plan builds Graveyard MCP in TypeScript (`strict: true`), following `design.md` and the steering docs (`tech.md`, `structure.md`, `product.md`). Work proceeds in this order:

1. Extract the shared manifest pipeline from `app/api/scan/handler.ts` into `lib/manifest-pipeline.ts` (plus `SCAN_DEADLINE_MS` and the data-gap sentence builder), with `app/api/scan/handler.test.ts` staying green and unchanged.
2. Set up the `mcp/graveyard-mcp/` workspace (SDK, Zod, semver, tsx, Vitest with the `@/` alias) and pin the installed `@modelcontextprotocol/sdk` import surface.
3. Build the shared server plumbing (result helpers, tool context, the per-call network wrapper with rate limit and deadline, the `.env.local` loader).
4. Build the offline tools (`check_revival`, `list_revived`), then the network tools (`death_certificate`, `scan_manifest`), each as a pure mapper and shaper plus a thin `register` function, with property tests next to them.
5. Compose the server (`createGraveyardServer`, `main` over stdio) and run the integration tests with a mocked Transport, including the web-handler parity test.
6. Wire the workspace: `.kiro/settings/mcp.json`, the "Dependency watchdog" hook, and the Exorcist agent update.

Conventions for every task:

- Tests sit next to the code: `*.test.ts` for example and integration tests, `*.prop.test.ts` for property tests. Property tests run at least 100 iterations and carry the tag comment `Feature: graveyard-mcp, Property <n>: <property text>`.
- Run tests once with `npx vitest --run` (from the workspace root or from `mcp/graveyard-mcp/`), never in watch mode. No test makes a live network request; network tools get a `createCountingTransport` script or a mocked `ClientBundle`. Every test that uses a Transport calls `clearCache()` from `@/lib/clients/cache` in `beforeEach`, because the client cache is module-global.
- The MCP server imports logic only from the workspace root `lib/` through `@/lib/...`. No file under `mcp/graveyard-mcp/`, tests included, imports from `app/` or `components/`.
- Test sub-tasks that Requirement 14 requires (property tests, integration tests, the parity test) are not optional. Extra unit tests that go beyond Requirement 14 are marked optional with `*`.

## Tasks

- [x] 1. Extract the shared manifest pipeline into `lib/`
  - [x] 1.1 Create `lib/manifest-pipeline.ts`
    - Move `MAX_DEPENDENCIES` (300) and `SCAN_DEADLINE_MS` (10 000) here from `handler.ts`; these are the only definitions of both constants
    - Define `ManifestFailureKind`, `FixedMessageKind`, `ManifestFailure`, `ManifestResult`, and `MANIFEST_MESSAGES` as in the design, with the message strings copied byte-for-byte from today's `MESSAGES` (`repoNotFound`, `noPackageJson`, `githubRateLimited`, `tooManyRedirects`, `unsupportedRedirect`, `githubUnreachable`, `tooManyDependencies`); `MESSAGES.tooLarge` is the handler's request-body-cap message and stays in `handler.ts`
    - Port `manifestFromBytes(bytes)` from `handler.ts` with the same control flow: `validateUpload`, then `too_large` when `bytes.byteLength > MAX_UPLOAD_BYTES` and `invalid_upload` otherwise, both carrying the `validateUpload` reason, then `parseManifest` (`invalid_manifest` with its reason), then the Dependency_Cap (`too_many_dependencies`)
    - Port `fetchRepoManifest(clients, ref)` and the `manifestFetchFailure` mapping, keeping the "a contents 404 cannot tell a missing repository from a missing file, so a Repo_Lookup decides" step; return `ManifestResult` instead of a `Response`
    - Import nothing from `app/`, `components/`, React, or Next.js
    - _Requirements: 2.1, 2.2, 2.3, 2.7_

  - [x] 1.2 Refactor `app/api/scan/handler.ts` to use the pipeline
    - Import `manifestFromBytes`, `fetchRepoManifest`, `MANIFEST_MESSAGES`, `MAX_DEPENDENCIES`, and `SCAN_DEADLINE_MS` from `@/lib/manifest-pipeline`; re-export `MAX_DEPENDENCIES` and `SCAN_DEADLINE_MS` so existing imports keep resolving
    - Keep `MESSAGES` with every existing key; point the pipeline-owned keys at `MANIFEST_MESSAGES` so each literal lives in one place
    - Add `STATUS_BY_KIND` and `failureResponse(f)` from the design and route upload, repository, and haunted-example requests through the pipeline
    - Delete the moved local functions; do not touch `handler.test.ts`
    - _Requirements: 2.4, 2.5, 2.6, 2.7_

  - [x] 1.3 Move the data-gap sentence builder to `lib/scoring/data-gap-notice.ts`
    - Move `describeDataGap` and its `SOURCE_LABEL`, `UNKNOWN_FIELDS`, and `CAUSE_PHRASE` tables out of `components/graveyard/PartialDataNotices.tsx` into a pure `lib/` module with a named export
    - `PartialDataNotices.tsx` imports it from `@/lib/scoring/data-gap-notice`, so the web notices and the MCP notices produce identical text
    - _Requirements: 4.6_

  - [x]* 1.4 Write unit tests for the pipeline in `lib/manifest-pipeline.test.ts`
    - One case per `ManifestFailureKind` with its exact message, an exactly-300-dependency manifest accepted, 301 rejected, and a 404-then-Repo_Lookup case for both `repo_not_found` and `no_package_json`, using `createCountingTransport`
    - A static check that the module source imports nothing from `app/`, `components/`, `react`, or `next`
    - _Requirements: 2.1, 2.2, 2.3, 2.7_

  - [x]* 1.5 Write unit tests for `lib/scoring/data-gap-notice.ts`
    - One sentence per source and cause, including "GitHub rate limit reached, archived status ... unknown"
    - _Requirements: 4.6_

- [x] 2. Checkpoint - Ensure all tests pass
  - Run `npx vitest --run`; `app/api/scan/handler.test.ts` and the `PartialDataNotices` component tests must pass with zero assertion changes. Ensure all tests pass, ask the user if questions arise.

- [x] 3. Set up the `mcp/graveyard-mcp/` workspace
  - [x] 3.1 Create the package and pin the SDK surface
    - `mcp/graveyard-mcp/package.json`: `"type": "module"`, `"private": true`, scripts `"start": "tsx src/index.ts"` and `"test": "vitest --run"`, dependencies `@modelcontextprotocol/sdk`, `zod`, `semver`, devDependencies `tsx`, `vitest`, `fast-check`, `@types/node`, `@types/semver` at the same version ranges as the root `package.json`
    - Run `npm install` from the workspace root so the root `workspaces: ["revived/*", "mcp/*"]` links the package
    - Pin the import surface against the installed SDK version: read `node_modules/@modelcontextprotocol/sdk/package.json` and its type declarations, confirm the `McpServer` import path (`@modelcontextprotocol/sdk/server/mcp.js`), whether `registerTool(name, { description, inputSchema }, handler)` exists or only `tool(...)`, the `StdioServerTransport`, `Client`, and `InMemoryTransport` import paths, and which Zod major the SDK expects (`zod` v3 or `zod/v4`); pin `zod` to that major and record the pinned SDK version, method names, and Zod import in a short comment block at the top of `src/server.ts` (created in task 7.1) and in the README
    - Confirm how the installed SDK reports an input that fails the Zod schema (an `isError` tool result, possibly with raw Zod JSON in its text, or a JSON-RPC `InvalidParams` error), and record it for tasks 7.1 and 9.1; if the form is not one plain-text `isError` result naming the argument (Req 9.4), record that task 7.1 must use the low-level `Server` fallback described in the design
    - `mcp/graveyard-mcp/tsconfig.json` extending `../../tsconfig.json` with `baseUrl` `.` and `paths` `{"@/*": ["../../*"]}`, `include` `["src/**/*.ts"]`
    - `mcp/graveyard-mcp/vitest.config.ts` with `resolve.alias` `@` pointing at the workspace root, `environment: "node"`, `include: ["src/**/*.test.ts"]`
    - Check that the root `tsconfig.json` (which includes `**/*.ts` and excludes only `revived`) still typechecks with the new files; if the MCP sources break the Next.js typecheck, add `mcp` to the root `exclude` and state why in the README
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 14.10_

  - [x] 3.2 Write an alias smoke test in `mcp/graveyard-mcp/src/alias.test.ts`
    - Import a value from `@/lib/manifest-pipeline` and `@/lib/revived/registry` and assert it is defined; this test must pass both under `npx vitest --run` at the workspace root and under `npx vitest --run` in `mcp/graveyard-mcp/`
    - _Requirements: 1.5, 14.10_

- [x] 4. Build the shared server plumbing
  - [x] 4.1 Create `src/tool-context.ts` and `src/tools/errors.ts`
    - `ToolContext` as in the design (`rateLimiter`, `registry`, `getToken`, `now`, `deadlineMs`, `createClients`)
    - `ToolError = { message: string }`, `isToolError`, `toolError(message)` returning `{ content: [{ type: "text", text }], isError: true }`, `jsonResult(value)` returning one text content item holding `JSON.stringify(value)`, `textResult(text)` for non-error statements
    - `UNEXPECTED_MESSAGE = "Something went wrong while scanning, please try again"`, `RATE_LIMITED_MESSAGE = "Too many scans, try again in a minute"`, `REGISTRY_UNAVAILABLE_MESSAGE` ("The revived registry is unavailable")
    - `guardTool(handler)` wrapping a handler body in try/catch that returns `toolError(UNEXPECTED_MESSAGE)` and never includes the exception message, stack, upstream body, or a path
    - _Requirements: 4.5, 5.6, 9.1, 9.2, 9.3, 9.5_

  - [x] 4.2 Create the Env_Loader in `src/env-loader.ts`
    - Pure `parseEnvFile(text): Record<string, string>` (`KEY=value` lines, `#` comments, blank lines, optional surrounding quotes; never throws)
    - Pure `mergeEnv(existing, parsed): Record<string, string>` that keeps every existing value and adds only absent keys
    - `loadEnvLocal(workspaceRoot, env = process.env)` that reads `<workspaceRoot>/.env.local`, ignores a missing or unreadable file, applies `mergeEnv`, and writes nothing to stdout or stderr that contains a value
    - Resolve the workspace root from `import.meta.url` (two levels above `mcp/graveyard-mcp/`), not from the current directory
    - _Requirements: 10.1, 10.2, 10.3, 10.5_

  - [x] 4.3 Write property test for the Env_Loader merge in `src/env-loader.prop.test.ts`
    - **Property 7: Env_Loader merge keeps existing variables**
    - Generate pre-existing and file maps with overlapping keys; also assert `parseEnvFile` never throws on arbitrary strings
    - **Validates: Requirements 10.1, 10.2**

  - [x]* 4.4 Write unit tests for `loadEnvLocal` in `src/env-loader.test.ts`
    - Missing file starts with no token, unreadable path is ignored, an already-set `GITHUB_TOKEN` is kept; use a temp directory, never the real `.env.local`
    - _Requirements: 10.1, 10.2, 10.3_

  - [x] 4.5 Create the network-call wrapper in `src/tools/network-call.ts`
    - `runNetworkCall(ctx, args, map, run)`: check `ctx.rateLimiter` with one fixed key (for example `"graveyard-mcp"`) first and return `toolError(RATE_LIMITED_MESSAGE)` on rejection; then run the pure mapper and return its `ToolError`; only then create an `AbortController` and one `ClientBundle` from `ctx.createClients({ token: ctx.getToken(), signal })`; call `run(request, clients, startDeadline)`, where `startDeadline()` starts a `setTimeout` that aborts the controller after `ctx.deadlineMs` and is called by the tool immediately before `runScan`, as the web handler does; clear the timer and abort the controller in `finally`
    - Wrap the whole body with `guardTool`
    - _Requirements: 8.1, 8.2, 8.3, 8.5, 8.6, 10.4_

- [x] 5. Build the offline tools
  - [x] 5.1 Implement `src/tools/check-revival.ts`
    - `isExactVersion(v)` as `typeof v === "string" && semver.valid(v) === v`
    - `mapCheckRevival(args: unknown)`: total; a non-object argument or a non-string `name`/`version` gives a message naming that argument (for example "name must be a string"); `validatePackageName` reason on failure; for a non-exact version the message "An exact version is required, for example 1.3.0"
    - `shapeCheckRevival(registry, name, version)`: on a `matchRevival` hit return the entry's package, original version, revived version, published name, property count, total inputs, CVEs fixed, behavior changes, crew, tested-at date, git commit, and `buildInstallSnippet(entry)`; on a miss `{ revived: false, message: "No revival available for <name>@<version>" }` as a non-error result
    - `register(server, ctx)` with the Zod schema `{ name: z.string(), version: z.string() }`, wrapped in `guardTool`; returns `REGISTRY_UNAVAILABLE_MESSAGE` as a `Tool_Error` when `ctx.registry` is null; never touches `ctx.rateLimiter` or `ctx.createClients`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 8.4, 9.6_

  - [x] 5.2 Write property test for Exact_Version in `src/tools/check-revival.prop.test.ts`
    - **Property 2: Exact_Version accepts exactly normalized semver**
    - Mix `arbSemver` from `lib/revived/revived.arbitraries.ts` with ranges, wildcards, `v`/`=` prefixes, dist-tags, padded strings, and `fc.string()`
    - **Validates: Requirements 6.3, 14.2**

  - [x] 5.3 Implement `src/tools/list-revived.ts`
    - `shapeListRevived(registry)`: `count = entries.length` and every entry in registry order with package, original version, revived version, published name, property count, total inputs, CVEs fixed, and tested-at date; when empty, `count: 0` and `message: "No packages have been revived yet"`
    - `register(server, ctx)` with an empty strict Zod object schema, wrapped in `guardTool`; `REGISTRY_UNAVAILABLE_MESSAGE` when `ctx.registry` is null; no limiter, no clients
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 8.4, 9.6_

  - [x] 5.4 Write property test for the registry views in `src/tools/revival-views.prop.test.ts`
    - **Property 5: check_revival and list_revived shape the registry faithfully**
    - Use `arbRevivedRegistry`, `arbPackageName`, and `arbSemver`; compare against `matchRevival` and `buildInstallSnippet` directly
    - **Validates: Requirements 6.4, 6.5, 6.6, 7.2, 7.3**

- [x] 6. Build the network tools
  - [x] 6.1 Implement `src/tools/death-certificate.ts`
    - `mapDeathCertificate(args: unknown)`: total; a non-object argument or a non-string `name`/`version` gives a message naming that argument; `validatePackageName` reason on failure; reject a version that is empty, longer than 256 characters, or not `classifySpecifier(version) === "registry"` with "A version, range, or dist-tag from the npm registry is required"
    - `shapeDeathCertificate(result, registry)`: the single certificate with every DeathCertificate field unchanged (null `resolvedVersion` kept), `graveState` from `resolveGraveState`, `revival` from `matchRevival` or null, and `dataGaps`
    - `register(server, ctx)` with Zod `{ name: z.string(), version: z.string() }` that calls `runNetworkCall`; the run step builds `{ dependencies: [{ name, specifiers: { runtime: version } }], rejected: [] }`, calls `startDeadline()`, and calls `runScan` with `deadlineMs: ctx.deadlineMs`, `scanTime: ctx.now()`, and `clients:` the per-call bundle (the token is already inside the bundle; `runScan` ignores `token` when `clients` is given); a null `ctx.registry` is treated as `{ entries: [] }`
    - Confirm the exact `DependencyManifest` and `runScan` option shapes in `lib/types.ts` and `lib/scan.ts` before writing the call
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 8.7, 9.6_

  - [x] 6.2 Implement `src/tools/scan-manifest.ts`
    - `mapScanManifest(args: unknown)`: total; a non-object argument or a non-string `manifest`/`repoUrl` gives a message naming that argument; both or neither of `manifest`/`repoUrl` gives "Exactly one of a package.json text or a repository URL is required"; `manifest` goes through `manifestFromBytes(new TextEncoder().encode(text))` and surfaces the `ManifestFailure` message; `repoUrl` goes through `validateRepoUrl` and surfaces its reason
    - `shapeScanManifest(result, registry)`: scan time, `buildGraveSummary(certificates, unscanned, registry)`, one `CompactCertificate` per certificate in order with the fields copied verbatim and `graveState = resolveGraveState(verdict, matchRevival(registry, name, resolvedVersion))`, `unscanned`, `rejected`, `dataGaps`, and `notices` from `describeDataGap` in `lib/scoring/data-gap-notice.ts`
    - `register(server, ctx)` with Zod `{ manifest: z.string().optional(), repoUrl: z.string().optional() }` that calls `runNetworkCall`; for `repo` requests call `fetchRepoManifest` with the same per-call bundle that `runScan` then uses, mapping a `ManifestFailure` to `toolError(f.message)`; then call `startDeadline()` and run `runScan` with `deadlineMs: ctx.deadlineMs`, `scanTime: ctx.now()`, and `clients:` the same bundle
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 8.7_

  - [x] 6.3 Write property test for the input mappers in `src/tools/input-mappers.prop.test.ts`
    - **Property 1: Input mappers are total and well-shaped**
    - Run `mapScanManifest`, `mapDeathCertificate`, and `mapCheckRevival` on `fc.anything()`, on objects with arbitrary `name`/`version`/`manifest`/`repoUrl` strings, and on `arbPackageName` with registry and non-registry specifiers; assert a validated request or a `ToolError` with a non-empty single-line message, never a throw
    - **Validates: Requirements 3.2, 3.4, 3.6, 5.2, 5.3, 5.4, 6.2, 9.1, 14.1**

  - [x] 6.4 Write property test for compact certificates in `src/tools/scan-manifest.prop.test.ts`
    - **Property 3: Compact certificates copy fields and carry the resolver's Grave_State**
    - Build `ScanResult` values from `arbDeathCertificate` and pair them with `arbRevivedRegistry`, including registries that contain some certificate names at their resolved versions
    - **Validates: Requirements 4.2, 4.3, 4.4, 14.3**

  - [x] 6.5 Write property test for the shaped summary in `src/tools/scan-summary.prop.test.ts`
    - **Property 4: Shaped summary totals partition the dependencies**
    - Assert each count is non-negative and `dead + atRisk + healthy + revived + unscanned === totalDependencies`; confirm the exact field names in `SummaryTotals` before writing the assertion
    - **Validates: Requirements 4.1, 14.4**

  - [x]* 6.6 Write unit tests for the network-tool mappers and shapers
    - `src/tools/scan-manifest.test.ts` and `src/tools/death-certificate.test.ts`: the exact messages for both/neither, an invalid repo URL, an oversized manifest, a bad package name, a 257-character version, a `file:` specifier; a data-gap notice for a GitHub rate limit; a null resolved version preserved
    - _Requirements: 3.2, 3.4, 3.6, 4.6, 5.4, 5.7_

- [x] 7. Compose the server
  - [x] 7.1 Implement `createGraveyardServer(deps)` in `src/server.ts`
    - Accept `ServerDeps` from the design; default `getToken` to `getGithubToken` from `@/lib/env`, `now` to `() => new Date()`, `deadlineMs` to `SCAN_DEADLINE_MS` from `@/lib/manifest-pipeline`, and `createClients` to `createClientBundle` with `deps.transport`
    - Create one `McpServer`, build one `ToolContext`, and call the four `register` functions with it, so both network tools share `deps.rateLimiter`
    - Each tool has a description; the server registers exactly `scan_manifest`, `death_certificate`, `check_revival`, `list_revived`
    - Use the SDK surface pinned in task 3.1 and add its comment block here; if task 3.1 found that `McpServer` does not report schema mismatches as one plain-text `Tool_Error`, register the tools on the low-level `Server` with explicit `tools/list` and `tools/call` handlers that publish the same JSON Schemas and route raw arguments through the mappers
    - Tests import from `src/server.ts`, never from `src/index.ts`, so importing the server never starts stdio
    - _Requirements: 1.2, 1.6, 1.8, 8.1, 9.6, 10.4_

  - [x] 7.2 Implement `main()` in `src/index.ts`
    - Call `loadEnvLocal(workspaceRoot)` before anything else
    - Read `lib/revived/registry.generated.json` (resolved from the workspace root, not the current directory) and parse it with `parseRegistryResult`, not `parseRegistry`, which hides failures; on a read or parse failure pass `registry: null` and write one line to stderr without a path or file content
    - Create one Tool_Limiter with `createRateLimiter()` and connect `createGraveyardServer` to `StdioServerTransport`
    - Write nothing to stdout except through the transport; send diagnostics to stderr only and never include the token; open no listening socket
    - Call `main()` at module load and, on a startup failure, print a short stderr line and exit with a non-zero code
    - _Requirements: 1.2, 1.3, 1.4, 1.7, 9.6, 10.1, 10.3, 10.5_

  - [x] 7.3 Write `mcp/graveyard-mcp/README.md`
    - What the four tools do with an example input and output for each, how to start (`npm start -w mcp/graveyard-mcp`), the `.env.local` token behavior and the GitHub data-gap fallback, the shared rate limit and deadline, the pinned SDK version and Zod import from task 3.1, and how to run the tests with `npx vitest --run`
    - No token values or placeholder that looks like a real token
    - _Requirements: 1.1, 10.6_

- [x] 8. Checkpoint - Ensure all tests pass
  - Run `npx vitest --run` from the workspace root and from `mcp/graveyard-mcp/`. Ensure all tests pass, ask the user if questions arise.

- [x] 9. Write the integration tests with a mocked Transport
  - [x] 9.1 Write end-to-end tool tests in `src/server.test.ts`
    - Connect an SDK `Client` to `createGraveyardServer` over `InMemoryTransport.createLinkedPair()` with an injected clock, a prebuilt registry, and a `createCountingTransport` script
    - `listTools` returns exactly the four tools, each with a description and an input schema
    - `scan_manifest` with a `manifest` and with a `repoUrl` (scripted contents response), `death_certificate` for a package with an advisory and for a specifier no published version matches, `check_revival` hit and miss, `list_revived` with entries and with an empty registry
    - A schema mismatch (for example `name: 42`) is reported as an error that names the argument, in the form recorded in task 3.1; a further call afterwards still succeeds
    - Degraded startup: with `registry: null`, both offline tools return the unavailable `Tool_Error` and `scan_manifest` still returns Grave_States against an empty registry
    - An injected `createClients` that throws yields exactly "Something went wrong while scanning, please try again"
    - _Requirements: 1.6, 3.7, 3.8, 3.9, 4.1, 4.5, 5.5, 5.6, 5.7, 6.5, 6.6, 7.2, 7.3, 9.2, 9.4, 9.5, 9.6, 14.6, 14.9_

  - [x] 9.2 Write limiter, zero-request, and deadline tests in `src/server.limits.test.ts`
    - Invalid inputs for both network tools (bad repo URL, oversized manifest, bad name, non-registry version) leave the counting transport at zero requests
    - With a limiter that has hit 10 calls, both network tools return "Too many scans, try again in a minute" with zero requests, and the limiter is checked before value validation (a schema-valid call with an invalid value still counts; a schema mismatch rejected by the SDK makes no request)
    - Many `check_revival` and `list_revived` calls never change the limiter's state
    - `createClients` is called once per network call, and the captured signal is aborted after the call ends
    - With a short `deadlineMs` and a transport that never answers until aborted, `scan_manifest` returns the partial result with its data gaps, not an error
    - _Requirements: 3.4, 3.6, 5.3, 5.4, 8.1, 8.2, 8.3, 8.4, 8.6, 8.7, 14.8, 14.9_

  - [x] 9.3 Write the web-handler parity test in `app/api/scan/mcp-parity.test.ts`
    - Place it next to the Scan_Handler, so no file under `mcp/graveyard-mcp/` imports from `app/` (structure.md); it imports `createScanHandler` from `./handler` and `createGraveyardServer` from `@/mcp/graveyard-mcp/src/server`, and runs in the root Vitest node project
    - Build one manifest with dead, at-risk, healthy, and revived-eligible dependencies and one `createCountingTransport` script; call `createScanHandler` with an upload request and `scan_manifest` with the same text, the same fixed clock, and separate fresh transports built from the same script; call `clearCache()` before each of the two runs so both read from their own transport
    - Assert the same verdict, dead score, verdict reason, and score reasons per dependency, matched by name and in the same order, and that both transports received requests
    - _Requirements: 4.7, 14.7, 14.9, 14.10_

  - [x] 9.4 Write property test for secret and stack safety in `src/secrets.prop.test.ts`
    - **Property 6: No tool output leaks a secret or a stack trace**
    - For a generated token (`ghp_` plus 36 random alphanumerics, so it cannot occur in a result by chance) injected through `getToken`, a generated tool name, and generated arguments (valid and invalid), call the tool through the in-process client with a scripted transport (including 403 rate-limit and 500 responses with bodies that contain marker text, and a `createClients` that throws an error whose message contains the token); assert no result text contains the token, the marker body text, `"    at "`, `Error:`, or a path separator followed by `node_modules`
    - **Validates: Requirements 9.3, 10.5, 14.5**

  - [x] 9.5 Write boundary tests in `src/boundaries.test.ts`
    - Every file under `mcp/graveyard-mcp/src/`, tests included, imports nothing from `app/`, `components/`, `@/app`, or `@/components`
    - No source file outside tests calls `console.log`, `console.info`, `process.stdout.write`, `createServer`, or `.listen(`
    - `src/index.ts` reads the token only through `getGithubToken` (no `process.env.GITHUB_TOKEN` in `src/`)
    - _Requirements: 1.3, 1.7, 1.8, 10.4_

- [x] 10. Wire the workspace
  - [x] 10.1 Create `.kiro/settings/mcp.json`
    - Register `graveyard-mcp` with `command` `npx`, `args` `["-y", "tsx", "mcp/graveyard-mcp/src/index.ts"]`, `env` `{}`, `disabled` `false`, as in the design; do not use `npm start`, whose script banner goes to stdout
    - Confirm the server starts from the workspace root with that command and that Kiro starts workspace MCP servers with the workspace root as the working directory; if it does not, stop and ask the user how to anchor the path rather than hard-coding an absolute path
    - _Requirements: 11.1, 11.2, 11.3_

  - [x] 10.2 Create `.kiro/hooks/dependency-watchdog.json`
    - v1 format with one hook: name "Dependency watchdog", trigger `PostFileSave`, action type `agent`, matcher `^package\.json$`
    - Confirm the path form the hook runtime passes to the matcher (workspace-relative or absolute, `/` or `\`); if it is absolute, use the design's fallback `(?:^|[\\/])exhume[\\/]package\.json$` and record the reason in the hook `description`; if neither form matches only the root `package.json`, stop and ask the user
    - Prompt: call the `graveyard-mcp` `scan_manifest` tool with the text of the root `package.json`; for each dependency with verdict `dead` or `at-risk` report name, resolved version, verdict, verdict reason, score reasons, vulnerability ids, and whether its Grave_State is `revived`; when there are none, reply with one line saying no dead or at-risk dependency was found; state which data was incomplete for each data gap or notice; on a `Tool_Error` report the message and stop; report findings only and change zero files
    - Do not edit `.kiro/hooks/test-guard.json` or `.kiro/hooks/security-reviewer.json`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9_

  - [x] 10.3 Update `.kiro/agents/exorcist.md`
    - Add the `graveyard-mcp` `death_certificate` tool to `tools` using the Kiro custom-agent MCP tool reference form (confirm the exact syntax, for example `@graveyard-mcp/death_certificate`)
    - Replace the `web_fetch` rule matches `https://api.osv.dev/**` and `https://osv.dev/**` with exactly `https://api.osv.dev/v1/vulns/*`
    - Replace "Step 1: Query OSV.dev", the `POST https://api.osv.dev/v1/query` instructions, and its shell command with a step that calls `death_certificate` with the Original_Package name and the exact version from the `original-<name>` alias devDependency, takes ids, severities, summaries, and fixed versions from the returned vulnerabilities, and fetches `https://api.osv.dev/v1/vulns/<id>` only for those ids to read details and aliases
    - Add the incomplete-lookup rule (a `Tool_Error` or an OSV source status other than `ok` means record that the lookup was incomplete and stop before recording that no advisories were found) and the empty rule (status `ok` with zero vulnerabilities means record that OSV.dev returned no advisory for that exact version, with the lookup date)
    - Reword every other direct-query instruction: the "OSV.dev responses" item under Inputs, "Query OSV.dev and record every advisory id" in the advisory-review first run, and "with the query date" in the "Advisories found" section of the Resurrection_Record format (it becomes the lookup date)
    - Update the front-matter `description`, which today says the Exorcist "Queries OSV.dev"; leave the Archaeologist, Surgeon, and Witness definitions untouched
    - Keep the sentence "A Behavior_Change is not complete until it is recorded in both ..." verbatim, because `lib/revived/agent-definitions.test.ts` asserts it
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_

  - [x] 10.4 Write property test for the watchdog matcher in `mcp/graveyard-mcp/src/workspace-wiring.prop.test.ts`
    - **Property 8: Watchdog matcher matches only the root package.json**
    - Read the matcher from `.kiro/hooks/dependency-watchdog.json`, build the `RegExp`, and test it on the root path form confirmed in task 10.2 plus generated `revived/<folder>/package.json`, `mcp/<folder>/package.json`, nested paths, and look-alike names (`package.json.bak`, `my-package.json`, `package-lock.json`)
    - **Validates: Requirements 12.2, 12.3**

  - [x] 10.5 Write wiring tests in `mcp/graveyard-mcp/src/workspace-wiring.test.ts`
    - `.kiro/settings/mcp.json` registers `graveyard-mcp` with the tsx command and an empty `env`; `.kiro/hooks/dependency-watchdog.json` has the name, trigger, action type, and a prompt that mentions `scan_manifest`, the dead/at-risk report fields, the no-findings line, data gaps, the `Tool_Error` stop, and "change zero files"
    - `.kiro/settings/mcp.json`, `.kiro/hooks/dependency-watchdog.json`, `.kiro/agents/exorcist.md`, and every file in `mcp/graveyard-mcp/` (excluding `node_modules`) contain no `GITHUB_TOKEN=` value, `ghp_`, `gho_`, or `github_pat_` string
    - _Requirements: 10.6, 11.1, 11.2, 11.3, 12.1, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8_

  - [x] 10.6 Update `lib/revived/agent-definitions.test.ts` for the Exorcist change
    - Allow the `graveyard-mcp` `death_certificate` tool reference in the Exorcist's `tools` only, so the `KNOWN_TOOLS` check still rejects unknown tools for the other agents
    - Assert the Exorcist's `web_fetch` allow list is exactly `https://api.osv.dev/v1/vulns/*`, its prompt contains `death_certificate` and the incomplete and empty rules, and it no longer contains `v1/query` or "Step 1: Query OSV.dev"
    - Keep every Archaeologist, Surgeon, and Witness assertion unchanged
    - _Requirements: 13.1, 13.3, 13.5, 13.6, 13.7, 13.8_

- [x] 11. Final checkpoint - Ensure all tests pass
  - Run `npx vitest --run` from the workspace root and from `mcp/graveyard-mcp/`; `app/api/scan/handler.test.ts` must still pass unchanged. Ensure all tests pass, ask the user if questions arise.

## Notes

- Sub-tasks marked with `*` are extra unit tests beyond Requirement 14 and can be skipped for a faster MVP. The property tests, integration tests, and parity test are required by Requirement 14 and are not marked optional.
- `createGraveyardServer` lives in `src/server.ts` and only `main()` lives in `src/index.ts`, so tests can import the server without starting the stdio transport.
- `SCAN_DEADLINE_MS` moves to `lib/manifest-pipeline.ts` with `MAX_DEPENDENCIES`, because the MCP server must not import from `app/`. `handler.ts` re-exports both so `handler.test.ts` keeps its imports.
- The parity test sits in `app/api/scan/mcp-parity.test.ts`, so it runs from the workspace root only; `vitest --run` inside `mcp/graveyard-mcp/` runs the rest of the suite.
- The SDK import surface (`McpServer`, `registerTool` vs `tool`, `InMemoryTransport`, schema-error reporting) and the Zod major are pinned in task 3.1 against the installed version, not assumed from the design.
- Changing `.kiro/agents/exorcist.md` will break `lib/revived/agent-definitions.test.ts` until task 10.6 updates it; run both in the same wave sequence before the final checkpoint.
- Each task references requirements for traceability; property tests validate the universal properties in the design, and unit tests cover specific examples and edge cases.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3"] },
    { "id": 1, "tasks": ["1.2", "1.4", "1.5"] },
    { "id": 2, "tasks": ["2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2", "4.1", "4.2"] },
    { "id": 5, "tasks": ["4.3", "4.4", "4.5", "5.1", "5.3"] },
    { "id": 6, "tasks": ["5.2", "5.4", "6.1", "6.2"] },
    { "id": 7, "tasks": ["6.3", "6.4", "6.5", "6.6"] },
    { "id": 8, "tasks": ["7.1"] },
    { "id": 9, "tasks": ["7.2", "7.3"] },
    { "id": 10, "tasks": ["8"] },
    { "id": 11, "tasks": ["9.1", "9.2", "9.3", "9.4", "9.5", "10.1", "10.2", "10.3"] },
    { "id": 12, "tasks": ["10.4", "10.5", "10.6"] },
    { "id": 13, "tasks": ["11"] }
  ]
}
```
