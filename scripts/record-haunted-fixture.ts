/**
 * Recorder for the Haunted_Example_Fixture (Req 18.6, 18.7, 10.8).
 *
 * Run with:  npx tsx scripts/record-haunted-fixture.ts [options]
 *
 * It runs the real API clients (npm registry, npm downloads, OSV.dev, GitHub
 * REST) over `lib/haunted-example.json` through a recording transport and
 * writes `lib/__fixtures__/haunted-example/responses.json` in the format
 * documented in `lib/__fixtures__/haunted-example/transport.ts`.
 *
 * ## Safety rules
 *
 * - Only responses are stored. Request headers (including `Authorization`) are
 *   never read by the recorder, and only a short allowlist of response headers
 *   is kept. After recording, the serialized fixture is checked and the script
 *   refuses to write if it contains the token value or an `authorization`
 *   header.
 * - `GITHUB_TOKEN` is read through `lib/env.ts` (after loading `.env` when one
 *   exists). Without a token the recording still works, at GitHub's lower rate
 *   limit.
 * - The recording is only written to the default fixture path when
 *     1. today's date (UTC) is the capture date, 2026-12-01, and
 *     2. every request succeeded, and
 *     3. the recorded data agrees with the facts in design.md / Req 18
 *        (verdicts, the left-pad redirect, pinned react and zod versions).
 *   Otherwise the script prints what is wrong and exits with code 1. Use
 *   `--allow-date-mismatch` only after the user has agreed to a different
 *   capture date. `--out <file>` writes elsewhere (for inspection) and skips
 *   the date rule, but the other checks are still reported.
 *
 * ## Options
 *
 *   --out <file>             Write to <file> instead of the default fixture path.
 *   --allow-date-mismatch    Write to the default path on a date other than 2026-12-01.
 *   --full-packuments        Keep complete npm packuments. By default each packument
 *                            is reduced to the fields the Npm_Client reads
 *                            (`dist-tags`, `time`, `maintainers`, `repository`, and
 *                            per version only `version` and `deprecated`).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  HAUNTED_FIXTURE_PATH,
  parseHauntedFixture,
  requestKey,
  type FixtureResponse,
  type HauntedFixture,
} from "@/lib/__fixtures__/haunted-example/transport";
import { createClientBundle } from "@/lib/clients/bundle";
import type { Transport } from "@/lib/clients/http";
import { getGithubToken } from "@/lib/env";
import { parseManifest } from "@/lib/parsers/package-json";
import { runScan } from "@/lib/scan";
import type { DeathCertificate, ScanResult, Verdict } from "@/lib/types";

/** The day the Haunted_Example_Fixture must be captured on (Req 18.6). */
export const CAPTURE_DATE = "2026-12-01";

const DEADLINE_MS = 120_000;

const MANIFEST_PATH = fileURLToPath(new URL("../lib/haunted-example.json", import.meta.url));
const ENV_PATH = fileURLToPath(new URL("../.env", import.meta.url));

/** Response headers worth keeping. Everything else (cookies, ids, ...) is dropped. */
const KEPT_RESPONSE_HEADERS: readonly string[] = [
  "content-type",
  "location",
  "x-ratelimit-remaining",
];

const EXPECTED_VERDICTS: Readonly<Record<string, Verdict>> = {
  request: "dead",
  "left-pad": "dead",
  "node-uuid": "dead",
  querystring: "dead",
  "har-validator": "dead",
  tslint: "dead",
  "node-sass": "dead",
  lodash: "at-risk",
  minimist: "at-risk",
  express: "at-risk",
  moment: "at-risk",
  axios: "at-risk",
  react: "healthy",
  zod: "healthy",
};

const FIXED_ADVISORY_PACKAGES: readonly string[] = [
  "lodash",
  "minimist",
  "moment",
  "express",
  "axios",
];

const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Pure helpers

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Keeps only the allowlisted response headers, lower-cased. */
function pickHeaders(headers: Headers): Record<string, string> | undefined {
  const kept: Record<string, string> = {};
  for (const name of KEPT_RESPONSE_HEADERS) {
    const value = headers.get(name);
    if (value !== null) kept[name] = value;
  }
  return Object.keys(kept).length === 0 ? undefined : kept;
}

/** True for `https://registry.npmjs.org/<name>`, the packument endpoint. */
function isPackumentUrl(url: string): boolean {
  return url.startsWith("https://registry.npmjs.org/");
}

/**
 * Reduces a packument to the fields the Npm_Client reads. `parsePackument`
 * returns the same `NpmMetadata` for the slim and the full document.
 */
export function slimPackument(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const slim: Record<string, unknown> = {};
  for (const key of ["name", "dist-tags", "time", "maintainers", "repository"]) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) slim[key] = raw[key];
  }
  const versions = raw["versions"];
  if (isRecord(versions)) {
    const slimVersions: Record<string, unknown> = {};
    for (const [version, document] of Object.entries(versions)) {
      const entry: Record<string, unknown> = { version };
      if (isRecord(document) && typeof document["deprecated"] === "string") {
        entry["deprecated"] = document["deprecated"];
      }
      slimVersions[version] = entry;
    }
    slim["versions"] = slimVersions;
  }
  return slim;
}

function toFixtureResponse(
  url: string,
  response: Response,
  text: string,
  slim: boolean,
): FixtureResponse {
  const recorded: FixtureResponse = { status: response.status };
  const headers = pickHeaders(response.headers);
  if (headers !== undefined) recorded.headers = headers;
  if (text === "") return recorded;

  try {
    const parsed: unknown = JSON.parse(text);
    recorded.body = slim && response.ok && isPackumentUrl(url) ? slimPackument(parsed) : parsed;
  } catch {
    recorded.bodyText = text;
  }
  return recorded;
}

function sortedResponses(
  responses: Readonly<Record<string, FixtureResponse>>,
): Record<string, FixtureResponse> {
  const sorted: Record<string, FixtureResponse> = {};
  for (const key of Object.keys(responses).sort()) {
    const value = responses[key];
    if (value !== undefined) sorted[key] = value;
  }
  return sorted;
}

// ---------------------------------------------------------------------------
// Recording transport

type RecordingTransport = {
  transport: Transport;
  readonly responses: Record<string, FixtureResponse>;
  /** Requests that never produced a response (network error, timeout). */
  readonly failures: string[];
  /** Responses with a status that is neither 2xx nor a redirect. */
  readonly anomalies: string[];
};

function createRecordingTransport(real: Transport, slim: boolean): RecordingTransport {
  const responses: Record<string, FixtureResponse> = {};
  const failures: string[] = [];
  const anomalies: string[] = [];

  const transport: Transport = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : undefined;
    const key = requestKey(method, url, body);

    let response: Response;
    try {
      response = await real(input, init);
    } catch (err) {
      failures.push(`${key}: ${err instanceof Error ? err.name : "error"}`);
      throw err;
    }

    // Read a copy, so the client still receives an unread body.
    const text = await response.clone().text();
    responses[key] = toFixtureResponse(url, response, text, slim);

    const isRedirect = [301, 302, 307].includes(response.status);
    if (!response.ok && !isRedirect) anomalies.push(`${key}: HTTP ${response.status}`);
    return response;
  };

  return { transport, responses, failures, anomalies };
}

// ---------------------------------------------------------------------------
// Fact checks (pure)

function certificateOf(result: ScanResult, name: string): DeathCertificate | undefined {
  return result.certificates.find((c) => c.name === name);
}

function daysBetween(earlier: string, later: Date): number {
  return Math.floor((later.getTime() - new Date(earlier).getTime()) / MS_PER_DAY);
}

/**
 * Compares the scan of the fresh recording against the facts in design.md and
 * Req 18. Returns one message per discrepancy; an empty list means they agree.
 * It also returns informational lines describing what was recorded.
 */
export function checkFacts(
  result: ScanResult,
  responses: Readonly<Record<string, FixtureResponse>>,
  scanTime: Date,
): { discrepancies: string[]; info: string[] } {
  const discrepancies: string[] = [];
  const info: string[] = [];

  for (const [name, expected] of Object.entries(EXPECTED_VERDICTS)) {
    const certificate = certificateOf(result, name);
    if (certificate === undefined) {
      discrepancies.push(`${name}: no Death_Certificate in the scan result`);
      continue;
    }
    const sources = Object.entries(certificate.sources)
      .map(([source, status]) => `${source}=${status}`)
      .join(" ");
    info.push(
      `${name}@${certificate.resolvedVersion ?? "?"}: ${certificate.verdict} (score ${certificate.deadScore}) [${sources}]`,
    );
    if (certificate.verdict !== expected) {
      discrepancies.push(
        `${name}: expected ${expected}, recorded data gives ${certificate.verdict} (${certificate.verdictReason})`,
      );
    }
    for (const [source, status] of Object.entries(certificate.sources)) {
      if (status !== "ok") discrepancies.push(`${name}: source ${source} is ${status}, not ok`);
    }
  }

  // Req 18.7: caret ranges resolve to concrete versions through recorded metadata.
  for (const name of ["react", "zod"]) {
    const certificate = certificateOf(result, name);
    if (certificate === undefined || certificate.resolvedVersion === null) {
      discrepancies.push(`${name}: the caret range did not resolve to a version`);
    } else {
      info.push(`${name}: ${certificate.specifiers.runtime ?? "?"} resolved to ${certificate.resolvedVersion}`);
      if (certificate.vulnerabilities.length > 0) {
        discrepancies.push(`${name}: expected no advisories, found ${certificate.vulnerabilities.length}`);
      }
    }
  }

  // Req 18.14: every advisory of the five at-risk packages has a fixed version.
  for (const name of FIXED_ADVISORY_PACKAGES) {
    const certificate = certificateOf(result, name);
    if (certificate === undefined) continue;
    if (certificate.vulnerabilities.length === 0) {
      discrepancies.push(`${name}: expected at least one advisory, found none`);
    }
    for (const vulnerability of certificate.vulnerabilities) {
      if (vulnerability.fixedVersion === null) {
        discrepancies.push(`${name}: advisory ${vulnerability.id} has no fixed version`);
      }
    }
  }

  // Design facts about publish age (informative numbers, checked against the thresholds).
  const lodash = certificateOf(result, "lodash");
  const moment = certificateOf(result, "moment");
  const minimist = certificateOf(result, "minimist");
  if (lodash?.lastPublish) info.push(`lodash last published ${daysBetween(lodash.lastPublish, scanTime)} days before capture (design: 243)`);
  if (moment?.lastPublish) info.push(`moment last published ${daysBetween(moment.lastPublish, scanTime)} days before capture (design: 77)`);
  if (minimist?.lastPublish) info.push(`minimist last published ${daysBetween(minimist.lastPublish, scanTime)} days before capture (design: about 1375)`);
  if (lodash?.lastPublish && daysBetween(lodash.lastPublish, scanTime) >= 730) {
    discrepancies.push("lodash: last publish is past the 730-day Stale_Publish_Threshold");
  }
  if (moment?.lastPublish && daysBetween(moment.lastPublish, scanTime) >= 730) {
    discrepancies.push("moment: last publish is past the 730-day Stale_Publish_Threshold");
  }
  if (minimist?.lastPublish && daysBetween(minimist.lastPublish, scanTime) < 730) {
    discrepancies.push("minimist: last publish is not past the 730-day Stale_Publish_Threshold");
  }

  // Deprecated packages named in design.md.
  for (const name of ["request", "node-uuid", "querystring", "tslint", "node-sass"]) {
    const certificate = certificateOf(result, name);
    if (certificate !== undefined && certificate.packageDeprecated !== true) {
      discrepancies.push(`${name}: expected deprecated on npm, recorded as ${String(certificate.packageDeprecated)}`);
    }
  }

  // Req 18.6: the left-pad redirect must be present, and followed to the final repository.
  const redirectKey = requestKey("GET", "https://api.github.com/repos/stevemao/left-pad");
  const redirect = responses[redirectKey];
  if (redirect === undefined) {
    discrepancies.push(`${redirectKey}: not recorded (left-pad's repository is not stevemao/left-pad)`);
  } else {
    const location = redirect.headers?.["location"];
    info.push(`stevemao/left-pad: HTTP ${redirect.status} -> ${location ?? "(no Location)"}`);
    if (![301, 302, 307].includes(redirect.status) || location === undefined) {
      discrepancies.push(`${redirectKey}: expected a redirect with a Location, got HTTP ${redirect.status}`);
    } else {
      // GitHub redirects a renamed repository to /repositories/<id>; the final
      // response names the current repository in `full_name`.
      const target = responses[requestKey("GET", location)];
      const body = target?.body;
      const fullName = isRecord(body) ? body["full_name"] : undefined;
      info.push(`  redirect target ${location}: full_name ${String(fullName)}`);
      if (typeof fullName !== "string" || fullName.toLowerCase() !== "left-pad/left-pad") {
        discrepancies.push(
          `${redirectKey}: redirect target ${location} has full_name ${String(fullName)}, expected left-pad/left-pad`,
        );
      }
    }
  }

  return { discrepancies, info };
}

/** Pure: a message for each way the serialized fixture leaks credentials. */
export function findSecretLeaks(serialized: string, token: string | undefined): string[] {
  const leaks: string[] = [];
  if (token !== undefined && token !== "" && serialized.includes(token)) {
    leaks.push("the GITHUB_TOKEN value appears in the fixture");
  }
  if (/"authorization"\s*:/i.test(serialized)) {
    leaks.push('an "authorization" header appears in the fixture');
  }
  return leaks;
}

// ---------------------------------------------------------------------------
// Main

type CliOptions = { out: string | undefined; allowDateMismatch: boolean; slim: boolean };

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { out: undefined, allowDateMismatch: false, slim: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out") {
      const value = argv[++i];
      if (value === undefined) throw new Error("--out needs a file path");
      options.out = resolve(value);
    } else if (arg === "--allow-date-mismatch") {
      options.allowDateMismatch = true;
    } else if (arg === "--full-packuments") {
      options.slim = false;
    } else {
      throw new Error(`Unknown option: ${String(arg)}`);
    }
  }
  return options;
}

function loadDotEnv(): void {
  if (!existsSync(ENV_PATH)) return;
  try {
    process.loadEnvFile(ENV_PATH);
  } catch {
    // An unreadable .env is the same as no token.
  }
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2));
  loadDotEnv();

  const captured = new Date();
  const today = captured.toISOString().slice(0, 10);
  const writingToDefault = options.out === undefined;
  const target = options.out ?? HAUNTED_FIXTURE_PATH;
  const problems: string[] = [];

  console.log(`Recording at ${captured.toISOString()} (UTC date ${today}).`);
  if (writingToDefault && today !== CAPTURE_DATE && !options.allowDateMismatch) {
    problems.push(
      `today is ${today}, not the capture date ${CAPTURE_DATE}; the fixture must be recorded on ${CAPTURE_DATE} (Req 18.6)`,
    );
  }

  const parsed = parseManifest(readFileSync(MANIFEST_PATH, "utf8"));
  if (!parsed.ok) throw new Error(`lib/haunted-example.json is not a valid manifest: ${parsed.reason}`);

  const token = getGithubToken();
  console.log(token === undefined ? "No GITHUB_TOKEN: using unauthenticated GitHub limits." : "GITHUB_TOKEN found: it is sent to GitHub only and never stored.");

  const recording = createRecordingTransport((input, init) => fetch(input, init), options.slim);
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  const clients = createClientBundle({
    transport: recording.transport,
    token,
    signal: deadline,
  });

  const result = await runScan(parsed.manifest, {
    deadlineMs: DEADLINE_MS,
    scanTime: captured,
    clients,
  });

  const { discrepancies, info } = checkFacts(result, recording.responses, captured);
  for (const line of info) console.log(`  ${line}`);
  for (const failure of recording.failures) problems.push(`request failed: ${failure}`);
  for (const anomaly of recording.anomalies) {
    console.log(`  note: ${anomaly}`);
  }
  problems.push(...discrepancies);

  const fixture: HauntedFixture = {
    captureTime: captured.toISOString(),
    responses: sortedResponses(recording.responses),
  };
  const serialized = `${JSON.stringify(fixture, null, 2)}\n`;
  parseHauntedFixture(JSON.parse(serialized) as unknown);
  const leaks = findSecretLeaks(serialized, token);
  if (leaks.length > 0) {
    console.error("Refusing to write any file:");
    for (const leak of leaks) console.error(`  - ${leak}`);
    return 1;
  }

  if (problems.length > 0) {
    console.error("\nNot writing the fixture to the default path. Problems:");
    for (const problem of problems) console.error(`  - ${problem}`);
    if (writingToDefault) return 1;
    console.error("(Writing to --out for inspection only.)");
  }

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, serialized, "utf8");
  console.log(
    `\nWrote ${Object.keys(fixture.responses).length} responses (${(serialized.length / 1024).toFixed(0)} KiB) to ${target}`,
  );
  return problems.length > 0 ? 1 : 0;
}

const isEntryPoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : "Recording failed");
      process.exitCode = 1;
    },
  );
}
