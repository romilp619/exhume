/**
 * Graveyard MCP entry point: serves the four tools over stdio.
 *
 * Rules for this file:
 * - stdout belongs to the MCP transport. Nothing else writes to it; diagnostics go to stderr.
 * - No diagnostic includes a path, file content, or the GitHub token.
 * - No listening socket is opened.
 * - The workspace root comes from this file's location, not from the current directory.
 *
 * Tests import `src/server.ts`, never this file, because importing it starts the server.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createRateLimiter } from "@/lib/rate-limit";
import { parseRegistryResult } from "@/lib/revived/registry";
import type { RevivedRegistry } from "@/lib/revived/types";
import { loadEnvLocal, resolveWorkspaceRoot } from "./env-loader";
import { createGraveyardServer } from "./server";

const REGISTRY_UNAVAILABLE_LINE =
  "graveyard-mcp: the revived registry could not be loaded, revival tools are unavailable";
const STARTUP_FAILURE_LINE = "graveyard-mcp: failed to start";

/** Reads and parses the generated registry. Returns `null` on any read or parse failure. */
function loadRegistry(workspaceRoot: string): RevivedRegistry | null {
  let text: string;
  try {
    text = readFileSync(
      path.join(workspaceRoot, "lib", "revived", "registry.generated.json"),
      "utf8",
    );
  } catch {
    return null;
  }
  const result = parseRegistryResult(text);
  return result.ok ? result.registry : null;
}

async function main(): Promise<void> {
  const workspaceRoot = resolveWorkspaceRoot();
  loadEnvLocal(workspaceRoot);

  const registry = loadRegistry(workspaceRoot);
  if (registry === null) process.stderr.write(`${REGISTRY_UNAVAILABLE_LINE}\n`);

  const server = createGraveyardServer({ rateLimiter: createRateLimiter(), registry });
  await server.connect(new StdioServerTransport());
}

main().catch(() => {
  process.stderr.write(`${STARTUP_FAILURE_LINE}\n`);
  process.exit(1);
});
