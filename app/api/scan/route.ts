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
 * Seconds. Covers the 10 s Scan_Deadline plus the manifest fetch that runs
 * before it (up to two 5 s GitHub calls) with headroom.
 */
export const maxDuration = 30;

const rateLimiter = createRateLimiter();

export const POST = createScanHandler({
  rateLimiter,
  loadHauntedManifest: async () => JSON.stringify(hauntedExample),
});
