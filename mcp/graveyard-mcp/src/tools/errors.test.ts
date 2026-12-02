import { describe, expect, it } from "vitest";
import {
  UNEXPECTED_MESSAGE,
  guardTool,
  isToolError,
  jsonResult,
  textResult,
  toolError,
} from "./errors";

describe("result helpers", () => {
  it("toolError returns one text item with isError", () => {
    expect(toolError("nope")).toEqual({ content: [{ type: "text", text: "nope" }], isError: true });
  });

  it("jsonResult holds JSON.stringify of the value and is not an error", () => {
    const r = jsonResult({ a: [1, "x"] });
    expect(r.content).toEqual([{ type: "text", text: '{"a":[1,"x"]}' }]);
    expect(r.isError).toBeUndefined();
  });

  it("textResult is a non-error statement", () => {
    expect(textResult("hi")).toEqual({ content: [{ type: "text", text: "hi" }] });
  });

  it("isToolError recognises { message } only", () => {
    expect(isToolError({ message: "x" })).toBe(true);
    expect(isToolError({ content: [] })).toBe(false);
    expect(isToolError(null)).toBe(false);
    expect(isToolError("x")).toBe(false);
  });
});

describe("guardTool", () => {
  it("passes arguments and results through", async () => {
    const guarded = guardTool(async (a: number) => textResult(String(a + 1)));
    expect(await guarded(1)).toEqual(textResult("2"));
  });

  it("hides a synchronous throw's message and stack", async () => {
    const guarded = guardTool(() => {
      throw new Error("secret-boom /tmp/x");
    });
    const r = await guarded();
    expect(r).toEqual(toolError(UNEXPECTED_MESSAGE));
    expect(JSON.stringify(r)).not.toContain("secret-boom");
  });

  it("hides a rejection, including a non-Error value", async () => {
    const guarded = guardTool(async () => {
      throw "token=abc123 C:\\Users\\x";
    });
    const r = await guarded();
    expect(r).toEqual(toolError(UNEXPECTED_MESSAGE));
    expect(JSON.stringify(r)).not.toContain("abc123");
  });
});
