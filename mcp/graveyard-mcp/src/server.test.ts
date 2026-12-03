import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearCache } from "@/lib/clients/cache";
import {
  createCountingTransport,
  type CountingTransport,
  type TransportScript,
} from "@/lib/clients/counting-transport";
import { createRateLimiter } from "@/lib/rate-limit";
import type { RevivalEntry, RevivedRegistry } from "@/lib/revived/types";
import { createGraveyardServer, type ServerDeps } from "./server";
import { REGISTRY_UNAVAILABLE_MESSAGE, UNEXPECTED_MESSAGE } from "./tools/errors";

const SCAN_TIME = "2026-01-01T00:00:00.000Z";
const API = "https://api.github.com";
const ADVISORY_ID = "GHSA-aaaa-bbbb-cccc";

function packument(name: string, version = "1.0.0") {
  return {
    name,
    "dist-tags": { latest: version },
    versions: { [version]: { version } },
    time: {
      created: "2020-01-01T00:00:00.000Z",
      modified: "2025-06-01T00:00:00.000Z",
      [version]: "2025-06-01T00:00:00.000Z",
    },
    maintainers: [{ name: "a" }],
  };
}

/** npm and downloads responses for a package, plus a shared OSV response. */
function packageScript(name: string, version = "1.0.0"): TransportScript {
  return {
    [`https://registry.npmjs.org/${name}`]: { status: 200, body: packument(name, version) },
    [`https://api.npmjs.org/downloads/point/last-week/${name}`]: {
      status: 200,
      body: { downloads: 100 },
    },
  };
}

const ADVISORY_OSV = {
  status: 200,
  body: {
    vulns: [
      {
        id: ADVISORY_ID,
        summary: "Prototype pollution",
        database_specific: { severity: "HIGH" },
        affected: [
          {
            package: { ecosystem: "npm", name: "x" },
            ranges: [
              { type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.0.2" }] },
            ],
          },
        ],
      },
    ],
  },
} as const;

function entry(name: string, originalVersion: string, revivedVersion = "1.0.0"): RevivalEntry {
  return {
    package: name,
    originalVersion,
    revivedVersion,
    publishedName: `@exhume/${name}`,
    properties: 4,
    totalInputs: 400,
    cvesFixed: [{ id: "CVE-2024-0001", summary: "A fixed flaw" }],
    behaviorChanges: [],
    crew: [{ agent: "Archaeologist", firstEntryDate: "2026-01-01" }],
    testedAt: "2026-01-01T00:00:00.000Z",
    gitCommit: "a".repeat(40),
  };
}

const REGISTRY: RevivedRegistry = {
  entries: [entry("alpha", "2.0.1"), entry("beta", "0.2.1", "2.0.2")],
};

type Harness = {
  client: Client;
  counting: CountingTransport;
  call: (name: string, args: Record<string, unknown>) => Promise<CallResult>;
};

type CallResult = { isError: boolean; text: string };

const open: { client: Client; close: () => Promise<void> }[] = [];

async function connect(
  script: TransportScript,
  deps: Partial<ServerDeps> = {},
): Promise<Harness> {
  const counting = createCountingTransport(script);
  const server = createGraveyardServer({
    rateLimiter: createRateLimiter(),
    registry: REGISTRY,
    getToken: () => undefined,
    now: () => new Date(SCAN_TIME),
    deadlineMs: 5_000,
    transport: counting.transport,
    ...deps,
  });
  const client = new Client({ name: "server-test", version: "0.0.0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  open.push({
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  });

  const call = async (name: string, args: Record<string, unknown>): Promise<CallResult> => {
    const result = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { type: string; text: string }[];
    };
    expect(result.content).toHaveLength(1);
    expect(result.content[0]?.type).toBe("text");
    return { isError: result.isError === true, text: result.content[0]?.text ?? "" };
  };
  return { client, counting, call };
}

function json<T>(result: CallResult): T {
  expect(result.isError).toBe(false);
  return JSON.parse(result.text) as T;
}

type CompactCert = {
  name: string;
  resolvedVersion: string | null;
  verdict: string;
  graveState: string;
  vulnerabilities: unknown[];
};
type ScanBody = {
  scanTime: string;
  summary: {
    totalDependencies: number;
    dead: number;
    atRisk: number;
    unknown: number;
    healthy: number;
    revived: number;
    unscanned: number;
  };
  certificates: CompactCert[];
  unscanned: { name: string }[];
  rejected: unknown[];
  dataGaps: unknown[];
  notices: string[];
};
type DeathBody = {
  certificate: {
    name: string;
    resolvedVersion: string | null;
    verdict: string;
    specifiers: Record<string, string>;
    vulnerabilities: unknown[];
  };
  graveState: string;
  revival: { package: string; publishedName: string } | null;
  dataGaps: unknown[];
};
type CheckBody = {
  revived: boolean;
  entry: Record<string, unknown>;
  install: { dependencyLine: string; command: string };
};
type ListBody = { count: number; entries: { package: string }[] };

beforeEach(() => {
  clearCache();
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((o) => o.close()));
});

describe("tool listing", () => {
  it("lists exactly the four tools, each with a description and an object input schema", async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "check_revival",
      "death_certificate",
      "list_revived",
      "scan_manifest",
    ]);
    for (const tool of tools) {
      expect((tool.description ?? "").length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(Object.keys(byName.get("check_revival")?.inputSchema.properties ?? {}).sort()).toEqual([
      "name",
      "version",
    ]);
    expect(Object.keys(byName.get("scan_manifest")?.inputSchema.properties ?? {}).sort()).toEqual([
      "manifest",
      "repoUrl",
    ]);
  });
});

describe("scan_manifest", () => {
  it("scans a manifest text and returns grave states, summary, unscanned, and notices", async () => {
    const script: TransportScript = {
      ...packageScript("alpha", "2.0.1"),
      ...packageScript("plain"),
      "POST https://api.osv.dev/v1/query": ADVISORY_OSV,
    };
    const { call, counting } = await connect(script);
    const manifest = JSON.stringify({
      dependencies: { alpha: "2.0.1", plain: "1.0.0", local: "file:../local" },
    });

    const body = json<ScanBody>(await call("scan_manifest", { manifest }));

    expect(body.scanTime).toBe(SCAN_TIME);
    expect(body.certificates.map((c) => c.name).sort()).toEqual(["alpha", "plain"]);
    const alpha = body.certificates.find((c) => c.name === "alpha");
    const plain = body.certificates.find((c) => c.name === "plain");
    expect(alpha).toMatchObject({ resolvedVersion: "2.0.1", verdict: "at-risk", graveState: "revived" });
    expect(alpha?.vulnerabilities).toEqual([
      { id: ADVISORY_ID, severity: "high", fixedVersion: "2.0.2" },
    ]);
    expect(plain).toMatchObject({ resolvedVersion: "1.0.0", verdict: "at-risk", graveState: "at-risk" });

    expect(body.unscanned).toHaveLength(1);
    expect(body.unscanned[0]).toMatchObject({ name: "local" });
    expect(body.rejected).toEqual([]);
    expect(body.dataGaps).toEqual([]);
    expect(body.notices).toEqual([]);

    const s = body.summary;
    expect(s).toMatchObject({ totalDependencies: 3, revived: 1, atRisk: 1, unscanned: 1 });
    expect(s.unknown).toBe(0);
    expect(s.dead + s.atRisk + s.unknown + s.healthy + s.revived + s.unscanned).toBe(
      s.totalDependencies,
    );
    expect(counting.requests.length).toBeGreaterThan(0);
  });

  it("scans a repository URL through the scripted contents response", async () => {
    const script: TransportScript = {
      [`${API}/repos/acme/widgets/contents/package.json`]: {
        status: 200,
        body: JSON.stringify({ dependencies: { plain: "1.0.0" } }),
      },
      ...packageScript("plain"),
      "POST https://api.osv.dev/v1/query": { status: 200, body: {} },
    };
    const { call, counting } = await connect(script);

    const body = json<ScanBody>(await call("scan_manifest", { repoUrl: "https://github.com/acme/widgets" }));

    expect(body.certificates).toHaveLength(1);
    expect(body.certificates[0]).toMatchObject({ name: "plain", resolvedVersion: "1.0.0" });
    expect(body.summary.totalDependencies).toBe(1);
    expect(counting.count(`${API}/repos/acme/widgets/contents/package.json`)).toBe(1);
  });

  it("reports a missing repository as an error and keeps serving calls", async () => {
    const script: TransportScript = {
      [`${API}/repos/acme/ghost/contents/package.json`]: { status: 404 },
      [`${API}/repos/acme/ghost`]: { status: 404 },
    };
    const { call } = await connect(script);
    const result = await call("scan_manifest", { repoUrl: "https://github.com/acme/ghost" });
    expect(result).toEqual({ isError: true, text: "Repository not found or not public" });
    expect((await call("list_revived", {})).isError).toBe(false);
  });
});

describe("death_certificate", () => {
  it("returns the full certificate with its advisory", async () => {
    const script: TransportScript = {
      ...packageScript("pkg"),
      "POST https://api.osv.dev/v1/query": ADVISORY_OSV,
    };
    const { call } = await connect(script);

    const body = json<DeathBody>(await call("death_certificate", { name: "pkg", version: "1.0.0" }));

    expect(body.certificate.name).toBe("pkg");
    expect(body.certificate.resolvedVersion).toBe("1.0.0");
    expect(body.certificate.verdict).toBe("at-risk");
    expect(body.certificate.vulnerabilities).toEqual([
      { id: ADVISORY_ID, severity: "high", summary: "Prototype pollution", fixedVersion: "2.0.2" },
    ]);
    expect(body.graveState).toBe("at-risk");
    expect(body.revival).toBeNull();
    expect(body.dataGaps).toEqual([]);
  });

  it("includes the matching revival entry when the registry has one", async () => {
    const script: TransportScript = {
      ...packageScript("alpha", "2.0.1"),
      "POST https://api.osv.dev/v1/query": ADVISORY_OSV,
    };
    const { call } = await connect(script);
    const body = json<DeathBody>(await call("death_certificate", { name: "alpha", version: "2.0.1" }));
    expect(body.graveState).toBe("revived");
    expect(body.revival).toMatchObject({ package: "alpha", publishedName: "@exhume/alpha" });
  });

  it("keeps a null resolvedVersion when no published version matches the specifier", async () => {
    const script: TransportScript = {
      ...packageScript("pkg"),
      "POST https://api.osv.dev/v1/query": { status: 200, body: {} },
    };
    const { call } = await connect(script);
    const result = await call("death_certificate", { name: "pkg", version: "^9.0.0" });
    expect(result.isError).toBe(false);
    const body = json<DeathBody>(result);
    expect(body.certificate.resolvedVersion).toBeNull();
    expect(body.certificate.specifiers).toEqual({ runtime: "^9.0.0" });
    expect(body.revival).toBeNull();
  });
});

describe("unknown verdict through the server", () => {
  const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";
  const FAILING_REGISTRY: TransportScript = {
    "https://registry.npmjs.org/alpha": { status: 503 },
    "https://api.npmjs.org/downloads/point/last-week/alpha": { status: 200, body: { downloads: 100 } },
  };
  const NOT_FOUND_REGISTRY: TransportScript = {
    "https://registry.npmjs.org/alpha": { status: 404, body: { error: "Not found" } },
  };

  it("scan_manifest returns unknown for a failing registry, even for a package Exhume has a revival for", async () => {
    const { call } = await connect(FAILING_REGISTRY);
    const body = json<ScanBody>(
      await call("scan_manifest", { manifest: JSON.stringify({ dependencies: { alpha: "2.0.1" } }) }),
    );
    expect(body.certificates[0]).toMatchObject({ name: "alpha", verdict: "unknown", graveState: "unknown" });
    expect(body.summary).toMatchObject({ unknown: 1, healthy: 0, revived: 0 });
    expect(body.notices).toContain(
      "npm registry request failed, publish dates, deprecation status, and maintainer count unknown for 1 package",
    );
  });

  it("scan_manifest returns unknown with the not_found reason for a registry 404", async () => {
    const { call } = await connect(NOT_FOUND_REGISTRY);
    const body = json<ScanBody & { certificates: { verdictReason: string }[] }>(
      await call("scan_manifest", { manifest: JSON.stringify({ dependencies: { alpha: "2.0.1" } }) }),
    );
    expect(body.certificates[0]).toMatchObject({
      verdict: "unknown",
      graveState: "unknown",
      verdictReason: NOT_FOUND_REASON,
    });
    expect(body.summary.unknown).toBe(1);
  });

  it("death_certificate returns unknown for a failing registry and for a registry 404", async () => {
    const failing = await connect(FAILING_REGISTRY);
    const failed = json<DeathBody>(
      await failing.call("death_certificate", { name: "alpha", version: "2.0.1" }),
    );
    expect(failed.certificate.verdict).toBe("unknown");
    expect(failed.graveState).toBe("unknown");
    // No version resolved, so no revival can match.
    expect(failed.revival).toBeNull();
    expect(failed.dataGaps).toContainEqual({ source: "npm", cause: "error", affectedCount: 1 });

    clearCache();
    const missing = await connect(NOT_FOUND_REGISTRY);
    const absent = json<DeathBody & { certificate: { verdictReason: string } }>(
      await missing.call("death_certificate", { name: "alpha", version: "2.0.1" }),
    );
    expect(absent.certificate.verdict).toBe("unknown");
    expect(absent.certificate.verdictReason).toBe(NOT_FOUND_REASON);
    expect(absent.graveState).toBe("unknown");
    expect(absent.dataGaps).toContainEqual({ source: "npm", cause: "not_found", affectedCount: 1 });
  });
});

describe("check_revival", () => {
  it("returns the entry and install snippet on a hit", async () => {
    const { call, counting } = await connect({});
    const body = json<CheckBody>(await call("check_revival", { name: "alpha", version: "2.0.1" }));
    expect(body.revived).toBe(true);
    expect(body.entry).toMatchObject({
      package: "alpha",
      originalVersion: "2.0.1",
      revivedVersion: "1.0.0",
      publishedName: "@exhume/alpha",
      properties: 4,
      totalInputs: 400,
    });
    expect(body.install.dependencyLine).toContain("@exhume/alpha");
    expect(body.install.command).toContain("@exhume/alpha");
    expect(counting.requests).toHaveLength(0);
  });

  it("returns a non-error miss message", async () => {
    const { call } = await connect({});
    const result = await call("check_revival", { name: "alpha", version: "9.9.9" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toEqual({
      revived: false,
      message: "No revival available for alpha@9.9.9",
    });
  });
});

describe("list_revived", () => {
  it("lists every entry in registry order", async () => {
    const { call } = await connect({});
    const body = json<ListBody>(await call("list_revived", {}));
    expect(body.count).toBe(2);
    expect(body.entries.map((e) => e.package)).toEqual(["alpha", "beta"]);
    expect(body.entries[1]).toMatchObject({
      originalVersion: "0.2.1",
      revivedVersion: "2.0.2",
      publishedName: "@exhume/beta",
    });
  });

  it("states that nothing is revived for an empty registry", async () => {
    const { call } = await connect({}, { registry: { entries: [] } });
    const result = await call("list_revived", {});
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.text)).toEqual({
      count: 0,
      entries: [],
      message: "No packages have been revived yet",
    });
  });
});

describe("schema mismatches", () => {
  it("names the offending argument and keeps serving calls", async () => {
    const { call, counting } = await connect({});

    const badName = await call("check_revival", { name: 42, version: "1.0.0" });
    expect(badName.isError).toBe(true);
    expect(badName.text).toMatch(/\bname\b/);

    const badVersion = await call("death_certificate", { name: "pkg", version: 42 });
    expect(badVersion.isError).toBe(true);
    expect(badVersion.text).toMatch(/\bversion\b/);

    expect(counting.requests).toHaveLength(0);

    const after = await call("check_revival", { name: "alpha", version: "2.0.1" });
    expect(json<CheckBody>(after).revived).toBe(true);
  });
});

describe("degraded startup with a null registry", () => {
  it("returns the unavailable error from both offline tools", async () => {
    const { call } = await connect({}, { registry: null });
    expect(await call("check_revival", { name: "alpha", version: "2.0.1" })).toEqual({
      isError: true,
      text: REGISTRY_UNAVAILABLE_MESSAGE,
    });
    expect(await call("list_revived", {})).toEqual({
      isError: true,
      text: REGISTRY_UNAVAILABLE_MESSAGE,
    });
  });

  it("still scans against an empty registry", async () => {
    const script: TransportScript = {
      ...packageScript("alpha", "2.0.1"),
      "POST https://api.osv.dev/v1/query": ADVISORY_OSV,
    };
    const { call } = await connect(script, { registry: null });
    const body = json<ScanBody>(await call("scan_manifest", { manifest: JSON.stringify({ dependencies: { alpha: "2.0.1" } }) }));
    expect(body.certificates).toHaveLength(1);
    expect(body.certificates[0]).toMatchObject({ name: "alpha", verdict: "at-risk", graveState: "at-risk" });
    expect(body.summary.revived).toBe(0);
  });
});

describe("unexpected failures", () => {
  it("returns only the fixed message when createClients throws, then keeps serving", async () => {
    const { call } = await connect(
      {},
      {
        createClients: () => {
          throw new Error("boom at C:\\secret\\path with ghp_token");
        },
      },
    );
    const manifest = JSON.stringify({ dependencies: { alpha: "2.0.1" } });
    expect(await call("scan_manifest", { manifest })).toEqual({
      isError: true,
      text: "Something went wrong while scanning, please try again",
    });
    expect(UNEXPECTED_MESSAGE).toBe("Something went wrong while scanning, please try again");

    const certificate = await call("death_certificate", { name: "alpha", version: "2.0.1" });
    expect(certificate).toEqual({ isError: true, text: UNEXPECTED_MESSAGE });

    expect((await call("list_revived", {})).isError).toBe(false);
  });
});
