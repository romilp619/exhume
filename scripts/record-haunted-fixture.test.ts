import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildPreMergeBaseline } from "@/lib/__fixtures__/haunted-example/merge-baseline";
import {
  HAUNTED_FIXTURE_PATH,
  createFixtureTransport,
  parseHauntedFixture,
  requestKey,
  type FixtureResponse,
  type HauntedFixture,
} from "@/lib/__fixtures__/haunted-example/transport";

import {
  mergeResponses,
  parseArgs,
  runMerge,
  writeBaseline,
  type BaselineFs,
  type MergeDeps,
} from "./record-haunted-fixture";

const FIXTURE: HauntedFixture = {
  captureTime: "2026-12-01T13:07:39.024Z",
  responses: {
    "GET https://registry.npmjs.org/left-pad": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: { name: "left-pad" },
    },
    "POST https://api.osv.dev/v1/query {}": { status: 200, body: { vulns: [] } },
  },
};

const FIXTURE_PATH = "/fixture/responses.json";
const BASELINE_PATH = "/fixture/pre-merge-baseline.json";

function memoryFs(files: Record<string, string>): BaselineFs & { files: Record<string, string> } {
  return {
    files,
    exists: (path) => path in files,
    readText: (path) => {
      const text = files[path];
      if (text === undefined) throw new Error(`ENOENT ${path}`);
      return text;
    },
    writeText: (path, text) => {
      files[path] = text;
    },
  };
}

describe("--write-baseline", () => {
  it("writes buildPreMergeBaseline of the fixture as JSON with a trailing newline", () => {
    const original = `${JSON.stringify(FIXTURE, null, 2)}\n`;
    const fs = memoryFs({ [FIXTURE_PATH]: original });

    const count = writeBaseline(fs, FIXTURE_PATH, BASELINE_PATH);

    const written = fs.files[BASELINE_PATH];
    expect(written).toBeDefined();
    expect(written?.endsWith("}\n")).toBe(true);
    expect(JSON.parse(written ?? "")).toEqual(buildPreMergeBaseline(FIXTURE));
    expect(count).toBe(Object.keys(FIXTURE.responses).length);
    expect(fs.files[FIXTURE_PATH]).toBe(original);
  });

  it("refuses to overwrite an existing baseline", () => {
    const fs = memoryFs({ [FIXTURE_PATH]: JSON.stringify(FIXTURE), [BASELINE_PATH]: "old\n" });
    expect(() => writeBaseline(fs, FIXTURE_PATH, BASELINE_PATH)).toThrow(/never regenerated/);
    expect(fs.files[BASELINE_PATH]).toBe("old\n");
  });

  it("writes nothing when the fixture is invalid", () => {
    const fs = memoryFs({ [FIXTURE_PATH]: JSON.stringify({ captureTime: "nope", responses: {} }) });
    expect(() => writeBaseline(fs, FIXTURE_PATH, BASELINE_PATH)).toThrow(/captureTime/);
    expect(BASELINE_PATH in fs.files).toBe(false);
  });
});

describe("parseArgs", () => {
  it("accepts --write-baseline alone and keeps the existing options", () => {
    expect(parseArgs(["--write-baseline"]).writeBaseline).toBe(true);
    expect(parseArgs([]).writeBaseline).toBe(false);
    expect(parseArgs(["--allow-date-mismatch", "--full-packuments"])).toMatchObject({
      allowDateMismatch: true,
      slim: false,
      writeBaseline: false,
    });
  });

  it("rejects --write-baseline combined with other options and unknown options", () => {
    expect(() => parseArgs(["--write-baseline", "--full-packuments"])).toThrow(/cannot be combined/);
    expect(() => parseArgs(["--nope"])).toThrow(/Unknown option/);
  });
});

describe("parseArgs --merge", () => {
  it("collects the package names after --merge", () => {
    expect(parseArgs(["--merge", "ip"]).merge).toEqual(["ip"]);
    expect(parseArgs(["--merge", "ip", "querystring"]).merge).toEqual(["ip", "querystring"]);
    expect(parseArgs([]).merge).toBeUndefined();
  });

  it("requires at least one package name", () => {
    expect(() => parseArgs(["--merge"])).toThrow(/at least one package name/);
  });

  it("cannot be combined with other options", () => {
    expect(() => parseArgs(["--merge", "ip", "--out", "x.json"])).toThrow(/cannot be combined/);
    expect(() => parseArgs(["--merge", "ip", "--allow-date-mismatch"])).toThrow(/cannot be combined/);
    expect(() => parseArgs(["--merge", "ip", "--full-packuments"])).toThrow(/cannot be combined/);
    expect(() => parseArgs(["--merge", "ip", "--write-baseline"])).toThrow(/cannot be combined/);
    expect(() => parseArgs(["--write-baseline", "--merge", "ip"])).toThrow(/cannot be combined/);
  });
});

describe("mergeResponses", () => {
  const entry = (status: number): FixtureResponse => ({ status });

  it("keeps sorted order when the existing entries are sorted, and keeps existing values", () => {
    const existing = { "GET a": entry(200), "GET c": entry(201) };
    const merged = mergeResponses(existing, { "GET b": entry(202) });
    expect(Object.keys(merged)).toEqual(["GET a", "GET b", "GET c"]);
    expect(merged["GET a"]).toBe(existing["GET a"]);
    expect(merged["GET c"]).toBe(existing["GET c"]);
  });

  it("appends new entries after existing ones when the existing entries are not sorted", () => {
    const merged = mergeResponses({ "GET z": entry(200), "GET a": entry(200) }, { "GET b": entry(202) });
    expect(Object.keys(merged)).toEqual(["GET z", "GET a", "GET b"]);
  });
});

// ---------------------------------------------------------------------------
// Merge_Mode with an in-memory file system and a fake transport.
//
// The existing fixture is the committed `responses.json` read-only, with every
// `ip` entry removed, so the tests do not depend on whether the live merge has
// already run. The `ip` responses are synthetic.

const SECRET_TOKEN = "ghp_syntheticTokenValue0123456789abcdef";

const IP_PACKUMENT_KEY = requestKey("GET", "https://registry.npmjs.org/ip");
const IP_DOWNLOADS_KEY = requestKey("GET", "https://api.npmjs.org/downloads/point/last-week/ip");
const IP_OSV_KEY = requestKey(
  "POST",
  "https://api.osv.dev/v1/query",
  JSON.stringify({ version: "2.0.1", package: { name: "ip", ecosystem: "npm" } }),
);
const IP_GITHUB_KEY = requestKey("GET", "https://api.github.com/repos/indutny/node-ip");

const IP_KEYS: readonly string[] = [IP_PACKUMENT_KEY, IP_DOWNLOADS_KEY, IP_OSV_KEY, IP_GITHUB_KEY].sort();

/** True for a request key that belongs to the `ip` package or its repository. */
function isIpKey(key: string): boolean {
  return (
    key === IP_PACKUMENT_KEY ||
    key === IP_DOWNLOADS_KEY ||
    key === IP_GITHUB_KEY ||
    (key.startsWith("POST https://api.osv.dev/v1/query ") && key.includes('"package":{"name":"ip",'))
  );
}

function syntheticIpResponses(githubExtra: Record<string, unknown> = {}): Record<string, FixtureResponse> {
  return {
    [IP_PACKUMENT_KEY]: {
      status: 200,
      headers: { "content-type": "application/json" },
      body: {
        name: "ip",
        "dist-tags": { latest: "2.0.1" },
        time: {
          created: "2012-01-01T00:00:00.000Z",
          modified: "2026-01-01T00:00:00.000Z",
          "2.0.1": "2024-02-06T10:00:00.000Z",
        },
        maintainers: [{ name: "someone" }],
        repository: { type: "git", url: "git+https://github.com/indutny/node-ip.git" },
        versions: { "2.0.1": { version: "2.0.1" } },
      },
    },
    [IP_DOWNLOADS_KEY]: { status: 200, body: { downloads: 1234, package: "ip" } },
    [IP_OSV_KEY]: {
      status: 200,
      body: {
        vulns: [
          {
            id: "GHSA-synthetic-0001",
            summary: "Synthetic advisory without a fixed version",
            database_specific: { severity: "HIGH" },
            affected: [
              {
                package: { ecosystem: "npm", name: "ip" },
                ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }],
              },
            ],
          },
        ],
      },
    },
    [IP_GITHUB_KEY]: {
      status: 200,
      body: {
        full_name: "indutny/node-ip",
        archived: false,
        pushed_at: "2024-02-06T10:00:00Z",
        ...githubExtra,
      },
    },
  };
}

const REAL_FIXTURE: HauntedFixture = parseHauntedFixture(
  JSON.parse(readFileSync(HAUNTED_FIXTURE_PATH, "utf8")) as unknown,
);

/** The fixture as it was before the `ip` merge, in the recorder's serialization. */
const PRE_MERGE_RESPONSES: Record<string, FixtureResponse> = Object.fromEntries(
  Object.entries(REAL_FIXTURE.responses).filter(([key]) => !isIpKey(key)),
);
const PRE_MERGE_FIXTURE: HauntedFixture = {
  captureTime: REAL_FIXTURE.captureTime,
  responses: PRE_MERGE_RESPONSES,
};
const PRE_MERGE_TEXT = `${JSON.stringify(PRE_MERGE_FIXTURE, null, 2)}\n`;

/** The Haunted_Example_Manifest with `ip` pinned at 2.0.1, whether or not the file lists it yet. */
const MANIFEST_TEXT = ((): string => {
  const raw = JSON.parse(readFileSync(new URL("../lib/haunted-example.json", import.meta.url), "utf8")) as {
    dependencies: Record<string, string>;
  };
  return JSON.stringify({ ...raw, dependencies: { ...raw.dependencies, ip: "2.0.1" } });
})();

const FIXTURE_FILE = "/memory/responses.json";

type Harness = {
  files: Record<string, string>;
  deps: MergeDeps;
  /** Keys of the live requests the merge sent, in order. */
  requests: readonly string[];
  /** Live requests the fake transport had no response for. */
  missing: readonly string[];
};

function harness(
  options: { token?: string; ipResponses?: Record<string, FixtureResponse>; fixtureText?: string } = {},
): Harness {
  const files: Record<string, string> = { [FIXTURE_FILE]: options.fixtureText ?? PRE_MERGE_TEXT };
  const live = createFixtureTransport({
    captureTime: PRE_MERGE_FIXTURE.captureTime,
    responses: options.ipResponses ?? syntheticIpResponses(),
  });
  const deps: MergeDeps = {
    fs: memoryFs(files),
    transport: live.transport,
    token: options.token,
    now: () => new Date("2026-12-03T09:00:00.000Z"),
    manifestText: MANIFEST_TEXT,
    fixturePath: FIXTURE_FILE,
    deadlineMs: 20_000,
  };
  return { files, deps, requests: live.requests, missing: live.missing };
}

describe("Merge_Mode", () => {
  it("sends only requests for ip and its repository, and adds exactly those entries", async () => {
    const h = harness();

    const outcome = await runMerge(["ip"], h.deps);

    expect(outcome.problems).toEqual([]);
    expect(outcome.written).toBe(true);
    expect([...h.requests].sort()).toEqual([...IP_KEYS]);
    expect(h.missing).toEqual([]);
    expect([...outcome.added].sort()).toEqual([...IP_KEYS]);

    const merged = parseHauntedFixture(JSON.parse(h.files[FIXTURE_FILE] ?? "") as unknown);
    expect(Object.keys(merged.responses).length).toBe(Object.keys(PRE_MERGE_RESPONSES).length + IP_KEYS.length);
    for (const key of IP_KEYS) expect(merged.responses[key]).toBeDefined();
  }, 60_000);

  it("keeps every existing entry and the capture time byte for byte", async () => {
    const h = harness();

    const outcome = await runMerge(["ip"], h.deps);
    expect(outcome.written).toBe(true);

    const written = h.files[FIXTURE_FILE] ?? "";
    const parsed = JSON.parse(written) as { captureTime: string; responses: Record<string, FixtureResponse> };
    expect(parsed.captureTime).toBe(PRE_MERGE_FIXTURE.captureTime);

    // Dropping the added keys reproduces the original file exactly.
    const added = new Set(outcome.added);
    const withoutAdded = {
      captureTime: parsed.captureTime,
      responses: Object.fromEntries(Object.entries(parsed.responses).filter(([key]) => !added.has(key))),
    };
    expect(`${JSON.stringify(withoutAdded, null, 2)}\n`).toBe(PRE_MERGE_TEXT);
    for (const [key, value] of Object.entries(PRE_MERGE_RESPONSES)) {
      expect(JSON.stringify(parsed.responses[key])).toBe(JSON.stringify(value));
    }
  }, 60_000);

  it("aborts a repeated merge on the existing request key and writes nothing", async () => {
    const first = harness();
    expect((await runMerge(["ip"], first.deps)).written).toBe(true);
    const afterFirst = first.files[FIXTURE_FILE];

    const second = harness({ fixtureText: afterFirst });
    const outcome = await runMerge(["ip"], second.deps);

    expect(outcome.written).toBe(false);
    expect(outcome.added).toEqual([]);
    expect(outcome.problems.some((p) => p.includes("already exists") && p.includes(IP_PACKUMENT_KEY))).toBe(true);
    expect(second.files[FIXTURE_FILE]).toBe(afterFirst);
  }, 60_000);

  it("aborts when a token is serialized into a response and writes nothing", async () => {
    const h = harness({
      token: SECRET_TOKEN,
      ipResponses: syntheticIpResponses({ note: `leaked ${SECRET_TOKEN}` }),
    });

    const outcome = await runMerge(["ip"], h.deps);

    expect(outcome.written).toBe(false);
    expect(outcome.added).toEqual([]);
    expect(outcome.problems.some((p) => p.includes("GITHUB_TOKEN"))).toBe(true);
    expect(h.files[FIXTURE_FILE]).toBe(PRE_MERGE_TEXT);
    // The token value is never repeated in what the script reports.
    expect([...outcome.problems, ...outcome.info].join("\n")).not.toContain(SECRET_TOKEN);
  }, 60_000);

  it("aborts when a response carries an authorization header field", async () => {
    const h = harness({
      ipResponses: syntheticIpResponses({ request: { authorization: "Bearer x" } }),
    });

    const outcome = await runMerge(["ip"], h.deps);

    expect(outcome.written).toBe(false);
    expect(outcome.problems.some((p) => p.includes("authorization"))).toBe(true);
    expect(h.files[FIXTURE_FILE]).toBe(PRE_MERGE_TEXT);
  }, 60_000);

  it("rejects names that are not Dependencies of the manifest before any request", async () => {
    const h = harness();

    const outcome = await runMerge(["ip", "not-in-the-manifest"], h.deps);

    expect(outcome.written).toBe(false);
    expect(outcome.problems).toEqual([
      "not-in-the-manifest is not a Dependency of the Haunted_Example_Manifest",
    ]);
    expect(h.requests).toEqual([]);
    expect(h.files[FIXTURE_FILE]).toBe(PRE_MERGE_TEXT);
  });

  it("rejects an empty name list before any request", async () => {
    const h = harness();
    const outcome = await runMerge([], h.deps);
    expect(outcome.written).toBe(false);
    expect(outcome.problems.length).toBe(1);
    expect(h.requests).toEqual([]);
  });

  it("refuses to merge into a file the serializer would not reproduce byte for byte", async () => {
    const h = harness({ fixtureText: JSON.stringify(PRE_MERGE_FIXTURE) });

    const outcome = await runMerge(["ip"], h.deps);

    expect(outcome.written).toBe(false);
    expect(outcome.problems.some((p) => p.includes("not in the serialization"))).toBe(true);
    expect(h.requests).toEqual([]);
    expect(h.files[FIXTURE_FILE]).toBe(JSON.stringify(PRE_MERGE_FIXTURE));
  });
});
