---
inclusion: always
---

# Project Structure

This is the target layout. Create folders as features need them, and keep new code in the place described here.

```
exhume/
├── app/                              # Next.js App Router (UI + route handlers)
│   ├── layout.tsx
│   ├── page.tsx                      # Landing page and scan input
│   ├── globals.css
│   ├── scan/
│   │   └── [scanId]/
│   │       └── page.tsx              # Graveyard view of scan results
│   ├── package/
│   │   └── [name]/
│   │       └── page.tsx              # Single package detail ("autopsy")
│   └── api/
│       └── scan/
│           └── route.ts              # Validates input, calls lib/, returns results
│
├── components/                       # React components
│   ├── graveyard/                    # Themed visuals
│   │   ├── Graveyard.tsx
│   │   ├── Tombstone.tsx             # Dead
│   │   ├── CrackedGrave.tsx          # At risk
│   │   └── RevivedGrave.tsx          # Revived
│   ├── scan/
│   │   ├── RepoUrlForm.tsx
│   │   └── PackageJsonUpload.tsx
│   └── ui/                           # Generic primitives (Button, Card, ErrorState)
│
├── lib/                              # Scan logic, framework-agnostic
│   ├── parsers/                      # Pure: raw input -> typed data
│   │   ├── package-json.ts
│   │   └── repo-url.ts
│   ├── validation/                   # Pure: input validators for trust boundaries
│   │   ├── package-name.ts
│   │   └── upload.ts
│   ├── clients/                      # I/O: external APIs
│   │   ├── http.ts                   # fetch wrapper: timeout, typed errors
│   │   ├── cache.ts                  # TTL cache
│   │   ├── osv.ts
│   │   ├── npm-registry.ts
│   │   └── github.ts
│   ├── scoring/                      # Pure: signals -> score -> verdict
│   │   ├── signals.ts                # Extract signals from API data
│   │   ├── score.ts                  # Combine signals into a risk score
│   │   └── classify.ts               # dead | at-risk | healthy | revived
│   ├── scan.ts                       # Orchestrates parse -> fetch -> score
│   ├── env.ts                        # Server-only env access
│   └── types.ts                      # Shared domain types
│
├── revived/                          # Resurrected packages, one folder each
│   └── <package-name>/
│       ├── package.json              # Same name/exports as original; original as npm alias devDependency
│       ├── src/
│       ├── test/
│       │   ├── differential.prop.test.ts   # Original vs revived on fast-check inputs
│       │   └── *.test.ts
│       ├── RESURRECTION.md           # Why it died, what changed, CVEs fixed, test evidence
│       └── README.md
│
├── mcp/
│   └── graveyard-mcp/                # Custom MCP server
│       ├── package.json
│       ├── src/
│       │   ├── index.ts              # Server entry point
│       │   └── tools/                # One file per tool (e.g. scan-package, check-cves)
│       └── README.md
│
├── public/                           # Static assets (graveyard art, icons)
├── .kiro/                            # Steering, specs, hooks (committed)
├── .env.example                      # Documented env vars, no real values
├── package.json
├── tsconfig.json
├── vitest.config.ts
└── next.config.ts
```

## Boundaries

- **`app/`** handles routing, rendering, and input validation at the edge. It calls into `lib/` and contains no scoring or parsing logic.
- **`components/`** only renders the data it receives. It never fetches from external APIs.
- **`lib/`** must not import from `app/`, `components/`, or React. `parsers/`, `validation/`, and `scoring/` are pure and have no I/O. Only `clients/` and `env.ts` touch the network or environment.
- **`revived/`** packages are self-contained and publishable on their own. They don't import from `lib/` or `app/`.
- **`mcp/graveyard-mcp/`** may reuse `lib/` (parsers, clients, scoring) so the MCP tools and the web app return the same verdicts. It must not import from `app/` or `components/`.

## Workspaces

The root `package.json` uses npm workspaces for `revived/*` and `mcp/*`, so each revived package and the MCP server has its own dependencies and test run.

## Naming

- Files: `kebab-case.ts` in `lib/` and `mcp/`, `PascalCase.tsx` for React components.
- Tests sit next to the code they cover: `*.test.ts` for unit tests, `*.prop.test.ts` for property tests.
- Revived package folders use the original npm name. Scoped packages use `scope__name` (for example `@foo/bar` becomes `revived/foo__bar/`).
