import { describe, expect, it, vi } from "vitest";
import type { ClientBundle } from "@/lib/clients/bundle";
import type { RateLimiter } from "@/lib/rate-limit";
import type { ToolContext } from "../tool-context";
import { RATE_LIMITED_MESSAGE, UNEXPECTED_MESSAGE } from "./errors";
import { runNetworkCall, TOOL_LIMITER_KEY } from "./network-call";

const fakeClients = {} as ClientBundle;

function makeCtx(overrides: Partial<ToolContext> = {}): {
  ctx: ToolContext;
  signals: AbortSignal[];
  createClients: ReturnType<typeof vi.fn>;
  check: ReturnType<typeof vi.fn>;
} {
  const signals: AbortSignal[] = [];
  const createClients = vi.fn((o: { token: string | undefined; signal: AbortSignal }) => {
    signals.push(o.signal);
    return fakeClients;
  });
  const check = vi.fn(() => true);
  const ctx: ToolContext = {
    rateLimiter: { check } as RateLimiter,
    registry: null,
    getToken: () => undefined,
    now: () => new Date(0),
    deadlineMs: 10_000,
    createClients,
    ...overrides,
  };
  return { ctx, signals, createClients, check };
}

const okMap = (args: unknown): { value: unknown } => ({ value: args });
const okResult = { content: [{ type: "text" as const, text: "ok" }] };

describe("runNetworkCall", () => {
  it("rejects on the limiter first, before mapping or building clients", async () => {
    const map = vi.fn(okMap);
    const { ctx, createClients } = makeCtx({ rateLimiter: { check: () => false } });
    const run = vi.fn(() => okResult);

    const result = await runNetworkCall(ctx, {}, map, run);

    expect(result).toEqual({
      content: [{ type: "text", text: RATE_LIMITED_MESSAGE }],
      isError: true,
    });
    expect(map).not.toHaveBeenCalled();
    expect(createClients).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("checks the limiter with one fixed key", async () => {
    const { ctx, check } = makeCtx();
    await runNetworkCall(ctx, {}, okMap, () => okResult);
    await runNetworkCall(ctx, { a: 1 }, okMap, () => okResult);
    expect(check.mock.calls).toEqual([[TOOL_LIMITER_KEY], [TOOL_LIMITER_KEY]]);
  });

  it("returns the mapper's error and builds no clients", async () => {
    const { ctx, createClients, check } = makeCtx();
    const run = vi.fn(() => okResult);

    const result = await runNetworkCall(ctx, {}, () => ({ message: "name must be a string" }), run);

    expect(result).toEqual({
      content: [{ type: "text", text: "name must be a string" }],
      isError: true,
    });
    expect(check).toHaveBeenCalledTimes(1);
    expect(createClients).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("builds one bundle with the token and aborts the signal after the call", async () => {
    const { ctx, signals, createClients } = makeCtx({ getToken: () => "tok" });
    let seenClients: ClientBundle | undefined;
    let duringCall: boolean | undefined;

    const result = await runNetworkCall(ctx, { x: 1 }, okMap, (request, clients) => {
      seenClients = clients;
      duringCall = signals[0]?.aborted;
      expect(request).toEqual({ value: { x: 1 } });
      return okResult;
    });

    expect(result).toBe(okResult);
    expect(createClients).toHaveBeenCalledTimes(1);
    expect(createClients.mock.calls[0]?.[0]).toMatchObject({ token: "tok" });
    expect(seenClients).toBe(fakeClients);
    expect(duringCall).toBe(false);
    expect(signals[0]?.aborted).toBe(true);
  });

  it("aborts the signal after the deadline once startDeadline is called, not before", async () => {
    const { ctx, signals } = makeCtx({ deadlineMs: 20 });
    let beforeStart: boolean | undefined;
    let afterDeadline: boolean | undefined;

    await runNetworkCall(ctx, {}, okMap, async (_request, _clients, startDeadline) => {
      await new Promise((r) => setTimeout(r, 40));
      beforeStart = signals[0]?.aborted;
      startDeadline();
      await new Promise((r) => setTimeout(r, 60));
      afterDeadline = signals[0]?.aborted;
      return okResult;
    });

    expect(beforeStart).toBe(false);
    expect(afterDeadline).toBe(true);
  });

  it("maps a throwing client factory or run body to the fixed unexpected message", async () => {
    const boom = makeCtx({
      createClients: () => {
        throw new Error("secret-token /tmp/x");
      },
    });
    const first = await runNetworkCall(boom.ctx, {}, okMap, () => okResult);
    expect(first).toEqual({ content: [{ type: "text", text: UNEXPECTED_MESSAGE }], isError: true });

    const { ctx, signals } = makeCtx();
    const second = await runNetworkCall(ctx, {}, okMap, () => {
      throw new Error("secret");
    });
    expect(second).toEqual({ content: [{ type: "text", text: UNEXPECTED_MESSAGE }], isError: true });
    expect(signals[0]?.aborted).toBe(true);
  });

  it("turns a ToolError returned by the run body into an error result", async () => {
    const { ctx } = makeCtx();
    const result = await runNetworkCall(ctx, {}, okMap, () => ({ message: "Repository not found" }));
    expect(result).toEqual({
      content: [{ type: "text", text: "Repository not found" }],
      isError: true,
    });
  });
});
