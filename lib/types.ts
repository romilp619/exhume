// Shared domain types for Graveyard Scan. Pure: no imports from app/, components/, or React.

export type DependencyKind = "runtime" | "dev";
export type Verdict = "dead" | "at-risk" | "unknown" | "healthy";

/** The single verdict ordering healthy < unknown < at-risk < dead (Req 12.7, 15.5). */
export const VERDICT_RANK: Record<Verdict, number> = {
  healthy: 0,
  unknown: 1,
  "at-risk": 2,
  dead: 3,
};

/** Every verdict, in display vocabulary order. */
export const VERDICTS: readonly Verdict[] = ["dead", "at-risk", "unknown", "healthy"];

/** True when `value` is one of the four verdict strings. Never throws. */
export function isVerdict(value: unknown): value is Verdict {
  return typeof value === "string" && (VERDICTS as readonly string[]).includes(value);
}

/** Per-advisory severity. "unknown" means the advisory carried no data that
 *  maps to a known level. */
export type Severity = "critical" | "high" | "moderate" | "low" | "unknown";

/** Highest_Known_Severity across a dependency's advisories, ordered
 *  none < low < moderate < high < critical. "none" means no advisory, or no
 *  advisory with a known severity. This is distinct from a single advisory's
 *  "unknown": "unknown" advisories simply do not raise the known maximum. */
export type HighestSeverity = "none" | "low" | "moderate" | "high" | "critical";

export type SourceStatus =
  | "ok"
  | "not_found"
  | "not_applicable"
  | "rate_limited"
  | "timeout"
  | "error";

export type SourceName = "npm" | "downloads" | "osv" | "github";

/** Typed outcome of one external call. Clients never throw to the caller. */
export type Fetched<T> =
  | { status: "ok"; data: T }
  | { status: Exclude<SourceStatus, "ok"> };

export type RepoRef = { owner: string; repo: string };

export type Dependency = {
  name: string;
  /** Specifier declared for each kind the package appears under. */
  specifiers: Partial<Record<DependencyKind, string>>;
};

export type RejectedEntry = { name: string; reason: string };

export type DependencyManifest = {
  dependencies: Dependency[];
  rejected: RejectedEntry[];
};

export type VulnerabilityRecord = {
  id: string; // e.g. GHSA-... ; links to osv.dev/<id>
  severity: Severity;
  summary: string; // rendered as escaped plain text
  fixedVersion: string | null; // null => "No fixed version"
};

/** Per-version deprecation: a version document carries a non-empty
 *  `deprecated` string. Absent/empty => { deprecated: false, message: null }. */
export type VersionDeprecation = { deprecated: boolean; message: string | null };

/** Parsed npm packument data (Npm_Client output). */
export type NpmMetadata = {
  lastPublish: string | null; // most recent time across versions
  publishTimes: Record<string, string>;
  versions: string[];
  distTags: Record<string, string>; // includes `latest` when present
  latestVersion: string | null; // distTags.latest, if it names a known version
  maintainerCount: number | null;
  /** Deprecation keyed by version, read from each version document. */
  deprecationByVersion: Record<string, VersionDeprecation>;
  repoRef: RepoRef | null; // extractGithubRepo(packument.repository)
};

/** Final GitHub Repo_Lookup response (GitHub_Client output). */
export type GithubRepo = {
  archived: boolean;
  pushedAt: string; // pushed_at of the final response
  fullName: string; // full_name of the final response (canonical owner/repo)
};

/** Every signal is a known value or "unknown". "unknown" never satisfies a
 *  classification condition and contributes 0 to the Dead_Score. */
export type Known<T> = { known: true; value: T } | { known: false };

export type RiskSignals = {
  deprecated: Known<boolean>; // Package_Deprecated: latest dist-tag version is deprecated
  versionDeprecated: Known<boolean>; // Version_Deprecated: Resolved_Version is deprecated
  archived: Known<boolean>;
  vulnsNoFix: Known<number>; // count of vulns with no fixed version
  vulnsWithFix: Known<number>; // count of vulns with a fixed version
  highestSeverity: Known<HighestSeverity>;
  daysSincePublish: Known<number>; // measured from Scan_Time
  daysSincePush: Known<number>; // measured from Scan_Time
  weeklyDownloads: Known<number>;
  maintainerCount: Known<number>;
};

/** Input of `extractSignals`: the per-source results collected for one
 *  dependency. A source that was never requested or never settled before the
 *  deadline is reported as a non-ok `Fetched` status, never omitted. */
export type CollectedData = {
  /** Resolved_Version, or null when no published version matches. */
  resolvedVersion: string | null;
  npm: Fetched<NpmMetadata>;
  downloads: Fetched<number>;
  osv: Fetched<VulnerabilityRecord[]>;
  github: Fetched<GithubRepo>;
};

export type ScoreReason = string; // plain-text sentence naming one signal + value

export type DeathCertificate = {
  name: string;
  kinds: DependencyKind[];
  specifiers: Partial<Record<DependencyKind, string>>;
  resolvedVersion: string | null; // null => "No published version matches <specifier>"
  latestVersion: string | null; // from the `latest` dist-tag (Req 7.8)
  lastPublish: string | null;
  lastPushDate: string | null;
  vulnerabilities: VulnerabilityRecord[];
  packageDeprecated: boolean | null; // Package_Deprecated; null => unknown (Req 7.12)
  packageDeprecationMessage: string | null; // message of the Latest_Version (Req 7.2)
  versionDeprecated: boolean | null; // Version_Deprecated; null => unknown (Req 7.13)
  versionDeprecationMessage: string | null; // message of the Resolved_Version (Req 7.11)
  archived: boolean | null;
  weeklyDownloads: number | null;
  maintainerCount: number | null;
  deadScore: number; // 0..100
  scoreReasons: ScoreReason[];
  unknownSignals: string[]; // names listed under "Not checked"
  /** "unknown" means the npm lookup failed or found no such package, so the
   *  dependency could not be assessed. `deadScore` is then a lower bound from
   *  the known signals, not a health score. */
  verdict: Verdict;
  /** The classification condition that fired. For "unknown", the reason the
   *  npm lookup returned no data (the failure cause, or not found). */
  verdictReason: string;
  sources: Record<SourceName, SourceStatus>;
};

export type UnscannedDependency = {
  name: string;
  kinds: DependencyKind[];
  reason: string; // names the specifier type
};

export type DataGap = {
  source: SourceName;
  cause: Exclude<SourceStatus, "ok" | "not_applicable">;
  affectedCount: number;
};

export type SummaryTotals = {
  totalDependencies: number; // certificates + unscanned
  dead: number;
  atRisk: number;
  unknown: number;
  healthy: number;
  unscanned: number;
  vulnerabilityTotal: number;
  vulnerabilityTotalIsMinimum: boolean; // true if any cert has unknown vuln data
};

export type ScanResult = {
  scanTime: string; // Scan_Time as an ISO 8601 string, serialized to the client (Req 17.3)
  certificates: DeathCertificate[]; // ordered for display by sortCertificates
  unscanned: UnscannedDependency[];
  rejected: RejectedEntry[];
  summary: SummaryTotals;
  dataGaps: DataGap[];
};
