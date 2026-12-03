# graveyard-mcp

A local [Model Context Protocol](https://modelcontextprotocol.io) server for Exhume. It lets Kiro agents scan npm dependencies for dead or abandoned packages and look up Exhume's revived replacements, with the same verdicts as the web app. It talks to its client over stdio only and opens no network port.

The server imports its scoring, parsing, validation, client, and revival logic from the workspace root `lib/` through the `@/lib/...` alias. It never imports from `app/` or `components/`.

## Tools

| Tool | Kind | What it does |
| --- | --- | --- |
| `scan_manifest` | network | Scans a `package.json` text or a public GitHub repository. Returns summary totals and one compact certificate per dependency. |
| `death_certificate` | network | Scans one package at a version, range, or dist-tag. Returns the full death certificate. |
| `check_revival` | offline | Looks up one package at an exact version in the bundled revived registry and returns the install snippet. |
| `list_revived` | offline | Lists every package in the bundled revived registry. |

Every tool result is MCP text content. Successful results hold one JSON document on a single line. The examples below are pretty-printed for reading, and their values are illustrative. A failure is a result with `isError: true` and one plain-text message.

### `scan_manifest`

Input: exactly one of `manifest` (the text of a `package.json`, up to 512 KiB, at most 300 dependencies) or `repoUrl` (`https://github.com/<owner>/<repo>`).

```json
{ "manifest": "{\"dependencies\":{\"request\":\"2.88.2\",\"ip\":\"2.0.1\",\"my-lib\":\"file:../my-lib\"}}" }
```

Output:

```json
{
  "scanTime": "2026-12-03T09:00:00.000Z",
  "summary": {
    "totalDependencies": 3,
    "dead": 1,
    "atRisk": 0,
    "unknown": 0,
    "healthy": 0,
    "unscanned": 1,
    "vulnerabilityTotal": 2,
    "vulnerabilityTotalIsMinimum": false,
    "revived": 1
  },
  "certificates": [
    {
      "name": "request",
      "resolvedVersion": "2.88.2",
      "verdict": "dead",
      "graveState": "dead",
      "deadScore": 85,
      "verdictReason": "Package is deprecated on npm",
      "scoreReasons": ["Package is deprecated (+40)"],
      "vulnerabilities": [
        { "id": "GHSA-p8p7-x288-28g6", "severity": "moderate", "fixedVersion": null }
      ]
    },
    {
      "name": "ip",
      "resolvedVersion": "2.0.1",
      "verdict": "at-risk",
      "graveState": "revived",
      "deadScore": 30,
      "verdictReason": "Has 1 known vulnerability",
      "scoreReasons": ["No release for 2 years (+30)"],
      "vulnerabilities": [
        { "id": "GHSA-2p57-rm9w-gvfp", "severity": "high", "fixedVersion": null }
      ]
    }
  ],
  "unscanned": [
    {
      "name": "my-lib",
      "kinds": ["runtime"],
      "reason": "Declared as a file path, which is not resolved against the npm registry"
    }
  ],
  "rejected": [],
  "dataGaps": [{ "source": "github", "cause": "rate_limited", "affectedCount": 2 }],
  "notices": [
    "GitHub rate limit reached, archived status and last push date unknown for 2 packages"
  ]
}
```

`certificates` keep the order of the scan. `graveState` is one of five values: `dead`, `at-risk`, `unknown`, `healthy`, or `revived`. It is `revived` when the verdict is `dead` or `at-risk` and the registry holds an entry for that exact name and resolved version. The six counts `dead + atRisk + unknown + healthy + revived + unscanned` add up to `totalDependencies`.

#### Unknown verdict

A dependency gets the verdict `unknown` (and `graveState` `unknown`) when its npm lookup ended as `not_found`, `timeout`, `rate_limited` or `error` and no version resolved. Without npm data there is nothing to check against OSV or GitHub, so the scan cannot call the package healthy. `summary.unknown` counts these dependencies apart from the other verdicts.

- Known evidence still wins. If the signals that did arrive already make the package `dead` or `at-risk`, that verdict is returned, not `unknown`.
- An `unknown` dependency is never `revived`, even when the registry holds an entry for its name and version.
- `deadScore` is a lower bound built from the known signals. It is not a health score.
- A registry 404 gives the exact reason "Not found on the npm registry (private, removed or misspelled package)". The other three causes give a reason that names the npm registry and the cause, for example "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed".

```json
{ "name": "my-private-pkg", "verdict": "unknown", "graveState": "unknown", "deadScore": 0,
  "verdictReason": "Not found on the npm registry (private, removed or misspelled package)" }
```

### `death_certificate`

Input: a package `name` and a `version` that is an exact version, a semver range, or a dist-tag (at most 256 characters). Git URLs, file paths, and other non-registry specifiers are rejected.

```json
{ "name": "request", "version": "2.88.2" }
```

Output:

```json
{
  "certificate": {
    "name": "request",
    "kinds": ["runtime"],
    "specifiers": { "runtime": "2.88.2" },
    "resolvedVersion": "2.88.2",
    "latestVersion": "2.88.2",
    "lastPublish": "2020-02-11T00:00:00.000Z",
    "lastPushDate": "2020-03-30T00:00:00.000Z",
    "vulnerabilities": [
      {
        "id": "GHSA-p8p7-x288-28g6",
        "severity": "moderate",
        "summary": "Server-Side Request Forgery in Request",
        "fixedVersion": null
      }
    ],
    "packageDeprecated": true,
    "packageDeprecationMessage": "request has been deprecated",
    "versionDeprecated": true,
    "versionDeprecationMessage": "request has been deprecated",
    "archived": true,
    "weeklyDownloads": 12000000,
    "maintainerCount": 3,
    "deadScore": 85,
    "scoreReasons": ["Package is deprecated (+40)"],
    "unknownSignals": [],
    "verdict": "dead",
    "verdictReason": "Package is deprecated on npm",
    "sources": { "npm": "ok", "downloads": "ok", "osv": "ok", "github": "ok" }
  },
  "graveState": "dead",
  "revival": null,
  "dataGaps": []
}
```

When no published version matches, `resolvedVersion` is `null` and the certificate says so. `revival` holds the registry entry when one matches. The Exorcist agent reads advisory ids from `certificate.vulnerabilities`, and treats an `osv` source status other than `ok` as an incomplete lookup.

### `check_revival`

Input: a package `name` and an exact `version` such as `2.0.1`. A range, wildcard, `v` prefix, or dist-tag is rejected with "An exact version is required, for example 1.3.0".

```json
{ "name": "ip", "version": "2.0.1" }
```

Output when a revival exists (`behaviorChanges` and `crew` are shortened here; the real result lists every entry):

```json
{
  "revived": true,
  "entry": {
    "package": "ip",
    "originalVersion": "2.0.1",
    "revivedVersion": "1.0.0",
    "publishedName": "@exhume/ip",
    "properties": 21,
    "totalInputs": 33500,
    "cvesFixed": [{ "id": "CVE-2024-29415", "summary": "ip@2.0.1 isPublic, isPrivate and isLoopback classify non-canonical spellings of loopback and private addresses as public ..." }],
    "behaviorChanges": [
      { "cve": "CVE-2024-29415", "function": "isPublic", "exampleInputs": ["127.1"], "originalOutput": true, "revivedOutput": false }
    ],
    "crew": [{ "agent": "Archaeologist", "firstEntryDate": "2026-12-02" }],
    "testedAt": "2026-12-02T10:38:17.200Z",
    "gitCommit": "73758cc500a72e94641e8c292553731cbded8094"
  },
  "install": {
    "dependencyLine": "\"ip\": \"npm:@exhume/ip@1.0.0\"",
    "command": "npm install ip@npm:@exhume/ip@1.0.0"
  }
}
```

Output when none exists (a normal result, not an error):

```json
{ "revived": false, "message": "No revival available for left-pad@1.3.0" }
```

### `list_revived`

Input: none (an empty object; any extra key is rejected).

Output:

```json
{
  "count": 2,
  "entries": [
    {
      "package": "ip",
      "originalVersion": "2.0.1",
      "revivedVersion": "1.0.0",
      "publishedName": "@exhume/ip",
      "properties": 21,
      "totalInputs": 33500,
      "cvesFixed": [{ "id": "CVE-2024-29415", "summary": "ip@2.0.1 isPublic ... " }],
      "testedAt": "2026-12-02T10:38:17.200Z"
    },
    {
      "package": "querystring",
      "originalVersion": "0.2.1",
      "revivedVersion": "1.0.0",
      "publishedName": "@exhume/querystring",
      "properties": 3,
      "totalInputs": 6000,
      "cvesFixed": [],
      "testedAt": "2026-12-02T13:27:59.108Z"
    }
  ]
}
```

With an empty registry the result is `{ "count": 0, "entries": [], "message": "No packages have been revived yet" }`.

## Start the server

From the workspace root:

```
npm start -w mcp/graveyard-mcp
```

This runs `tsx src/index.ts` and waits for an MCP client on stdin and stdout. It is for manual checks. The `npm run` banner goes to stdout, which would corrupt the protocol, so a client must not start the server this way.

Kiro starts the server itself: it is registered in `.kiro/settings/mcp.json` as the command `npx -y tsx mcp/graveyard-mcp/src/index.ts`, run from the workspace root. The file declares no environment variables.

Logging goes to stderr only. Stdout carries MCP protocol messages and nothing else. Diagnostics never include the GitHub token, file paths, or file contents.

## GitHub token

At startup the server reads `.env.local` from the workspace root, resolved from the location of the server's own source file and not from the current directory, and sets each variable that the process environment does not already have. A variable that is already set keeps its value. A missing or unreadable `.env.local` is ignored.

The server reads the token only through `getGithubToken` in `lib/env.ts`. It writes the token to no output: not stdout, not stderr, not a tool result, and not an error. To use a token, put `GITHUB_TOKEN=<your token>` in `.env.local`, which is not committed. See `.env.example` at the workspace root. No file in this package contains a token.

The server works without a token. GitHub then applies its lower anonymous rate limit. When GitHub data is missing, the scan still returns every verdict it can compute, and reports each gap in two places:

- `dataGaps`: `{ source, cause, affectedCount }` for each source (`npm`, `downloads`, `osv`, `github`) that did not answer, with the cause `rate_limited`, `timeout`, `error`, or `not_found`.
- `notices` (in `scan_manifest`): one plain-text sentence per gap, built by the same function the web app uses, for example "GitHub rate limit reached, archived status and last push date unknown for 2 packages".

An unknown signal counts as zero in the dead score and never satisfies a classification condition, so a gap can hide a dead package but never invents one. A dependency with no npm data at all (a failed lookup or a 404) is reported as `unknown` and not `healthy`.

## Rate limit and deadline

- **Rate limit.** `scan_manifest` and `death_certificate` share one in-process limiter of 10 calls per 60 seconds. It is checked before the argument values are validated and before any request. A rejected call returns "Too many scans, try again in a minute" and makes no network request. A call whose arguments fail the SDK's schema check is rejected before the limiter and does not count. `check_revival` and `list_revived` never touch the limiter.
- **Deadline.** Each network call builds its own client bundle with one abort signal. The 45 000 ms scan deadline (`SCAN_DEADLINE_MS`, shared with the web handler) starts just before the scan runs, so fetching a repository's `package.json` is bounded by the clients' own per-request timeouts. When the deadline passes, the scan returns the partial result with its data gaps instead of an error. The signal is aborted when the call ends.
- **Per-request limits.** The npm packument request (the full registry document for a package, about 31 MB for `next`) has a 30 s limit (`PACKUMENT_TIMEOUT_MS`). Every other request (OSV, GitHub, weekly downloads) has a 5 s limit (`REQUEST_TIMEOUT_MS`). A request that exceeds its limit is reported as a `timeout` data gap. At most 4 packuments are fetched at once (`PACKUMENT_CONCURRENCY`), in a lane separate from the shared pool of 10 requests, so small requests do not wait behind large documents.
- **Host tool timeout.** A scan of a large manifest can take up to the 45 s deadline. A host whose tool-call timeout is shorter than 45 s cuts the call off before the server returns its partial result, and the client sees a host timeout error instead of the scan result. Set the host's tool timeout to at least 45 s (60 s leaves headroom for a repository manifest fetch).
- **Caching.** Requests go through the clients in `lib/clients/`, which apply their timeouts and cache responses.

## Errors

A failure is one plain-text message with `isError: true`, and the server keeps running afterwards. Validation and pipeline failures carry the same messages as the web app (for example the 512 KiB upload limit, the 300-dependency cap, and "repository not found"). Any unexpected exception becomes "Something went wrong while scanning, please try again". No stack trace, exception message, upstream response body, path, or token appears in a result.

If `lib/revived/registry.generated.json` cannot be parsed at startup, `check_revival` and `list_revived` return "The revived registry is unavailable", and `scan_manifest` and `death_certificate` keep working against an empty registry.

## Pinned SDK surface

Verified against the installed packages in task 3.1. The same block sits at the top of `src/server.ts`.

- `@modelcontextprotocol/sdk` **1.32.2** (declared `^1.32.2`). Its peer range for `zod` is `^3.25 || ^4.0`.
- `zod` **4.6.7** (declared `^4.6.7`). Import it as `import { z } from "zod"`; the root export of zod 4 is v4. One zod copy is installed.
- Registration is `server.registerTool(name, { description, inputSchema }, handler)`. The older `server.tool(...)` is deprecated and not used. `inputSchema` takes a raw shape (`{ name: z.string() }`) or a Zod object schema (`z.object({}).strict()`), and the handler receives the parsed arguments first.
- Import paths:
  - `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`
  - `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio.js`
  - `Client` from `@modelcontextprotocol/sdk/client/index.js`
  - `InMemoryTransport` from `@modelcontextprotocol/sdk/inMemory.js` (`InMemoryTransport.createLinkedPair()` returns `[a, b]`)

### Schema mismatches

`McpServer` does not raise a JSON-RPC `InvalidParams` error to the client. `callTool` resolves with one `isError: true` result with plain text that names the argument, so the low-level `Server` fallback is not needed. Examples:

| Call | Result text |
| --- | --- |
| `{ name: 42, version: "1.0.0" }` | `MCP error -32602: Input validation error: Invalid arguments for tool <tool>: Invalid input: expected string, received number at name` |
| `{ name: "a" }` | `... Invalid input: expected string, received undefined at version` |
| `list_revived` with `{ x: 1 }` | `... Unrecognized key: "x"` |
| unknown tool | `MCP error -32602: Tool <name> not found` |

With several bad arguments the text has one line per argument. Assert on the argument name and `isError`, not on an exact string. A non-strict schema silently drops unknown keys, so only `list_revived` rejects extra keys. The server keeps accepting calls after each of these.

### Why every handler uses `guardTool`

If a handler throws, `McpServer` returns the exception's message as the result text. A message such as a path or an upstream error would then reach the client. `guardTool` in `src/tools/errors.ts` wraps each handler body and returns the fixed "Something went wrong while scanning, please try again" message instead. It never reads the caught value.

## Workspace configuration

- **`tsconfig.json` has no `baseUrl`.** The repository uses TypeScript 7 (`typescript ^7.0.2`), which fails with `TS5102: Option 'baseUrl' has been removed`. The package config sets only `paths: { "@/*": ["../../*"] }`. Without `baseUrl`, `paths` entries resolve relative to the tsconfig that declares them, so `@/` maps to the workspace root. `tsc --noEmit` in the package and `tsx` from the package folder or the workspace root both resolve `@/lib/...`. Vitest resolves it through `resolve.alias` in `vitest.config.ts`.
- **The root `tsconfig.json` is unchanged.** It includes `**/*.ts` and excludes `revived`. With this package present, `npx tsc --noEmit` at the root still passes, so `mcp` is not added to `exclude`. Recheck this if the Next.js typecheck starts failing on files under `mcp/`.
- **The root Vitest config needs no change.** Its node project includes `**/*.test.ts` and excludes only `node_modules`, `.next`, and `revived`, so `mcp/graveyard-mcp/src/**/*.test.ts` runs from the workspace root too. It lists its projects inline and does not load this package's `vitest.config.ts`.
- The root `workspaces: ["revived/*", "mcp/*"]` links this package into `node_modules/graveyard-mcp`.

## Tests

Run once, never in watch mode, from the workspace root or from `mcp/graveyard-mcp/`:

```
npx vitest --run
```

From the package folder, `npm test` runs the same command. From the workspace root the run also includes the web-handler parity test in `app/api/scan/`. No test makes a live network request: network tools run against a scripted counting transport or an injected client bundle. Tests that use a transport call `clearCache()` in `beforeEach`, because the client cache is module-global.

Tests sit next to the code: `*.test.ts` for examples and integration, `*.prop.test.ts` for fast-check property tests.
