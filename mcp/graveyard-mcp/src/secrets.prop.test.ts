/**
 * Feature: graveyard-mcp, Property 6: No tool output leaks a secret or a stack trace
 *
 * For any Github_Token injected through `getToken`, any tool name, and any arguments (valid
 * or invalid), no text a tool call returns contains the token, the body of a failed upstream
 * response, a stack frame, an `Error:` line, or a `node_modules` path.
 *
 * The scripted transport answers every request with a failure whose body holds a marker, a
 * stack-like text, and the request's Authorization header value (which carries the token), so
 * any code path that forwards an upstream body would trip several assertions at once. A
 * `createClients` that throws an error whose message contains the token covers the
 * unexpected-exception path.
 *
 * Scope of the `Error:` assertion: it is case-sensitive and looks for the literal `Error:`.
 * The SDK's own schema-mismatch text is legitimate plain text that starts with
 * "MCP error -32602: Input validation error: ..." (lowercase `error`), so it does not match.
 * A case-insensitive check would false-positive on that text, which is why it is not used.
 * Stack frames are checked separately (`"    at "` and `at fn (file:line:col)`).
 *
 * **Validates: Requirements 9.3, 10.5, 14.5**
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import fc from "fast-check";
import { beforeEach, describe, it } from "vitest";
import { clearCache } from "@/lib/clients/cache";
import type { Transport } from "@/lib/clients/http";
import { createRateLimiter } from "@/lib/rate-limit";
import type { RevivedRegistry } from "@/lib/revived/types";
import { createGraveyardServer } from "./server";

const NUM_RUNS = 120;

/** Text that only appears if an upstream response body is forwarded to the client. */
const BODY_MARKER = "UPSTREAM-BODY-MARKER-7f3a9c";
const STACK_TEXT = "Error: upstream boom\n    at fetchThing (/srv/app/node_modules/undici/index.js:10:5)";

const REGISTRY: RevivedRegistry = { entries: [] };

const TOOL_NAMES = ["scan_manifest", "death_certificate", "check_revival", "list_revived"] as const;

type Mode = "rate-limit-403" | "server-500" | "network-throws" | "mixed";

const ALNUM = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];
const KEY_CHARS = [..."abcdefghijklmnopqrstuvwxyz0123456789"];

/** `ghp_` plus 36 random alphanumerics: cannot occur in a result by chance. */
const arbToken = fc
  .string({ unit: fc.constantFrom(...ALNUM), minLength: 36, maxLength: 36 })
  .map((s) => `ghp_${s}`);

const arbSimpleName = fc.string({ unit: fc.constantFrom(...LOWER), minLength: 1, maxLength: 8 });
const arbSpecifier = fc.constantFrom("1.0.0", "^2.3.4", "~0.1.0", "latest", "*", ">=1 <3");

/** Unknown tool names use a plain alphabet so a name echoed by the SDK cannot fake a match. */
const arbUnknownToolName = fc
  .string({ unit: fc.constantFrom(...KEY_CHARS, "_"), minLength: 1, maxLength: 20 })
  .filter((s) => !(TOOL_NAMES as readonly string[]).includes(s));

const arbValidManifestText = fc
  .array(fc.tuple(arbSimpleName, arbSpecifier), { minLength: 1, maxLength: 3 })
  .map((deps) => JSON.stringify({ dependencies: Object.fromEntries(deps) }));

/** Keys use a plain alphabet because the SDK echoes unrecognized keys for strict schemas. */
const arbKey = fc.string({ unit: fc.constantFrom(...KEY_CHARS), minLength: 1, maxLength: 8 });

type Args = Record<string, unknown> | undefined;
type Call = { toolName: string; args: Args };

/** Arbitrary arguments, valid for no tool in particular (wrong types, extra keys, junk). */
const arbJunkArgs: fc.Arbitrary<Args> = fc.oneof(
  fc.constant(undefined),
  fc.constant({}),
  fc.constant({ name: 42, version: "1.0.0" }),
  fc.constant({ manifest: "{}", repoUrl: "https://github.com/a/b" }),
  fc.dictionary(arbKey, fc.jsonValue(), { maxKeys: 4 }),
);

const arbNamedVersion = fc.tuple(arbSimpleName, arbSpecifier);

/** Per-tool arguments: valid ones that reach the network, and invalid ones that do not. */
const argsFor: Record<(typeof TOOL_NAMES)[number], fc.Arbitrary<Args>> = {
  scan_manifest: fc.oneof(
    arbValidManifestText.map((manifest) => ({ manifest })),
    arbValidManifestText.map((manifest) => ({ manifest })),
    arbSimpleName.chain((o) =>
      arbSimpleName.map((r) => ({ repoUrl: `https://github.com/${o}/${r}` })),
    ),
    fc.string().map((manifest) => ({ manifest })),
    fc.string().map((repoUrl) => ({ repoUrl })),
    arbJunkArgs,
  ),
  death_certificate: fc.oneof(
    arbNamedVersion.map(([name, version]) => ({ name, version })),
    arbNamedVersion.map(([name, version]) => ({ name, version })),
    fc.tuple(fc.string(), fc.string()).map(([name, version]) => ({ name, version })),
    arbJunkArgs,
  ),
  check_revival: fc.oneof(
    fc.tuple(arbSimpleName, fc.constantFrom("1.0.0", "2.3.4")).map(([name, version]) => ({
      name,
      version,
    })),
    fc.tuple(fc.string(), fc.string()).map(([name, version]) => ({ name, version })),
    arbJunkArgs,
  ),
  list_revived: fc.oneof(fc.constant({}), fc.constant(undefined), arbJunkArgs),
};

const arbCall: fc.Arbitrary<Call> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .constantFrom(...TOOL_NAMES)
      .chain((toolName) => argsFor[toolName].map((args) => ({ toolName, args }))),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(arbUnknownToolName, arbJunkArgs)
      .map(([toolName, args]) => ({ toolName, args })),
  },
);

function scriptedTransport(mode: Mode, token: string): Transport {
  return async (input, init) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    if (mode === "network-throws") {
      throw new Error(`connect ECONNREFUSED with credential ${token}\n${STACK_TEXT}`);
    }
    const body = `${BODY_MARKER} ${auth} ${STACK_TEXT}`;
    const isGithub = url.hostname === "api.github.com";
    if (isGithub && mode !== "server-500") {
      return new Response(body, {
        status: 403,
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "9999999999" },
      });
    }
    if (mode === "mixed" && url.hostname.includes("osv")) {
      return new Response(body, { status: 429, headers: { "retry-after": "1" } });
    }
    return new Response(body, { status: 500 });
  };
}

type CallResult = { content?: unknown; isError?: boolean };

function textOf(result: CallResult): string {
  const content = Array.isArray(result.content) ? result.content : [];
  return content
    .map((item) => {
      if (typeof item === "object" && item !== null) {
        const text = (item as { text?: unknown }).text;
        if (typeof text === "string") return text;
      }
      return JSON.stringify(item);
    })
    .join("\n");
}

function assertSafe(text: string, token: string): void {
  const problems: string[] = [];
  if (text.includes(token)) problems.push("contains the token");
  if (text.includes(BODY_MARKER)) problems.push("contains an upstream response body");
  if (text.includes("    at ")) problems.push("contains an indented stack frame");
  if (/\bat [^\s(]+ \([^)]*:\d+:\d+\)/.test(text)) problems.push("contains an at-line");
  // Case-sensitive on purpose: see the header comment about "MCP error -32602: ...".
  if (text.includes("Error:")) problems.push("contains an Error: line");
  if (/[\\/]node_modules/.test(text)) problems.push("contains a node_modules path");
  if (problems.length > 0) {
    throw new Error(`Tool output ${problems.join(", ")}: ${JSON.stringify(text.slice(0, 400))}`);
  }
}

async function callOnce(
  toolName: string,
  args: Record<string, unknown> | undefined,
  token: string,
  mode: Mode,
  clientsThrow: boolean,
): Promise<string> {
  clearCache();
  const server = createGraveyardServer({
    rateLimiter: createRateLimiter(),
    registry: REGISTRY,
    getToken: () => token,
    transport: scriptedTransport(mode, token),
    ...(clientsThrow
      ? {
          createClients: () => {
            throw new Error(`cannot build clients for ${token}\n${STACK_TEXT}`);
          },
        }
      : {}),
  });
  const client = new Client({ name: "secrets-prop", version: "0.0.0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    try {
      const result = (await client.callTool({
        name: toolName,
        ...(args !== undefined ? { arguments: args } : {}),
      })) as CallResult;
      return textOf(result);
    } catch (error) {
      // A protocol-level rejection reaches the caller as a thrown error; its text counts too.
      return error instanceof Error ? error.message : String(error);
    }
  } finally {
    await client.close();
    await server.close();
  }
}

describe("secret and stack safety (Property 6)", () => {
  beforeEach(() => {
    clearCache();
  });

  it(
    "Feature: graveyard-mcp, Property 6: No tool output leaks a secret or a stack trace",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          arbToken,
          arbCall,
          fc.constantFrom<Mode>("rate-limit-403", "server-500", "network-throws", "mixed"),
          fc.boolean(),
          async (token, { toolName, args }, mode, clientsThrow) => {
            const text = await callOnce(toolName, args, token, mode, clientsThrow);
            assertSafe(text, token);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    120_000,
  );
});
