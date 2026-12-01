import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  createRateLimiter,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
} from "@/lib/rate-limit";

const NUM_RUNS = 100;

/**
 * Gaps (ms) between consecutive requests from one client. Mixes bursts (0), small
 * gaps, and gaps at and around the window length so the 60 s boundary is exercised.
 */
const gapMs: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.constant(0) },
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 15_000 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      RATE_LIMIT_WINDOW_MS - 1,
      RATE_LIMIT_WINDOW_MS,
      RATE_LIMIT_WINDOW_MS + 1,
    ),
  },
  { weight: 1, arbitrary: fc.integer({ min: 0, max: 3 * RATE_LIMIT_WINDOW_MS }) },
);

/** Non-decreasing request timestamps (ms) from one Client_IP. */
const requestTimes: fc.Arbitrary<number[]> = fc
  .tuple(
    fc.integer({ min: 0, max: 1_000_000_000_000 }),
    fc.array(gapMs, { minLength: 1, maxLength: 60 }),
  )
  .map(([start, gaps]) => {
    const times = [start];
    for (const gap of gaps) times.push(times[times.length - 1] + gap);
    return times;
  });

describe("rate-limit properties", () => {
  // Feature: graveyard-scan, Property 49: A request is allowed exactly when fewer than 10 requests fall within the trailing 60-second window
  it("Property 49: A request is allowed exactly when fewer than 10 requests fall within the trailing 60-second window", () => {
    // **Validates: Requirements 19.3**
    fc.assert(
      fc.property(requestTimes, fc.string({ minLength: 1, maxLength: 20 }), (times, key) => {
        let clock = 0;
        const limiter = createRateLimiter(() => clock);

        // Reference model: timestamps of the requests that were allowed (denied ones are not recorded).
        const allowedAt: number[] = [];

        for (const t of times) {
          clock = t;
          const inWindow = allowedAt.filter((a) => a > t - RATE_LIMIT_WINDOW_MS).length;
          const expected = inWindow < RATE_LIMIT_MAX_REQUESTS;

          const actual = limiter.check(key);

          expect(actual).toBe(expected);
          if (expected) allowedAt.push(t);

          // The window never holds more than the maximum.
          expect(
            allowedAt.filter((a) => a > t - RATE_LIMIT_WINDOW_MS).length,
          ).toBeLessThanOrEqual(RATE_LIMIT_MAX_REQUESTS);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 50: Every recorded request older than 60 seconds is discarded and never counts toward a later window
  it("Property 50: Every recorded request older than 60 seconds is discarded and never counts toward a later window", () => {
    // **Validates: Requirements 19.6**
    fc.assert(
      fc.property(
        requestTimes,
        fc.integer({ min: 0, max: 3 * RATE_LIMIT_WINDOW_MS }),
        fc.string({ minLength: 1, maxLength: 20 }),
        (times, extraMs, key) => {
          let clock = 0;
          const limiter = createRateLimiter(() => clock);

          // Arbitrary history, possibly saturating the window.
          for (const t of times) {
            clock = t;
            limiter.check(key);
          }

          // Advance so every recorded request is at least 60 s old (exactly 60 s counts as old).
          clock = times[times.length - 1] + RATE_LIMIT_WINDOW_MS + extraMs;

          // None of the old requests count: a full fresh quota is available, then the limit applies.
          for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
            expect(limiter.check(key)).toBe(true);
          }
          expect(limiter.check(key)).toBe(false);

          // Advancing again discards those requests too, restoring a full quota.
          clock += RATE_LIMIT_WINDOW_MS;
          for (let i = 0; i < RATE_LIMIT_MAX_REQUESTS; i++) {
            expect(limiter.check(key)).toBe(true);
          }
          expect(limiter.check(key)).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
