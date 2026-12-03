import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { beforeEach, describe, expect, it } from "vitest";
import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport, type TransportScript } from "@/lib/clients/counting-transport";
import { createRateLimiter } from "@/lib/rate-limit";
import type { RevivedRegistry } from "@/lib/revived/types";
import type { ToolContext } from "../tool-context";
import { isToolError, type ToolResult } from "./errors";
import {
  DEATH_CERTIFICATE_DESCRIPTION,
  mapDeathCertificate,
  register,
  REGISTRY_VERSION_MESSAGE,
} from "./death-certificate";

beforeEach(() => {
  clearCache();
});

describe("mapDeathCertificate", () => {
  it("accepts a valid name with a version, range, or dist-tag", () => {
    for (const version of ["1.2.3", "^1.0.0", "latest", "*"]) {
      expect(mapDeathCertificate({ name: "left-pad", version })).toEqual({ name: "left-pad", version });
    }
  });

  it("names the offending argument for non-object and non-string input", () => {
    expect(mapDeathCertificate(null)).toMatchObject({ message: expect.any(String) });
    expect(mapDeathCertificate({ name: 1, version: "1.0.0" })).toEqual({ message: "name must be a string" });
    expect(mapDeathCertificate({ name: "a", version: 2 })).toEqual({ message: "version must be a string" });
    expect(mapDeathCertificate({ name: "a" })).toEqual({ message: "version must be a string" });
  });

  it("returns the validatePackageName reason for a bad name", () => {
    const mapped = mapDeathCertificate({ name: "Bad Name", version: "1.0.0" });
    expect(isToolError(mapped)).toBe(true);
    expect(mapped).not.toEqual({ message: REGISTRY_VERSION_MESSAGE });
  });

  it("returns the exact validatePackageName reason for a bad name", () => {
    expect(mapDeathCertificate({ name: "Bad Name", version: "1.0.0" })).toEqual({
      message: "Package name must contain only URL-safe characters",
    });
    expect(mapDeathCertificate({ name: "", version: "1.0.0" })).toEqual({
      message: "Package name must not be empty",
    });
    expect(mapDeathCertificate({ name: "a".repeat(215), version: "1.0.0" })).toEqual({
      message: "Package name must be at most 214 characters",
    });
  });

  it("checks the name before the version", () => {
    expect(mapDeathCertificate({ name: "Bad Name", version: "file:../a" })).toEqual({
      message: "Package name must contain only URL-safe characters",
    });
  });

  it("rejects each non-registry specifier form with the registry-version message", () => {
    for (const version of ["file:../a", "git+https://github.com/a/b.git", "github:a/b", "workspace:*", "npm:other@1.0.0", "https://example.com/a.tgz", "a/b"]) {
      expect(mapDeathCertificate({ name: "a", version })).toEqual({ message: REGISTRY_VERSION_MESSAGE });
    }
  });

  // Documents current behavior. Requirement 5.4 rejects an "empty" version; a
  // whitespace-only string is not empty, and classifySpecifier trims it to "" and
  // classes it as a registry specifier, so the mapper accepts it today. This does
  // not contradict 5.4, but it is not a deliberate product decision either.
  it("currently accepts a whitespace-only version (not empty, so not rejected by Req 5.4)", () => {
    expect(mapDeathCertificate({ name: "a", version: " " })).toEqual({ name: "a", version: " " });
  });

  it("rejects empty, over-long, and non-registry versions", () => {
    const expected = { message: REGISTRY_VERSION_MESSAGE };
    expect(mapDeathCertificate({ name: "a", version: "" })).toEqual(expected);
    expect(mapDeathCertificate({ name: "a", version: "1".repeat(257) })).toEqual(expected);
    expect(mapDeathCertificate({ name: "a", version: "file:../a" })).toEqual(expected);
    expect(mapDeathCertificate({ name: "a", version: "1".repeat(256) })).toEqual({
      name: "a",
      version: "1".repeat(256),
    });
  });
});

// ---------------------------------------------------------------------------
// register

type Handler = (args: unknown) => Promise<ToolResult>;

function captureHandler(ctx: ToolContext): Handler {
  let captured: Handler | undefined;
  const server = {
    registerTool: (_name: string, _config: unknown, handler: Handler) => {
      captured = handler;
    },
  } as unknown as McpServer;
  register(server, ctx);
  if (captured === undefined) throw new Error("handler not registered");
  return captured;
}

const packument = {
  name: "pkg",
  "dist-tags": { latest: "1.0.0" },
  versions: { "1.0.0": { version: "1.0.0" } },
  time: { created: "2020-01-01T00:00:00.000Z", modified: "2025-06-01T00:00:00.000Z", "1.0.0": "2025-06-01T00:00:00.000Z" },
  maintainers: [{ name: "a" }],
};

const SCRIPT: TransportScript = {
  "https://registry.npmjs.org/pkg": { status: 200, body: packument },
  "https://api.npmjs.org/downloads/point/last-week/pkg": { status: 200, body: { downloads: 100 } },
  "POST https://api.osv.dev/v1/query": { status: 200, body: {} },
};

function contextWith(
  script: TransportScript,
  registry: RevivedRegistry | null,
): { ctx: ToolContext; requests: () => number } {
  const counting = createCountingTransport(script);
  const ctx: ToolContext = {
    rateLimiter: createRateLimiter(),
    registry,
    getToken: () => undefined,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    deadlineMs: 5_000,
    createClients: ({ token, signal }) =>
      createClientBundle({
        transport: counting.transport,
        signal,
        ...(token !== undefined ? { token } : {}),
      }),
  };
  return { ctx, requests: () => counting.requests.length };
}

describe("death_certificate tool", () => {
  it("returns the certificate, grave state, null revival, and data gaps", async () => {
    const { ctx } = contextWith(SCRIPT, null);
    const result = await captureHandler(ctx)({ name: "pkg", version: "1.0.0" });
    expect(result.isError).toBeUndefined();
    const body = JSON.parse(result.content[0]!.text) as {
      certificate: { name: string; resolvedVersion: string | null; verdict: string };
      graveState: string;
      revival: unknown;
      dataGaps: unknown[];
    };
    expect(body.certificate.name).toBe("pkg");
    expect(body.certificate.resolvedVersion).toBe("1.0.0");
    expect(body.graveState).toBe(body.certificate.verdict);
    expect(body.revival).toBeNull();
    expect(Array.isArray(body.dataGaps)).toBe(true);
  });

  it("keeps a null resolvedVersion when no published version matches", async () => {
    const { ctx } = contextWith(SCRIPT, { entries: [] });
    const result = await captureHandler(ctx)({ name: "pkg", version: "^9.0.0" });
    const body = JSON.parse(result.content[0]!.text) as { certificate: { resolvedVersion: string | null } };
    expect(body.certificate.resolvedVersion).toBeNull();
  });

  it("reports a GitHub rate limit as a data gap on the certificate result", async () => {
    const { ctx } = contextWith(
      {
        ...SCRIPT,
        "https://registry.npmjs.org/pkg": {
          status: 200,
          body: { ...packument, repository: { type: "git", url: "git+https://github.com/acme/pkg.git" } },
        },
        "https://api.github.com/repos/acme/pkg": { status: 429 },
        "https://api.github.com/repos/acme/pkg/commits": { status: 429 },
      },
      null,
    );
    const result = await captureHandler(ctx)({ name: "pkg", version: "1.0.0" });
    expect(result.isError).toBeUndefined();
    const body = JSON.parse(result.content[0]!.text) as {
      certificate: { resolvedVersion: string | null };
      dataGaps: { source: string; cause: string; affectedCount: number }[];
    };
    expect(body.certificate.resolvedVersion).toBe("1.0.0");
    expect(body.dataGaps).toContainEqual({ source: "github", cause: "rate_limited", affectedCount: 1 });
  });

  it("makes zero requests for a bad package name and returns its reason", async () => {
    const { ctx, requests } = contextWith(SCRIPT, null);
    const result = await captureHandler(ctx)({ name: "Bad Name", version: "1.0.0" });
    expect(result).toEqual({
      content: [{ type: "text", text: "Package name must contain only URL-safe characters" }],
      isError: true,
    });
    expect(requests()).toBe(0);
  });

  it("makes zero requests for a 257-character version", async () => {
    const { ctx, requests } = contextWith(SCRIPT, null);
    const result = await captureHandler(ctx)({ name: "pkg", version: "1".repeat(257) });
    expect(result).toEqual({ content: [{ type: "text", text: REGISTRY_VERSION_MESSAGE }], isError: true });
    expect(requests()).toBe(0);
  });

  it("makes zero requests for an invalid version", async () => {
    const { ctx, requests } = contextWith(SCRIPT, null);
    const result = await captureHandler(ctx)({ name: "pkg", version: "file:../pkg" });
    expect(result).toEqual({ content: [{ type: "text", text: REGISTRY_VERSION_MESSAGE }], isError: true });
    expect(requests()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Bug condition exploration: a failed or empty npm lookup must not read as healthy.

describe("death_certificate with an npm lookup that returned no data", () => {
  type UnknownBody = {
    certificate: { verdict: string; verdictReason: string; resolvedVersion: string | null };
    graveState: string;
  };

  async function run(script: TransportScript): Promise<UnknownBody> {
    const { ctx } = contextWith(script, null);
    const result = await captureHandler(ctx)({ name: "pkg", version: "1.0.0" });
    expect(result.isError).toBeUndefined();
    return JSON.parse(result.content[0]!.text) as UnknownBody;
  }

  it("returns verdict and graveState unknown when the registry fails", async () => {
    const body = await run({
      ...SCRIPT,
      "https://registry.npmjs.org/pkg": { status: 503 },
    });

    expect(body.certificate.resolvedVersion).toBeNull();
    expect<string>(body.certificate.verdict).toBe("unknown");
    expect<string>(body.graveState).toBe("unknown");
  });

  it("returns verdict and graveState unknown with the not_found reason when the registry answers 404", async () => {
    const body = await run({
      "https://registry.npmjs.org/pkg": { status: 404, body: { error: "Not found" } },
    });

    expect<string>(body.certificate.verdict).toBe("unknown");
    expect<string>(body.graveState).toBe("unknown");
    expect(body.certificate.verdictReason).toBe(
      "Not found on the npm registry (private, removed or misspelled package)",
    );
  });

  it("states in its description that verdict and graveState can be unknown", () => {
    expect(DEATH_CERTIFICATE_DESCRIPTION).toContain("`unknown`");
    expect(DEATH_CERTIFICATE_DESCRIPTION).toContain("not a health score");
  });
});
