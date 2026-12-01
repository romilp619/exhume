import { describe, expect, it } from "vitest";

import { encodePathSegment, isDotSegment, toWellFormed } from "@/lib/clients/url-encode";

describe("toWellFormed", () => {
  it("replaces lone surrogates and keeps valid pairs", () => {
    expect(toWellFormed("a\ud800b")).toBe("a\ufffdb");
    expect(toWellFormed("a\udc00")).toBe("a\ufffd");
    expect(toWellFormed("\ud800")).toBe("\ufffd");
    expect(toWellFormed("😀x")).toBe("😀x");
  });
});

describe("isDotSegment", () => {
  it("matches only exactly . and ..", () => {
    expect(isDotSegment(".")).toBe(true);
    expect(isDotSegment("..")).toBe(true);
    expect(isDotSegment("...")).toBe(false);
    expect(isDotSegment("a.")).toBe(false);
    expect(isDotSegment("")).toBe(false);
  });
});

describe("encodePathSegment", () => {
  it("encodes scoped names and reserved characters", () => {
    expect(encodePathSegment("@types/node")).toBe("%40types%2Fnode");
    expect(encodePathSegment("a b?#")).toBe("a%20b%3F%23");
  });

  it("encodes dot segments", () => {
    expect(encodePathSegment(".")).toBe("%2e");
    expect(encodePathSegment("..")).toBe("%2e%2e");
    expect(encodePathSegment("...")).toBe("...");
    expect(encodePathSegment("../")).toBe("..%2F");
  });

  it("does not throw on lone surrogates", () => {
    expect(encodePathSegment("a\ud800")).toBe("a%EF%BF%BD");
    expect(encodePathSegment("\udfff")).toBe("%EF%BF%BD");
  });
});
