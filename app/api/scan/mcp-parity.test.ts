/**
 * Parity test: the web Scan_Handler and the Graveyard MCP `scan_manifest` tool
 * must return the same verdicts for the same manifest.
 *
 * It lives next to the Scan_Handler so nothing under `mcp/graveyard-mcp/` has to
 * import from `app/`. Both sides run over their own fresh counting transport
 * built from one script, with the same fixed Scan_Time, so nothing touches the
 * network.
 *
 * Requirements: 4.7, 14.7, 14.9, 14.10.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";

import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import {
  createCountingTransport,
  type CountingTransport,
  type Transport,
  type TransportScript,
} from "@/lib/clients/counting-transport";
import { createRateLimiter } from "@/lib/rate-limit";
import { parseRegistryResult } from "@/lib/revived/registry";
import type { RevivedRegistry } from "@/lib/revived/types";
import { createGraveyardServer } from "@/mcp/graveyard-mcp/src/server";

import { createScanHandler } from "./handler";

// ---------------------------------------------------------------------------
// Fixtures

const SCAN_TIME = new Date("2026-03-01T12:00:00.000Z");
const OSV_QUERY = "https://api.osv.dev/v1/query";

const DEAD = "dead-dep";
const RISKY = "risky-dep";
const HEALTHY = "healthy-dep";
/** Registry request fails (HTTP 503), so the npm lookup yields no data. */
const FAILING = "failing-dep";
/** Registry answers 404, so nothing is published under the name. */
const MISSING = "missing-dep";
const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";
/** Present in the generated revived registry at 2.0.1, so its Grave_State is revived. */
const REVIVED = "ip";

const RECENT = "2026-02-01T00:00:00.000Z";

function packument(
  version: string,
  options: { deprecated?: string } = {},
): Record<string, unknown> {
  return {
    "dist-tags": { latest: version },
    versions: {
      [version]: options.deprecated === undefined ? {} : { deprecated: options.deprecated },
    },
    time: { created: "2020-01-01T00:00:00.000Z", modified: RECENT, [version]: RECENT },
    maintainers: [{ name: "a" }, { name: "b" }],
  };
}

function advisory(id: string, fixed: string | null): Record<string, unknown> {
  const events: Record<string, string>[] = [{ introduced: "0" }];
  if (fixed !== null) events.push({ fixed });
  return {
    id,
    summary: `Advisory ${id}`,
    database_specific: { severity: "HIGH" },
    affected: [{ package: { ecosystem: "npm" }, ranges: [{ type: "SEMVER", events }] }],
  };
}

/**
 * OSV is one URL for every package, so the scripted body has to depend on the
 * queried name. This wrapper routes each POST to its own script key
 * (`POST <osv url>#<name>`) and forwards everything else untouched. Both sides
 * get the same wrapper over the same script.
 */
function scriptedTransport(script: TransportScript): {
  counting: CountingTransport;
  transport: Transport;
} {
  const counting = createCountingTransport(script);
  const transport: Transport = (input, init) => {
    const url = String(input);
    if (url === OSV_QUERY && typeof init?.body === "string") {
      const parsed: unknown = JSON.parse(init.body);
      const pkg =
        typeof parsed === "object" && parsed !== null
          ? (parsed as { package?: { name?: unknown } }).package
          : undefined;
      if (typeof pkg?.name === "string") return counting.transport(`${url}#${pkg.name}`, init);
    }
    return counting.transport(input, init);
  };
  return { counting, transport };
}

const SCRIPT: TransportScript = {
  [`https://registry.npmjs.org/${DEAD}`]: {
    status: 200,
    body: packument("1.0.0", { deprecated: "no longer maintained" }),
  },
  [`https://registry.npmjs.org/${RISKY}`]: { status: 200, body: packument("1.0.0") },
  [`https://registry.npmjs.org/${HEALTHY}`]: { status: 200, body: packument("1.0.0") },
  [`https://registry.npmjs.org/${REVIVED}`]: { status: 200, body: packument("2.0.1") },
  [`https://registry.npmjs.org/${FAILING}`]: { status: 503 },
  [`https://registry.npmjs.org/${MISSING}`]: { status: 404, body: { error: "Not found" } },

  [`https://api.npmjs.org/downloads/point/last-week/${DEAD}`]: { status: 200, body: { downloads: 5000 } },
  [`https://api.npmjs.org/downloads/point/last-week/${RISKY}`]: { status: 200, body: { downloads: 5000 } },
  [`https://api.npmjs.org/downloads/point/last-week/${HEALTHY}`]: { status: 200, body: { downloads: 5000 } },
  [`https://api.npmjs.org/downloads/point/last-week/${REVIVED}`]: { status: 200, body: { downloads: 5000 } },
  [`https://api.npmjs.org/downloads/point/last-week/${FAILING}`]: { status: 200, body: { downloads: 5000 } },

  [`POST ${OSV_QUERY}#${DEAD}`]: { status: 200, body: {} },
  [`POST ${OSV_QUERY}#${RISKY}`]: { status: 200, body: { vulns: [advisory("GHSA-risk-0001", "1.0.1")] } },
  [`POST ${OSV_QUERY}#${HEALTHY}`]: { status: 200, body: {} },
  [`POST ${OSV_QUERY}#${REVIVED}`]: {
    status: 200,
    body: { vulns: [advisory("GHSA-2p57-rm9w-gvfp", null)] },
  },
};

const MANIFEST_TEXT = JSON.stringify({
  dependencies: {
    [DEAD]: "^1.0.0",
    [RISKY]: "^1.0.0",
    [HEALTHY]: "^1.0.0",
    [REVIVED]: "2.0.1",
    [FAILING]: "^1.0.0",
    [MISSING]: "^1.0.0",
  },
});

function loadRevivedRegistry(): RevivedRegistry {
  const text = readFileSync(
    path.join(process.cwd(), "lib", "revived", "registry.generated.json"),
    "utf-8",
  );
  const parsed = parseRegistryResult(text);
  if (!parsed.ok) throw new Error(`generated registry does not parse: ${parsed.error.message}`);
  return parsed.registry;
}

// ---------------------------------------------------------------------------
// Helpers

type Compared = {
  name: string;
  verdict: unknown;
  deadScore: unknown;
  verdictReason: unknown;
  scoreReasons: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Picks the compared fields from each certificate, in the order given. */
function pickCompared(certificates: unknown): Compared[] {
  if (!Array.isArray(certificates)) throw new Error("certificates is not an array");
  return certificates.map((c: unknown) => {
    if (!isRecord(c)) throw new Error("certificate is not an object");
    return {
      name: c.name as string,
      verdict: c.verdict,
      deadScore: c.deadScore,
      verdictReason: c.verdictReason,
      scoreReasons: c.scoreReasons,
    };
  });
}

function uploadRequest(text: string): Request {
  const form = new FormData();
  form.append(
    "file",
    new File([new TextEncoder().encode(text) as BlobPart], "package.json", {
      type: "application/json",
    }),
  );
  return new Request("http://localhost/api/scan", { method: "POST", body: form });
}

async function runWeb(
  text: string,
): Promise<{ certificates: Compared[]; summaryUnknown: unknown; counting: CountingTransport }> {
  const { counting, transport } = scriptedTransport(SCRIPT);
  const handler = createScanHandler({
    rateLimiter: createRateLimiter(),
    transport,
    getToken: () => undefined,
    now: () => SCAN_TIME,
  });
  const response = await handler(uploadRequest(text));
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error("web response is not an object");
  const summary = isRecord(body.summary) ? body.summary : {};
  return { certificates: pickCompared(body.certificates), summaryUnknown: summary.unknown, counting };
}

async function runMcp(
  text: string,
): Promise<{
  certificates: Compared[];
  graveStates: Map<string, unknown>;
  summaryUnknown: unknown;
  counting: CountingTransport;
}> {
  const { counting, transport } = scriptedTransport(SCRIPT);
  const server = createGraveyardServer({
    rateLimiter: createRateLimiter(),
    registry: loadRevivedRegistry(),
    getToken: () => undefined,
    now: () => SCAN_TIME,
    createClients: (o) =>
      createClientBundle({ transport, token: o.token, signal: o.signal }),
  });
  const client = new Client({ name: "parity", version: "0.0.0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const result = await client.callTool({ name: "scan_manifest", arguments: { manifest: text } });
    expect(result.isError).not.toBe(true);
    const content = result.content;
    const first: unknown = Array.isArray(content) ? content[0] : undefined;
    if (!isRecord(first) || typeof first.text !== "string") {
      throw new Error("tool result has no text content");
    }
    const body: unknown = JSON.parse(first.text);
    if (!isRecord(body)) throw new Error("tool result is not an object");
    const graveStates = new Map<string, unknown>();
    for (const c of body.certificates as unknown[]) {
      if (isRecord(c)) graveStates.set(c.name as string, c.graveState);
    }
    const summary = isRecord(body.summary) ? body.summary : {};
    return {
      certificates: pickCompared(body.certificates),
      graveStates,
      summaryUnknown: summary.unknown,
      counting,
    };
  } finally {
    await client.close();
    await server.close();
  }
}

// ---------------------------------------------------------------------------
// Tests

beforeEach(() => {
  clearCache();
});

describe("web handler and scan_manifest parity", () => {
  it("returns the same verdict, dead score, and reasons per dependency, in the same order", async () => {
    // Each run reads from its own transport: the client cache is module-global.
    clearCache();
    const web = await runWeb(MANIFEST_TEXT);
    clearCache();
    const mcp = await runMcp(MANIFEST_TEXT);

    // Both sides actually went to their own scripted transport.
    expect(web.counting.requests.length).toBeGreaterThan(0);
    expect(mcp.counting.requests.length).toBeGreaterThan(0);

    expect(web.certificates.map((c) => c.name).sort()).toEqual(
      [DEAD, FAILING, HEALTHY, MISSING, REVIVED, RISKY].sort(),
    );
    expect(mcp.certificates).toEqual(web.certificates);

    // The fixture really covers dead, at-risk, healthy, and revived-eligible dependencies.
    const verdictOf = (name: string): unknown =>
      web.certificates.find((c) => c.name === name)?.verdict;
    expect(verdictOf(DEAD)).toBe("dead");
    expect(verdictOf(RISKY)).toBe("at-risk");
    expect(verdictOf(HEALTHY)).toBe("healthy");
    expect(verdictOf(REVIVED)).toBe("at-risk");
    expect(mcp.graveStates.get(REVIVED)).toBe("revived");

    // A failed registry request and a registry 404 are both unknown, never healthy,
    // on the web and through the MCP tool, with the same reasons on both sides.
    expect(verdictOf(FAILING)).toBe("unknown");
    expect(verdictOf(MISSING)).toBe("unknown");
    expect(mcp.graveStates.get(FAILING)).toBe("unknown");
    expect(mcp.graveStates.get(MISSING)).toBe("unknown");
    expect(web.certificates.find((c) => c.name === MISSING)?.verdictReason).toBe(NOT_FOUND_REASON);
    expect(web.summaryUnknown).toBe(2);
    expect(mcp.summaryUnknown).toBe(2);
  });
});
