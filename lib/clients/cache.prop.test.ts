import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CACHE_TTL_MS, cacheGet, cacheSet, clearCache, setCacheClock } from "@/lib/clients/cache";
import { fetchJson } from "@/lib/clients/http";
import type { Transport } from "@/lib/clients/http";
import type { Fetched, SourceStatus } from "@/lib/types";

const NUM_RUNS = 100;

type NonOkStatus = Exclude<SourceStatus, "ok">;

const CACHEABLE_FAILURES: readonly NonOkStatus[] = ["not_found"];
const NON_CACHEABLE: readonly NonOkStatus[] = [
  "not_applicable",
  "rate_limited",
  "timeout",
  "error",
];

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const arbKey: fc.Arbitrary<string> = fc.constantFrom("npm:a:1.0.0", "osv:a:1.0.0", "gh:o/r", "npm:b");

const arbOk: fc.Arbitrary<Fetched<unknown>> = fc.jsonValue().map((data) => ({ status: "ok", data }));
const arbNotFound: fc.Arbitrary<Fetched<unknown>> = fc.constantFrom(...CACHEABLE_FAILURES).map(
  (status) => ({ status }),
);
const arbNonCacheable: fc.Arbitrary<Fetched<unknown>> = fc.constantFrom(...NON_CACHEABLE).map(
  (status) => ({ status }),
);
const arbCacheable: fc.Arbitrary<Fetched<unknown>> = fc.oneof(arbOk, arbNotFound);
const arbResult: fc.Arbitrary<Fetched<unknown>> = fc.oneof(arbCacheable, arbNonCacheable);

const arbValidTtl: fc.Arbitrary<number> = fc.integer({ min: 1, max: 2 * CACHE_TTL_MS });
/** undefined means "use Cache_TTL"; invalid values are never stored. */
const arbTtl: fc.Arbitrary<number | undefined> = fc.oneof(
  fc.constant(undefined),
  arbValidTtl,
  fc.constantFrom(0, -1, Number.NaN, Number.POSITIVE_INFINITY),
);

type Op =
  | { kind: "set"; key: string; value: Fetched<unknown>; ttl: number | undefined }
  | { kind: "advance"; ms: number }
  | { kind: "get"; key: string };

const arbOp: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    kind: fc.constant("set" as const),
    key: arbKey,
    value: arbResult,
    ttl: arbTtl,
  }),
  fc.record({
    kind: fc.constant("advance" as const),
    ms: fc.integer({ min: 0, max: CACHE_TTL_MS + 1000 }),
  }),
  fc.record({ kind: fc.constant("get" as const), key: arbKey }),
);

// ---------------------------------------------------------------------------
// Injected clock
// ---------------------------------------------------------------------------

let clock = 0;

beforeEach(() => {
  clock = 1_000_000;
  setCacheClock(() => clock);
  clearCache();
});

afterEach(() => {
  setCacheClock();
  clearCache();
});

function resetCacheState(): void {
  clock = 1_000_000;
  clearCache();
}

// ---------------------------------------------------------------------------
// Transport that records calls and produces a chosen outcome
// ---------------------------------------------------------------------------

type Outcome =
  | "ok"
  | "not_found"
  | "rate_limited_429"
  | "rate_limited_403"
  | "server_error"
  | "forbidden"
  | "bad_json"
  | "network_error";

const OUTCOMES: readonly Outcome[] = [
  "ok",
  "not_found",
  "rate_limited_429",
  "rate_limited_403",
  "server_error",
  "forbidden",
  "bad_json",
  "network_error",
];

const CACHEABLE_OUTCOMES: ReadonlySet<Outcome> = new Set(["ok", "not_found"]);

function makeTransport(outcome: Outcome): { transport: Transport; calls: () => number } {
  let calls = 0;
  const transport: Transport = async () => {
    calls += 1;
    switch (outcome) {
      case "ok":
        return new Response(JSON.stringify({ n: calls }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      case "not_found":
        return new Response("{}", { status: 404 });
      case "rate_limited_429":
        return new Response("{}", { status: 429 });
      case "rate_limited_403":
        return new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } });
      case "server_error":
        return new Response("{}", { status: 500 });
      case "forbidden":
        return new Response("{}", { status: 403 });
      case "bad_json":
        return new Response("{not json", { status: 200 });
      case "network_error":
        throw new TypeError("fetch failed");
    }
  };
  return { transport, calls: () => calls };
}

// ---------------------------------------------------------------------------
// Property 19
// ---------------------------------------------------------------------------

describe("cache policy properties", () => {
  // Feature: graveyard-scan, Property 19: Cache policy
  it("Property 19: Cache policy - only ok and not_found are stored, and entries live exactly one TTL", () => {
    // **Validates: Requirements 10.7, 10.6**
    fc.assert(
      fc.property(fc.array(arbOp, { maxLength: 40 }), (ops) => {
        resetCacheState();
        const model = new Map<string, { value: Fetched<unknown>; expiresAt: number }>();

        for (const op of ops) {
          if (op.kind === "advance") {
            clock += op.ms;
          } else if (op.kind === "set") {
            cacheSet(op.key, op.value, op.ttl);
            const ttl = op.ttl === undefined ? CACHE_TTL_MS : op.ttl;
            const cacheable = op.value.status === "ok" || op.value.status === "not_found";
            if (cacheable && Number.isFinite(ttl) && ttl > 0) {
              model.set(op.key, { value: op.value, expiresAt: clock + ttl });
            }
          } else {
            const expected = model.get(op.key);
            const live = expected !== undefined && clock < expected.expiresAt;
            const actual = cacheGet(op.key);
            if (live) {
              expect(actual).toEqual(expected.value);
            } else {
              expect(actual).toBeUndefined();
              model.delete(op.key);
            }
            // Whatever is returned is always a cacheable status.
            if (actual !== undefined) {
              expect(["ok", "not_found"]).toContain(actual.status);
            }
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 19: Cache policy
  it("Property 19: Cache policy - non-cacheable results are never stored", () => {
    // **Validates: Requirements 10.7**
    fc.assert(
      fc.property(arbKey, arbNonCacheable, fc.option(arbValidTtl, { nil: undefined }), (key, value, ttl) => {
        resetCacheState();
        cacheSet(key, value, ttl);
        expect(cacheGet(key)).toBeUndefined();
        clock += 1;
        expect(cacheGet(key)).toBeUndefined();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 19: Cache policy
  it("Property 19: Cache policy - a cacheable entry is served until exactly one TTL has elapsed", () => {
    // **Validates: Requirements 10.6, 10.7**
    fc.assert(
      fc.property(
        arbKey,
        arbCacheable,
        fc.integer({ min: 0, max: 10 * CACHE_TTL_MS }),
        fc.integer({ min: 0, max: CACHE_TTL_MS - 1 }),
        (key, value, startOffset, within) => {
          resetCacheState();
          clock += startOffset;
          const writeTime = clock;
          cacheSet(key, value);

          clock = writeTime + within;
          expect(cacheGet(key)).toEqual(value);

          clock = writeTime + CACHE_TTL_MS;
          expect(cacheGet(key)).toBeUndefined();
          // Expiry is permanent: moving the clock back does not resurrect it.
          clock = writeTime;
          expect(cacheGet(key)).toBeUndefined();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 19: Cache policy
  it("Property 19: Cache policy - fetchJson skips the network for cached results within one TTL", async () => {
    // **Validates: Requirements 10.6, 10.7**
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...OUTCOMES),
        arbKey,
        fc.integer({ min: 0, max: CACHE_TTL_MS - 1 }),
        async (outcome, key, within) => {
          resetCacheState();
          const { transport, calls } = makeTransport(outcome);
          const url = "https://example.test/resource";

          const first = await fetchJson<unknown>(key, url, undefined, { transport });
          expect(calls()).toBe(1);

          clock += within;
          const second = await fetchJson<unknown>(key, url, undefined, { transport });

          if (CACHEABLE_OUTCOMES.has(outcome)) {
            // Served from cache: no second request, identical result.
            expect(calls()).toBe(1);
            expect(second).toEqual(first);
            expect(["ok", "not_found"]).toContain(second.status);

            // After a full TTL the entry has expired and the network is used again.
            clock += CACHE_TTL_MS - within;
            await fetchJson<unknown>(key, url, undefined, { transport });
            expect(calls()).toBe(2);
          } else {
            // Failures are never cached, so every call reaches the network.
            expect(calls()).toBe(2);
            expect(cacheGet(key)).toBeUndefined();
            expect(["ok", "not_found"]).not.toContain(second.status);
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
