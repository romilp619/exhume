import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CACHE_TTL_MS, cacheGet, clearCache, setCacheClock } from "@/lib/clients/cache";
import {
  classifyHttpFailure,
  fetchJson,
  REQUEST_TIMEOUT_MS,
  type Transport,
} from "@/lib/clients/http";

const URL_UNDER_TEST = "https://example.test/pkg";

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), init);
}

/** A transport that records the init it receives and answers from a queue. */
function scriptedTransport(responses: Array<() => Promise<Response>>): {
  transport: Transport;
  calls: Array<{ url: string; init: RequestInit | undefined }>;
} {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const transport: Transport = (input, init) => {
    calls.push({ url: String(input), init });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return next();
  };
  return { transport, calls };
}

describe("fetchJson", () => {
  beforeEach(() => {
    clearCache();
    setCacheClock();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setCacheClock();
    clearCache();
  });

  describe("status mapping", () => {
    // Requirement 10.3
    it("maps 403 without a rate-limit header to error", async () => {
      const { transport } = scriptedTransport([
        () => Promise.resolve(new Response("{}", { status: 403 })),
      ]);
      const result = await fetchJson("k403", URL_UNDER_TEST, undefined, { transport });
      expect(result).toEqual({ status: "error" });
    });

    it("maps 403 with x-ratelimit-remaining above zero to error", async () => {
      const { transport } = scriptedTransport([
        () =>
          Promise.resolve(
            new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "5" } }),
          ),
      ]);
      const result = await fetchJson("k403b", URL_UNDER_TEST, undefined, { transport });
      expect(result).toEqual({ status: "error" });
    });

    it("maps 403 with x-ratelimit-remaining 0 to rate_limited", async () => {
      const { transport } = scriptedTransport([
        () =>
          Promise.resolve(
            new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
          ),
      ]);
      const result = await fetchJson("k403c", URL_UNDER_TEST, undefined, { transport });
      expect(result).toEqual({ status: "rate_limited" });
    });

    it("maps 429, 404, 5xx, and invalid JSON to typed results", async () => {
      expect(classifyHttpFailure(429, null)).toBe("rate_limited");
      expect(classifyHttpFailure(404, null)).toBe("not_found");
      expect(classifyHttpFailure(500, null)).toBe("error");

      const invalid = scriptedTransport([() => Promise.resolve(new Response("not json", { status: 200 }))]);
      expect(await fetchJson("kbad", URL_UNDER_TEST, undefined, { transport: invalid.transport })).toEqual({
        status: "error",
      });

      const network = scriptedTransport([() => Promise.reject(new TypeError("fetch failed"))]);
      expect(await fetchJson("knet", URL_UNDER_TEST, undefined, { transport: network.transport })).toEqual({
        status: "error",
      });
    });

    it("returns the parsed body for a 200 response", async () => {
      const { transport } = scriptedTransport([() => Promise.resolve(jsonResponse({ a: 1 }))]);
      const result = await fetchJson("kok", URL_UNDER_TEST, undefined, { transport });
      expect(result).toEqual({ status: "ok", data: { a: 1 } });
    });
  });

  describe("timeout signal", () => {
    // Requirements 10.1, 10.2
    it("passes an un-aborted abort signal to every request", async () => {
      const { transport, calls } = scriptedTransport([() => Promise.resolve(jsonResponse({}))]);

      await fetchJson("sig1", URL_UNDER_TEST, undefined, { transport });
      await fetchJson("sig2", URL_UNDER_TEST, { method: "POST", body: "{}" }, { transport });

      expect(calls).toHaveLength(2);
      for (const call of calls) {
        expect(call.init?.signal).toBeInstanceOf(AbortSignal);
        expect(call.init?.signal?.aborted).toBe(false);
      }
      expect(calls[1].init?.method).toBe("POST");
    });

    it("builds the request signal from AbortSignal.timeout(5000) by default", async () => {
      const spy = vi.spyOn(AbortSignal, "timeout");
      const { transport } = scriptedTransport([() => Promise.resolve(jsonResponse({}))]);

      await fetchJson("sigdefault", URL_UNDER_TEST, undefined, { transport });

      expect(REQUEST_TIMEOUT_MS).toBe(5000);
      expect(spy).toHaveBeenCalledWith(5000);
    });

    it("honours the timeoutMs override", async () => {
      const spy = vi.spyOn(AbortSignal, "timeout");
      const { transport } = scriptedTransport([() => Promise.resolve(jsonResponse({}))]);

      await fetchJson("sigoverride", URL_UNDER_TEST, undefined, { transport, timeoutMs: 123 });

      expect(spy).toHaveBeenCalledWith(123);
    });

    it("aborts the request signal when a caller signal aborts", async () => {
      const controller = new AbortController();
      let seen: AbortSignal | null | undefined;
      const transport: Transport = (_input, init) => {
        seen = init?.signal;
        const pending = new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
        controller.abort();
        return pending;
      };

      const result = await fetchJson("caller", URL_UNDER_TEST, undefined, {
        transport,
        signal: controller.signal,
      });

      expect(result).toEqual({ status: "timeout" });
      expect(seen?.aborted).toBe(true);
    });

    it("resolves a hanging request to timeout once the time limit elapses", async () => {
      // AbortSignal.timeout is not driven by Vitest fake timers, so use the timeoutMs option.
      const transport: Transport = (_input, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });

      const result = await fetchJson("hang", URL_UNDER_TEST, undefined, { transport, timeoutMs: 20 });

      expect(result).toEqual({ status: "timeout" });
    });

    it("does not cache a timeout, so the next call hits the network again", async () => {
      let attempt = 0;
      const transport: Transport = (_input, init) => {
        attempt += 1;
        if (attempt === 1) {
          return new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          });
        }
        return Promise.resolve(jsonResponse({ ok: true }));
      };

      const first = await fetchJson("retry", URL_UNDER_TEST, undefined, { transport, timeoutMs: 10 });
      const second = await fetchJson("retry", URL_UNDER_TEST, undefined, { transport, timeoutMs: 10 });

      expect(first).toEqual({ status: "timeout" });
      expect(second).toEqual({ status: "ok", data: { ok: true } });
      expect(attempt).toBe(2);
    });
  });

  describe("reduce hook", () => {
    it("caches only the reduced value, not the raw body", async () => {
      const raw = { big: "x".repeat(100), keep: 7 };
      const reduce = vi.fn((data: unknown): number | null =>
        typeof data === "object" && data !== null ? (data as { keep: number }).keep : null,
      );
      const { transport, calls } = scriptedTransport([() => Promise.resolve(jsonResponse(raw))]);

      const first = await fetchJson<number>("reduce-cache", URL_UNDER_TEST, undefined, {
        transport,
        reduce,
      });

      expect(first).toEqual({ status: "ok", data: 7 });
      expect(reduce).toHaveBeenCalledTimes(1);
      expect(reduce).toHaveBeenCalledWith(raw);
      // The entry in the cache is the reduced result.
      expect(cacheGet("reduce-cache")).toEqual({ status: "ok", data: 7 });

      // A second call is served from the cache: no request, no second reduction.
      const second = await fetchJson<number>("reduce-cache", URL_UNDER_TEST, undefined, {
        transport,
        reduce,
      });
      expect(second).toEqual({ status: "ok", data: 7 });
      expect(calls).toHaveLength(1);
      expect(reduce).toHaveBeenCalledTimes(1);
    });

    it("maps a null reduction to error and does not cache it", async () => {
      const reduce = (): null => null;
      const { transport, calls } = scriptedTransport([() => Promise.resolve(jsonResponse({ a: 1 }))]);

      const first = await fetchJson<number>("reduce-null", URL_UNDER_TEST, undefined, { transport, reduce });
      const second = await fetchJson<number>("reduce-null", URL_UNDER_TEST, undefined, { transport, reduce });

      expect(first).toEqual({ status: "error" });
      expect(second).toEqual({ status: "error" });
      expect(cacheGet("reduce-null")).toBeUndefined();
      expect(calls).toHaveLength(2);
    });

    it("maps a throwing reduction to error and does not cache it", async () => {
      const reduce = (): number => {
        throw new Error("boom");
      };
      const { transport } = scriptedTransport([() => Promise.resolve(jsonResponse({ a: 1 }))]);

      const result = await fetchJson<number>("reduce-throw", URL_UNDER_TEST, undefined, { transport, reduce });

      expect(result).toEqual({ status: "error" });
      expect(cacheGet("reduce-throw")).toBeUndefined();
    });

    it("does not call the reducer for a failed response", async () => {
      const reduce = vi.fn((): number | null => 1);
      const { transport } = scriptedTransport([() => Promise.resolve(new Response("{}", { status: 404 }))]);

      const result = await fetchJson<number>("reduce-404", URL_UNDER_TEST, undefined, { transport, reduce });

      expect(result).toEqual({ status: "not_found" });
      expect(reduce).not.toHaveBeenCalled();
    });

    it("without a hook returns and caches the parsed body as before", async () => {
      const { transport } = scriptedTransport([() => Promise.resolve(jsonResponse({ a: 1 }))]);

      const result = await fetchJson("no-reduce", URL_UNDER_TEST, undefined, { transport });

      expect(result).toEqual({ status: "ok", data: { a: 1 } });
      expect(cacheGet("no-reduce")).toEqual({ status: "ok", data: { a: 1 } });
    });

    it("keeps REQUEST_TIMEOUT_MS at 5000 when a reducer is given", async () => {
      const spy = vi.spyOn(AbortSignal, "timeout");
      const { transport } = scriptedTransport([() => Promise.resolve(jsonResponse({ a: 1 }))]);

      await fetchJson<number>("reduce-timeout", URL_UNDER_TEST, undefined, {
        transport,
        reduce: () => 1,
      });

      expect(REQUEST_TIMEOUT_MS).toBe(5000);
      expect(spy).toHaveBeenCalledWith(5000);
    });
  });

  describe("cache", () => {
    // Requirement 10.6
    it("serves a fresh entry from the cache without a second request", async () => {
      const { transport, calls } = scriptedTransport([() => Promise.resolve(jsonResponse({ v: 1 }))]);

      const first = await fetchJson("fresh", URL_UNDER_TEST, undefined, { transport });
      const second = await fetchJson("fresh", URL_UNDER_TEST, undefined, { transport });

      expect(first).toEqual({ status: "ok", data: { v: 1 } });
      expect(second).toEqual(first);
      expect(calls).toHaveLength(1);
    });

    it("refetches once the entry has expired", async () => {
      let clock = 1_000_000;
      setCacheClock(() => clock);
      const bodies = [{ v: 1 }, { v: 2 }];
      let index = 0;
      const { transport, calls } = scriptedTransport([
        () => Promise.resolve(jsonResponse(bodies[Math.min(index++, bodies.length - 1)])),
      ]);

      const first = await fetchJson("expiry", URL_UNDER_TEST, undefined, { transport });

      clock += CACHE_TTL_MS - 1;
      const stillFresh = await fetchJson("expiry", URL_UNDER_TEST, undefined, { transport });

      clock += 1;
      const afterExpiry = await fetchJson("expiry", URL_UNDER_TEST, undefined, { transport });

      expect(first).toEqual({ status: "ok", data: { v: 1 } });
      expect(stillFresh).toEqual({ status: "ok", data: { v: 1 } });
      expect(afterExpiry).toEqual({ status: "ok", data: { v: 2 } });
      expect(calls).toHaveLength(2);
    });

    it("refetches after a custom ttlMs elapses", async () => {
      let clock = 0;
      setCacheClock(() => clock);
      const { transport, calls } = scriptedTransport([() => Promise.resolve(jsonResponse({ v: 1 }))]);

      await fetchJson("ttl", URL_UNDER_TEST, undefined, { transport, ttlMs: 100 });
      clock = 99;
      await fetchJson("ttl", URL_UNDER_TEST, undefined, { transport, ttlMs: 100 });
      expect(calls).toHaveLength(1);

      clock = 100;
      await fetchJson("ttl", URL_UNDER_TEST, undefined, { transport, ttlMs: 100 });
      expect(calls).toHaveLength(2);
    });

    it("caches not_found but not error or rate_limited", async () => {
      const notFound = scriptedTransport([() => Promise.resolve(new Response("{}", { status: 404 }))]);
      await fetchJson("nf", URL_UNDER_TEST, undefined, { transport: notFound.transport });
      await fetchJson("nf", URL_UNDER_TEST, undefined, { transport: notFound.transport });
      expect(notFound.calls).toHaveLength(1);

      const failing = scriptedTransport([() => Promise.resolve(new Response("{}", { status: 500 }))]);
      await fetchJson("err", URL_UNDER_TEST, undefined, { transport: failing.transport });
      await fetchJson("err", URL_UNDER_TEST, undefined, { transport: failing.transport });
      expect(failing.calls).toHaveLength(2);

      const limited = scriptedTransport([() => Promise.resolve(new Response("{}", { status: 429 }))]);
      await fetchJson("rl", URL_UNDER_TEST, undefined, { transport: limited.transport });
      await fetchJson("rl", URL_UNDER_TEST, undefined, { transport: limited.transport });
      expect(limited.calls).toHaveLength(2);
    });
  });
});
