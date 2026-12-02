/**
 * Shared dependencies handed to every tool's `register(server, ctx)`.
 *
 * Tests build a context with a fixed clock, a prebuilt registry, and a mocked
 * `createClients`; production builds it in `src/server.ts`.
 */

import type { ClientBundle } from "@/lib/clients/bundle";
import type { RateLimiter } from "@/lib/rate-limit";
import type { RevivedRegistry } from "@/lib/revived/types";

export type ToolContext = {
  /** One limiter shared by both network tools. */
  rateLimiter: RateLimiter;
  /** `null` when the bundled registry could not be read or parsed at startup. */
  registry: RevivedRegistry | null;
  /** Reads the GitHub token; the only way the token reaches a client. */
  getToken: () => string | undefined;
  /** Scan_Time clock. */
  now: () => Date;
  /** Scan_Deadline in milliseconds. */
  deadlineMs: number;
  /** Builds the per-call client bundle. */
  createClients: (o: { token: string | undefined; signal: AbortSignal }) => ClientBundle;
};
