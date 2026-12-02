/**
 * Limiter, zero-request, and deadline behavior of the Graveyard MCP server, exercised
 * end to end through an in-memory SDK client. No live network: every request goes to a
 * scripted counting transport.
 *
 * Covers Req 3.4, 3.6, 5.3, 5.4, 8.1 to 8.4, 8.6, 8.7, 14.8, 14.9.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClientBundle, type ClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import {
  createCountingTransport,
  type CountingTransport,
  type TransportScript,
} from "@/lib/clients/counting-transport";
import { createRateLimiter, RATE_LIMIT_MAX_REQUESTS, type RateLimiter } from "@/lib/rate-limit";
import type { RevivedRegistry } from "@/lib/revived/types";
import { MAX_UPLOAD_BYTES } from "@/lib/validation/upload";
import { createGraveyardServer } from "./server";
import { RATE_LIMITED_MESSAGE } from "./tools/errors";
import { TOOL_LIMITER_KEY } from "./tools/network-call";

const REGISTRY: RevivedRegistry = { entries: [] };
const FIXED_NOW = new Date("2025-01-01T00:00:00.000Z");

const NPM_URL = "https://registry.npmjs.org/left-pad";
const DOWNLOADS_URL = "https://api.npmjs.org/downloads/point/last-week/left-pad";
const MANIFEST = JSON.stringify({ dependencies: { "left-pad": "1.3.0" } });

/** Package is unknown to every source, so a scan finishes without a real upstream. */
const NOT_FOUND_SCRIPT: TransportScript = {
  [NPM_URL]: { status: 404 },
  [DOWNLOADS_URL]: { status: 404 },
};

type SpyLimiter = RateLimiter & {
  keys: string[];
  /** Calls that were allowed through. */
  allowed: number;
};

/** A real sliding-window limiter on a frozen clock, recording every check. */
function createSpyLimiter(): SpyLimiter {
  const inner = createRateLimiter(() => 0);
  const spy: SpyLimiter = {
    keys: [],
    allowed: 0,
    check(key: string): boolean {
      spy.keys.push(key);
      const ok = inner.check(key);
      if (ok) spy.allowed += 1;
      return ok;
    },
  };
  return spy;
}

type Harness = {
  client: Client;
  limiter: SpyLimiter;
  counting: CountingTransport;
  /** Every `createClients` call, with the signal it received. */
  created: { token: string | undefined; signal: AbortSignal; abortedAtCreation: boolean }[];
};

const open: Client[] = [];

async function connect(
  options: { script?: TransportScript; deadlineMs?: number; limiter?: SpyLimiter } = {},
): Promise<Harness> {
  const counting = createCountingTransport(options.script ?? {});
  const limiter = options.limiter ?? createSpyLimiter();
  const created: Harness["created"] = [];

  const server = createGraveyardServer({
    rateLimiter: limiter,
    registry: REGISTRY,
    getToken: () => undefined,
    now: () => FIXED_NOW,
    ...(options.deadlineMs !== undefined ? { deadlineMs: options.deadlineMs } : {}),
    createClients: ({ token, signal }): ClientBundle => {
      created.push({ token, signal, abortedAtCreation: signal.aborted });
      return createClientBundle({ transport: counting.transport, token, signal });
    },
  });

  const client = new Client({ name: "limits-test", version: "0.0.0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  open.push(client);
  return { client, limiter: limiter, counting, created };
}

type Called = { text: string; isError: boolean };

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Called> {
  const result = (await client.callTool({ name, arguments: args })) as {
    content?: { type: string; text?: string }[];
    isError?: boolean;
  };
  const text = (result.content ?? []).map((c) => c.text ?? "").join("\n");
  return { text, isError: result.isError === true };
}

/** Uses up the limiter's 10-call budget without going through the server. */
function exhaust(limiter: SpyLimiter): void {
  for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
    expect(limiter.check(TOOL_LIMITER_KEY)).toBe(true);
  }
  expect(limiter.check(TOOL_LIMITER_KEY)).toBe(false);
  limiter.keys.length = 0;
  limiter.allowed = 0;
}

beforeEach(() => {
  clearCache();
});

afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const OVERSIZED_MANIFEST = `{"dependencies":{}}${" ".repeat(MAX_UPLOAD_BYTES + 1)}`;

const INVALID_NETWORK_CALLS: { label: string; tool: string; args: Record<string, unknown> }[] = [
  { label: "bad repo URL", tool: "scan_manifest", args: { repoUrl: "https://gitlab.com/a/b" } },
  { label: "oversized manifest", tool: "scan_manifest", args: { manifest: OVERSIZED_MANIFEST } },
  { label: "unparseable manifest", tool: "scan_manifest", args: { manifest: "not json" } },
  {
    label: "both manifest and repoUrl",
    tool: "scan_manifest",
    args: { manifest: MANIFEST, repoUrl: "https://github.com/a/b" },
  },
  { label: "neither manifest nor repoUrl", tool: "scan_manifest", args: {} },
  {
    label: "bad package name",
    tool: "death_certificate",
    args: { name: "Not A Valid Name!", version: "1.0.0" },
  },
  {
    label: "non-registry version (file:)",
    tool: "death_certificate",
    args: { name: "left-pad", version: "file:../left-pad" },
  },
  {
    label: "version over 256 characters",
    tool: "death_certificate",
    args: { name: "left-pad", version: `^${"1".repeat(300)}` },
  },
];

describe("invalid input makes zero requests (Req 3.4, 3.6, 5.3, 5.4, 14.8)", () => {
  it.each(INVALID_NETWORK_CALLS)("$label", async ({ tool, args }) => {
    const { client, counting, created } = await connect({ script: NOT_FOUND_SCRIPT });

    const result = await call(client, tool, args);

    expect(result.isError).toBe(true);
    expect(result.text.length).toBeGreaterThan(0);
    expect(result.text).not.toBe(RATE_LIMITED_MESSAGE);
    expect(counting.requests).toHaveLength(0);
    // The mapper rejects before any client bundle exists.
    expect(created).toHaveLength(0);
  });
});

describe("rate-limited calls (Req 8.1 to 8.3, 14.8)", () => {
  it("rejects both network tools with the fixed message and zero requests", async () => {
    const limiter = createSpyLimiter();
    exhaust(limiter);
    const { client, counting, created } = await connect({ script: NOT_FOUND_SCRIPT, limiter });

    const scan = await call(client, "scan_manifest", { manifest: MANIFEST });
    const cert = await call(client, "death_certificate", { name: "left-pad", version: "1.3.0" });

    expect(scan).toEqual({ text: RATE_LIMITED_MESSAGE, isError: true });
    expect(cert).toEqual({ text: RATE_LIMITED_MESSAGE, isError: true });
    expect(RATE_LIMITED_MESSAGE).toBe("Too many scans, try again in a minute");
    expect(counting.requests).toHaveLength(0);
    expect(created).toHaveLength(0);
  });

  it("shares one limiter between the two network tools, under one fixed key", async () => {
    const { client, limiter } = await connect({ script: NOT_FOUND_SCRIPT });

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS / 2; i++) {
      expect((await call(client, "scan_manifest", { manifest: MANIFEST })).isError).toBe(false);
      expect(
        (await call(client, "death_certificate", { name: "left-pad", version: "1.3.0" })).isError,
      ).toBe(false);
    }
    expect(limiter.allowed).toBe(RATE_LIMIT_MAX_REQUESTS);

    const next = await call(client, "scan_manifest", { manifest: MANIFEST });
    expect(next).toEqual({ text: RATE_LIMITED_MESSAGE, isError: true });
    expect(new Set(limiter.keys).size).toBe(1);
    expect(limiter.keys[0]).toBe(TOOL_LIMITER_KEY);
  });

  it("checks the limiter before value validation: a schema-valid bad value is rejected as rate limited", async () => {
    const limiter = createSpyLimiter();
    exhaust(limiter);
    const { client, counting } = await connect({ limiter });

    const badRepo = await call(client, "scan_manifest", { repoUrl: "https://gitlab.com/a/b" });
    const badName = await call(client, "death_certificate", {
      name: "Not A Valid Name!",
      version: "1.0.0",
    });
    const badVersion = await call(client, "death_certificate", {
      name: "left-pad",
      version: "file:../x",
    });

    for (const result of [badRepo, badName, badVersion]) {
      expect(result).toEqual({ text: RATE_LIMITED_MESSAGE, isError: true });
    }
    // Each call reached the limiter, none got as far as validation.
    expect(limiter.keys).toHaveLength(3);
    expect(counting.requests).toHaveLength(0);
  });

  it("counts a schema-valid call with an invalid value against the limiter", async () => {
    const { client, limiter, counting } = await connect();

    await call(client, "scan_manifest", { repoUrl: "https://gitlab.com/a/b" });
    await call(client, "death_certificate", { name: "Not A Valid Name!", version: "1.0.0" });

    expect(limiter.keys).toEqual([TOOL_LIMITER_KEY, TOOL_LIMITER_KEY]);
    expect(limiter.allowed).toBe(2);
    expect(counting.requests).toHaveLength(0);
  });

  it("does not count a schema mismatch rejected by the SDK, and makes no request", async () => {
    const { client, limiter, counting, created } = await connect({ script: NOT_FOUND_SCRIPT });

    const scan = await call(client, "scan_manifest", { manifest: 42 });
    const cert = await call(client, "death_certificate", { name: 42, version: "1.0.0" });
    const missing = await call(client, "death_certificate", { name: "left-pad" });

    for (const result of [scan, cert, missing]) {
      expect(result.isError).toBe(true);
      expect(result.text).not.toBe(RATE_LIMITED_MESSAGE);
    }
    expect(limiter.keys).toHaveLength(0);
    expect(counting.requests).toHaveLength(0);
    expect(created).toHaveLength(0);

    // The server keeps answering afterwards.
    expect((await call(client, "scan_manifest", { manifest: MANIFEST })).isError).toBe(false);
    expect(limiter.keys).toHaveLength(1);
  });
});

describe("offline tools never touch the limiter (Req 8.4)", () => {
  it("leaves the limiter state unchanged after many check_revival and list_revived calls", async () => {
    const { client, limiter, counting, created } = await connect();

    for (let i = 0; i < 3 * RATE_LIMIT_MAX_REQUESTS; i++) {
      const listed = await call(client, "list_revived", {});
      const checked = await call(client, "check_revival", { name: "left-pad", version: "1.3.0" });
      const invalid = await call(client, "check_revival", { name: "left-pad", version: "^1.0.0" });
      expect(listed.isError).toBe(false);
      expect(checked.isError).toBe(false);
      expect(invalid.isError).toBe(true);
    }

    expect(limiter.keys).toHaveLength(0);
    expect(counting.requests).toHaveLength(0);
    expect(created).toHaveLength(0);

    // The full budget is still available for the network tools.
    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
      expect(limiter.check(TOOL_LIMITER_KEY)).toBe(true);
    }
    expect(limiter.check(TOOL_LIMITER_KEY)).toBe(false);
  });

  it("still answers offline tools when the limiter is exhausted", async () => {
    const limiter = createSpyLimiter();
    exhaust(limiter);
    const { client } = await connect({ limiter });

    const listed = await call(client, "list_revived", {});
    const checked = await call(client, "check_revival", { name: "left-pad", version: "1.3.0" });

    expect(listed.isError).toBe(false);
    expect(checked.isError).toBe(false);
    expect(checked.text).toContain("No revival available for left-pad@1.3.0");
    expect(limiter.keys).toHaveLength(0);
  });
});

describe("one client bundle per network call (Req 8.6)", () => {
  it("calls createClients once per call and aborts the signal when the call ends", async () => {
    const { client, created, counting } = await connect({ script: NOT_FOUND_SCRIPT });

    const scan = await call(client, "scan_manifest", { manifest: MANIFEST });
    expect(scan.isError).toBe(false);
    expect(created).toHaveLength(1);
    expect(created[0]?.abortedAtCreation).toBe(false);
    expect(created[0]?.signal.aborted).toBe(true);
    expect(counting.requests.length).toBeGreaterThan(0);

    const cert = await call(client, "death_certificate", { name: "left-pad", version: "1.3.0" });
    expect(cert.isError).toBe(false);
    expect(created).toHaveLength(2);
    expect(created[1]?.abortedAtCreation).toBe(false);
    expect(created[1]?.signal.aborted).toBe(true);

    // Each call gets its own signal.
    expect(created[0]?.signal).not.toBe(created[1]?.signal);
  });

  it("aborts the signal when the call ends in an error", async () => {
    const { client, created } = await connect({
      script: { "https://api.github.com/repos/a/b/contents/package.json": { status: 500 } },
    });

    const result = await call(client, "scan_manifest", { repoUrl: "https://github.com/a/b" });

    expect(result.isError).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0]?.signal.aborted).toBe(true);
  });

  it("passes the injected token to the bundle factory", async () => {
    const counting = createCountingTransport(NOT_FOUND_SCRIPT);
    const seen: (string | undefined)[] = [];
    const server = createGraveyardServer({
      rateLimiter: createSpyLimiter(),
      registry: REGISTRY,
      now: () => FIXED_NOW,
      getToken: () => "ghp_testtokenvalue",
      createClients: ({ token, signal }) => {
        seen.push(token);
        return createClientBundle({ transport: counting.transport, token, signal });
      },
    });
    const client = new Client({ name: "limits-test", version: "0.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    open.push(client);

    await call(client, "death_certificate", { name: "left-pad", version: "1.3.0" });

    expect(seen).toEqual(["ghp_testtokenvalue"]);
  });
});

describe("Scan_Deadline (Req 8.6, 8.7)", () => {
  it("returns the partial result with its data gaps, not an error, when no source answers", async () => {
    const { client, counting, created } = await connect({
      script: { [NPM_URL]: { status: 200, hang: true }, [DOWNLOADS_URL]: { status: 200, hang: true } },
      deadlineMs: 40,
    });

    const started = Date.now();
    const result = await call(client, "scan_manifest", { manifest: MANIFEST });
    const elapsed = Date.now() - started;

    expect(result.isError).toBe(false);
    expect(elapsed).toBeLessThan(2_000);
    expect(counting.requests.length).toBeGreaterThan(0);

    const body = JSON.parse(result.text) as {
      certificates: { name: string; resolvedVersion: string | null }[];
      dataGaps: { source: string }[];
      notices: string[];
    };
    expect(body.certificates.map((c) => c.name)).toEqual(["left-pad"]);
    expect(body.certificates[0]?.resolvedVersion).toBeNull();
    expect(body.dataGaps.length).toBeGreaterThan(0);
    expect(body.notices.length).toBe(body.dataGaps.length);
    for (const notice of body.notices) expect(notice.length).toBeGreaterThan(0);

    expect(created).toHaveLength(1);
    expect(created[0]?.signal.aborted).toBe(true);
  });

  it("returns a partial death_certificate with data gaps when the deadline passes", async () => {
    const { client } = await connect({
      script: { [NPM_URL]: { status: 200, hang: true }, [DOWNLOADS_URL]: { status: 200, hang: true } },
      deadlineMs: 40,
    });

    const result = await call(client, "death_certificate", { name: "left-pad", version: "1.3.0" });

    expect(result.isError).toBe(false);
    const body = JSON.parse(result.text) as {
      certificate: { name: string; resolvedVersion: string | null };
      dataGaps: unknown[];
    };
    expect(body.certificate.name).toBe("left-pad");
    expect(body.certificate.resolvedVersion).toBeNull();
    expect(body.dataGaps.length).toBeGreaterThan(0);
  });

  it("aborts the bundle's signal when the deadline passes, before the call returns", async () => {
    const { client, created } = await connect({
      script: { [NPM_URL]: { status: 200, hang: true }, [DOWNLOADS_URL]: { status: 200, hang: true } },
      deadlineMs: 40,
    });

    const pending = call(client, "scan_manifest", { manifest: MANIFEST });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(created[0]?.signal.aborted).toBe(false);

    await pending;
    expect(created[0]?.signal.aborted).toBe(true);
  });
});
