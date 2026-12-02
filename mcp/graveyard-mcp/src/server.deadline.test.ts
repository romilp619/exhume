/**
 * The server's default Scan_Deadline is the shared `SCAN_DEADLINE_MS`.
 *
 * `ToolContext` is not exported by the server, so the test observes the value
 * where it takes effect: the deadline timers a tool call arms. A server built
 * without `deadlineMs` must arm timers of exactly `SCAN_DEADLINE_MS`, and a
 * server given an explicit `deadlineMs` must not.
 *
 * Validates: Requirements 2.3, 2.6, 3.9
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import { createRateLimiter } from "@/lib/rate-limit";

import { createGraveyardServer, type ServerDeps } from "./server";

const closers: Array<() => Promise<void>> = [];

/** Calls `scan_manifest` on an empty manifest and returns every `setTimeout` delay it armed. */
async function scanDelays(deps: Partial<ServerDeps>): Promise<Array<number | undefined>> {
  const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
  const server = createGraveyardServer({
    rateLimiter: createRateLimiter(),
    registry: { entries: [] },
    getToken: () => undefined,
    now: () => new Date("2026-01-01T00:00:00.000Z"),
    // An empty manifest makes no request; the transport only guarantees no live network.
    transport: createCountingTransport({}).transport,
    ...deps,
  });
  const client = new Client({ name: "deadline-test", version: "0.0.0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });

  // Only the delays armed by the tool call count, not those of the connection above.
  setTimeoutSpy.mockClear();
  const result = (await client.callTool({
    name: "scan_manifest",
    arguments: { manifest: JSON.stringify({ dependencies: {} }) },
  })) as { isError?: boolean };
  expect(result.isError).not.toBe(true);

  return setTimeoutSpy.mock.calls.map((call) => call[1]);
}

beforeEach(() => {
  clearCache();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe("graveyard-mcp default deadline", () => {
  it("arms its deadline timers with SCAN_DEADLINE_MS when no deadlineMs is given", async () => {
    const delays = await scanDelays({});
    expect(delays).toContain(SCAN_DEADLINE_MS);
  });

  it("uses a different delay when deadlineMs is given, so the check above observes the default", async () => {
    const delays = await scanDelays({ deadlineMs: 1_234 });
    expect(delays).toContain(1_234);
    expect(delays).not.toContain(SCAN_DEADLINE_MS);
  });
});
