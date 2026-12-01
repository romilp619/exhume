import { describe, expect, it } from "vitest";

import { validatePackageName } from "./package-name";

function expectAccepted(name: string): void {
  expect(validatePackageName(name)).toEqual({ ok: true });
}

function expectRejected(name: string): void {
  const result = validatePackageName(name);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason.length).toBeGreaterThan(0);
  }
}

describe("validatePackageName length boundaries (Req 5.1, 5.2)", () => {
  it("accepts an unscoped name of 214 characters", () => {
    expectAccepted("a".repeat(214));
  });

  it("rejects an unscoped name of 215 characters", () => {
    expectRejected("a".repeat(215));
  });

  it("accepts a single-character name and rejects the empty string", () => {
    expectAccepted("a");
    expectRejected("");
  });

  it("accepts a scoped name whose total length is 214 characters", () => {
    // "@" + "s" + "/" + name = 214
    const name = `@s/${"a".repeat(214 - 3)}`;
    expect(name).toHaveLength(214);
    expectAccepted(name);
  });

  it("rejects a scoped name whose total length is 215 characters", () => {
    const name = `@s/${"a".repeat(215 - 3)}`;
    expect(name).toHaveLength(215);
    expectRejected(name);
  });

  it("counts the scope toward the 214-character total", () => {
    // Each part is short enough alone, but the full name is 215 characters.
    const scope = "s".repeat(100);
    const local = "a".repeat(215 - 2 - scope.length);
    const name = `@${scope}/${local}`;
    expect(name).toHaveLength(215);
    expectRejected(name);
  });
});

describe("validatePackageName scoped names (Req 5.2)", () => {
  it("accepts a normal scoped name", () => {
    expectAccepted("@types/node");
  });

  it("rejects a scope with an empty name", () => {
    expectRejected("@scope/");
  });

  it("rejects an empty scope", () => {
    expectRejected("@/name");
  });

  it("rejects a scope without a slash", () => {
    expectRejected("@scope");
    expectRejected("@");
  });

  it("rejects a scoped name with a part that starts with '.' or '_'", () => {
    expectRejected("@.scope/name");
    expectRejected("@_scope/name");
    expectRejected("@scope/.name");
    expectRejected("@scope/_name");
  });

  it("rejects extra path segments in a scoped name", () => {
    expectRejected("@scope/name/extra");
  });
});

describe("validatePackageName unsafe names (Req 5.1)", () => {
  it.each(["__proto__", "_private", ".hidden"])(
    "rejects %s because it starts with '.' or '_'",
    (name) => {
      expectRejected(name);
    },
  );

  it("rejects '@scope/__proto__'", () => {
    expectRejected("@scope/__proto__");
  });

  it("accepts prototype-property names that are otherwise valid", () => {
    // These are legal npm names; they must not be mistaken for inherited keys.
    expectAccepted("constructor");
    expectAccepted("hasOwnProperty");
  });

  it.each([" leading", "trailing ", "in side", "a/b", "a\\b", "a%2fb", "a?b", "a#b"])(
    "rejects %j",
    (name) => {
      expectRejected(name);
    },
  );
});

describe("validatePackageName legacy uppercase names (Req 5.3)", () => {
  it.each(["JSONStream", "Base64", "@Scope/Name", "UPPER"])(
    "accepts %s",
    (name) => {
      expectAccepted(name);
    },
  );
});
