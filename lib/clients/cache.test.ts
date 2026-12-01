import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CACHE_TTL_MS, cacheGet, cacheSet, clearCache, setCacheClock } from "./cache";
import type { Fetched } from "@/lib/types";

describe("TTL cache", () => {
  let time = 0;

  beforeEach(() => {
    time = 1_000;
    setCacheClock(() => time);
    clearCache();
  });

  afterEach(() => {
    setCacheClock();
    clearCache();
  });

  it("returns undefined for a missing key", () => {
    expect(cacheGet("missing")).toBeUndefined();
  });

  it("stores and returns ok results", () => {
    const value: Fetched<number> = { status: "ok", data: 42 };
    cacheSet("k", value, CACHE_TTL_MS);
    expect(cacheGet<number>("k")).toEqual(value);
  });

  it("stores and returns not_found results", () => {
    cacheSet("k", { status: "not_found" }, CACHE_TTL_MS);
    expect(cacheGet("k")).toEqual({ status: "not_found" });
  });

  it.each(["rate_limited", "timeout", "error", "not_applicable"] as const)(
    "does not store %s results",
    (status) => {
      cacheSet("k", { status }, CACHE_TTL_MS);
      expect(cacheGet("k")).toBeUndefined();
    },
  );

  it("keeps an entry until one TTL has elapsed, then expires it", () => {
    cacheSet("k", { status: "ok", data: "x" }, CACHE_TTL_MS);

    time += CACHE_TTL_MS - 1;
    expect(cacheGet("k")).toEqual({ status: "ok", data: "x" });

    time += 1;
    expect(cacheGet("k")).toBeUndefined();
  });

  it("does not overwrite a cached value with an uncacheable one", () => {
    cacheSet("k", { status: "ok", data: 1 }, CACHE_TTL_MS);
    cacheSet("k", { status: "timeout" }, CACHE_TTL_MS);
    expect(cacheGet("k")).toEqual({ status: "ok", data: 1 });
  });

  it("clearCache removes all entries", () => {
    cacheSet("a", { status: "ok", data: 1 }, CACHE_TTL_MS);
    cacheSet("b", { status: "not_found" }, CACHE_TTL_MS);
    clearCache();
    expect(cacheGet("a")).toBeUndefined();
    expect(cacheGet("b")).toBeUndefined();
  });
});
