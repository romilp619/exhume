import { describe, expect, it } from "vitest";

import {
  buildPreMergeBaseline,
  checkFixtureMerge,
  hashResponse,
  type PreMergeBaseline,
} from "./merge-baseline";
import type { FixtureResponse, HauntedFixture } from "./transport";

const CAPTURE_TIME = "2026-12-01T12:00:00.000Z";
const LEFT_PAD = "GET https://registry.npmjs.org/left-pad";
const GITHUB = "GET https://api.github.com/repos/stevemao/left-pad";
const OSV = 'POST https://api.osv.dev/v1/query {"package":{"name":"left-pad"}}';

const IP_NPM = "GET https://registry.npmjs.org/ip";
const IP_GITHUB = "GET https://api.github.com/repos/indutny/node-ip";
const FOREIGN = "GET https://registry.npmjs.org/not-ip-at-all";

/** Stand-in for the real predicate: a request for `ip` or `indutny/node-ip`. */
const isIpRequest = (key: string): boolean =>
  key === IP_NPM || key === IP_GITHUB || key.includes('"name":"ip"');

function makeFixture(
  responses: Record<string, FixtureResponse> = {
    [LEFT_PAD]: { status: 200, headers: { "content-type": "application/json" }, body: { name: "left-pad" } },
    [GITHUB]: { status: 301, headers: { location: "https://api.github.com/repos/left-pad/left-pad" } },
    [OSV]: { status: 200, body: { vulns: [] } },
  },
  captureTime: string = CAPTURE_TIME,
): HauntedFixture {
  return { captureTime, responses };
}

describe("buildPreMergeBaseline", () => {
  it("records the capture time and one lowercase 64-hex hash per key", () => {
    const fixture = makeFixture();
    const baseline = buildPreMergeBaseline(fixture);

    expect(baseline.captureTime).toBe(CAPTURE_TIME);
    expect(Object.keys(baseline.hashes)).toEqual(Object.keys(fixture.responses));
    for (const hash of Object.values(baseline.hashes)) {
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("hashes each response as JSON.stringify(response, null, 2)", () => {
    const fixture = makeFixture();
    const baseline = buildPreMergeBaseline(fixture);
    expect(baseline.hashes[LEFT_PAD]).toBe(hashResponse(fixture.responses[LEFT_PAD]!));
  });

  it("is deterministic and gives different hashes to different responses", () => {
    const fixture = makeFixture();
    const a = buildPreMergeBaseline(fixture);
    const b = buildPreMergeBaseline(fixture);
    expect(a).toEqual(b);
    expect(new Set(Object.values(a.hashes)).size).toBe(3);
  });
});

describe("checkFixtureMerge", () => {
  it("passes an identical fixture", () => {
    const fixture = makeFixture();
    const baseline = buildPreMergeBaseline(fixture);
    expect(checkFixtureMerge(fixture, baseline, isIpRequest)).toEqual([]);
  });

  it("reports a changed body as entry-changed naming the key", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const merged = makeFixture({
      ...makeFixture().responses,
      [LEFT_PAD]: { status: 200, headers: { "content-type": "application/json" }, body: { name: "left-pad!" } },
    });

    const findings = checkFixtureMerge(merged, baseline, isIpRequest);

    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.kind).toBe("entry-changed");
    if (finding.kind !== "entry-changed") throw new Error("unreachable");
    expect(finding.key).toBe(LEFT_PAD);
    expect(finding.expected).toBe(baseline.hashes[LEFT_PAD]);
    expect(finding.actual).toBe(hashResponse(merged.responses[LEFT_PAD]!));
    expect(finding.actual).not.toBe(finding.expected);
    expect(finding.message).toContain(LEFT_PAD);
  });

  it("reports a changed status as entry-changed", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const merged = makeFixture({
      ...makeFixture().responses,
      [OSV]: { status: 500, body: { vulns: [] } },
    });
    const findings = checkFixtureMerge(merged, baseline, isIpRequest);
    expect(findings.map((f) => f.kind)).toEqual(["entry-changed"]);
  });

  it("reports a changed capture time as capture-time-changed", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const later = "2026-12-02T09:30:00.000Z";
    const findings = checkFixtureMerge(makeFixture(undefined, later), baseline, isIpRequest);

    expect(findings).toHaveLength(1);
    const finding = findings[0]!;
    expect(finding.kind).toBe("capture-time-changed");
    if (finding.kind !== "capture-time-changed") throw new Error("unreachable");
    expect(finding.expected).toBe(CAPTURE_TIME);
    expect(finding.actual).toBe(later);
    expect(finding.message).toContain(CAPTURE_TIME);
    expect(finding.message).toContain(later);
  });

  it("reports a removed key as entry-missing naming the key", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const { [GITHUB]: _removed, ...rest } = makeFixture().responses;
    void _removed;

    const findings = checkFixtureMerge(makeFixture(rest), baseline, isIpRequest);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: "entry-missing", key: GITHUB });
    expect(findings[0]!.message).toContain(GITHUB);
  });

  it("reports a foreign added key as entry-added-not-ip naming the key", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const merged = makeFixture({
      ...makeFixture().responses,
      [FOREIGN]: { status: 200, body: {} },
    });

    const findings = checkFixtureMerge(merged, baseline, isIpRequest);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: "entry-added-not-ip", key: FOREIGN });
    expect(findings[0]!.message).toContain(FOREIGN);
  });

  it("accepts added ip and indutny/node-ip keys via isIpRequest", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const merged = makeFixture({
      ...makeFixture().responses,
      [IP_NPM]: { status: 200, body: { name: "ip" } },
      [IP_GITHUB]: { status: 200, body: { full_name: "indutny/node-ip" } },
    });

    const seen: string[] = [];
    const findings = checkFixtureMerge(merged, baseline, (key) => {
      seen.push(key);
      return isIpRequest(key);
    });

    expect(findings).toEqual([]);
    // The predicate is consulted only for added keys.
    expect(seen).toEqual([IP_NPM, IP_GITHUB]);
  });

  it("reports every deviation, ordered capture time, missing/changed, then added", () => {
    const baseline = buildPreMergeBaseline(makeFixture());
    const merged = makeFixture(
      {
        [LEFT_PAD]: { status: 404 },
        [OSV]: makeFixture().responses[OSV]!,
        [IP_NPM]: { status: 200, body: { name: "ip" } },
        [FOREIGN]: { status: 200 },
      },
      "2027-01-01T00:00:00.000Z",
    );

    const findings = checkFixtureMerge(merged, baseline, isIpRequest);

    expect(findings.map((f) => f.kind)).toEqual([
      "capture-time-changed",
      "entry-changed",
      "entry-missing",
      "entry-added-not-ip",
    ]);
  });

  it("compares hashes case-insensitively against the baseline", () => {
    const fixture = makeFixture();
    const baseline = buildPreMergeBaseline(fixture);
    const upper: PreMergeBaseline = {
      captureTime: baseline.captureTime,
      hashes: Object.fromEntries(
        Object.entries(baseline.hashes).map(([k, v]) => [k, v.toUpperCase()]),
      ),
    };
    expect(checkFixtureMerge(fixture, upper, isIpRequest)).toEqual([]);
  });

  describe("__proto__ key safety", () => {
    const protoKey = "__proto__";

    it("keeps an own __proto__ key in the baseline without touching the prototype", () => {
      const fixture = makeFixture(
        JSON.parse(
          `{"${protoKey}": {"status": 200, "body": {"polluted": true}}, "${LEFT_PAD}": {"status": 200}}`,
        ) as Record<string, FixtureResponse>,
      );

      const baseline = buildPreMergeBaseline(fixture);

      expect(Object.getPrototypeOf(baseline.hashes)).toBe(Object.prototype);
      expect(Object.prototype.hasOwnProperty.call(baseline.hashes, protoKey)).toBe(true);
      expect(Object.keys(baseline.hashes)).toEqual([protoKey, LEFT_PAD]);
      expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
      expect(checkFixtureMerge(fixture, baseline, isIpRequest)).toEqual([]);
    });

    it("reports a removed __proto__ key as entry-missing", () => {
      const withProto = makeFixture(
        JSON.parse(`{"${protoKey}": {"status": 200}}`) as Record<string, FixtureResponse>,
      );
      const baseline = buildPreMergeBaseline(withProto);

      const findings = checkFixtureMerge(makeFixture({}), baseline, isIpRequest);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ kind: "entry-missing", key: protoKey });
    });

    it("reports an added __proto__ key as entry-added-not-ip", () => {
      const baseline = buildPreMergeBaseline(makeFixture({}));
      const merged = makeFixture(
        JSON.parse(`{"${protoKey}": {"status": 200}}`) as Record<string, FixtureResponse>,
      );

      const findings = checkFixtureMerge(merged, baseline, isIpRequest);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({ kind: "entry-added-not-ip", key: protoKey });
    });

    it("does not treat inherited Object.prototype names as present baseline entries", () => {
      const baseline: PreMergeBaseline = {
        captureTime: CAPTURE_TIME,
        hashes: JSON.parse(
          `{"constructor": "${"0".repeat(64)}", "toString": "${"0".repeat(64)}"}`,
        ) as Record<string, string>,
      };

      const findings = checkFixtureMerge(makeFixture({}), baseline, isIpRequest);

      expect(findings.map((f) => f.kind)).toEqual(["entry-missing", "entry-missing"]);
    });
  });
});
