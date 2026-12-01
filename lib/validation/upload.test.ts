import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES, validateUpload } from "./upload";

const encoder = new TextEncoder();

/** Valid JSON text padded with spaces to exactly `size` bytes. */
function jsonOfSize(size: number): Uint8Array {
  const base = encoder.encode("{}");
  const bytes = new Uint8Array(size).fill(0x20);
  bytes.set(base, 0);
  return bytes;
}

describe("validateUpload", () => {
  it("uses a 512 KiB limit", () => {
    expect(MAX_UPLOAD_BYTES).toBe(524288);
  });

  // Validates: Requirements 3.2
  describe("size limit", () => {
    it("accepts a file of exactly 512 KiB", () => {
      const result = validateUpload(jsonOfSize(MAX_UPLOAD_BYTES));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.text.length).toBe(MAX_UPLOAD_BYTES);
    });

    it("rejects a file of 512 KiB + 1 byte with a message naming the limit", () => {
      const result = validateUpload(jsonOfSize(MAX_UPLOAD_BYTES + 1));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("512 KiB");
    });

    it("rejects an oversized file even when its content is not valid UTF-8", () => {
      const bytes = new Uint8Array(MAX_UPLOAD_BYTES + 1).fill(0xff);
      const result = validateUpload(bytes);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toContain("512 KiB");
    });
  });

  // Validates: Requirements 3.3
  describe("empty input", () => {
    it("rejects zero bytes with the exact empty-file message", () => {
      expect(validateUpload(new Uint8Array(0))).toEqual({
        ok: false,
        reason: "The uploaded file is empty",
      });
    });
  });

  // Validates: Requirements 3.4
  describe("invalid UTF-8", () => {
    const invalidSequences: Array<[string, number[]]> = [
      ["lone continuation byte", [0x80]],
      ["0xFF byte", [0x7b, 0xff, 0x7d]],
      ["truncated 2-byte sequence", [0xc3]],
      ["truncated 3-byte sequence", [0x7b, 0xe2, 0x82]],
      ["overlong encoding of '/'", [0xc0, 0xaf]],
      ["UTF-16 surrogate encoded in UTF-8", [0xed, 0xa0, 0x80]],
      ["code point above U+10FFFF", [0xf4, 0x90, 0x80, 0x80]],
    ];

    it.each(invalidSequences)("rejects %s with a plain-text reason", (_name, bytes) => {
      const result = validateUpload(Uint8Array.from(bytes));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe("The uploaded file is not valid UTF-8 text");
      }
    });
  });

  // Validates: Requirements 3.4 (valid counterpart)
  describe("valid UTF-8", () => {
    it("accepts multi-byte characters and returns them unchanged", () => {
      const text = '{"name":"café-日本語-🪦"}';
      const result = validateUpload(encoder.encode(text));
      expect(result).toEqual({ ok: true, text });
    });

    it("accepts plain ASCII JSON", () => {
      const text = '{"dependencies":{"left-pad":"^1.3.0"}}';
      expect(validateUpload(encoder.encode(text))).toEqual({ ok: true, text });
    });

    it("counts bytes, not characters, against the limit", () => {
      // "€" is 3 bytes: 174762 * 3 = 524286 bytes (under), plus 3 more = over.
      const under = encoder.encode("€".repeat(174762));
      expect(under.byteLength).toBe(MAX_UPLOAD_BYTES - 2);
      expect(validateUpload(under).ok).toBe(true);

      const over = encoder.encode("€".repeat(174763));
      expect(over.byteLength).toBe(MAX_UPLOAD_BYTES + 1);
      expect(validateUpload(over).ok).toBe(false);
    });

    it("strips a leading UTF-8 BOM from the returned text", () => {
      const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...encoder.encode("{}")]);
      expect(validateUpload(bytes)).toEqual({ ok: true, text: "{}" });
    });
  });
});
