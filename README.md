# Exhume

**Find the dead packages in your dependencies. Resurrect them, with proof.**

<img width="1500" height="1000" alt="thumbnail" src="https://github.com/user-attachments/assets/aa5079ae-c8f7-4490-b2c6-b728b2e5ecb1" />

- Demo video: https://youtu.be/9sDmvvTjdRk

<img width="2560" height="1440" alt="02-haunted-graveyard" src="https://github.com/user-attachments/assets/0a447552-8efa-49c9-9f91-da6046c57747" />

*The haunted example: 15 dependencies, 6 dead, 2 revived.*

<img width="2560" height="1440" alt="05-real-scan-winston-mongodb" src="https://github.com/user-attachments/assets/6bf24d59-0112-4a31-838c-86380b0a8580" />

*A real scan of winston-mongodb: ip shows as Revived.*

## The problem

Many npm packages are abandoned. They stop getting releases, they are marked deprecated, or their repository is archived. When one of them has a security advisory and no fix is ever published, every project that depends on it is stuck.

A concrete case is `ip@2.0.1`. It was last published on 2024-02-19 and is still the `latest` version on npm. OSV.dev lists `GHSA-2p57-rm9w-gvfp` (CVE-2024-29415) against it, with no fixed version. The bug is that `isPublic`, `isPrivate` and `isLoopback` classify unusual spellings of loopback and private addresses (such as `127.1`) as public, which allows server-side request forgery (SSRF).

Exhume handles this in three steps:

1. **Scan.** Give it a public GitHub repository URL or upload a `package.json`. Exhume reads the dependencies, pulls data from the npm registry, OSV.dev and the GitHub REST API, and gives each dependency a verdict with the reasons behind it. Scanning is free and needs no account.
2. **Revive.** For a dead package, a crew of four Kiro agents (Archaeologist, Surgeon, Exorcist, Witness) produces a maintained fork in `revived/`. It has the same public API, CommonJS and ESM entry points, type declarations, and fixes for the known vulnerabilities.
3. **Prove.** Differential property-based tests run the original package and the revived package on the same generated inputs and check that they return the same result or throw the same error. The outcome is written to a `certificate.json` that you can read.

The revival itself runs during development, in Kiro. The deployed app only scans, scores and displays results. It makes no calls to paid AI or LLM services.

## Revived packages

> **The `@exhume` packages are not published to npm yet.** The names below (`@exhume/ip`, `@exhume/querystring`) are the names they are meant to be published under, and the registry and the app already use them. Until they are published, `npm install @exhume/ip` fails. Use the "Try it today" steps below, which build the package from this repository.

These two packages are revived and certified. The numbers come from `revived/*/certificate.json` and `lib/revived/registry.generated.json`.

| Package | Original version | Revived name | Properties | Inputs | CVEs fixed | Behavior changes |
| --- | --- | --- | --- | --- | --- | --- |
| `ip` | 2.0.1 | `@exhume/ip@1.0.0` | 21 | 33,500 | CVE-2024-29415 (GHSA-2p57-rm9w-gvfp) | `isPublic`, `isPrivate` and `isLoopback` now classify non-canonical address spellings correctly. 18 calls are recorded (6 example inputs, 3 functions) and 13 of them return a different value than the original. |
| `querystring` | 0.2.1 | `@exhume/querystring@1.0.0` | 3 | 6,000 | None | None. Behavior is identical to the original. The package was deprecated on npm and had no advisory. |

Both certificates have `passed: true`. The revived packages are MIT licensed. Each `revived/<name>/LICENSE` keeps the original author's copyright (Fedor Indutny for `ip`, Irakli Gozalishvili for `querystring`) and adds a line for the Exhume revival.

### Try it today

Build the revived package from this repository, pack it into a tarball, and install the tarball into your project under the original name. Your `require('ip')` and `import ip from 'ip'` calls keep working. This path needs no npm publish. Run the first two commands in a clone of this repository:

```sh
npm install
npm run build -w revived/ip
npm pack -w revived/ip
```

`npm pack` writes `exhume-ip-1.0.0.tgz` into the repository root. Then, in your own project, install it as `ip`, using the path to that file:

```sh
npm install ip@file:/path/to/exhume/exhume-ip-1.0.0.tgz
```

This adds `"ip": "file:/path/to/exhume/exhume-ip-1.0.0.tgz"` to your `package.json`, and `node_modules/ip` then holds `@exhume/ip` (CJS and ESM entry points, type declarations, `LICENSE`). This path was checked for both packages on this repository: after installing the tarball, `ip.isPublic('127.1')` returns `false` and `ip.isLoopback('127.1')` returns `true`, and `querystring.parse('a=1&b=2&a=3')` returns `{ a: ['1', '3'], b: '2' }`.

For `querystring`, replace `ip` with `querystring` in the commands (`npm run build -w revived/querystring`, `npm pack -w revived/querystring`, and the file `exhume-querystring-1.0.0.tgz`).

### Install from npm (after publishing)

Once the packages are published, use an npm alias so your code does not change:

```sh
npm install ip@npm:@exhume/ip@1.0.0
```

Or in `package.json`:

```json
{
  "dependencies": {
    "ip": "npm:@exhume/ip@1.0.0"
  }
}
```

The same pattern works for `querystring`: `npm install querystring@npm:@exhume/querystring@1.0.0`. When a scan finds a package that has a revival for its exact resolved version, the death certificate drawer in the app shows this snippet, with a note that the package is not published to npm yet.

### The equivalence certificate

Each revived package has a `certificate.json`. It is written by `npm run certify -- <name>`, which builds and tests the package. It is never edited by hand.

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Version of the certificate format (currently `1`). |
| `package` | Name of the original npm package. |
| `originalVersion` | Version of the original that the revived package was compared with. |
| `revivedVersion` | Version of the revived package. |
| `properties` | Number of property-based tests that ran. |
| `totalInputs` | Total number of generated inputs across all properties. |
| `passed` | `true` only when the run completed and every property passed. |
| `cvesFixed` | Advisories fixed in the revived package, each with an id and a summary. |
| `behaviorChanges` | Every documented difference from the original: the CVE, the function, the example inputs, the original output and the revived output. |
| `testedAt` | When the tests ran (ISO 8601, UTC). |
| `gitCommit` | The commit the tests ran against. |
| `workingTreeClean` | Whether the git working tree had no uncommitted changes during the run. |
| `crew` | The agents that contributed, each with the date of its first log entry, in the order Archaeologist, Surgeon, Exorcist, Witness. |
| `failureReasons` | Why the certificate failed, if it did. Empty when `passed` is `true`. |

Each revived folder also has a `RESURRECTION.md` (why the package died, what changed, CVEs fixed, test evidence), a `behavior-changes.json`, and a `CREW-LOG.md` that records what each agent did.

## Verdicts

Every dependency gets one of five states. Each one is shown with a plain-text label and the reasons behind it, not only a picture.

| State | Picture | Meaning |
| --- | --- | --- |
| Dead | Tombstone | Abandoned. The package is deprecated on npm, its repository is archived, its dead score is 70 or higher, or it has an unfixed vulnerability and has gone 730 days or more without a release. |
| At risk | Cracked grave | Early signs of abandonment. The resolved version is deprecated (but the package is not), the dead score is 30 to 69, or the package has any known vulnerability. |
| Revived | Comes back to life | The verdict is dead or at risk, and Exhume has a certified revival for that exact package and version. |
| Unknown | Grey grave | The npm registry lookup failed or the package was not found, so no verdict can be given. The label is "Unknown - data unavailable". It is never shown as healthy. |
| Healthy | Undisturbed ground | Exhume checked the package and found no signals. |

### How the dead score works

The dead score is an integer from 0 to 100, built from fixed weights in `lib/scoring/score.ts`. Each signal that applies adds points and a plain-text reason. The total is capped at 100.

| Signal | Points |
| --- | --- |
| Package is deprecated on npm | 40 |
| Resolved version is deprecated (package is not) | 10 |
| Source repository is archived | 35 |
| Vulnerabilities with no fixed version | 15 each, up to 30 |
| Vulnerabilities with a fixed version | 5 each, up to 10 |
| Highest vulnerability severity | critical 10, high 6, moderate 3, low 1 |
| Days since last publish | 365 or more: 10, 730 or more: 20, 1460 or more: 30 |
| Days since last push to the repository | 365 or more: 5, 730 or more: 10 |
| Weekly downloads below 100 | 5 |
| Maintainers listed on npm | none: 6, one: 3 |

A signal that could not be fetched counts as 0 and is listed under "not checked". A data gap can therefore hide a dead package but never invent one. `lib/scoring/classify.ts` then applies the rules in the table above, top to bottom, and the first match wins: dead, then at risk, then unknown, then healthy.

## graveyard-mcp

`graveyard-mcp` is a local Model Context Protocol server in `mcp/graveyard-mcp/`. It gives editor agents the same verdicts as the web app, because it reuses the scoring, parsing and client code in `lib/`. It talks over stdio only and opens no network port.

| Tool | What it does |
| --- | --- |
| `scan_manifest` | Scans a `package.json` text or a public GitHub repository. Returns summary totals and one compact certificate per dependency. |
| `death_certificate` | Scans one package at a version, range or dist-tag and returns the full death certificate. |
| `check_revival` | Looks up one package at an exact version in the bundled revived registry and returns the install snippet. |
| `list_revived` | Lists every package in the bundled revived registry. |

Register it in `.kiro/settings/mcp.json`, from the root of this repository:

```json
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

See [`mcp/graveyard-mcp/README.md`](mcp/graveyard-mcp/README.md) for inputs, outputs, errors, the rate limit and deadlines.

## How it was built with Kiro

### Specs

Each feature started as a spec in `.kiro/specs/`:

- `graveyard-scan`: the free scan flow, the death certificate, the dead score and the dead, at-risk and healthy verdicts.
- `resurrection`: the four-agent crew, the Certifier script, the revived registry and the "Resurrection available" display.
- `revive-ip`: the Reverse_Spec of `ip@2.0.1` (its public API and quirks), written by the Archaeologist agent.
- `revive-querystring`: the Reverse_Spec of `querystring@0.2.1`, written by the Archaeologist agent.
- `graveyard-mcp`: the local MCP server with four tools, plus the Dependency watchdog hook.
- `moonlit-graveyard-ui`: the landing page redesign (hero, "How it works", one visual per grave state, drawer, footer, loading indicator).
- `npm-packument-timeout-fix`: a bugfix for large npm registry documents that made scans time out and report dependencies as healthy.
- `unknown-verdict-and-client-timeout`: a bugfix that adds the unknown verdict and raises the browser timeout to match the server.

### Steering

Three steering files in `.kiro/steering/` apply to every session:

- `product.md`: what Exhume does, the verdicts and the theme, the users and the product principles.
- `structure.md`: the folder layout and the import boundaries between `app/`, `components/`, `lib/`, `revived/` and `mcp/`.
- `tech.md`: the stack, the data sources, and the rules (never change a revived package's public API, a timeout and cache and error state on every external call, secrets only in `.env`, security first, small pure functions).

### Hooks

Three hooks in `.kiro/hooks/`:

- `dependency-watchdog`: when the root `package.json` is saved, scans it with `scan_manifest` and reports dead or at-risk dependencies. It changes no files.
- `security-reviewer`: when the agent finishes a turn, reviews the changed files against the security rules in `tech.md`.
- `test-guard`: when the agent finishes a turn, runs the Vitest suite once and fixes failures without weakening tests or changing requirements.

### Custom agents

Four custom agents in `.kiro/agents/` form the resurrection crew. Each can write only to its own paths.

- `archaeologist`: reads a dead package's published source at its exact version and writes a Reverse_Spec of its public API and quirks.
- `surgeon`: ports the package to strict TypeScript under `revived/<folder>/` with the same public API, CJS and ESM entry points and type declarations, then verifies the build.
- `exorcist`: looks up the advisories for the original version through the `death_certificate` tool, fixes the CVEs, and records every behavior change in `behavior-changes.json` and `RESURRECTION.md`.
- `witness`: writes the differential property tests and the behavior-change example tests, without touching the revived source.

### MCP server

`graveyard-mcp` (above) is part of the workflow, not only a product feature. The Exorcist agent gets advisory ids from its `death_certificate` tool, and the Dependency watchdog hook uses `scan_manifest`.

### Property-based testing

Tests run with Vitest. Property-based tests use fast-check and are named `*.prop.test.ts` or `*.prop.test.tsx`. There are 53 such files in `app/`, `components/`, `lib/`, `mcp/`, `revived/` and `scripts/`. They cover pure logic (parsers never throw on arbitrary input, scoring is monotonic in risk signals, classification is total) and the differential tests that compare each revived package with its original, installed under an npm alias such as `original-ip`.

## Run locally

```sh
npm install
```

Optional: a GitHub token raises the GitHub API rate limit. The app works without it. Copy `.env.example` to `.env.local` and set the value:

```sh
GITHUB_TOKEN=your_github_token_here
```

Then:

```sh
npm run dev     # start the app (Next.js, http://localhost:3000 by default)
npm test        # run the whole test suite once (vitest --run)
```

Other scripts: `npm run build` (builds the registry, then the app), `npm run build-registry`, and `npm run certify -- <name>` (build, test and certify a revived package).

## Security and privacy

- **Nothing is stored.** There is no database and no accounts. A scan result lives only in the browser page state. An uploaded `package.json` is parsed and not written anywhere. The server keeps only an in-memory cache of public API responses (one hour) and in-memory request counts for the rate limit.
- **Rate limit.** `/api/scan` allows 10 requests per 60 seconds for each client IP, checked before any input is processed.
- **Timeouts.** Every external call has a timeout: 5 seconds for OSV.dev, GitHub and download counts, and 30 seconds for the large npm registry document. A scan stops at 45 seconds and returns what it has, with the gaps listed. The route allows at most 60 seconds.
- **GitHub URLs only.** Repository input must match `https://github.com/<owner>/<repo>`. Other hosts, credentials in the URL and path tricks are rejected, which also prevents SSRF.
- **Upload limits.** An uploaded `package.json` is limited to 512 KiB and 300 dependencies, and every package name is checked against npm naming rules before it is used in an API call.
- **No secrets in the client.** `GITHUB_TOKEN` is read only on the server, through `lib/env.ts`. It has no `NEXT_PUBLIC_` prefix, it is never logged, and `.env*` files (except `.env.example`) are git-ignored.
- **No `eval`, no `dangerouslySetInnerHTML`.** Package data is rendered through React's escaping.

## Project structure

```
exhume/
├── app/                  # Next.js App Router: landing page and /api/scan
├── components/           # React components (graveyard, landing, scan, ui)
├── lib/                  # Scan logic, no React
│   ├── parsers/          # raw input to typed data
│   ├── validation/       # input validators
│   ├── clients/          # npm registry, OSV.dev, GitHub, cache, http
│   ├── scoring/          # signals, dead score, verdicts
│   └── revived/          # certificates, registry, install snippets
├── revived/              # revived packages (ip, querystring), each with certificate.json
├── mcp/graveyard-mcp/    # local MCP server
├── scripts/              # certify and build-registry
└── .kiro/                # agents, hooks, settings, specs, steering
```

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Romil Patel.
