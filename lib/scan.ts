/**
 * Scan_Orchestrator: parse result -> fetch -> signals -> score -> classify -> ScanResult.
 *
 * - Each Dependency becomes exactly one Death_Certificate or one
 *   Unscanned_Dependency (Req 13.4).
 * - Requests go through bounded pools (a shared pool, plus a separate one for
 *   npm packuments) and an in-flight promise map, so each
 *   source is requested at most once per package name and version per scan
 *   (Req 10.5). Both live inside one `runScan` call; nothing is kept at module
 *   level, and no copy of a result is retained (Req 13.6).
 * - One deadline signal covers the whole scan. When it fires, every source that
 *   has not settled is recorded as `timeout` and the result is assembled from
 *   what has settled (Req 13.3).
 * - `scanTime` is injected; this module never reads the clock.
 */

import * as semver from "semver";

import { createClientBundle, type ClientBundle } from "@/lib/clients/bundle";
import type { Transport } from "@/lib/clients/http";
import { canonicalRepoUrl, validateRepoUrl } from "@/lib/parsers/repo-url";
import { selectSpecifier, resolveVersion, specifierTypeLabel } from "@/lib/parsers/specifier";
import { computeDeadScore, listUnknownSignals } from "@/lib/scoring/score";
import { classify, metadataGapOf } from "@/lib/scoring/classify";
import { deriveDeprecation, extractSignals } from "@/lib/scoring/signals";
import { buildSummary, collectDataGaps, sortCertificates } from "@/lib/summary";
import type {
  CollectedData,
  DeathCertificate,
  Dependency,
  DependencyKind,
  DependencyManifest,
  Fetched,
  GithubRepo,
  NpmMetadata,
  ScanResult,
  SourceName,
  SourceStatus,
  UnscannedDependency,
  VulnerabilityRecord,
} from "@/lib/types";
import { validatePackageName } from "@/lib/validation/package-name";

/** Default size of the shared request pool (OSV, GitHub, downloads). */
export const DEFAULT_CONCURRENCY = 10;

/**
 * Maximum npm packument requests in flight at once. Packuments can reach about
 * 31 MB, so they get their own lane: they bound peak memory and parse work, and
 * they never hold a slot of the shared pool that small requests need.
 */
export const PACKUMENT_CONCURRENCY = 4;

const KIND_ORDER: readonly DependencyKind[] = ["runtime", "dev"];

export type ScanOptions = {
  /** Scan_Deadline in milliseconds (`SCAN_DEADLINE_MS`, 45_000 in production). */
  deadlineMs: number;
  /** Scan_Time: the injected clock origin for every day count. */
  scanTime: Date;
  /**
   * Prebuilt clients, for tests that need full control. The caller owns their
   * deadline signal; the orchestrator still enforces the deadline by racing
   * every request against it. Takes precedence over `transport` and `token`.
   */
  clients?: ClientBundle;
  /** Replaces the network when `clients` is not given. */
  transport?: Transport;
  /** `GITHUB_TOKEN` (from `getGithubToken()` in the caller) when `clients` is not given. */
  token?: string | undefined;
  /** Maximum shared-pool requests in flight at once. Defaults to {@link DEFAULT_CONCURRENCY}. */
  concurrency?: number;
  /** Maximum packument requests in flight at once. Defaults to {@link PACKUMENT_CONCURRENCY}. */
  packumentConcurrency?: number;
};

// ---------------------------------------------------------------------------
// Bounded pool

type Limiter = <T>(task: () => Promise<T>) => Promise<T>;

/**
 * FIFO semaphore. A released slot is handed straight to the next waiter, so the limit is never exceeded.
 * `max` is floored and clamped to at least 1; a non-finite value becomes `fallback`.
 */
function createLimiter(max: number, fallback: number): Limiter {
  const limit = Math.max(1, Math.floor(Number.isFinite(max) ? max : fallback));
  let active = 0;
  const waiting: Array<() => void> = [];

  const acquire = (): Promise<void> => {
    if (active < limit) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => waiting.push(resolve));
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next !== undefined) next();
    else active -= 1;
  };

  return async (task) => {
    await acquire();
    try {
      return await task();
    } finally {
      release();
    }
  };
}

// ---------------------------------------------------------------------------
// Per-dependency collection state

type DependencyState = {
  resolvedVersion: string | null;
  npm?: Fetched<NpmMetadata>;
  downloads?: Fetched<number>;
  osv?: Fetched<VulnerabilityRecord[]>;
  github?: Fetched<GithubRepo>;
};

const NOT_APPLICABLE = { status: "not_applicable" } as const;
const TIMED_OUT = { status: "timeout" } as const;

type ScanContext = {
  clients: ClientBundle;
  signal: AbortSignal;
  /**
   * Runs one deduplicated request on the given lane (default `"shared"`).
   * Never rejects.
   */
  request: <T>(
    key: string,
    task: () => Promise<Fetched<T>>,
    lane?: RequestLane,
  ) => Promise<Fetched<T>>;
};

/** `packument` is the npm packument pool; `shared` serves every other source. */
type RequestLane = "packument" | "shared";

function createContext(
  clients: ClientBundle,
  signal: AbortSignal,
  concurrency: number,
  packumentConcurrency: number,
): ScanContext {
  const limiters: Record<RequestLane, Limiter> = {
    shared: createLimiter(concurrency, DEFAULT_CONCURRENCY),
    packument: createLimiter(packumentConcurrency, PACKUMENT_CONCURRENCY),
  };
  const inFlight = new Map<string, Promise<Fetched<unknown>>>();

  function request<T>(
    key: string,
    task: () => Promise<Fetched<T>>,
    lane: RequestLane = "shared",
  ): Promise<Fetched<T>> {
    const existing = inFlight.get(key);
    if (existing !== undefined) return existing as Promise<Fetched<T>>;

    const pending: Promise<Fetched<T>> = limiters[lane](async (): Promise<Fetched<T>> => {
      // A request still queued when the deadline fires is never sent.
      if (signal.aborted) return TIMED_OUT;
      return task();
    }).catch((): Fetched<T> => ({ status: "error" }));

    inFlight.set(key, pending);
    return pending;
  }

  return { clients, signal, request };
}

// ---------------------------------------------------------------------------
// Pure helpers

/** Latest published version used for OSV when nothing matches the specifier (Req 6.3). */
function latestPublishedVersion(metadata: NpmMetadata): string | null {
  if (metadata.latestVersion !== null) return metadata.latestVersion;
  const valid = metadata.versions.filter((v) => semver.valid(v) !== null);
  // Prefer the highest stable release; fall back to the highest prerelease.
  return semver.maxSatisfying(valid, "*") ?? semver.rsort([...valid])[0] ?? null;
}

/** Status recorded for a source that could not run because the npm lookup failed. */
function statusAfterNpmFailure(npm: SourceStatus): "timeout" | "error" {
  return npm === "timeout" ? "timeout" : "error";
}

function kindsOf(dependency: Dependency): DependencyKind[] {
  return KIND_ORDER.filter((kind) => dependency.specifiers[kind] !== undefined);
}

function unscannedReason(dependency: Dependency): string {
  const labels: string[] = [];
  for (const kind of KIND_ORDER) {
    const specifier = dependency.specifiers[kind];
    if (specifier === undefined) continue;
    const label = specifierTypeLabel(specifier);
    if (!labels.includes(label)) labels.push(label);
  }
  if (labels.length === 0) return "No version specifier declared";
  return `Declared as a ${labels.join(" and a ")}, which is not resolved against the npm registry`;
}

/** The message of one version document, or null when it is absent or not deprecated. */
function deprecationMessage(metadata: NpmMetadata, version: string | null): string | null {
  if (version === null || !Object.hasOwn(metadata.deprecationByVersion, version)) return null;
  const entry = metadata.deprecationByVersion[version];
  return entry !== undefined && entry.deprecated ? entry.message : null;
}

function buildCertificate(
  dependency: Dependency,
  state: DependencyState,
  scanTime: Date,
): DeathCertificate {
  const npm = state.npm ?? TIMED_OUT;
  const downloads = state.downloads ?? TIMED_OUT;
  const osv = state.osv ?? TIMED_OUT;
  const github = state.github ?? TIMED_OUT;

  const data: CollectedData = {
    resolvedVersion: state.resolvedVersion,
    npm,
    downloads,
    osv,
    github,
  };

  const signals = extractSignals(data, scanTime);
  const { score, reasons } = computeDeadScore(signals);
  const unknownSignals = listUnknownSignals(signals);

  const metadata = npm.status === "ok" ? npm.data : null;
  const latestVersion = metadata === null ? null : metadata.latestVersion;
  const gap = metadataGapOf(npm.status, state.resolvedVersion);
  const verdict = classify(signals, score, latestVersion, gap);

  const deprecation =
    metadata === null ? null : deriveDeprecation(metadata, state.resolvedVersion);
  const packageDeprecated =
    deprecation !== null && deprecation.deprecated.known ? deprecation.deprecated.value : null;
  const versionDeprecated =
    deprecation !== null && deprecation.versionDeprecated.known
      ? deprecation.versionDeprecated.value
      : null;

  return {
    name: dependency.name,
    kinds: kindsOf(dependency),
    specifiers: { ...dependency.specifiers },
    resolvedVersion: state.resolvedVersion,
    latestVersion,
    lastPublish: metadata === null ? null : metadata.lastPublish,
    lastPushDate: github.status === "ok" ? github.data.pushedAt : null,
    vulnerabilities: osv.status === "ok" ? osv.data : [],
    packageDeprecated,
    packageDeprecationMessage:
      metadata !== null && packageDeprecated === true
        ? deprecationMessage(metadata, latestVersion)
        : null,
    versionDeprecated,
    versionDeprecationMessage:
      metadata !== null && versionDeprecated === true
        ? deprecationMessage(metadata, state.resolvedVersion)
        : null,
    archived: github.status === "ok" ? github.data.archived : null,
    weeklyDownloads: downloads.status === "ok" ? downloads.data : null,
    maintainerCount: signals.maintainerCount.known ? signals.maintainerCount.value : null,
    deadScore: score,
    scoreReasons: reasons,
    unknownSignals,
    verdict: verdict.verdict,
    verdictReason: verdict.reason,
    sources: {
      npm: npm.status,
      downloads: downloads.status,
      osv: osv.status,
      github: github.status,
    } satisfies Record<SourceName, SourceStatus>,
  };
}

// ---------------------------------------------------------------------------
// Fetching

/**
 * Collects every source for one registry dependency into `state`. A result is
 * written the moment it settles, so a deadline mid-way still sees partial data.
 * Never rejects.
 */
async function collectDependency(
  context: ScanContext,
  dependency: Dependency,
  specifier: string,
  state: DependencyState,
): Promise<void> {
  const { clients, request } = context;
  const { name } = dependency;

  try {
    const npm = await request(
      `npm:${name}`,
      () => clients.npm.fetchNpmMetadata(name),
      "packument",
    );
    state.npm = npm;

    if (npm.status === "not_found") {
      // Nothing is published under this name, so the other sources have nothing to check.
      state.downloads = NOT_APPLICABLE;
      state.osv = NOT_APPLICABLE;
      state.github = NOT_APPLICABLE;
      return;
    }

    const pending: Array<Promise<void>> = [];
    pending.push(
      request(`downloads:${name}`, () => clients.npm.fetchWeeklyDownloads(name)).then((result) => {
        state.downloads = result;
      }),
    );

    if (npm.status !== "ok") {
      // Versions and the repository come from npm, so OSV and GitHub could not run.
      const failure = { status: statusAfterNpmFailure(npm.status) } as const;
      state.osv = failure;
      state.github = failure;
      await Promise.all(pending);
      return;
    }

    const metadata = npm.data;
    const resolved = resolveVersion(specifier, metadata.versions, metadata.distTags);
    state.resolvedVersion = resolved;

    const osvVersion = resolved ?? latestPublishedVersion(metadata);
    if (osvVersion === null) {
      state.osv = NOT_APPLICABLE;
    } else {
      pending.push(
        request(`osv:${name}@${osvVersion}`, () =>
          clients.osv.fetchVulnerabilities(name, osvVersion),
        ).then((result) => {
          state.osv = result;
        }),
      );
    }

    // Revalidate the extracted repository before it reaches the GitHub client (Req 7.5).
    const repo = metadata.repoRef === null ? null : validateRepoUrl(canonicalRepoUrl(metadata.repoRef));
    if (repo === null || !repo.ok) {
      state.github = NOT_APPLICABLE;
    } else {
      const ref = repo.ref;
      pending.push(
        request(`github:${ref.owner}/${ref.repo}`.toLowerCase(), () =>
          clients.github.lookupRepo(ref),
        ).then((result) => {
          state.github = result;
        }),
      );
    }

    await Promise.all(pending);
  } catch {
    // `request` never rejects; this guards against a bug in the steps above.
    state.npm ??= { status: "error" };
    state.downloads ??= { status: "error" };
    state.osv ??= { status: "error" };
    state.github ??= { status: "error" };
  }
}

// ---------------------------------------------------------------------------
// Deadline

type Deadline = {
  signal: AbortSignal;
  /** Resolves when the deadline fires. */
  reached: Promise<void>;
  /** Clears the timer and aborts the signal so nothing outlives the scan. */
  dispose: () => void;
};

const MAX_TIMER_MS = 2_147_483_647;

function createDeadline(deadlineMs: number): Deadline {
  const controller = new AbortController();
  const reached = new Promise<void>((resolve) => {
    controller.signal.addEventListener("abort", () => resolve(), { once: true });
  });

  const ms = Number.isNaN(deadlineMs) ? 0 : Math.min(Math.max(0, deadlineMs), MAX_TIMER_MS);
  const timer = setTimeout(() => controller.abort(), ms);

  return {
    signal: controller.signal,
    reached,
    dispose: () => {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

// ---------------------------------------------------------------------------
// Entry point

/**
 * Runs one scan. Never rejects for upstream failures: they become source
 * statuses on the certificates. Returns within about `options.deadlineMs`
 * regardless of upstream latency (Req 13.1, 13.3).
 */
export async function runScan(
  manifest: DependencyManifest,
  options: ScanOptions,
): Promise<ScanResult> {
  const deadline = createDeadline(options.deadlineMs);

  try {
    const clients =
      options.clients ??
      createClientBundle({
        ...(options.transport !== undefined ? { transport: options.transport } : {}),
        ...(options.token !== undefined ? { token: options.token } : {}),
        signal: deadline.signal,
      });
    const context = createContext(
      clients,
      deadline.signal,
      options.concurrency ?? DEFAULT_CONCURRENCY,
      options.packumentConcurrency ?? PACKUMENT_CONCURRENCY,
    );

    const unscanned: UnscannedDependency[] = [];
    const scanned: Array<{ dependency: Dependency; state: DependencyState }> = [];
    const pipelines: Array<Promise<void>> = [];

    for (const dependency of manifest.dependencies) {
      const nameCheck = validatePackageName(dependency.name);
      if (!nameCheck.ok) {
        // Only validated names reach the clients (Req 5.6).
        unscanned.push({
          name: dependency.name,
          kinds: kindsOf(dependency),
          reason: `Invalid package name: ${nameCheck.reason}`,
        });
        continue;
      }

      const specifier = selectSpecifier(dependency);
      if (specifier === null) {
        unscanned.push({
          name: dependency.name,
          kinds: kindsOf(dependency),
          reason: unscannedReason(dependency),
        });
        continue;
      }

      const state: DependencyState = { resolvedVersion: null };
      scanned.push({ dependency, state });
      pipelines.push(collectDependency(context, dependency, specifier, state));
    }

    await Promise.race([Promise.all(pipelines), deadline.reached]);

    // Assemble synchronously from what has settled. Anything still pending is `timeout`.
    const certificates = scanned.map(({ dependency, state }) =>
      buildCertificate(dependency, state, options.scanTime),
    );

    return {
      scanTime: options.scanTime.toISOString(),
      certificates: sortCertificates(certificates),
      unscanned,
      rejected: [...manifest.rejected],
      summary: buildSummary(certificates, unscanned),
      dataGaps: collectDataGaps(certificates),
    };
  } finally {
    deadline.dispose();
  }
}
