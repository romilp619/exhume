/**
 * Fixture_Merge_Check (Req 20.20, 20.21, 20.22).
 *
 * The committed `responses.json` must still contain every pre-merge entry
 * byte-for-byte (as hashed in `pre-merge-baseline.json`), keep the original
 * capture time, and add only requests for `ip` or `indutny/node-ip`.
 * A failure lists every finding; each message names the request key or the
 * capture time.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  checkFixtureMerge,
  type MergeFinding,
  type PreMergeBaseline,
} from "./__fixtures__/haunted-example/merge-baseline";
import {
  loadHauntedFixture,
  requestKey,
  type HauntedFixture,
} from "./__fixtures__/haunted-example/transport";

const BASELINE_PATH = fileURLToPath(
  new URL("./__fixtures__/haunted-example/pre-merge-baseline.json", import.meta.url),
);

const IP_PACKUMENT_KEY = requestKey("GET", "https://registry.npmjs.org/ip");
const IP_DOWNLOADS_KEY = requestKey("GET", "https://api.npmjs.org/downloads/point/last-week/ip");
const IP_GITHUB_KEY = requestKey("GET", "https://api.github.com/repos/indutny/node-ip");
const OSV_PREFIX = "POST https://api.osv.dev/v1/query ";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True for exactly the requests the scan makes for the `ip` package: its npm
 * packument, its weekly downloads, an OSV query whose body names the npm
 * package `ip`, and the GitHub repository `indutny/node-ip`. Every other key,
 * including look-alikes such as `ip-regex` or `indutny/node-ip-extra`, is false.
 */
function isIpRequest(key: string): boolean {
  if (key === IP_PACKUMENT_KEY || key === IP_DOWNLOADS_KEY || key === IP_GITHUB_KEY) return true;
  if (!key.startsWith(OSV_PREFIX)) return false;
  let body: unknown;
  try {
    body = JSON.parse(key.slice(OSV_PREFIX.length));
  } catch {
    return false;
  }
  if (!isRecord(body) || !isRecord(body["package"])) return false;
  return body["package"]["name"] === "ip" && body["package"]["ecosystem"] === "npm";
}

function loadBaseline(): PreMergeBaseline {
  const raw: unknown = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  if (
    !isRecord(raw) ||
    typeof raw["captureTime"] !== "string" ||
    !isRecord(raw["hashes"]) ||
    !Object.values(raw["hashes"]).every((hash) => typeof hash === "string")
  ) {
    throw new Error("pre-merge-baseline.json is not a valid Pre_Merge_Baseline");
  }
  return { captureTime: raw["captureTime"], hashes: raw["hashes"] as Record<string, string> };
}

function describeFindings(findings: readonly MergeFinding[]): string {
  return [
    `Fixture_Merge_Check found ${findings.length} deviation(s) from pre-merge-baseline.json:`,
    ...findings.map((finding) => `  - ${finding.message}`),
  ].join("\n");
}

describe("Fixture_Merge_Check (Req 20.20 to 20.22)", () => {
  const fixture = loadHauntedFixture();
  const baseline = loadBaseline();

  it("keeps every pre-merge entry and capture time, and adds only ip requests", () => {
    const findings = checkFixtureMerge(fixture, baseline, isIpRequest);
    if (findings.length > 0) throw new Error(describeFindings(findings));
    expect(findings).toEqual([]);
  });

  it("recognizes the ip requests precisely", () => {
    expect(isIpRequest(IP_PACKUMENT_KEY)).toBe(true);
    expect(isIpRequest(IP_DOWNLOADS_KEY)).toBe(true);
    expect(isIpRequest(IP_GITHUB_KEY)).toBe(true);
    expect(
      isIpRequest(
        requestKey(
          "POST",
          "https://api.osv.dev/v1/query",
          JSON.stringify({ version: "2.0.1", package: { name: "ip", ecosystem: "npm" } }),
        ),
      ),
    ).toBe(true);

    expect(isIpRequest(requestKey("GET", "https://registry.npmjs.org/ip-regex"))).toBe(false);
    expect(isIpRequest(requestKey("GET", "https://registry.npmjs.org/lodash"))).toBe(false);
    expect(isIpRequest(requestKey("GET", "https://api.github.com/repos/indutny/node-ip-extra"))).toBe(false);
    expect(isIpRequest(requestKey("GET", "https://api.github.com/repos/lodash/lodash"))).toBe(false);
    expect(
      isIpRequest(
        requestKey(
          "POST",
          "https://api.osv.dev/v1/query",
          JSON.stringify({ version: "1.0.0", package: { name: "lodash", ecosystem: "npm" } }),
        ),
      ),
    ).toBe(false);
    expect(isIpRequest(`${OSV_PREFIX}not json`)).toBe(false);
  });

  it("fails on a tampered copy and names each key and the capture time", () => {
    const [changedKey, removedKey] = Object.keys(baseline.hashes).filter((key) => !isIpRequest(key));
    if (changedKey === undefined || removedKey === undefined) {
      throw new Error("baseline has fewer than two pre-merge entries");
    }
    const addedKey = requestKey("GET", "https://registry.npmjs.org/not-ip-at-all");

    const responses: Record<string, HauntedFixture["responses"][string]> = { ...fixture.responses };
    responses[changedKey] = { status: 500, body: { tampered: true } };
    delete responses[removedKey];
    responses[addedKey] = { status: 200, body: {} };
    const tampered: HauntedFixture = { captureTime: "2099-01-01T00:00:00.000Z", responses };

    const findings = checkFixtureMerge(tampered, baseline, isIpRequest);

    expect(findings.map((finding) => finding.kind)).toEqual([
      "capture-time-changed",
      ...(changedKey < removedKey
        ? (["entry-changed", "entry-missing"] as const)
        : (["entry-missing", "entry-changed"] as const)),
      "entry-added-not-ip",
    ]);
    const report = describeFindings(findings);
    expect(report).toContain(baseline.captureTime);
    expect(report).toContain(changedKey);
    expect(report).toContain(removedKey);
    expect(report).toContain(addedKey);
  });
});
