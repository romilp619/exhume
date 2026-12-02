# Requirements Document

## Introduction

Graveyard MCP is a local Model Context Protocol server for Exhume, in the npm workspace `mcp/graveyard-mcp/`. It talks only over stdio, uses the official `@modelcontextprotocol/sdk`, and is started with `tsx`. It exposes four tools so Kiro agents can use Exhume's diagnosis directly:

- `scan_manifest`: scans a package.json text or a public GitHub repository and returns summary totals plus one compact death certificate per dependency.
- `death_certificate`: returns the full death certificate for one package and version specifier.
- `check_revival`: returns the revival entry and install snippet for one package at an exact version, or states that no revival is available.
- `list_revived`: returns every revived package in the bundled registry.

The server reuses `lib/` (parsers, validators, clients, scoring, `runScan`, the revived registry, and the install snippet builder), so its verdicts match the web app's for the same inputs and upstream data. To make that possible, the repository-URL manifest pipeline now in `app/api/scan/handler.ts` moves into a shared `lib/` module used by both the Scan_Handler and the server.

The feature also registers the server for this workspace in `.kiro/settings/mcp.json`, adds a "Dependency watchdog" agent hook that scans the project's own root package.json when it is saved, and changes the Exorcist agent to get advisory ids from `death_certificate` instead of querying OSV.dev directly.

## Glossary

- **Graveyard_MCP_Server**: The MCP server process in `mcp/graveyard-mcp/`, started with `tsx` and connected over stdio.
- **MCP_Client**: The program that starts the Graveyard_MCP_Server and calls its tools, for example Kiro.
- **Tool_Call**: One invocation of a Graveyard_MCP_Server tool by the MCP_Client, with its arguments.
- **Network_Tool**: `scan_manifest` or `death_certificate`. Both can reach OSV.dev, the npm registry, or GitHub.
- **Offline_Tool**: `check_revival` or `list_revived`. Both read only the Revived_Registry and make no network request.
- **Tool_Error**: An MCP tool result marked as an error (`isError: true`) whose content is a single plain-text message.
- **Manifest_Pipeline**: The shared `lib/` module that turns package.json bytes or a GitHub RepoRef into a DependencyManifest. It holds the upload size and UTF-8 check (`validateUpload`), `parseManifest`, the Dependency_Cap, the root package.json fetch with its repository-or-file disambiguation, and the failure messages for those steps.
- **Manifest_Failure**: A typed failure returned by the Manifest_Pipeline. It carries a failure kind and the plain-text message the user sees.
- **Scan_Handler**: The web scan handler in `app/api/scan/handler.ts`, created by `createScanHandler`.
- **Dependency_Cap**: The maximum of 300 dependencies in one DependencyManifest (`MAX_DEPENDENCIES`).
- **Upload_Limit**: The 512 KiB maximum byte size of a package.json (`MAX_UPLOAD_BYTES`).
- **Scan_Deadline**: The 10 000 ms deadline passed to `runScan` (`SCAN_DEADLINE_MS`).
- **Scan_Engine**: `runScan` in `lib/scan.ts`, which fetches, scores, and classifies the dependencies of a DependencyManifest and returns a ScanResult.
- **Client_Bundle**: The per-call set of OSV, npm registry, and GitHub clients built by `createClientBundle` in `lib/clients/bundle.ts`, with an injectable Transport.
- **Tool_Limiter**: One in-process RateLimiter created with `createRateLimiter` from `lib/rate-limit.ts` (10 calls per 60 seconds) and checked with one fixed key. Both Network_Tools share it.
- **Revived_Registry**: The RevivedRegistry parsed by `parseRegistryResult` from the bundled `lib/revived/registry.generated.json`.
- **Revival_Matcher**: `matchRevival` in `lib/revived/registry.ts`.
- **Grave_State_Resolver**: `resolveGraveState` in `lib/revived/registry.ts`.
- **Grave_Summary_Builder**: `buildGraveSummary` in `lib/revived/summary.ts`, which returns SummaryTotals plus a `revived` count.
- **Install_Snippet_Builder**: `buildInstallSnippet` in `lib/revived/install-snippet.ts`.
- **Compact_Certificate**: The per-dependency entry in a `scan_manifest` result. It holds the name, resolved version, verdict, Grave_State, dead score, verdict reason, score reasons, and for each vulnerability its id, severity, and fixed version.
- **Full_Certificate**: The complete DeathCertificate produced by the Scan_Engine for one dependency, plus its Grave_State.
- **Grave_State**: The value returned by the Grave_State_Resolver for a certificate's verdict and Revival_Matcher result: `dead`, `at-risk`, `healthy`, or `revived`.
- **Exact_Version**: A string that is a valid semver version and equals its own normalized form (for example `1.3.0` or `2.0.0-beta.1`), so it contains no range operator, no wildcard, no leading `v` or `=`, and is not a dist-tag.
- **Registry_Specifier**: A specifier that `classifySpecifier` in `lib/parsers/specifier.ts` classifies as `registry`: a semver version, a semver range, or a dist-tag.
- **Env_Loader**: The startup step of the Graveyard_MCP_Server that reads `.env.local` from the workspace root into the process environment.
- **Github_Token**: The optional `GITHUB_TOKEN` value, read only through `getGithubToken` in `lib/env.ts`.
- **Workspace_MCP_Config**: The file `.kiro/settings/mcp.json`, which registers the Graveyard_MCP_Server for this workspace.
- **Dependency_Watchdog**: The agent hook named "Dependency watchdog" in `.kiro/hooks/`, triggered when the workspace root `package.json` is saved.
- **Exorcist_Definition**: The agent definition file `.kiro/agents/exorcist.md`.
- **Original_Package**: The original npm package that a revived package replaces.
- **Original_Alias**: The `original-<name>` devDependency in `revived/<folder>/package.json` that installs the Original_Package at its exact version through an npm alias, for example `"original-ip": "npm:ip@2.0.1"`.
- **Test_Transport**: An injected Transport used in tests that returns canned responses and fails the test on any request it was not given a response for.

## Requirements

### Requirement 1: Server package and stdio transport

**User Story:** As a developer using Kiro, I want a local MCP server that Kiro can start as a child process, so that agents can use Exhume's scan without a web server or an open port.

#### Acceptance Criteria

1. THE Graveyard_MCP_Server SHALL be an npm workspace package in `mcp/graveyard-mcp/` with its own `package.json`, `src/index.ts` entry point, one file per tool under `src/tools/`, and a `README.md`.
2. THE Graveyard_MCP_Server SHALL use the official `@modelcontextprotocol/sdk` package and communicate with the MCP_Client only through the SDK's stdio transport.
3. THE Graveyard_MCP_Server SHALL open zero listening network sockets.
4. THE Graveyard_MCP_Server SHALL start through a `tsx` command declared as a script in `mcp/graveyard-mcp/package.json`.
5. THE Graveyard_MCP_Server SHALL resolve the `@/lib/...` import alias to the workspace root `lib/` directory both when started with `tsx` and when tested with Vitest.
6. WHEN the MCP_Client lists tools, THE Graveyard_MCP_Server SHALL return exactly the tools `scan_manifest`, `death_certificate`, `check_revival`, and `list_revived`, each with a description and an input schema.
7. THE Graveyard_MCP_Server SHALL write only MCP protocol messages to stdout.
8. THE Graveyard_MCP_Server SHALL import scoring, classification, parsing, validation, client, and revival logic only from the workspace root `lib/` directory, and no file under `mcp/graveyard-mcp/`, including its tests, SHALL import from `app/` or `components/`.

### Requirement 2: Shared manifest pipeline

**User Story:** As a maintainer, I want the web app and the MCP server to build a DependencyManifest with the same code, so that both enforce the same limits and show the same messages.

#### Acceptance Criteria

1. THE Manifest_Pipeline SHALL be a module under `lib/` that provides the manifest-from-bytes step, the repository root package.json fetch with its repository-or-file disambiguation, the Dependency_Cap constant, the Scan_Deadline constant, and the failure messages for those steps, moved from `app/api/scan/handler.ts`.
2. THE Manifest_Pipeline SHALL return a Manifest_Failure value for every failure and SHALL leave the mapping of a Manifest_Failure to an HTTP status or to a Tool_Error to its caller.
3. THE Manifest_Pipeline SHALL import nothing from `app/`, `components/`, React, or Next.js.
4. THE Scan_Handler SHALL obtain every DependencyManifest for upload, repository, and haunted-example requests through the Manifest_Pipeline.
5. THE Scan_Handler SHALL return the same HTTP status and the same error message for each failure as before the move, including the Upload_Limit of 512 KiB, the Dependency_Cap of 300, and the GitHub rate-limit, redirect, unreachable, repository-not-found, and no-package.json messages.
6. WHEN `vitest --run` runs `app/api/scan/handler.test.ts` after the move, THE Scan_Handler SHALL pass every existing test in that file without a change to its assertions.
7. THE Manifest_Pipeline SHALL define the Dependency_Cap, the Scan_Deadline, and each failure message in exactly one place, which both the Scan_Handler and the Graveyard_MCP_Server use.

### Requirement 3: scan_manifest input and validation

**User Story:** As an agent, I want to scan a package.json text or a public GitHub repository, so that I can find dead or at-risk dependencies of a project.

#### Acceptance Criteria

1. THE `scan_manifest` tool SHALL accept an input object with exactly one of a `manifest` string holding package.json text or a `repoUrl` string.
2. IF a `scan_manifest` Tool_Call provides both `manifest` and `repoUrl`, or neither, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error stating that exactly one of a package.json text or a repository URL is required.
3. WHEN a `scan_manifest` Tool_Call provides `repoUrl`, THE Graveyard_MCP_Server SHALL validate the value with `validateRepoUrl` from `lib/parsers/repo-url.ts` before any network request.
4. IF `validateRepoUrl` rejects the `repoUrl` value, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error containing the reason from `validateRepoUrl` and make zero network requests.
5. WHEN a `scan_manifest` Tool_Call provides `manifest`, THE Graveyard_MCP_Server SHALL pass the UTF-8 bytes of the text through the Manifest_Pipeline before any network request.
6. IF the Manifest_Pipeline returns a Manifest_Failure for a `manifest` value, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error containing the Manifest_Failure message and make zero network requests.
7. WHEN `repoUrl` passes validation, THE Graveyard_MCP_Server SHALL fetch the repository root package.json through the Manifest_Pipeline with the same Client_Bundle that the Scan_Engine then uses for the scan.
8. IF the Manifest_Pipeline returns a Manifest_Failure for a repository, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error containing the Manifest_Failure message.
9. WHEN the Manifest_Pipeline returns a DependencyManifest, THE Graveyard_MCP_Server SHALL run the Scan_Engine on that manifest with the Scan_Deadline of 10 000 ms, the current time as the scan time, and the per-call Client_Bundle built with the Github_Token.

### Requirement 4: scan_manifest output

**User Story:** As an agent, I want a compact result with totals and one short certificate per dependency, so that I can report the dead and at-risk dependencies without reading every raw field.

#### Acceptance Criteria

1. WHEN the Scan_Engine returns a ScanResult for a `scan_manifest` Tool_Call, THE Graveyard_MCP_Server SHALL return the scan time, the summary totals from the Grave_Summary_Builder applied to the ScanResult and the Revived_Registry, one Compact_Certificate per ScanResult certificate, the unscanned dependencies, the rejected entries, and the data gaps.
2. THE Graveyard_MCP_Server SHALL list the Compact_Certificates in the same order as the certificates in the ScanResult.
3. THE Graveyard_MCP_Server SHALL copy the name, resolved version, verdict, dead score, verdict reason, score reasons, and vulnerability ids, severities, and fixed versions of each Compact_Certificate unchanged from the corresponding ScanResult certificate.
4. THE Graveyard_MCP_Server SHALL set the Grave_State of each Compact_Certificate to the result of the Grave_State_Resolver for the certificate's verdict and the Revival_Matcher result for the certificate's name and resolved version against the Revived_Registry.
5. THE Graveyard_MCP_Server SHALL return the `scan_manifest` result as MCP text content holding one JSON document.
6. WHEN the ScanResult contains one or more data gaps, THE Graveyard_MCP_Server SHALL include in the result one plain-text notice per data gap that names the source and the cause, for example that the GitHub rate limit was reached and archived status is unknown.
7. WHEN the Graveyard_MCP_Server and the Scan_Handler scan the same DependencyManifest with the same scan time and the same upstream responses, THE Graveyard_MCP_Server SHALL return the same verdict, dead score, verdict reason, and score reasons for every dependency as the Scan_Handler's ScanResult.

### Requirement 5: death_certificate tool

**User Story:** As an agent, I want the full death certificate for one package and version specifier, so that I can see every signal and advisory behind its verdict.

#### Acceptance Criteria

1. THE `death_certificate` tool SHALL accept an input object with a `name` string and a `version` string holding a version specifier.
2. WHEN a `death_certificate` Tool_Call is received, THE Graveyard_MCP_Server SHALL validate `name` with `validatePackageName` from `lib/validation/package-name.ts` before any network request.
3. IF `validatePackageName` rejects `name`, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error containing the reason from `validatePackageName` and make zero network requests.
4. IF `version` is empty, longer than 256 characters, or not a Registry_Specifier, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error stating that a version, range, or dist-tag from the npm registry is required, and make zero network requests.
5. WHEN `name` and `version` pass validation, THE Graveyard_MCP_Server SHALL run the Scan_Engine on a DependencyManifest that holds one runtime dependency with that name and specifier and no rejected entries, using the Scan_Deadline, the current time as the scan time, and a per-call Client_Bundle built with the Github_Token.
6. WHEN the Scan_Engine returns a certificate for the package, THE Graveyard_MCP_Server SHALL return the Full_Certificate with every DeathCertificate field unchanged, the matching revival entry or null, and the data gaps of the ScanResult, as MCP text content holding one JSON document.
7. WHEN no published version matches `version`, THE Graveyard_MCP_Server SHALL return the Full_Certificate with a null resolved version as produced by the Scan_Engine.
8. THE Graveyard_MCP_Server SHALL include in each vulnerability of the Full_Certificate its id, severity, summary, and fixed version as produced by the Scan_Engine.

### Requirement 6: check_revival tool

**User Story:** As a developer, I want to check whether Exhume has revived a package at my exact version and get the install line, so that I can switch to the revived package without changing my code.

#### Acceptance Criteria

1. THE `check_revival` tool SHALL accept an input object with a `name` string and a `version` string.
2. IF `validatePackageName` rejects `name`, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error containing the reason from `validatePackageName`.
3. IF `version` is not an Exact_Version, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error stating that an exact version is required, with an example such as `1.3.0`.
4. WHEN `name` and `version` pass validation, THE Graveyard_MCP_Server SHALL look up the revival entry with the Revival_Matcher against the Revived_Registry.
5. WHEN the Revival_Matcher returns an entry, THE Graveyard_MCP_Server SHALL return the entry's package, original version, revived version, published name, property count, total inputs, CVEs fixed, behavior changes, crew, tested-at date, and git commit, together with the install snippet from the Install_Snippet_Builder for that entry.
6. WHEN the Revival_Matcher returns null, THE Graveyard_MCP_Server SHALL return a non-error result stating "No revival available for <name>@<version>".
7. THE `check_revival` tool SHALL make zero network requests.

### Requirement 7: list_revived tool

**User Story:** As an agent, I want the list of every revived package, so that I can tell users which dependencies have a drop-in replacement.

#### Acceptance Criteria

1. THE `list_revived` tool SHALL accept an empty input object.
2. WHEN a `list_revived` Tool_Call is received, THE Graveyard_MCP_Server SHALL return the count of revival entries and every entry of the Revived_Registry in registry order, each with its package, original version, revived version, published name, property count, total inputs, CVEs fixed, and tested-at date.
3. WHEN the Revived_Registry has zero entries, THE Graveyard_MCP_Server SHALL return a non-error result with a count of 0 and a plain-text statement that no packages have been revived.
4. THE `list_revived` tool SHALL make zero network requests.

### Requirement 8: Rate limit, deadline, and caching

**User Story:** As a maintainer, I want the MCP server to follow the same rate-limit, timeout, and caching rules as the web app, so that agents cannot flood the upstream APIs.

#### Acceptance Criteria

1. THE Graveyard_MCP_Server SHALL create exactly one Tool_Limiter per server process and share the Tool_Limiter between the `scan_manifest` and `death_certificate` tools.
2. WHEN a Network_Tool Tool_Call whose arguments match the tool's input schema is received, THE Graveyard_MCP_Server SHALL check the Tool_Limiter with the fixed key before validating the argument values and before any network request.
3. IF the Tool_Limiter rejects a Network_Tool Tool_Call, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error with the message "Too many scans, try again in a minute" and make zero network requests.
4. THE Graveyard_MCP_Server SHALL handle every Offline_Tool Tool_Call without checking or counting against the Tool_Limiter.
5. THE Graveyard_MCP_Server SHALL make every external request of a Network_Tool through a Client_Bundle from `lib/clients/`, so that each request carries the clients' timeout and each Tool_Call reuses cached responses for repeated package data.
6. THE Graveyard_MCP_Server SHALL build one Client_Bundle per Network_Tool Tool_Call and abort the Client_Bundle's signal when the Scan_Deadline, counted from the start of the Scan_Engine run as in the Scan_Handler, passes or the Tool_Call ends.
7. WHEN the Scan_Deadline passes before every source answers, THE Graveyard_MCP_Server SHALL return the partial result produced by the Scan_Engine with its data gaps.

### Requirement 9: Error handling

**User Story:** As an agent, I want tool failures as short plain-text messages, so that I can relay them to the user without leaking internals.

#### Acceptance Criteria

1. IF a Tool_Call fails, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error whose content is one plain-text message.
2. IF a tool throws an unexpected exception, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error with the message "Something went wrong while scanning, please try again".
3. THE Graveyard_MCP_Server SHALL exclude stack traces, exception messages from unexpected exceptions, upstream response bodies, file system paths, and the Github_Token from every tool result and every Tool_Error.
4. IF a Tool_Call's arguments do not match the tool's input schema, THEN THE Graveyard_MCP_Server SHALL return a Tool_Error that names the missing or invalid argument in plain text.
5. WHEN a Tool_Call returns a Tool_Error, THE Graveyard_MCP_Server SHALL keep running and accept further Tool_Calls.
6. IF the Revived_Registry cannot be parsed at startup, THEN THE Graveyard_MCP_Server SHALL answer each Offline_Tool Tool_Call with a Tool_Error stating that the revived registry is unavailable, and SHALL keep the Network_Tools available with the Grave_State computed against an empty registry.

### Requirement 10: GitHub token loading and secret handling

**User Story:** As a developer, I want the MCP server to use my local GitHub token when I have one, so that scans get higher GitHub rate limits without the token ever being committed.

#### Acceptance Criteria

1. WHEN the Graveyard_MCP_Server starts, THE Env_Loader SHALL read `.env.local` from the workspace root into the process environment before the first Tool_Call is handled.
2. WHILE a variable is already set in the process environment, THE Env_Loader SHALL keep the existing value for that variable.
3. IF `.env.local` does not exist or cannot be read, THEN THE Graveyard_MCP_Server SHALL start without a Github_Token and report GitHub data gaps in tool results as the Scan_Engine produces them.
4. THE Graveyard_MCP_Server SHALL read the Github_Token only through `getGithubToken` in `lib/env.ts`.
5. THE Graveyard_MCP_Server SHALL write the Github_Token to zero outputs, including stdout, stderr, tool results, Tool_Errors, and files.
6. THE Workspace_MCP_Config, the Dependency_Watchdog, the Exorcist_Definition, and every file in `mcp/graveyard-mcp/` SHALL contain zero Github_Token values.

### Requirement 11: Workspace registration

**User Story:** As a developer using Kiro, I want the server registered for this workspace, so that Kiro and its agents can call the tools without manual setup.

#### Acceptance Criteria

1. THE Workspace_MCP_Config SHALL register a server named `graveyard-mcp` that starts the Graveyard_MCP_Server with its `tsx` command from the workspace.
2. THE Workspace_MCP_Config SHALL declare zero environment variable values for the `graveyard-mcp` server.
3. THE Workspace_MCP_Config SHALL be a committed file in `.kiro/settings/`.

### Requirement 12: Dependency watchdog hook

**User Story:** As a developer, I want Kiro to scan this project's own package.json whenever I save it, so that I learn right away when I add a dead or at-risk dependency.

#### Acceptance Criteria

1. THE Dependency_Watchdog SHALL be a hook file in `.kiro/hooks/` in the `{"version":"v1","hooks":[...]}` format, with the name "Dependency watchdog", the trigger `PostFileSave`, and an action of type `agent`.
2. THE Dependency_Watchdog SHALL have a matcher that matches the workspace root `package.json` and matches no other file, including `revived/*/package.json` and `mcp/*/package.json`.
3. WHEN the Dependency_Watchdog fires, THE Dependency_Watchdog SHALL instruct the agent to call the `graveyard-mcp` `scan_manifest` tool with the text of the workspace root `package.json`.
4. WHEN `scan_manifest` returns one or more dependencies whose verdict is `dead` or `at-risk`, THE Dependency_Watchdog SHALL instruct the agent to report each such dependency with its name, resolved version, verdict, verdict reason, score reasons, vulnerability ids, and whether its Grave_State is `revived`.
5. WHEN `scan_manifest` returns zero dependencies whose verdict is `dead` or `at-risk`, THE Dependency_Watchdog SHALL instruct the agent to reply with one line stating that no dead or at-risk dependency was found.
6. WHEN `scan_manifest` returns data gaps, THE Dependency_Watchdog SHALL instruct the agent to state which data was incomplete.
7. IF `scan_manifest` returns a Tool_Error, THEN THE Dependency_Watchdog SHALL instruct the agent to report the Tool_Error message and stop.
8. THE Dependency_Watchdog SHALL instruct the agent to report findings only and to change zero files.
9. THE existing hooks `.kiro/hooks/test-guard.json` and `.kiro/hooks/security-reviewer.json` SHALL stay unchanged.

### Requirement 13: Exorcist advisory lookup

**User Story:** As a maintainer, I want the Exorcist to get advisory ids from graveyard-mcp, so that the crew uses the same advisory data as the scan and needs less open web access.

#### Acceptance Criteria

1. THE Exorcist_Definition SHALL grant the Exorcist the `graveyard-mcp` `death_certificate` tool.
2. THE Exorcist_Definition SHALL instruct the Exorcist to call `death_certificate` with the Original_Package name and the exact version from the Original_Alias devDependency, and to take the advisory ids, severities, summaries, and fixed versions from the vulnerabilities of the returned Full_Certificate.
3. THE Exorcist_Definition SHALL allow `web_fetch` only for URLs matching `https://api.osv.dev/v1/vulns/*`.
4. THE Exorcist_Definition SHALL instruct the Exorcist to fetch `https://api.osv.dev/v1/vulns/<id>` only for advisory ids returned by `death_certificate`, to read advisory details and aliases.
5. THE Exorcist_Definition SHALL replace the "Step 1: Query OSV.dev" section, the `https://api.osv.dev/**` and `https://osv.dev/**` web_fetch rules, the `POST https://api.osv.dev/v1/query` instructions and shell command, and every other instruction to query OSV.dev directly, including the Inputs list and the advisory-review first run.
6. IF `death_certificate` returns a Tool_Error, or a Full_Certificate whose OSV source status is not `ok`, THEN THE Exorcist_Definition SHALL instruct the Exorcist to record that the advisory lookup was incomplete and to stop before recording that no advisories were found.
7. WHEN `death_certificate` returns a Full_Certificate with an OSV source status of `ok` and zero vulnerabilities, THE Exorcist_Definition SHALL instruct the Exorcist to record that OSV.dev returned no advisory for that exact version, with the lookup date.
8. THE agent definitions of the Archaeologist, Surgeon, and Witness SHALL stay unchanged.

### Requirement 14: Tests

**User Story:** As a maintainer, I want property and integration tests that run without a network, so that the MCP tools stay correct and in step with the web app.

#### Acceptance Criteria

1. THE Graveyard_MCP_Server test suite SHALL include fast-check property tests, in `*.prop.test.ts` files next to the code they cover, showing that the input mapping of each tool returns either a validated request or a plain-text Tool_Error for arbitrary arguments and never throws.
2. THE Graveyard_MCP_Server test suite SHALL include a property test showing that the Exact_Version check accepts exactly the strings that are valid, normalized semver versions.
3. THE Graveyard_MCP_Server test suite SHALL include property tests showing that each Compact_Certificate copies the name, resolved version, verdict, dead score, verdict reason, score reasons, and vulnerability fields unchanged from its source DeathCertificate and carries the Grave_State given by the Grave_State_Resolver.
4. THE Graveyard_MCP_Server test suite SHALL include a property test showing that the shaped summary totals of dead, at-risk, healthy, revived, and unscanned sum to the total dependency count.
5. THE Graveyard_MCP_Server test suite SHALL include a property test showing that no tool result or Tool_Error contains a stack trace or a generated Github_Token value.
6. THE Graveyard_MCP_Server test suite SHALL include integration tests that call each of the four tools through an MCP client connected to the server in-process, with a Test_Transport or mocked Client_Bundle.
7. THE workspace test suite SHALL include an integration test, placed next to the Scan_Handler in `app/api/scan/` so that no file under `mcp/graveyard-mcp/` imports from `app/`, showing that, for the same manifest, scan time, and Test_Transport responses, `scan_manifest` and the Scan_Handler return the same verdict, dead score, verdict reason, and score reasons for every dependency.
8. THE Graveyard_MCP_Server test suite SHALL include integration tests showing that invalid inputs and rate-limited Network_Tool calls make zero Transport requests, and that Offline_Tool calls never count against the Tool_Limiter.
9. THE Graveyard_MCP_Server test suite SHALL make zero live network requests.
10. WHEN `vitest --run` is run from the workspace root or from `mcp/graveyard-mcp/`, THE Graveyard_MCP_Server test suite SHALL run once without watch mode and resolve the `@/lib/...` alias, and the run from the workspace root SHALL also include the parity test of criterion 7.
