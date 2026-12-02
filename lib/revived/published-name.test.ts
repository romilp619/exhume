import { describe, expect, it } from "vitest";

import { REVIVED_PACKAGE_SCOPE } from "@/lib/revived/config";
import { isValidScope, toPublishedName } from "@/lib/revived/published-name";

describe("toPublishedName", () => {
  // Requirement 24.4: default scope is the Scope_Constant.
  it("maps an unscoped name to <scope>/<name> with the Scope_Constant", () => {
    expect(REVIVED_PACKAGE_SCOPE).toBe("@exhume");
    expect(toPublishedName("ip")).toBe("@exhume/ip");
    expect(toPublishedName("querystring")).toBe("@exhume/querystring");
  });

  it("maps a scoped name @<scope>/<name> to <scope>/<scope>__<name>", () => {
    expect(toPublishedName("@foo/bar")).toBe("@exhume/foo__bar");
  });

  // Requirement 24.4 / 24.6: a passed scope replaces the Scope_Constant.
  it("uses a custom scope instead of the Scope_Constant when given", () => {
    expect(toPublishedName("ip", "@acme")).toBe("@acme/ip");
    expect(toPublishedName("@foo/bar", "@acme")).toBe("@acme/foo__bar");
  });

  it("uses the Scope_Constant when the scope argument is undefined", () => {
    expect(toPublishedName("ip", undefined)).toBe(toPublishedName("ip"));
  });
});

describe("isValidScope", () => {
  it("accepts the Scope_Constant", () => {
    expect(isValidScope(REVIVED_PACKAGE_SCOPE)).toBe(true);
  });

  it("accepts scopes of length 1 and 100 after the @", () => {
    expect(isValidScope("@a")).toBe(true);
    expect(isValidScope("@0")).toBe(true);
    expect(isValidScope("@-")).toBe(true);
    expect(isValidScope(`@${"a".repeat(100)}`)).toBe(true);
  });

  it("rejects an empty scope and a scope longer than 100 characters", () => {
    expect(isValidScope("@")).toBe(false);
    expect(isValidScope(`@${"a".repeat(101)}`)).toBe(false);
  });

  it("rejects a leading . or _ but allows them later", () => {
    expect(isValidScope("@.foo")).toBe(false);
    expect(isValidScope("@_foo")).toBe(false);
    expect(isValidScope("@f.o_o-1")).toBe(true);
  });

  it("rejects uppercase letters", () => {
    expect(isValidScope("@Exhume")).toBe(false);
    expect(isValidScope("@exHume")).toBe(false);
  });

  it("rejects a missing @, a slash, whitespace, and other characters", () => {
    expect(isValidScope("exhume")).toBe(false);
    expect(isValidScope("")).toBe(false);
    expect(isValidScope("@ex/hume")).toBe(false);
    expect(isValidScope("@exhume ")).toBe(false);
    expect(isValidScope("@ex~hume")).toBe(false);
    expect(isValidScope("@@exhume")).toBe(false);
  });
});
