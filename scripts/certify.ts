/**
 * Certifier (Requirement 8, 23.1, 23.7–23.9): `npm run certify -- <name>`.
 *
 * Builds and tests the Revived_Package `revived/<folder>/`, then writes
 * `revived/<folder>/certificate.json` from the pure Certificate_Builder. This
 * module only sequences I/O. Every evidence field (`properties`,
 * `totalInputs`, `passed`, `failureReasons`, `crew`) is computed by
 * `buildCertificate` from the Run_Report, the Crew_Log_Check, and the
 * Resurrection_Record check (Req 8.12).
 *
 * `runCertify(deps, argv)` takes every side effect as a dependency (process
 * runner, git reader, filesystem, clock, output) so it can be driven by
 * integration tests. The entry point at the bottom wires in the real ones.
 *
 * Sequence and exits:
 *
 * 1. `<name>` is validated with the Package_Name_Validator and mapped to
 *    `revived/<folder>` (`scope__name` for `@scope/name`); the folder must be a
 *    direct child of `revived/` and exist. Otherwise: print, write nothing,
 *    exit 1 (Req 8.9, 8.11).
 * 2. git: `git rev-parse --verify HEAD` and `git status --porcelain`. If git
 *    is unavailable or there is no commit: print, write nothing, exit 1
 *    (Req 8.10).
 * 3. Metadata: `revivedVersion` from `revived/<folder>/package.json`,
 *    `originalVersion` from the installed Original_Alias
 *    `original-<folder>/package.json` (looked up in the package's
 *    `node_modules`, then the root's), whose `name` must equal `<name>`. If
 *    either is missing or malformed the package is not set up for
 *    certification: print, write nothing, exit 1. (A certificate needs both
 *    versions, and inventing them would misstate the evidence.)
 * 4. `npm run build -w revived/<folder>`, then `npm test -w revived/<folder>`,
 *    each a child process with a fixed command and argument list and no shell
 *    (Req 8.11). npm itself is started as `node <npm-cli.js>` so this works on
 *    Windows, where `npm.cmd` cannot be spawned without a shell. The test run
 *    gets RESURRECTION_RUN_REPORT pointing at a fresh, empty temp file. A
 *    failed build skips the tests and gives an incomplete Run_Report; a
 *    non-zero test exit (any failing vitest test, including the Behavior_Change
 *    example tests) also gives `completed: false` (Req 8.2, 8.8).
 * 5. `behavior-changes.json` is parsed and checked against `RESURRECTION.md`
 *    (Req 8.4, 8.5). A missing or malformed manifest, or a missing
 *    RESURRECTION.md, is not a reason to skip writing: the certificate is
 *    written with `passed` false and a `record-mismatch` Failure_Reason that
 *    names the problem, so a stale passing certificate is always superseded.
 *    A malformed manifest contributes no `cvesFixed` or `behaviorChanges`.
 * 6. `CREW-LOG.md` is parsed and checked (Req 8.13, 23.1). An unreadable log
 *    is passed as `crewLogReadable: false` with an ok `crewCheck`, so the
 *    certificate carries exactly one `crew-log-missing` reason for it and an
 *    empty `crew` (Req 23.7); a readable log contributes its problems
 *    (Req 23.8) and its `crew` field whether or not `passed` is true (Req 23.9).
 * 7. `buildCertificate` + `printCertificate`, write `certificate.json`, print
 *    every Failure_Reason and failing property name, exit 0 only when `passed`
 *    (Req 8.6, 8.7). If the builder rejects the Run_Report (a negative or
 *    non-integer run count, Req 9.5), the error is printed and the certificate
 *    is built from an empty, incomplete Run_Report instead (`run-incomplete`).
 *
 * No environment variable value is written into any file (Req 19.4): the
 * environment is only forwarded to child processes, plus the temp-file path in
 * RESURRECTION_RUN_REPORT, and `npm_execpath` is only used to locate npm.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCertificate,
  checkResurrectionRecord,
  parseBehaviorChangeManifest,
  printCertificate,
  type BehaviorChangeManifest,
  type RecordCheckFinding,
} from "@/lib/revived/certificate";
import { checkCrewLog, parseCrewLog } from "@/lib/revived/crew-log";
import { parseRunReport } from "@/lib/revived/run-report";
import type { CrewLogCheck, CrewLogEntry, EquivalenceCertificate, RunReport } from "@/lib/revived/types";
import { validatePackageName } from "@/lib/validation/package-name";

/**
 * Environment variable naming the JSONL run-report file. Must equal
 * `RUN_REPORT_ENV` in `scripts/templates/differential-report.ts`; it is
 * repeated here because that module imports vitest at load time.
 */
export const RUN_REPORT_ENV = "RESURRECTION_RUN_REPORT";

/** Upper bound for one build or test child process, so the Certifier cannot hang forever. */
export const CHILD_TIMEOUT_MS = 30 * 60 * 1000;

const GIT_COMMIT_PATTERN = /^[0-9a-f]{40}$/;

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export type Env = Readonly<Record<string, string | undefined>>;

/** Exit status of a child process (`null` when it was killed), or why it could not start. */
export type ProcessResult = { status: number | null; error: string | null };

/** Starts `command` with `args` (never through a shell) and waits for it. */
export type ProcessRunner = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Env },
) => ProcessResult;

export type GitState = { commit: string; workingTreeClean: boolean };
export type GitReadResult = { ok: true; state: GitState } | { ok: false; cause: string };

/** Reads the HEAD commit and the working-tree state of the repository. */
export type GitReader = () => GitReadResult;

export type CertifyFileSystem = {
  /** File contents, or null when the file does not exist or cannot be read. */
  readText(filePath: string): string | null;
  isDirectory(dirPath: string): boolean;
  writeText(filePath: string, text: string): void;
  /** Creates a fresh, empty file and returns its path. */
  createTempFile(): string;
  removeTempFile(filePath: string): void;
};

/** How to start npm without a shell: `command` followed by `prefixArgs`, then the npm arguments. */
export type NpmInvocation = { command: string; prefixArgs: readonly string[] };

export type CertifyDeps = {
  /** Absolute path of the repository root (the npm workspace root). */
  rootDir: string;
  npm: NpmInvocation;
  /** Environment forwarded to child processes. */
  childEnv: Env;
  run: ProcessRunner;
  git: GitReader;
  fs: CertifyFileSystem;
  now: () => Date;
  out: (line: string) => void;
  err: (line: string) => void;
};

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Folder naming rule: `@scope/name` -> `scope__name`, otherwise the name itself. */
export function folderForPackage(name: string): string {
  if (name.startsWith("@")) {
    const rest = name.slice(1);
    const slash = rest.indexOf("/");
    if (slash !== -1) return `${rest.slice(0, slash)}__${rest.slice(slash + 1)}`;
  }
  return name;
}

export type PackageTarget = { name: string; folder: string; dir: string };

/**
 * Validates the command-line arguments and resolves `revived/<folder>` under
 * `rootDir`. The resolved directory must be a direct child of `revived/`.
 * Does not touch the filesystem.
 */
export function resolveTarget(
  argv: readonly string[],
  rootDir: string,
): { ok: true; target: PackageTarget } | { ok: false; problem: string } {
  if (argv.length === 0) {
    return { ok: false, problem: "missing package name; usage: npm run certify -- <name>" };
  }
  if (argv.length > 1) {
    return { ok: false, problem: "expected exactly one package name; usage: npm run certify -- <name>" };
  }
  const name = argv[0] ?? "";
  const valid = validatePackageName(name);
  if (!valid.ok) {
    return { ok: false, problem: `${JSON.stringify(name)} is not a valid npm package name: ${valid.reason}` };
  }
  const folder = folderForPackage(name);
  const revivedRoot = path.resolve(rootDir, "revived");
  const dir = path.resolve(revivedRoot, folder);
  const relative = path.relative(revivedRoot, dir);
  if (
    relative === "" ||
    relative !== folder ||
    path.isAbsolute(relative) ||
    path.dirname(dir) !== revivedRoot
  ) {
    return { ok: false, problem: `${JSON.stringify(name)} does not resolve to a folder inside revived/` };
  }
  return { ok: true, target: { name, folder, dir } };
}

type JsonObject = Record<string, unknown>;

function parseJsonObject(text: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : null;
  } catch {
    return null;
  }
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

type Versions = { originalVersion: string; revivedVersion: string };

function readVersions(
  fs: CertifyFileSystem,
  rootDir: string,
  target: PackageTarget,
): { ok: true; versions: Versions } | { ok: false; problem: string } {
  const manifestPath = path.join(target.dir, "package.json");
  const manifestText = fs.readText(manifestPath);
  const manifest = manifestText === null ? null : parseJsonObject(manifestText);
  if (manifest === null) {
    return { ok: false, problem: `revived/${target.folder}/package.json is missing or is not a JSON object` };
  }
  const revivedVersion = nonEmptyString(manifest.version);
  if (revivedVersion === null) {
    return { ok: false, problem: `revived/${target.folder}/package.json has no "version"` };
  }

  const alias = `original-${target.folder}`;
  const candidates = [
    path.join(target.dir, "node_modules", alias, "package.json"),
    path.join(rootDir, "node_modules", alias, "package.json"),
  ];
  for (const candidate of candidates) {
    const text = fs.readText(candidate);
    if (text === null) continue;
    const installed = parseJsonObject(text);
    const installedName = installed === null ? null : nonEmptyString(installed.name);
    const originalVersion = installed === null ? null : nonEmptyString(installed.version);
    const where = path.relative(rootDir, candidate).split(path.sep).join("/");
    if (installedName !== target.name) {
      return {
        ok: false,
        problem: `${where} names ${JSON.stringify(installedName)}, not ${JSON.stringify(target.name)}; check the Original_Alias`,
      };
    }
    if (originalVersion === null) return { ok: false, problem: `${where} has no "version"` };
    return { ok: true, versions: { originalVersion, revivedVersion } };
  }
  return {
    ok: false,
    problem: `the Original_Alias ${alias} is not installed; declare it in revived/${target.folder}/package.json and run npm install`,
  };
}

type RecordCheck = { manifest: BehaviorChangeManifest; findings: RecordCheckFinding[] };

/** Reads behavior-changes.json and RESURRECTION.md and runs the Resurrection_Record check (Req 8.4, 8.5). */
function readRecordCheck(fs: CertifyFileSystem, target: PackageTarget, err: (line: string) => void): RecordCheck {
  const empty: BehaviorChangeManifest = { cvesFixed: [], behaviorChanges: [] };
  const findings: RecordCheckFinding[] = [];

  const manifestText = fs.readText(path.join(target.dir, "behavior-changes.json"));
  let manifest = empty;
  if (manifestText === null) {
    err(`revived/${target.folder}/behavior-changes.json does not exist or cannot be read`);
    findings.push({ item: "the manifest items, because behavior-changes.json does not exist or cannot be read" });
  } else {
    const parsed = parseBehaviorChangeManifest(manifestText);
    if (parsed.ok) {
      manifest = parsed.manifest;
    } else {
      const cause = `${parsed.error.field}: ${parsed.error.message}`;
      err(`revived/${target.folder}/behavior-changes.json is invalid (${cause})`);
      findings.push({ item: `the manifest items, because behavior-changes.json is invalid (${cause})` });
    }
  }

  const recordText = fs.readText(path.join(target.dir, "RESURRECTION.md"));
  if (recordText === null) {
    err(`revived/${target.folder}/RESURRECTION.md does not exist or cannot be read`);
    findings.push({ item: "anything, because RESURRECTION.md does not exist or cannot be read" });
  } else {
    findings.push(...checkResurrectionRecord(manifest, recordText));
  }
  return { manifest, findings };
}

type CrewRead = { entries: CrewLogEntry[]; check: CrewLogCheck; readable: boolean };

function readCrewLog(fs: CertifyFileSystem, target: PackageTarget): CrewRead {
  const text = fs.readText(path.join(target.dir, "CREW-LOG.md"));
  if (text === null) return { entries: [], check: { ok: true }, readable: false };
  const entries = parseCrewLog(text);
  return { entries, check: checkCrewLog(entries), readable: true };
}

const INCOMPLETE_RUN: RunReport = { properties: [], completed: false };

/** Builds the package, then runs its tests with a fresh run-report file. */
function runTests(deps: CertifyDeps, target: PackageTarget): RunReport {
  const workspace = `revived/${target.folder}`;
  const npm = (script: readonly string[], env: Env): ProcessResult =>
    deps.run(deps.npm.command, [...deps.npm.prefixArgs, ...script, "-w", workspace], {
      cwd: deps.rootDir,
      env,
    });

  deps.out(`Building ${workspace} ...`);
  const build = npm(["run", "build"], deps.childEnv);
  if (build.error !== null || build.status !== 0) {
    deps.err(`The build failed (${describeProcess(build)}); the tests were not run.`);
    return INCOMPLETE_RUN;
  }

  let reportPath: string;
  try {
    reportPath = deps.fs.createTempFile();
  } catch (error) {
    deps.err(`Could not create the run-report file: ${errorMessage(error)}`);
    return INCOMPLETE_RUN;
  }
  try {
    deps.out(`Testing ${workspace} ...`);
    const test = npm(["test"], { ...deps.childEnv, [RUN_REPORT_ENV]: reportPath });
    if (test.error !== null || test.status !== 0) {
      deps.err(`The test run did not succeed (${describeProcess(test)}).`);
    }
    const reportText = deps.fs.readText(reportPath) ?? "";
    return parseRunReport(reportText, test.error === null ? test.status : null);
  } finally {
    try {
      deps.fs.removeTempFile(reportPath);
    } catch {
      // A leftover temp file is harmless.
    }
  }
}

function describeProcess(result: ProcessResult): string {
  if (result.error !== null) return `could not start: ${result.error}`;
  return result.status === null ? "killed before it exited" : `exit status ${result.status}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------
// runCertify
// ---------------------------------------------------------------------------

/** Runs the Certifier for `argv` (the arguments after `--`). Returns the process exit code. */
export function runCertify(deps: CertifyDeps, argv: readonly string[]): number {
  const resolved = resolveTarget(argv, deps.rootDir);
  if (!resolved.ok) {
    deps.err(`Certifier: ${resolved.problem}. No file was written.`);
    return 1;
  }
  const { target } = resolved;
  if (!deps.fs.isDirectory(target.dir)) {
    deps.err(`Certifier: no folder revived/${target.folder} for ${JSON.stringify(target.name)}. No file was written.`);
    return 1;
  }

  const git = deps.git();
  if (!git.ok) {
    deps.err(`Certifier: cannot read git state: ${git.cause}. No file was written.`);
    return 1;
  }

  const versions = readVersions(deps.fs, deps.rootDir, target);
  if (!versions.ok) {
    deps.err(`Certifier: ${versions.problem}. No file was written.`);
    return 1;
  }

  const runReport = runTests(deps, target);
  const testedAt = deps.now().toISOString();
  const record = readRecordCheck(deps.fs, target, deps.err);
  const crew = readCrewLog(deps.fs, target);
  if (!crew.readable) deps.err(`revived/${target.folder}/CREW-LOG.md does not exist or cannot be read`);

  const inputs = {
    runReport,
    crewEntries: crew.entries,
    crewCheck: crew.check,
    crewLogReadable: crew.readable,
    recordFindings: record.findings,
    cvesFixed: record.manifest.cvesFixed,
    behaviorChanges: record.manifest.behaviorChanges,
    meta: {
      package: target.name,
      originalVersion: versions.versions.originalVersion,
      revivedVersion: versions.versions.revivedVersion,
      testedAt,
      gitCommit: git.state.commit,
      workingTreeClean: git.state.workingTreeClean,
    },
  };

  let built = buildCertificate(inputs);
  if (!built.ok) {
    deps.err(`The Run_Report is invalid: ${built.error.message}. Treating the run as incomplete.`);
    built = buildCertificate({ ...inputs, runReport: INCOMPLETE_RUN });
  }
  if (!built.ok) {
    deps.err(`Certifier: could not build a certificate: ${built.error.message}. No file was written.`);
    return 1;
  }
  const certificate = built.certificate;

  const certificatePath = path.join(target.dir, "certificate.json");
  try {
    deps.fs.writeText(certificatePath, printCertificate(certificate));
  } catch (error) {
    deps.err(`Certifier: could not write revived/${target.folder}/certificate.json: ${errorMessage(error)}`);
    return 1;
  }

  report(deps, target, certificate, runReport);
  return certificate.passed ? 0 : 1;
}

function report(
  deps: CertifyDeps,
  target: PackageTarget,
  certificate: EquivalenceCertificate,
  runReport: RunReport,
): void {
  const where = `revived/${target.folder}/certificate.json`;
  const summary = `${certificate.properties} properties, ${certificate.totalInputs} inputs`;
  if (certificate.passed) {
    deps.out(`PASSED: wrote ${where} (${summary}).`);
    return;
  }
  deps.err(`FAILED: wrote ${where} with passed false (${summary}).`);
  const failing = runReport.properties.filter((p) => !p.passed).map((p) => p.name);
  if (failing.length > 0) {
    deps.err("Failing properties:");
    for (const name of failing) deps.err(`  - ${name}`);
  }
  deps.err("Failure reasons:");
  for (const reason of certificate.failureReasons) deps.err(`  - ${reason.code}: ${reason.detail}`);
}

// ---------------------------------------------------------------------------
// Real dependencies
// ---------------------------------------------------------------------------

/**
 * Locates the npm CLI script so npm can be started as `node <npm-cli.js>`
 * without a shell on every platform. Prefers `npm_execpath` (set by
 * `npm run`), then the npm bundled next to the running node binary
 * (Windows and POSIX layouts), then plain `npm` (works on POSIX only).
 */
export function resolveNpm(env: Env, execPath: string, fileExists: (p: string) => boolean): NpmInvocation {
  const fromEnv = env.npm_execpath;
  if (fromEnv !== undefined && /\.(c|m)?js$/.test(fromEnv) && /npm/i.test(path.basename(fromEnv)) && fileExists(fromEnv)) {
    return { command: execPath, prefixArgs: [fromEnv] };
  }
  const nodeDir = path.dirname(execPath);
  const candidates = [
    path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const candidate of candidates) {
    if (fileExists(candidate)) return { command: execPath, prefixArgs: [candidate] };
  }
  return { command: "npm", prefixArgs: [] };
}

const spawnRunner: ProcessRunner = (command, args, options) => {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    // Next's global types make NODE_ENV a required ProcessEnv key; a forwarded
    // environment may legitimately lack it, so widen the copy explicitly.
    env: { ...options.env } as NodeJS.ProcessEnv,
    stdio: "inherit",
    shell: false,
    windowsHide: true,
    timeout: CHILD_TIMEOUT_MS,
  });
  if (result.error !== undefined) return { status: null, error: result.error.message };
  return { status: result.status, error: null };
};

function gitReader(rootDir: string): GitReader {
  const git = (args: readonly string[]) =>
    spawnSync("git", [...args], { cwd: rootDir, encoding: "utf8", shell: false, windowsHide: true, timeout: 60_000 });

  return () => {
    const head = git(["rev-parse", "--verify", "HEAD"]);
    if (head.error !== undefined) return { ok: false, cause: `git is unavailable (${head.error.message})` };
    if (head.status !== 0) return { ok: false, cause: "the repository has no commit (git rev-parse --verify HEAD failed)" };
    const commit = head.stdout.trim().toLowerCase();
    if (!GIT_COMMIT_PATTERN.test(commit)) {
      return { ok: false, cause: "HEAD is not a 40-character hexadecimal commit hash" };
    }
    const status = git(["status", "--porcelain"]);
    if (status.error !== undefined) return { ok: false, cause: `git is unavailable (${status.error.message})` };
    if (status.status !== 0) return { ok: false, cause: "git status --porcelain failed" };
    return { ok: true, state: { commit, workingTreeClean: status.stdout.trim() === "" } };
  };
}

const nodeFileSystem: CertifyFileSystem = {
  readText(filePath) {
    try {
      return readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
  },
  isDirectory(dirPath) {
    try {
      return statSync(dirPath).isDirectory();
    } catch {
      return false;
    }
  },
  writeText(filePath, text) {
    writeFileSync(filePath, text, "utf8");
  },
  createTempFile() {
    const dir = mkdtempSync(path.join(tmpdir(), "exhume-certify-"));
    const file = path.join(dir, "run-report.jsonl");
    writeFileSync(file, "", "utf8");
    return file;
  },
  removeTempFile(filePath) {
    rmSync(path.dirname(filePath), { recursive: true, force: true });
  },
};

function realDeps(): CertifyDeps {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return {
    rootDir,
    npm: resolveNpm(process.env, process.execPath, existsSync),
    childEnv: process.env,
    run: spawnRunner,
    git: gitReader(rootDir),
    fs: nodeFileSystem,
    now: () => new Date(),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
}

const isEntryPoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  try {
    process.exitCode = runCertify(realDeps(), process.argv.slice(2));
  } catch (error) {
    console.error(`Certifier failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
}
