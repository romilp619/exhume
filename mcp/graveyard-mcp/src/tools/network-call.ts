/**
 * The per-call wrapper shared by the network tools (`scan_manifest`, `death_certificate`).
 *
 * Order mirrors the web handler: rate limit, then validate, then any external call.
 * Both the limiter check and the pure mapper run before a client bundle exists, so a
 * rejected call makes zero network requests.
 */

import type { ClientBundle } from "@/lib/clients/bundle";
import type { ToolContext } from "../tool-context";
import {
  guardTool,
  isToolError,
  RATE_LIMITED_MESSAGE,
  toolError,
  type ToolError,
  type ToolResult,
} from "./errors";

/** The one key every network call counts against in the shared Tool_Limiter. */
export const TOOL_LIMITER_KEY = "graveyard-mcp";

/**
 * Starts the Scan_Deadline timer. The tool calls it immediately before `runScan`,
 * as the web handler does, so the manifest fetch is bounded by the clients' own
 * per-request limits. Calling it more than once keeps the first timer.
 */
export type StartDeadline = () => void;

/** Pure input mapper: raw arguments in, a validated request or a `ToolError` out. Never throws. */
export type InputMapper<R> = (args: unknown) => R | ToolError;

/** The tool body that runs once the limiter and the mapper have accepted the call. */
export type NetworkRun<R> = (
  request: R,
  clients: ClientBundle,
  startDeadline: StartDeadline,
) => ToolResult | ToolError | Promise<ToolResult | ToolError>;

function asResult(value: ToolResult | ToolError): ToolResult {
  return isToolError(value) ? toolError(value.message) : value;
}

/**
 * Runs one network tool call. Any thrown value, from the mapper, the client factory,
 * or `run`, becomes the fixed unexpected-error result through `guardTool`.
 */
export function runNetworkCall<R>(
  ctx: ToolContext,
  args: unknown,
  map: InputMapper<R>,
  run: NetworkRun<R>,
): Promise<ToolResult> {
  return guardTool(async (): Promise<ToolResult> => {
    // 1. Rate limit before anything else.
    if (!ctx.rateLimiter.check(TOOL_LIMITER_KEY)) return toolError(RATE_LIMITED_MESSAGE);

    // 2. Validate input with the pure mapper; no client exists yet.
    const mapped = map(args);
    if (isToolError(mapped)) return toolError(mapped.message);

    // 3. One bundle per call, sharing one abort signal.
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startDeadline: StartDeadline = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => controller.abort(), ctx.deadlineMs);
    };

    try {
      const clients = ctx.createClients({ token: ctx.getToken(), signal: controller.signal });
      return asResult(await run(mapped, clients, startDeadline));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      controller.abort();
    }
  })();
}
