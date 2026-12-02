/**
 * Test fixture: a virtual clock for scans that take tens of seconds.
 *
 * `useVirtualClock()` registers `beforeEach` and `afterEach` hooks in the
 * calling `describe` (or file). Before each test it fakes `setTimeout`,
 * `clearTimeout`, `setInterval`, `clearInterval` and `Date`, and replaces
 * `AbortSignal.timeout` with a version built on the faked `setTimeout`, so
 * per-request limits and the scan deadline run on virtual time. After each test
 * it restores everything.
 *
 * Node's own `AbortSignal.timeout` uses an internal timer that fake timers do
 * not touch, which is why it has to be replaced.
 */

import { afterEach, beforeEach, vi, type MockInstance } from "vitest";

/** The faked `Date` starts here, so `now()` is the milliseconds since install. */
const ORIGIN_MS = Date.UTC(2025, 6, 1);

/** A real macrotask turn, captured before any test fakes timers. */
const realSetImmediate = globalThis.setImmediate;
const realYield = (): Promise<void> => new Promise<void>((resolve) => realSetImmediate(resolve));

export type RunOptions = {
  /** Virtual milliseconds advanced per step. Defaults to 50. */
  stepMs?: number;
  /** Give up after this much virtual time. Defaults to 120_000. */
  maxMs?: number;
};

export type VirtualClock = {
  /** Virtual milliseconds since the clock was installed for the current test. */
  now(): number;
  /** Advances virtual time, running due timers and pending promise work. */
  advance(ms: number): Promise<void>;
  /**
   * Advances virtual time in small steps until `promise` settles, then returns
   * its value. Throws if it has not settled after `maxMs` of virtual time.
   */
  runUntilSettled<T>(promise: Promise<T>, options?: RunOptions): Promise<T>;
  /** The `ms` argument of every `AbortSignal.timeout` call in the current test, in order. */
  readonly timeoutCalls: readonly number[];
};

export function useVirtualClock(): VirtualClock {
  const timeoutCalls: number[] = [];
  let timeoutSpy: MockInstance<typeof AbortSignal.timeout> | undefined;

  beforeEach(() => {
    timeoutCalls.length = 0;
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
      now: ORIGIN_MS,
    });
    timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      timeoutCalls.push(ms);
      const controller = new AbortController();
      // Resolved at call time, so it is the faked setTimeout.
      setTimeout(() => {
        controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
      }, ms);
      return controller.signal;
    });
  });

  afterEach(() => {
    timeoutSpy?.mockRestore();
    timeoutSpy = undefined;
    vi.useRealTimers();
  });

  const clock: VirtualClock = {
    now: () => Date.now() - ORIGIN_MS,

    async advance(ms) {
      await vi.advanceTimersByTimeAsync(ms);
      await realYield();
    },

    async runUntilSettled<T>(promise: Promise<T>, options: RunOptions = {}): Promise<T> {
      const stepMs = options.stepMs ?? 50;
      const maxMs = options.maxMs ?? 120_000;
      let settled = false;
      const watched = promise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        },
      );
      void watched;

      const startedAt = clock.now();
      await realYield();
      while (!settled) {
        if (clock.now() - startedAt >= maxMs) {
          throw new Error(`virtual clock: promise still pending after ${maxMs} ms of virtual time`);
        }
        await clock.advance(stepMs);
      }
      return promise;
    },

    timeoutCalls,
  };
  return clock;
}
