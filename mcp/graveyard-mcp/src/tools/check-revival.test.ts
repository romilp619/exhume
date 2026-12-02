import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";
import { buildInstallSnippet } from "@/lib/revived/install-snippet";
import type { RevivalEntry, RevivedRegistry } from "@/lib/revived/types";
import type { ToolContext } from "../tool-context";
import { REGISTRY_UNAVAILABLE_MESSAGE } from "./errors";
import { isExactVersion, mapCheckRevival, register, shapeCheckRevival } from "./check-revival";

const entry: RevivalEntry = {
  package: "ip",
  originalVersion: "2.0.1",
  revivedVersion: "2.0.2",
  publishedName: "@exhume/ip",
  properties: 3,
  totalInputs: 300,
  cvesFixed: [{ id: "GHSA-aaaa-bbbb-cccc", summary: "SSRF" }],
  behaviorChanges: [],
  crew: [{ agent: "Archaeologist", firstEntryDate: "2025-01-01" }],
  testedAt: "2025-01-02T00:00:00.000Z",
  gitCommit: "a".repeat(40),
};
const registry: RevivedRegistry = { entries: [entry] };

describe("isExactVersion", () => {
  it("accepts normalized versions and rejects ranges, prefixes, and tags", () => {
    expect(isExactVersion("1.3.0")).toBe(true);
    expect(isExactVersion("2.0.0-beta.1")).toBe(true);
    for (const v of ["^1.3.0", "v1.3.0", "=1.3.0", "1.x", "latest", " 1.3.0", ""]) {
      expect(isExactVersion(v)).toBe(false);
    }
  });
});

describe("mapCheckRevival", () => {
  it("names the offending argument", () => {
    expect(mapCheckRevival(null)).toMatchObject({ message: expect.any(String) });
    expect(mapCheckRevival({ version: "1.0.0" })).toEqual({ message: "name must be a string" });
    expect(mapCheckRevival({ name: "ip", version: 1 })).toEqual({ message: "version must be a string" });
  });

  it("reports the package-name reason and the exact-version message", () => {
    expect(mapCheckRevival({ name: "", version: "1.0.0" })).toEqual({
      message: "Package name must not be empty",
    });
    expect(mapCheckRevival({ name: "ip", version: "^1.0.0" })).toEqual({
      message: "An exact version is required, for example 1.3.0",
    });
  });

  it("returns the request when valid", () => {
    expect(mapCheckRevival({ name: "ip", version: "2.0.1" })).toEqual({ name: "ip", version: "2.0.1" });
  });
});

describe("shapeCheckRevival", () => {
  it("returns the entry fields and install snippet on a hit", () => {
    const result = shapeCheckRevival(registry, "ip", "2.0.1");
    expect(result).toEqual({ revived: true, entry, install: buildInstallSnippet(entry) });
  });

  it("returns the not-available sentence on a miss", () => {
    expect(shapeCheckRevival(registry, "ip", "2.0.0")).toEqual({
      revived: false,
      message: "No revival available for ip@2.0.0",
    });
  });
});

async function connect(ctxRegistry: RevivedRegistry | null) {
  const rateLimiter = { check: vi.fn() };
  const createClients = vi.fn();
  const ctx = { rateLimiter, registry: ctxRegistry, createClients } as unknown as ToolContext;
  const server = new McpServer({ name: "t", version: "0" });
  register(server, ctx);
  const client = new Client({ name: "c", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, rateLimiter, createClients };
}

describe("check_revival registration", () => {
  it("serves a hit and a miss as non-error results without touching limiter or clients", async () => {
    const { client, rateLimiter, createClients } = await connect(registry);
    const hit = await client.callTool({ name: "check_revival", arguments: { name: "ip", version: "2.0.1" } });
    const miss = await client.callTool({ name: "check_revival", arguments: { name: "ip", version: "9.9.9" } });
    expect(hit.isError).toBeFalsy();
    expect(miss.isError).toBeFalsy();
    expect(JSON.parse((miss.content as { text: string }[])[0]!.text)).toEqual({
      revived: false,
      message: "No revival available for ip@9.9.9",
    });
    expect(JSON.stringify(rateLimiter.check.mock.calls)).toBe("[]");
    expect(createClients).not.toHaveBeenCalled();
  });

  it("returns a Tool_Error for a non-exact version and for a null registry", async () => {
    const { client } = await connect(registry);
    const bad = await client.callTool({ name: "check_revival", arguments: { name: "ip", version: "^2.0.1" } });
    expect(bad.isError).toBe(true);
    const { client: client2 } = await connect(null);
    const down = await client2.callTool({ name: "check_revival", arguments: { name: "ip", version: "2.0.1" } });
    expect(down.isError).toBe(true);
    expect((down.content as { text: string }[])[0]!.text).toBe(REGISTRY_UNAVAILABLE_MESSAGE);
  });
});
