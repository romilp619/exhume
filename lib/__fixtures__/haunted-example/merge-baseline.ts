/**
 * Pre_Merge_Baseline helpers and the pure core of the Fixture_Merge_Check
 * (resurrection Req 20.19 to 20.21). No I/O: callers load the fixture and the
 * baseline file and pass them in. Hashing uses `node:crypto`, which is
 * deterministic.
 *
 * ## Baseline shape (`pre-merge-baseline.json`)
 *
 * ```json
 * {
 *   "captureTime": "2026-12-01T12:00:00.000Z",
 *   "hashes": { "GET https://registry.npmjs.org/left-pad": "<64 lowercase hex>" }
 * }
 * ```
 *
 * ## Response serialization
 *
 * The recorder writes the fixture with `JSON.stringify(fixture, null, 2)`. The
 * hashed text is one entry's response serialized the same way on its own:
 * `JSON.stringify(response, null, 2)`, with keys in the order they appear in
 * `responses.json`. The same serializer is used when building the baseline and
 * when checking the merged fixture, so a changed status, header, body, or key
 * order changes the hash.
 */

import { createHash } from "node:crypto";

import type { FixtureResponse, HauntedFixture } from "./transport";

/** The capture time and per-request-key response hashes of the pre-merge fixture. */
export type PreMergeBaseline = {
  /** `captureTime` of the pre-merge fixture, verbatim. */
  captureTime: string;
  /** Request key to lowercase hex SHA-256 of the serialized response. */
  hashes: Readonly<Record<string, string>>;
};

/** A deviation of the merged fixture from the Pre_Merge_Baseline. */
export type MergeFinding =
  | { kind: "capture-time-changed"; expected: string; actual: string; message: string }
  | { kind: "entry-missing"; key: string; message: string }
  | { kind: "entry-changed"; key: string; expected: string; actual: string; message: string }
  | { kind: "entry-added-not-ip"; key: string; message: string };

/** Serializes one response as the recorder writes it into `responses.json`. */
export function serializeResponse(response: FixtureResponse): string {
  return JSON.stringify(response, null, 2);
}

/** Lowercase hex SHA-256 of the serialized response. */
export function hashResponse(response: FixtureResponse): string {
  return createHash("sha256").update(serializeResponse(response), "utf8").digest("hex");
}

/** Builds the Pre_Merge_Baseline from the committed, pre-merge fixture. */
export function buildPreMergeBaseline(fixture: HauntedFixture): PreMergeBaseline {
  return {
    captureTime: fixture.captureTime,
    hashes: Object.fromEntries(
      Object.entries(fixture.responses).map(([key, response]) => [key, hashResponse(response)]),
    ),
  };
}

/**
 * Compares the merged fixture with the Pre_Merge_Baseline. Returns no findings
 * when the capture time is unchanged, every baseline key is present with an
 * equal hash, and every added key satisfies `isIpRequest` (a request for `ip`
 * or for `indutny/node-ip`). Findings are ordered: capture time, then baseline
 * keys in baseline order, then added keys in fixture order. Each `message`
 * names the capture time or the request key.
 */
export function checkFixtureMerge(
  fixture: HauntedFixture,
  baseline: PreMergeBaseline,
  isIpRequest: (key: string) => boolean,
): MergeFinding[] {
  const findings: MergeFinding[] = [];

  if (fixture.captureTime !== baseline.captureTime) {
    findings.push({
      kind: "capture-time-changed",
      expected: baseline.captureTime,
      actual: fixture.captureTime,
      message: `capture time changed: expected ${baseline.captureTime}, found ${fixture.captureTime}`,
    });
  }

  const present = new Map(Object.entries(fixture.responses));
  const baselineKeys = new Set<string>();

  for (const [key, expected] of Object.entries(baseline.hashes)) {
    baselineKeys.add(key);
    const response = present.get(key);
    if (response === undefined) {
      findings.push({
        kind: "entry-missing",
        key,
        message: `pre-merge entry missing: ${key}`,
      });
      continue;
    }
    const actual = hashResponse(response);
    if (actual !== expected.toLowerCase()) {
      findings.push({
        kind: "entry-changed",
        key,
        expected,
        actual,
        message: `pre-merge entry changed: ${key} (expected sha256 ${expected}, found ${actual})`,
      });
    }
  }

  for (const key of present.keys()) {
    if (baselineKeys.has(key)) continue;
    if (!isIpRequest(key)) {
      findings.push({
        kind: "entry-added-not-ip",
        key,
        message: `added entry is not a request for ip or indutny/node-ip: ${key}`,
      });
    }
  }

  return findings;
}
