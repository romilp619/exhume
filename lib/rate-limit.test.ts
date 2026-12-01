import { describe, expect, it } from "vitest";
import {
  clientKeyFromHeaders,
  createRateLimiter,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
  UNDETERMINED_CLIENT_KEY,
} from "./rate-limit";

function makeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

function headersOf(entries: Record<string, string>) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

describe("createRateLimiter", () => {
  it("allows 10 requests in the window and denies the 11th", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
      expect(limiter.check("1.2.3.4")).toBe(true);
    }
    expect(limiter.check("1.2.3.4")).toBe(false);
  });

  it("does not record denied requests", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) limiter.check("a");
    clock.advance(1_000);
    expect(limiter.check("a")).toBe(false);
    expect(limiter.check("a")).toBe(false);

    // The 10 allowed requests (at t0) leave the window; denied ones must not extend it.
    clock.advance(RATE_LIMIT_WINDOW_MS - 1_000);
    expect(limiter.check("a")).toBe(true);
  });

  it("evicts a request that is exactly 60 s old", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) limiter.check("a");
    expect(limiter.check("a")).toBe(false);

    clock.advance(RATE_LIMIT_WINDOW_MS);
    expect(limiter.check("a")).toBe(true);
  });

  it("keeps a request that is 59,999 ms old", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) limiter.check("a");

    clock.advance(RATE_LIMIT_WINDOW_MS - 1);
    expect(limiter.check("a")).toBe(false);
  });

  it("evicts only the requests that reached 60 s", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    limiter.check("a"); // t0
    clock.advance(30_000);
    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS - 1; i++) limiter.check("a"); // t0+30s
    expect(limiter.check("a")).toBe(false);

    clock.advance(30_000); // first request is exactly 60 s old; the other nine are 30 s old
    expect(limiter.check("a")).toBe(true);
    expect(limiter.check("a")).toBe(false);
  });

  it("counts separate keys independently", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) limiter.check("1.1.1.1");
    expect(limiter.check("1.1.1.1")).toBe(false);
    expect(limiter.check("2.2.2.2")).toBe(true);
  });

  it("does not share state between limiter instances", () => {
    const clock = makeClock();
    const first = createRateLimiter(clock.now);
    const second = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) first.check("a");
    expect(first.check("a")).toBe(false);
    expect(second.check("a")).toBe(true);
  });
});

describe("clientKeyFromHeaders", () => {
  it("uses the shared key when x-forwarded-for is missing", () => {
    expect(clientKeyFromHeaders(headersOf({}))).toBe(UNDETERMINED_CLIENT_KEY);
  });

  it("uses the shared key when x-forwarded-for is empty or blank", () => {
    expect(clientKeyFromHeaders(headersOf({ "x-forwarded-for": "" }))).toBe(UNDETERMINED_CLIENT_KEY);
    expect(clientKeyFromHeaders(headersOf({ "x-forwarded-for": "   " }))).toBe(UNDETERMINED_CLIENT_KEY);
  });

  it("returns the trimmed first entry of x-forwarded-for", () => {
    expect(clientKeyFromHeaders(headersOf({ "x-forwarded-for": "  203.0.113.7 , 10.0.0.1, 10.0.0.2" }))).toBe(
      "203.0.113.7",
    );
    expect(clientKeyFromHeaders(headersOf({ "x-forwarded-for": "198.51.100.4" }))).toBe("198.51.100.4");
  });

  it("makes all requests with an unknown IP share one counter", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
      expect(limiter.check(clientKeyFromHeaders(headersOf({})))).toBe(true);
    }
    expect(limiter.check(clientKeyFromHeaders(headersOf({ "x-forwarded-for": "" })))).toBe(false);
    expect(limiter.check(clientKeyFromHeaders(headersOf({ "x-forwarded-for": "9.9.9.9" })))).toBe(true);
  });

  it("counts requests from different forwarded IPs separately", () => {
    const clock = makeClock();
    const limiter = createRateLimiter(clock.now);
    const a = headersOf({ "x-forwarded-for": "1.1.1.1, 5.5.5.5" });
    const b = headersOf({ "x-forwarded-for": "2.2.2.2, 5.5.5.5" });

    for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) limiter.check(clientKeyFromHeaders(a));
    expect(limiter.check(clientKeyFromHeaders(a))).toBe(false);
    expect(limiter.check(clientKeyFromHeaders(b))).toBe(true);
  });
});
