/**
 * Bug condition exploration, part 1: the browser gives up before the server.
 *
 * Property 1 (Bug Condition): when the server answers after more than 30 s and
 * no later than the route limit (60 s), `postScan` returns the result instead
 * of "The scan took too long".
 *
 * These tests encode the EXPECTED behavior. They fail on the unfixed code
 * (`CLIENT_TIMEOUT_MS = 30_000`) and pass once the client waits 60 s. Time is
 * virtual and the transport is a local stub, so there is no live network.
 *
 * Validates: Requirements 1.1, 2.1
 */

import { describe, expect, it } from "vitest";

import { useVirtualClock } from "@/lib/clients/virtual-clock.fixture";

import { CLIENT_MESSAGES, CLIENT_TIMEOUT_MS, postScan } from "./scan-client";

const clock = useVirtualClock();

/** A body that every version of the client accepts as a scan result. */
const VALID_BODY = JSON.stringify({
  scanTime: "2025-07-01T00:00:00.000Z",
  certificates: [],
  unscanned: [],
  rejected: [],
  summary: {
    totalDependencies: 0,
    dead: 0,
    atRisk: 0,
    unknown: 0,
    healthy: 0,
    unscanned: 0,
    vulnerabilityTotal: 0,
    vulnerabilityTotalIsMinimum: false,
  },
  dataGaps: [],
});

/**
 * A `fetch` stand-in that answers after `delayMs` of virtual time and rejects
 * with the signal's reason when the request is aborted first, like real `fetch`.
 */
function serverAnsweringAfter(delayMs: number): typeof fetch {
  return (_input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      const timer = setTimeout(() => {
        resolve(
          new Response(VALID_BODY, {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }, delayMs);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    });
}

describe("Property 1: the client waits as long as the server may take", () => {
  it("returns the result for a server that answers at 42 s", async () => {
    const outcome = await clock.runUntilSettled(
      postScan({ kind: "example" }, { fetchImpl: serverAnsweringAfter(42_000) }),
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) {
      expect(outcome.message).not.toBe(CLIENT_MESSAGES.timeout);
    }
  });

  it("does not arm a client limit below the 60 s route limit", async () => {
    await clock.runUntilSettled(
      postScan({ kind: "example" }, { fetchImpl: serverAnsweringAfter(1_000) }),
    );

    expect(clock.timeoutCalls).toHaveLength(1);
    expect(clock.timeoutCalls[0]).toBeGreaterThanOrEqual(60_000);
  });

  it("arms AbortSignal.timeout with exactly 60 000 ms by default", async () => {
    await clock.runUntilSettled(
      postScan({ kind: "example" }, { fetchImpl: serverAnsweringAfter(1_000) }),
    );

    expect(CLIENT_TIMEOUT_MS).toBe(60_000);
    expect(clock.timeoutCalls).toEqual([60_000]);
  });

  it("returns the timeout message for a server that answers at 61 s", async () => {
    const outcome = await clock.runUntilSettled(
      postScan({ kind: "example" }, { fetchImpl: serverAnsweringAfter(61_000) }),
      { stepMs: 1_000 },
    );

    expect(outcome).toEqual({ ok: false, status: 0, message: CLIENT_MESSAGES.timeout });
  });

  it("a caller timeoutMs below the default still wins", async () => {
    const outcome = await clock.runUntilSettled(
      postScan(
        { kind: "example" },
        { timeoutMs: 10_000, fetchImpl: serverAnsweringAfter(15_000) },
      ),
      { stepMs: 1_000 },
    );

    expect(outcome).toEqual({ ok: false, status: 0, message: CLIENT_MESSAGES.timeout });
    expect(clock.timeoutCalls).toEqual([10_000]);
  });

  it("a caller timeoutMs above the default still wins", async () => {
    const outcome = await clock.runUntilSettled(
      postScan(
        { kind: "example" },
        { timeoutMs: 90_000, fetchImpl: serverAnsweringAfter(70_000) },
      ),
      { stepMs: 1_000 },
    );

    expect(outcome.ok).toBe(true);
    expect(clock.timeoutCalls).toEqual([90_000]);
  });
});
