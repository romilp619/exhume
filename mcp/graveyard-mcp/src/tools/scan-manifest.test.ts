import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeEach, describe, expect, it } from "vitest";
import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { MANIFEST_MESSAGES } from "@/lib/manifest-pipeline";
import { createRateLimiter } from "@/lib/rate-limit";
import type { RevivedRegistry } from "@/lib/revived/types";
import type { DeathCertificate, ScanResult } from "@/lib/types";
import type { ToolContext } from "../tool-context";
import { isToolError, type ToolResult } from "./errors";
import {
  EXACTLY_ONE_MESSAGE,
  mapScanManifest,
  register,
  SCAN_MANIFEST_DESCRIPTION,
  shapeScanManifest,
} from "./scan-manifest";

const API = "https://api.github.com";
const emptyRegistry: RevivedRegistry = { entries: [] };

function certificate(overrides: Partial<DeathCertificate> = {}): DeathCertificate {
  return {
    name: "left-pad",
    kinds: ["runtime"],
    specifiers: { runtime: "1.3.0" },
    resolvedVersion: "1.3.0",
    latestVersion: "1.3.0",
    lastPublish: null,
    lastPushDate: null,
    vulnerabilities: [
      { id: "GHSA-1", severity: "high", summary: "bad", fixedVersion: null },
    ],
    packageDeprecated: true,
    packageDeprecationMessage: "use String.prototype.padStart",
    versionDeprecated: true,
    versionDeprecationMessage: null,
    archived: null,
    weeklyDownloads: null,
    maintainerCount: null,
    deadScore: 80,
    scoreReasons: ["deprecated"],
    unknownSignals: [],
    verdict: "dead",
    verdictReason: "Deprecated",
    sources: { npm: "ok", downloads: "ok", osv: "ok", github: "rate_limited" },
    ...overrides,
  };
}

describe("mapScanManifest", () => {
  it("names a non-object argument and non-string fields", () => {
    expect(mapScanManifest(null)).toHaveProperty("message");
    expect(mapScanManifest([])).toHaveProperty("message");
    expect(mapScanManifest({ manifest: 1 })).toEqual({ message: "manifest must be a string" });
    expect(mapScanManifest({ repoUrl: {} })).toEqual({ message: "repoUrl must be a string" });
  });

  it("requires exactly one of manifest and repoUrl", () => {
    expect(mapScanManifest({})).toEqual({ message: EXACTLY_ONE_MESSAGE });
    expect(mapScanManifest({ manifest: "{}", repoUrl: "https://github.com/a/b" })).toEqual({
      message: EXACTLY_ONE_MESSAGE,
    });
  });

  it("surfaces the manifest failure and the repo URL reason", () => {
    const bad = mapScanManifest({ manifest: "not json" });
    expect(isToolError(bad)).toBe(true);
    const badUrl = mapScanManifest({ repoUrl: "https://evil.example.com/a/b" });
    expect(isToolError(badUrl)).toBe(true);
  });

  it("returns the exact validateRepoUrl reason for an invalid repository URL", () => {
    expect(mapScanManifest({ repoUrl: "https://evil.example.com/a/b" })).toEqual({
      message: "Only github.com repositories are accepted",
    });
    expect(mapScanManifest({ repoUrl: "http://github.com/a/b" })).toEqual({
      message: "Only https URLs are accepted",
    });
    expect(mapScanManifest({ repoUrl: "https://github.com/a" })).toEqual({
      message: "The repository URL must include an owner and a repository name",
    });
  });

  it("returns the pipeline message for an oversized manifest", () => {
    const oversized = "x".repeat(512 * 1024 + 1);
    expect(mapScanManifest({ manifest: oversized })).toEqual({
      message: "The uploaded file is larger than the 512 KiB limit",
    });
  });

  it("returns the pipeline message for an empty manifest text", () => {
    expect(mapScanManifest({ manifest: "" })).toEqual({
      message: "The uploaded file is empty",
    });
  });

  it("returns the pipeline message for more than 300 dependencies", () => {
    const dependencies: Record<string, string> = {};
    for (let i = 0; i < 301; i += 1) dependencies[`pkg-${i}`] = "1.0.0";
    expect(mapScanManifest({ manifest: JSON.stringify({ dependencies }) })).toEqual({
      message: MANIFEST_MESSAGES.too_many_dependencies,
    });
  });

  it("accepts a manifest text and a repository URL", () => {
    const m = mapScanManifest({ manifest: JSON.stringify({ dependencies: { "left-pad": "1.3.0" } }) });
    expect(m).toMatchObject({ source: "manifest" });
    const r = mapScanManifest({ repoUrl: "https://github.com/acme/widgets" });
    expect(r).toEqual({ source: "repo", ref: { owner: "acme", repo: "widgets" } });
  });
});

describe("shapeScanManifest", () => {
  const result: ScanResult = {
    scanTime: "2025-01-01T00:00:00.000Z",
    certificates: [certificate(), certificate({ name: "ok-pkg", verdict: "healthy", resolvedVersion: "2.0.0" })],
    unscanned: [],
    rejected: [{ name: "x", reason: "bad" }],
    summary: {
      totalDependencies: 2,
      dead: 1,
      atRisk: 0,
      unknown: 0,
      healthy: 1,
      unscanned: 0,
      vulnerabilityTotal: 1,
      vulnerabilityTotalIsMinimum: false,
    },
    dataGaps: [{ source: "github", cause: "rate_limited", affectedCount: 2 }],
  };

  it("copies fields in order and adds notices", () => {
    const shaped = shapeScanManifest(result, emptyRegistry);
    expect(shaped.scanTime).toBe(result.scanTime);
    expect(shaped.certificates.map((c) => c.name)).toEqual(["left-pad", "ok-pkg"]);
    expect(shaped.certificates[0]).toEqual({
      name: "left-pad",
      resolvedVersion: "1.3.0",
      verdict: "dead",
      graveState: "dead",
      deadScore: 80,
      verdictReason: "Deprecated",
      scoreReasons: ["deprecated"],
      vulnerabilities: [{ id: "GHSA-1", severity: "high", fixedVersion: null }],
    });
    expect(shaped.summary).toMatchObject({ dead: 1, healthy: 1, revived: 0, totalDependencies: 2 });
    expect(shaped.rejected).toEqual(result.rejected);
    expect(shaped.dataGaps).toEqual(result.dataGaps);
    expect(shaped.notices).toHaveLength(1);
    expect(shaped.notices[0]).toContain("GitHub");
  });

  it("states the GitHub rate-limit data gap as a plain-text notice", () => {
    const shaped = shapeScanManifest(result, emptyRegistry);
    expect(shaped.notices).toEqual([
      "GitHub rate limit reached, archived status and last push date unknown for 2 packages",
    ]);
  });

  it("keeps a null resolved version and one notice per data gap", () => {
    const unresolved: ScanResult = {
      ...result,
      certificates: [certificate({ resolvedVersion: null, verdict: "healthy" })],
      dataGaps: [
        { source: "github", cause: "rate_limited", affectedCount: 1 },
        { source: "osv", cause: "timeout", affectedCount: 1 },
      ],
    };
    const shaped = shapeScanManifest(unresolved, emptyRegistry);
    expect(shaped.certificates[0]?.resolvedVersion).toBeNull();
    expect(shaped.certificates[0]?.graveState).toBe("healthy");
    expect(shaped.notices).toHaveLength(2);
    expect(shaped.notices[0]).toBe(
      "GitHub rate limit reached, archived status and last push date unknown for 1 package",
    );
  });
});

describe("register", () => {
  beforeEach(() => clearCache());

  type Handler = (args: unknown) => Promise<ToolResult>;

  function setup(script: Parameters<typeof createCountingTransport>[0]): {
    handler: Handler;
    counting: ReturnType<typeof createCountingTransport>;
  } {
    const counting = createCountingTransport(script);
    const ctx: ToolContext = {
      rateLimiter: createRateLimiter(),
      registry: null,
      getToken: () => undefined,
      now: () => new Date("2025-01-01T00:00:00.000Z"),
      deadlineMs: 5_000,
      createClients: ({ token, signal }) =>
        createClientBundle({ transport: counting.transport, token, signal }),
    };
    let handler: Handler | undefined;
    const server = {
      registerTool: (_name: string, _config: unknown, h: Handler) => {
        handler = h;
      },
    } as unknown as McpServer;
    register(server, ctx);
    if (handler === undefined) throw new Error("handler not registered");
    return { handler, counting };
  }

  it("makes no request for an invalid call", async () => {
    const { handler, counting } = setup({});
    const result = await handler({});
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toBe(EXACTLY_ONE_MESSAGE);
    expect(counting.requests).toHaveLength(0);
  });

  it("makes no request for an invalid repository URL and returns its reason", async () => {
    const { handler, counting } = setup({});
    const result = await handler({ repoUrl: "https://evil.example.com/a/b" });
    expect(result).toEqual({
      content: [{ type: "text", text: "Only github.com repositories are accepted" }],
      isError: true,
    });
    expect(counting.requests).toHaveLength(0);
  });

  it("makes no request for an oversized manifest and returns the pipeline message", async () => {
    const { handler, counting } = setup({});
    const result = await handler({ manifest: "x".repeat(512 * 1024 + 1) });
    expect(result).toEqual({
      content: [{ type: "text", text: "The uploaded file is larger than the 512 KiB limit" }],
      isError: true,
    });
    expect(counting.requests).toHaveLength(0);
  });

  it("maps a missing repository to the pipeline message", async () => {
    const { handler } = setup({
      [`${API}/repos/acme/ghost/contents/package.json`]: { status: 404 },
      [`${API}/repos/acme/ghost`]: { status: 404 },
    });
    const result = await handler({ repoUrl: "https://github.com/acme/ghost" });
    expect(result).toEqual({
      content: [{ type: "text", text: MANIFEST_MESSAGES.repo_not_found }],
      isError: true,
    });
  });

  it("scans an empty manifest without a network request", async () => {
    const { handler, counting } = setup({});
    const result = await handler({ manifest: JSON.stringify({ name: "demo" }) });
    expect(result.isError).toBeUndefined();
    const body = JSON.parse(result.content[0]?.text ?? "{}") as { certificates: unknown[] };
    expect(body.certificates).toEqual([]);
    expect(counting.requests).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Bug condition exploration: a failed or empty npm lookup must not read as healthy.

describe("scan_manifest with an npm lookup that returned no data", () => {
  beforeEach(() => clearCache());

  type Handler = (args: unknown) => Promise<ToolResult>;

  type UnknownBody = {
    certificates: Array<{ name: string; verdict: string; graveState: string; verdictReason: string }>;
    summary: { unknown?: number; healthy: number };
    notices: string[];
  };

  function handlerFor(script: Parameters<typeof createCountingTransport>[0]): Handler {
    const counting = createCountingTransport(script);
    const ctx: ToolContext = {
      rateLimiter: createRateLimiter(),
      registry: null,
      getToken: () => undefined,
      now: () => new Date("2025-01-01T00:00:00.000Z"),
      deadlineMs: 5_000,
      createClients: ({ token, signal }) =>
        createClientBundle({ transport: counting.transport, token, signal }),
    };
    let handler: Handler | undefined;
    const server = {
      registerTool: (_name: string, _config: unknown, h: Handler) => {
        handler = h;
      },
    } as unknown as McpServer;
    register(server, ctx);
    if (handler === undefined) throw new Error("handler not registered");
    return handler;
  }

  const MANIFEST = JSON.stringify({ dependencies: { pkg: "1.0.0" } });

  async function scan(script: Parameters<typeof createCountingTransport>[0]): Promise<UnknownBody> {
    const result = await handlerFor(script)({ manifest: MANIFEST });
    expect(result.isError).toBeUndefined();
    return JSON.parse(result.content[0]?.text ?? "{}") as UnknownBody;
  }

  it("returns verdict and graveState unknown, and counts it apart, when the registry fails", async () => {
    const body = await scan({
      "https://registry.npmjs.org/pkg": { status: 503 },
      "https://api.npmjs.org/downloads/point/last-week/pkg": { status: 200, body: { downloads: 100 } },
    });

    const certificate = body.certificates[0];
    expect(certificate).toBeDefined();
    expect<string>(certificate?.verdict ?? "").toBe("unknown");
    expect<string>(certificate?.graveState ?? "").toBe("unknown");
    expect(body.summary.unknown).toBe(1);
    expect(body.summary.healthy).toBe(0);
    expect(body.notices).toContain(
      "npm registry request failed, publish dates, deprecation status, and maintainer count unknown for 1 package",
    );
  });

  it("returns verdict and graveState unknown with the not_found reason when the registry answers 404", async () => {
    const body = await scan({
      "https://registry.npmjs.org/pkg": { status: 404, body: { error: "Not found" } },
    });

    const certificate = body.certificates[0];
    expect(certificate).toBeDefined();
    expect<string>(certificate?.verdict ?? "").toBe("unknown");
    expect<string>(certificate?.graveState ?? "").toBe("unknown");
    expect(certificate?.verdictReason).toBe(
      "Not found on the npm registry (private, removed or misspelled package)",
    );
    expect(body.summary.unknown).toBe(1);
    expect(body.summary.healthy).toBe(0);
    expect(body.notices).toContain(
      "npm registry package not found, publish dates, deprecation status, and maintainer count unknown for 1 package",
    );
  });

  it("states in its description that a failed or 404 npm lookup is reported as unknown", () => {
    expect(SCAN_MANIFEST_DESCRIPTION).toContain("`unknown`");
    expect(SCAN_MANIFEST_DESCRIPTION).toContain("never `healthy`");
  });
});
