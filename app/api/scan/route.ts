/**
 * POST /api/scan: thin wiring around `createScanHandler`.
 *
 * All behavior lives in `handler.ts`. This file only supplies the real
 * dependencies: one module-level rate limiter (so counts persist across
 * requests handled by the same server instance) and the bundled
 * Haunted_Example_Manifest, imported statically so the bundler includes it in
 * the deployment output (no runtime file read, no file-tracing config).
 */

import hauntedExample from "@/lib/haunted-example.json";
import { createRateLimiter } from "@/lib/rate-limit";

import { createScanHandler } from "./handler";

export const runtime = "nodejs";

/** Never cache a scan response. */
export const dynamic = "force-dynamic";

/**
 * Seconds. 45 s Scan_Deadline + manifest fetch (two 5 s GitHub calls) + 5 s
 * headroom. Must stay a literal: Next.js reads it statically.
 */
export const maxDuration = 60;

const rateLimiter = createRateLimiter();

export const POST = createScanHandler({
  rateLimiter,
  loadHauntedManifest: async () => JSON.stringify(hauntedExample),
});
