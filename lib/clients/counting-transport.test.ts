import { describe, expect, it } from "vitest";
import { createCountingTransport } from "./counting-transport";

const A = "https://api.github.com/repos/a/b";
const B = "https://api.github.com/repos/c/d";

describe("createCountingTransport", () => {
  it("serves scripted JSON and records method, URL, and Authorization", async () => {
    const t = createCountingTransport({ [A]: { status: 200, body: { ok: true } } });

    const res = await t.transport(A, { headers: { Authorization: "Bearer x" } });
    await t.transport(new URL(A), { method: "get" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(t.requests).toEqual([
      { method: "GET", url: A, hasAuthorization: true },
      { method: "GET", url: A, hasAuthorization: false },
    ]);
    expect(t.count(A)).toBe(2);
  });

  it("prefers a method-qualified key and can tell methods apart", async () => {
    const url = "https://api.osv.dev/v1/query";
    const t = createCountingTransport({
      [url]: { status: 405 },
      [`POST ${url}`]: { status: 200, body: "{}" },
    });

    expect((await t.transport(url, { method: "POST" })).status).toBe(200);
    expect((await t.transport(url)).status).toBe(405);
    expect(t.count(url, "POST")).toBe(1);
    expect(t.count(url)).toBe(2);
  });

  it("consumes a response sequence and repeats the last entry", async () => {
    const t = createCountingTransport({
      [A]: [{ status: 429 }, { status: 200 }],
    });

    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await t.transport(A)).status);
    expect(statuses).toEqual([429, 200, 200]);

    t.reset();
    expect(t.requests).toHaveLength(0);
    expect((await t.transport(A)).status).toBe(429);
  });

  it("rejects an unscripted request, naming it, and still records it", async () => {
    const t = createCountingTransport({});
    await expect(t.transport(A)).rejects.toThrow(`GET ${A}`);
    expect(t.count(A)).toBe(1);
  });

  it("returns redirects with Location untouched under redirect: manual", async () => {
    const t = createCountingTransport({
      [A]: { status: 301, headers: { Location: B } },
      [B]: { status: 200 },
    });

    for (const status of [301, 302, 307]) {
      const one = createCountingTransport({
        [A]: { status, headers: { Location: B } },
      });
      const res = await one.transport(A, { redirect: "manual" });
      expect(res.status).toBe(status);
      expect(res.headers.get("location")).toBe(B);
      expect(one.requests).toHaveLength(1);
    }

    await t.transport(A, { redirect: "manual" });
    expect(t.count(B)).toBe(0);
  });

  it("follows redirects (resolving relative Location) when not manual", async () => {
    const t = createCountingTransport({
      [A]: { status: 302, headers: { Location: "/repos/c/d" } },
      [B]: { status: 200, body: { hop: 2 } },
    });

    const res = await t.transport(A);
    expect(await res.json()).toEqual({ hop: 2 });
    expect(t.requests.map((r) => r.url)).toEqual([A, B]);
  });

  it("drops Authorization on a cross-origin followed redirect", async () => {
    const other = "https://evil.example/x";
    const t = createCountingTransport({
      [A]: { status: 307, headers: { Location: other } },
      [other]: { status: 200 },
    });

    await t.transport(A, { headers: { Authorization: "Bearer x" } });
    expect(t.requests.map((r) => r.hasAuthorization)).toEqual([true, false]);
  });

  it("rejects when a redirect loop exceeds the follow limit", async () => {
    const t = createCountingTransport(
      { [A]: { status: 302, headers: { Location: A } } },
      { maxFollowHops: 3 },
    );
    await expect(t.transport(A)).rejects.toThrow(/too many redirects/);
    expect(t.requests).toHaveLength(4);
  });

  it("rejects without recording when the signal is already aborted", async () => {
    const t = createCountingTransport({ [A]: { status: 200 } });
    const controller = new AbortController();
    controller.abort();

    await expect(t.transport(A, { signal: controller.signal })).rejects.toBeDefined();
    expect(t.requests).toHaveLength(0);
  });

  it("aborts a hanging request and a delayed request", async () => {
    const t = createCountingTransport({
      [A]: { status: 200, hang: true },
      [B]: { status: 200, delayMs: 10_000 },
    });

    for (const url of [A, B]) {
      const controller = new AbortController();
      const pending = t.transport(url, { signal: controller.signal });
      controller.abort(new Error("deadline"));
      await expect(pending).rejects.toThrow("deadline");
    }
  });

  it("honors AbortSignal.timeout on a hanging request", async () => {
    const t = createCountingTransport({ [A]: { status: 200, hang: true } });
    await expect(
      t.transport(A, { signal: AbortSignal.timeout(20) }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
