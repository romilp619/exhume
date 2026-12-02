/**
 * Fixture_Check (Req 18.14, 18.15, 18.16).
 *
 * Separate from the verdict assertions of `scan.haunted.test.ts` (Req 18.15).
 * Reads the recorded npm metadata and OSV responses straight from
 * `responses.json`; it does not run `runScan`, and it does not use
 * `mapAdvisory` or `findFixedVersion`. The range check below is an independent
 * walk over the OSV events using plain `semver` comparisons.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as semver from "semver";
import { describe, expect, it } from "vitest";

import {
  loadHauntedFixture,
  requestKey,
  type HauntedFixture,
} from "./__fixtures__/haunted-example/transport";
import { resolveVersion } from "./parsers/specifier";
import { STALE_PUBLISH_THRESHOLD_DAYS } from "./scoring/classify";

const IP_ADVISORY_ID = "CVE-2024-29415";
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const CHECKED_PACKAGES = ["lodash", "minimist", "moment", "express", "axios"] as const;

const OSV_URL = "https://api.osv.dev/v1/query";
const NPM_URL = "https://registry.npmjs.org/";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type Interval = { introduced: string; end: { kind: "fixed" | "last_affected"; version: string } | null };

/** OSV uses "0" for "from the first version". */
function toSemver(raw: string): string | null {
  return raw === "0" ? "0.0.0" : semver.valid(raw);
}

/** Splits one range's events (in ascending version order) into introduced..end intervals. */
function intervalsOf(events: unknown): Interval[] {
  if (!Array.isArray(events)) return [];
  const parsed: Array<{ kind: "introduced" | "fixed" | "last_affected"; version: string }> = [];
  for (const event of events) {
    if (!isRecord(event)) continue;
    for (const kind of ["introduced", "fixed", "last_affected"] as const) {
      const raw = event[kind];
      if (typeof raw !== "string") continue;
      const version = toSemver(raw);
      if (version !== null) parsed.push({ kind, version });
    }
  }
  parsed.sort((a, b) => semver.compare(a.version, b.version));

  const intervals: Interval[] = [];
  let open: Interval | null = null;
  for (const event of parsed) {
    if (event.kind === "introduced") {
      if (open === null) {
        open = { introduced: event.version, end: null };
        intervals.push(open);
      }
    } else if (open !== null) {
      open.end = { kind: event.kind, version: event.version };
      open = null;
    }
  }
  return intervals;
}

function intervalContains(interval: Interval, version: string): boolean {
  if (semver.lt(version, interval.introduced)) return false;
  if (interval.end === null) return true;
  return interval.end.kind === "fixed"
    ? semver.lt(version, interval.end.version)
    : semver.lte(version, interval.end.version);
}

/**
 * Returns a failure message naming the package and advisory id when the advisory
 * has no `fixed` event in the affected range that contains `resolvedVersion`;
 * returns null when every containing range has one.
 * Only `affected` entries for `packageName` itself are considered, so entries
 * for sibling packages (for example `lodash-es`) cannot satisfy the check.
 */
function checkAdvisoryHasFix(
  packageName: string,
  resolvedVersion: string,
  advisory: unknown,
): string | null {
  const id = isRecord(advisory) && typeof advisory.id === "string" ? advisory.id : "<missing id>";
  const prefix = `${packageName}@${resolvedVersion}, advisory ${id}`;
  if (!isRecord(advisory) || !Array.isArray(advisory.affected)) {
    return `${prefix}: advisory has no affected ranges`;
  }

  let containing = 0;
  for (const entry of advisory.affected) {
    if (!isRecord(entry) || !isRecord(entry.package)) continue;
    if (entry.package.name !== packageName || entry.package.ecosystem !== "npm") continue;
    if (!Array.isArray(entry.ranges)) continue;
    for (const range of entry.ranges) {
      if (!isRecord(range) || (range.type !== "SEMVER" && range.type !== "ECOSYSTEM")) continue;
      for (const interval of intervalsOf(range.events)) {
        if (!intervalContains(interval, resolvedVersion)) continue;
        containing += 1;
        if (interval.end === null || interval.end.kind !== "fixed") {
          return `${prefix}: the affected range containing ${resolvedVersion} has no fixed version`;
        }
        // A fixed version at or below the resolved version could not contain it.
        if (!semver.gt(interval.end.version, resolvedVersion)) {
          return `${prefix}: recorded fixed version ${interval.end.version} is not above ${resolvedVersion}`;
        }
      }
    }
  }
  return containing === 0
    ? `${prefix}: no affected range contains ${resolvedVersion}`
    : null;
}

/**
 * Req 20.6, 20.7. Returns a failure message naming the package and the advisory
 * id unless `vulns` holds an advisory whose id or alias is `advisoryId` and
 * whose affected range for `packageName` containing `resolvedVersion` has no
 * `fixed` event. Returns null when the advisory is present and unfixed.
 */
function checkAdvisoryHasNoFix(
  packageName: string,
  resolvedVersion: string,
  advisoryId: string,
  vulns: unknown,
): string | null {
  const prefix = `${packageName}@${resolvedVersion}, advisory ${advisoryId}`;
  const advisory = (Array.isArray(vulns) ? vulns : []).find(
    (candidate): candidate is Record<string, unknown> =>
      isRecord(candidate) &&
      (candidate.id === advisoryId ||
        (Array.isArray(candidate.aliases) && candidate.aliases.includes(advisoryId))),
  );
  if (advisory === undefined) {
    return `${prefix}: the recorded OSV response has no advisory with this id or alias`;
  }
  if (!Array.isArray(advisory.affected)) {
    return `${prefix}: advisory has no affected ranges`;
  }

  let containing = 0;
  for (const entry of advisory.affected) {
    if (!isRecord(entry) || !isRecord(entry.package)) continue;
    if (entry.package.name !== packageName || entry.package.ecosystem !== "npm") continue;
    if (!Array.isArray(entry.ranges)) continue;
    for (const range of entry.ranges) {
      if (!isRecord(range) || (range.type !== "SEMVER" && range.type !== "ECOSYSTEM")) continue;
      for (const interval of intervalsOf(range.events)) {
        if (!intervalContains(interval, resolvedVersion)) continue;
        containing += 1;
        if (interval.end !== null && interval.end.kind === "fixed") {
          return `${prefix}: the affected range containing ${resolvedVersion} has fixed version ${interval.end.version}`;
        }
      }
    }
  }
  return containing === 0 ? `${prefix}: no affected range contains ${resolvedVersion}` : null;
}

/**
 * Req 20.8. Latest publish time among the `time` entries of recorded npm
 * metadata other than `created` and `modified`, or null when there is none.
 */
function recordedLastPublish(packument: unknown): string | null {
  if (!isRecord(packument) || !isRecord(packument.time)) return null;
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const [version, published] of Object.entries(packument.time)) {
    if (version === "created" || version === "modified") continue;
    if (typeof published !== "string") continue;
    const ms = Date.parse(published);
    if (Number.isNaN(ms)) continue;
    if (ms > latestMs) {
      latestMs = ms;
      latest = published;
    }
  }
  return latest;
}

/**
 * Req 20.8. Returns a failure message naming the package and advisory id unless
 * the last publish is at least `thresholdDays` before `captureTime`.
 */
function checkStalePublish(
  packageName: string,
  advisoryId: string,
  lastPublish: string | null,
  captureTime: string,
  thresholdDays: number,
): string | null {
  const prefix = `${packageName}, advisory ${advisoryId}`;
  if (lastPublish === null) {
    return `${prefix}: the recorded npm metadata has no publish time`;
  }
  const days = (Date.parse(captureTime) - Date.parse(lastPublish)) / MS_PER_DAY;
  return days >= thresholdDays
    ? null
    : `${prefix}: last publish ${lastPublish} is ${Math.floor(days)} days before the capture time ${captureTime}, fewer than ${thresholdDays}`;
}

/** Resolved_Version from the manifest specifier and the recorded npm metadata. */
function recordedResolvedVersion(
  fixture: HauntedFixture,
  name: string,
  specifier: string,
): string {
  const packument = fixture.responses[`GET ${NPM_URL}${encodeURIComponent(name)}`];
  if (packument === undefined || !isRecord(packument.body)) {
    throw new Error(`Fixture_Check: no recorded npm metadata for ${name}`);
  }
  const { versions, "dist-tags": distTags } = packument.body;
  if (!isRecord(versions)) {
    throw new Error(`Fixture_Check: recorded npm metadata for ${name} has no versions`);
  }
  const tags: Record<string, string> = {};
  if (isRecord(distTags)) {
    for (const [tag, target] of Object.entries(distTags)) {
      if (typeof target === "string") tags[tag] = target;
    }
  }
  const resolved = resolveVersion(specifier, Object.keys(versions), tags);
  if (resolved === null) {
    throw new Error(
      `Fixture_Check: ${name} ${specifier} resolves to no version in the recorded npm metadata`,
    );
  }
  return resolved;
}

const fixture = loadHauntedFixture();
const manifest: unknown = JSON.parse(
  readFileSync(join(__dirname, "haunted-example.json"), "utf8"),
);
const declared: Record<string, unknown> =
  isRecord(manifest) && isRecord(manifest.dependencies) ? manifest.dependencies : {};

describe("Haunted_Example_Fixture check (Req 18.14, 18.15, 18.16)", () => {
  describe.each(CHECKED_PACKAGES)("%s", (name) => {
    it("records a fixed version, in the range containing the Resolved_Version, for every advisory", () => {
      const specifier = declared[name];
      if (typeof specifier !== "string") {
        throw new Error(`Fixture_Check: ${name} is not declared in the haunted manifest`);
      }
      const resolved = recordedResolvedVersion(fixture, name, specifier);

      const key = requestKey(
        "POST",
        OSV_URL,
        JSON.stringify({ version: resolved, package: { name, ecosystem: "npm" } }),
      );
      const recorded = fixture.responses[key];
      if (recorded === undefined || !isRecord(recorded.body)) {
        throw new Error(`Fixture_Check: no recorded OSV response for ${name}@${resolved}`);
      }
      const vulns = recorded.body.vulns;
      expect(Array.isArray(vulns), `${name}@${resolved}: OSV response has no vulns array`).toBe(true);
      const advisories = vulns as unknown[];
      expect(advisories.length, `${name}@${resolved}: no advisories recorded`).toBeGreaterThan(0);

      const failures = advisories
        .map((advisory) => checkAdvisoryHasFix(name, resolved, advisory))
        .filter((message): message is string => message !== null);
      expect(failures, failures.join("\n")).toEqual([]);
    });
  });

  describe("ip (Req 20.6, 20.7, 20.8)", () => {
    const specifier = declared.ip;
    if (typeof specifier !== "string") {
      throw new Error("Fixture_Check: ip is not declared in the haunted manifest");
    }
    const resolved = recordedResolvedVersion(fixture, "ip", specifier);

    it("records CVE-2024-29415 with no fixed version in the range containing 2.0.1", () => {
      expect(resolved, "ip: Resolved_Version").toBe("2.0.1");
      const key = requestKey(
        "POST",
        OSV_URL,
        JSON.stringify({ version: resolved, package: { name: "ip", ecosystem: "npm" } }),
      );
      const recorded = fixture.responses[key];
      if (recorded === undefined || !isRecord(recorded.body)) {
        throw new Error(`Fixture_Check: no recorded OSV response for ip@${resolved}`);
      }
      const message = checkAdvisoryHasNoFix("ip", resolved, IP_ADVISORY_ID, recorded.body.vulns);
      expect(message ?? "", message ?? "").toBe("");
    });

    it("records a last publish at least the Stale_Publish_Threshold before the capture time", () => {
      const packument = fixture.responses[`GET ${NPM_URL}ip`];
      const message = checkStalePublish(
        "ip",
        IP_ADVISORY_ID,
        recordedLastPublish(packument?.body),
        fixture.captureTime,
        STALE_PUBLISH_THRESHOLD_DAYS,
      );
      expect(message ?? "", message ?? "").toBe("");
    });

    describe("the checks themselves (Req 20.7)", () => {
      const vuln = (events: unknown[], extra: Record<string, unknown> = {}) => ({
        id: "GHSA-ip-test",
        aliases: [IP_ADVISORY_ID],
        affected: [
          { package: { name: "ip", ecosystem: "npm" }, ranges: [{ type: "SEMVER", events }] },
        ],
        ...extra,
      });

      it("passes for an advisory matched by alias with only a last_affected end", () => {
        expect(
          checkAdvisoryHasNoFix("ip", "2.0.1", IP_ADVISORY_ID, [
            vuln([{ introduced: "0" }, { last_affected: "2.0.1" }]),
          ]),
        ).toBeNull();
      });

      it("names ip and the advisory id when the advisory is missing", () => {
        const message = checkAdvisoryHasNoFix("ip", "2.0.1", IP_ADVISORY_ID, [
          { id: "GHSA-other", aliases: [], affected: [] },
        ]);
        expect(message).toContain("ip");
        expect(message).toContain(IP_ADVISORY_ID);
      });

      it("names ip and the advisory id when the containing range has a fixed version", () => {
        const message = checkAdvisoryHasNoFix("ip", "2.0.1", IP_ADVISORY_ID, [
          vuln([{ introduced: "0" }, { fixed: "2.0.2" }]),
        ]);
        expect(message).toContain("ip");
        expect(message).toContain(IP_ADVISORY_ID);
      });

      it("names ip and the advisory id when the last publish is under the threshold", () => {
        const message = checkStalePublish(
          "ip",
          IP_ADVISORY_ID,
          "2026-06-01T00:00:00.000Z",
          "2026-12-01T00:00:00.000Z",
          STALE_PUBLISH_THRESHOLD_DAYS,
        );
        expect(message).toContain("ip");
        expect(message).toContain(IP_ADVISORY_ID);
      });

      it("ignores the created and modified entries when finding the last publish", () => {
        expect(
          recordedLastPublish({
            time: {
              created: "2012-01-01T00:00:00.000Z",
              modified: "2026-01-01T00:00:00.000Z",
              "1.0.0": "2013-01-01T00:00:00.000Z",
              "2.0.0": "2014-01-01T00:00:00.000Z",
            },
          }),
        ).toBe("2014-01-01T00:00:00.000Z");
      });
    });
  });

  describe("the check itself (Req 18.16)", () => {
    const advisory = (events: unknown[], name = "lodash") => ({
      id: "GHSA-test-test-test",
      affected: [
        { package: { name, ecosystem: "npm" }, ranges: [{ type: "SEMVER", events }] },
      ],
    });

    it("names the package and advisory id when the containing range has no fixed event", () => {
      const message = checkAdvisoryHasFix(
        "lodash",
        "4.17.15",
        advisory([{ introduced: "4.0.0" }, { last_affected: "4.17.20" }]),
      );
      expect(message).toContain("lodash");
      expect(message).toContain("GHSA-test-test-test");
    });

    it("does not accept a fixed event that belongs to another package", () => {
      const message = checkAdvisoryHasFix(
        "lodash",
        "4.17.15",
        advisory([{ introduced: "0" }, { fixed: "4.17.21" }], "lodash-es"),
      );
      expect(message).toContain("GHSA-test-test-test");
    });

    it("accepts a containing range with a fixed event and ignores ranges that do not contain the version", () => {
      const ok = {
        id: "GHSA-ok",
        affected: [
          {
            package: { name: "axios", ecosystem: "npm" },
            ranges: [
              { type: "SEMVER", events: [{ introduced: "1.0.0" }, { fixed: "1.15.2" }] },
              { type: "SEMVER", events: [{ introduced: "0.19.0" }, { fixed: "0.31.1" }] },
            ],
          },
        ],
      };
      expect(checkAdvisoryHasFix("axios", "0.21.0", ok)).toBeNull();
    });
  });
});
