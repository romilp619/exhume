/**
 * Graveyard MCP server composition.
 *
 * `createGraveyardServer` builds one `McpServer`, one `ToolContext`, and registers the four
 * tools with it. It never connects a transport: `src/index.ts` does that over stdio, and tests
 * import this file (never `index.ts`) so importing the server never starts stdio.
 *
 * Pinned SDK surface (task 3.1, see the README):
 * - `@modelcontextprotocol/sdk` 1.32.2 (declared `^1.32.2`), peer range for zod `^3.25 || ^4.0`.
 * - `zod` 4.6.7: `import { z } from "zod"` (the root export of zod 4 is v4).
 * - Registration: `server.registerTool(name, { description, inputSchema }, handler)`.
 *   `server.tool(...)` is deprecated and not used. `inputSchema` takes a raw shape or a Zod
 *   object schema, and the handler receives the parsed arguments first.
 * - Imports: `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`, `StdioServerTransport`
 *   from `.../server/stdio.js`, `Client` from `.../client/index.js`, and `InMemoryTransport`
 *   from `.../inMemory.js` (`InMemoryTransport.createLinkedPair()`).
 * - Schema mismatches: `McpServer` returns one plain-text `isError` result that names the
 *   argument (for example "... at name"), so the low-level `Server` fallback is not needed.
 * - Handler exceptions: `McpServer` returns the exception message as text, so every handler
 *   is wrapped in `guardTool`, which returns the fixed unexpected-error message instead.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createClientBundle } from "@/lib/clients/bundle";
import type { ClientBundle } from "@/lib/clients/bundle";
import type { Transport } from "@/lib/clients/http";
import { getGithubToken } from "@/lib/env";
import { SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import type { RateLimiter } from "@/lib/rate-limit";
import type { RevivedRegistry } from "@/lib/revived/types";
import type { ToolContext } from "./tool-context";
import { register as registerCheckRevival } from "./tools/check-revival";
import { register as registerDeathCertificate } from "./tools/death-certificate";
import { register as registerListRevived } from "./tools/list-revived";
import { register as registerScanManifest } from "./tools/scan-manifest";

export const SERVER_NAME = "graveyard-mcp";
export const SERVER_VERSION = "0.1.0";

export type ServerDeps = {
  /** One Tool_Limiter per process, shared by both network tools. */
  rateLimiter: RateLimiter;
  /** `null` when the registry failed to parse at startup. */
  registry: RevivedRegistry | null;
  /** Defaults to `getGithubToken`. */
  getToken?: () => string | undefined;
  /** Scan_Time clock. Defaults to `() => new Date()`. */
  now?: () => Date;
  /** Scan_Deadline in milliseconds. Defaults to `SCAN_DEADLINE_MS`. */
  deadlineMs?: number;
  /** Builds the per-call client bundle. Defaults to `createClientBundle` with `transport`. */
  createClients?: (o: { token: string | undefined; signal: AbortSignal }) => ClientBundle;
  /** Fetch-level transport injected into the default client factory, for tests. */
  transport?: Transport;
};

/** Builds and wires the McpServer without connecting a transport. */
export function createGraveyardServer(deps: ServerDeps): McpServer {
  const { transport } = deps;
  const ctx: ToolContext = {
    rateLimiter: deps.rateLimiter,
    registry: deps.registry,
    getToken: deps.getToken ?? getGithubToken,
    now: deps.now ?? (() => new Date()),
    deadlineMs: deps.deadlineMs ?? SCAN_DEADLINE_MS,
    createClients:
      deps.createClients ??
      ((o) =>
        createClientBundle({
          token: o.token,
          signal: o.signal,
          ...(transport !== undefined ? { transport } : {}),
        })),
  };

  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerScanManifest(server, ctx);
  registerDeathCertificate(server, ctx);
  registerCheckRevival(server, ctx);
  registerListRevived(server, ctx);
  return server;
}
