/**
 * Preservation property tests for the client timeout fix.
 *
 * Property 11 (Preservation): outside the bug condition (a server answer between
 * 30 s and 60 s), `postScan` returns the outcome and message it returned before
 * the fix:
 * - a server that answers within 30 s of virtual time gives `ok: true`;
 * - a network error, a 4xx or 5xx status (404, 429, 500), a malformed body and a
 *   body that is not a scan result give the recorded typed failure;
 * - a caller `timeoutMs` replaces the default limit.
 *
 * Observation first. The expected values are written out from what the UNFIXED
 * code returned. The messages are literal strings, not imported from
 * `CLIENT_MESSAGES`, so a change to a message fails the test.
 *
 * Time is virtual (`useVirtualClock`) and the transport is a local stub, so
 * there is no live network.
 *
 * Validates: Requirements 3.8
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { useVirtualClock } from "@/lib/clients/virtual-clock.fixture";

import { CLIENT_TIMEOUT_MS, postScan, type ScanOutcome } from "./scan-client";

const clock = useVirtualClock();

// Recorded from the unfixed code.
const NETWORK_MESSAGE = "Could not reach Exhume, check your connection and try again";
const TIMEOUT_MESSAGE = "The scan took too long, please try again";
const BAD_RESPONSE_MESSAGE = "Exhume sent an unexpected response, please try again";
const GENERIC_MESSAGE = "Something went wrong while scanning, please try again";
const RATE_LIMIT_MESSAGE = "Too many scans, try again in a minute";

/**
 * A body every version of the client accepts. It is not annotated as `ScanResult`
 * because `summary.unknown` exists only after the fix, and this file must
 * type-check before and after it.
 */
const VALID_RESULT = {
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
} as const;

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A `fetch` stand-in that produces `respond()` after `delayMs` of virtual time, or rejects when aborted first. */
function serverAnsweringAfter(delayMs: number, respond: () => Response): typeof fetch {
  return (_input, init) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      const timer = setTimeout(() => resolve(respond()), delayMs);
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

const neverAnswers = (): typeof fetch => (_input, init) =>
  new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

const failure = (status: number, message: string): ScanOutcome => ({ ok: false, status, message });

describe("Property 11: postScan outcomes outside the timeout gap are unchanged", () => {
  it("returns the result for a server that answers within 30 s", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 29_999 }), async (delayMs) => {
        const outcome = await clock.runUntilSettled(
          postScan(
            { kind: "example" },
            { fetchImpl: serverAnsweringAfter(delayMs, () => json(VALID_RESULT, 200)) },
          ),
          { stepMs: 1_000 },
        );
        expect(outcome).toEqual({ ok: true, result: VALID_RESULT });
      }),
      { numRuns: 25 },
    );
  });

  it("returns the server's own message for a 404, 429 or 500 that carries one", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(404, 429, 500),
        fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,30}[A-Za-z]$/),
        async (status, message) => {
          const outcome = await postScan(
            { kind: "example" },
            { fetchImpl: async () => json({ error: message }, status) },
          );
          expect(outcome).toEqual(failure(status, message));
        },
      ),
      { numRuns: 40 },
    );
  });

  it("returns the status-based message for a 404, 429 or 500 with no usable body", async () => {
    const bodies: ReadonlyArray<() => Response["body"]> = [
      () => null,
      () => new Blob(["not json"]).stream(),
      () => new Blob([JSON.stringify({ error: "" })]).stream(),
      () => new Blob([JSON.stringify({ error: "   " })]).stream(),
      () => new Blob([JSON.stringify({ error: 7 })]).stream(),
      () => new Blob([JSON.stringify({})]).stream(),
    ];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(404, 429, 500),
        fc.integer({ min: 0, max: bodies.length - 1 }),
        async (status, bodyIndex) => {
          const makeBody = bodies[bodyIndex];
          if (makeBody === undefined) throw new Error("no body");
          const outcome = await postScan(
            { kind: "example" },
            { fetchImpl: async () => new Response(makeBody(), { status }) },
          );
          expect(outcome).toEqual(
            failure(status, status === 429 ? RATE_LIMIT_MESSAGE : GENERIC_MESSAGE),
          );
        },
      ),
      { numRuns: 40 },
    );
  });

  it("returns the network message when the request rejects with a network error", async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 20 }), async (text) => {
        const outcome = await postScan(
          { kind: "example" },
          {
            fetchImpl: async () => {
              throw new TypeError(text);
            },
          },
        );
        expect(outcome).toEqual(failure(0, NETWORK_MESSAGE));
      }),
      { numRuns: 20 },
    );
  });

  it("returns the bad-response message for a malformed body or a body that is not a scan result", async () => {
    const bodies: ReadonlyArray<string> = ["not json", "", "{", "{}", "[]", "null", '"text"', "7", "true"];
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...bodies), async (text) => {
        const outcome = await postScan(
          { kind: "example" },
          { fetchImpl: async () => new Response(text, { status: 200 }) },
        );
        expect(outcome).toEqual(failure(200, BAD_RESPONSE_MESSAGE));
      }),
      { numRuns: 30 },
    );
  });

  it("an unanswered request ends with the timeout message and status 0", async () => {
    const outcome = await clock.runUntilSettled(
      postScan({ kind: "example" }, { fetchImpl: neverAnswers() }),
      { stepMs: 1_000 },
    );
    expect(outcome).toEqual(failure(0, TIMEOUT_MESSAGE));
  });

  it("a caller timeoutMs replaces the default: it answers below it and times out above it", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 65_000 }),
        fc.integer({ min: 0, max: 65_000 }),
        async (timeoutMs, delayMs) => {
          fc.pre(delayMs !== timeoutMs);
          const outcome = await clock.runUntilSettled(
            postScan(
              { kind: "example" },
              {
                timeoutMs,
                fetchImpl: serverAnsweringAfter(delayMs, () => json(VALID_RESULT, 200)),
              },
            ),
            { stepMs: 1_000 },
          );
          expect(outcome).toEqual(
            delayMs < timeoutMs ? { ok: true, result: VALID_RESULT } : failure(0, TIMEOUT_MESSAGE),
          );
        },
      ),
      { numRuns: 30 },
    );
  });

  it("arms AbortSignal.timeout with the caller timeoutMs", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 100_000 }), async (timeoutMs) => {
        const before = clock.timeoutCalls.length;
        await postScan(
          { kind: "example" },
          { timeoutMs, fetchImpl: async () => json(VALID_RESULT, 200) },
        );
        expect(clock.timeoutCalls.slice(before)).toEqual([timeoutMs]);
      }),
      { numRuns: 20 },
    );
  });

  it("posts the request shapes it posted before", async () => {
    const seen: Array<{ url: string; method: string | undefined; body: unknown }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), method: init?.method, body: init?.body });
      return json(VALID_RESULT, 200);
    };

    await postScan({ kind: "repo", repoUrl: "https://github.com/acme/app" }, { fetchImpl });
    await postScan({ kind: "example" }, { fetchImpl });

    expect(seen).toEqual([
      {
        url: "/api/scan",
        method: "POST",
        body: JSON.stringify({ repoUrl: "https://github.com/acme/app" }),
      },
      { url: "/api/scan", method: "POST", body: JSON.stringify({ example: true }) },
    ]);
  });
});

describe("Property 1: the client waits as long as the server may take", () => {
  // **Validates: Requirements 2.1, 2.10, 3.8**
  it("returns ok below 60 s, the timeout message above it, and is never pending past CLIENT_TIMEOUT_MS", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 70_000 }), async (delayMs) => {
        // At exactly the limit the abort timer (armed first) wins; that tie is not asserted.
        fc.pre(delayMs !== CLIENT_TIMEOUT_MS);
        const startedAt = clock.now();

        const outcome = await clock.runUntilSettled(
          postScan(
            { kind: "example" },
            { fetchImpl: serverAnsweringAfter(delayMs, () => json(VALID_RESULT, 200)) },
          ),
          { stepMs: 1_000 },
        );

        expect(outcome).toEqual(
          delayMs < CLIENT_TIMEOUT_MS
            ? { ok: true, result: VALID_RESULT }
            : failure(0, TIMEOUT_MESSAGE),
        );
        expect(clock.now() - startedAt).toBeLessThanOrEqual(CLIENT_TIMEOUT_MS);
      }),
      { numRuns: 30 },
    );
  });

  // **Validates: Requirements 2.1, 2.10, 3.8**
  it("a generated caller timeoutMs overrides the default for any server delay", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 90_000 }),
        fc.integer({ min: 0, max: 70_000 }),
        async (timeoutMs, delayMs) => {
          fc.pre(delayMs !== timeoutMs);
          const before = clock.timeoutCalls.length;

          const outcome = await clock.runUntilSettled(
            postScan(
              { kind: "example" },
              {
                timeoutMs,
                fetchImpl: serverAnsweringAfter(delayMs, () => json(VALID_RESULT, 200)),
              },
            ),
            { stepMs: 1_000 },
          );

          expect(clock.timeoutCalls.slice(before)).toEqual([timeoutMs]);
          expect(outcome).toEqual(
            delayMs < timeoutMs ? { ok: true, result: VALID_RESULT } : failure(0, TIMEOUT_MESSAGE),
          );
        },
      ),
      { numRuns: 30 },
    );
  });
});
