/**
 * Pure helpers for putting untrusted names into URL path segments (Req 5.5).
 *
 * `encodeURIComponent` has two gaps that matter for request URLs:
 * - it throws `URIError` on lone UTF-16 surrogates, and
 * - it returns "." and ".." unchanged, which a URL parser treats as path
 *   navigation.
 *
 * `encodePathSegment` closes both. Note that the WHATWG URL parser also treats
 * `%2e` and `%2e%2e` as dot segments, so encoding alone cannot make a "." or
 * ".." segment safe. Request builders must also refuse to send a request for
 * such a segment, which `isDotSegment` lets them test.
 */

const REPLACEMENT_CHARACTER = "\uFFFD";

/** Replaces every lone surrogate with U+FFFD, leaving valid pairs intact. */
export function toWellFormed(text: string): string {
  let result = "";
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += text.slice(i, i + 2);
        i += 1;
      } else {
        result += REPLACEMENT_CHARACTER;
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      result += REPLACEMENT_CHARACTER;
    } else {
      result += text[i];
    }
  }
  return result;
}

/** True when `segment` is exactly "." or "..", which URL parsers collapse. */
export function isDotSegment(segment: string): boolean {
  return segment === "." || segment === "..";
}

/**
 * Encodes one URL path segment. Never throws. Lone surrogates become U+FFFD,
 * and a segment that is exactly "." or ".." is written as `%2e` / `%2e%2e`.
 */
export function encodePathSegment(segment: string): string {
  if (segment === ".") return "%2e";
  if (segment === "..") return "%2e%2e";
  return encodeURIComponent(toWellFormed(segment));
}
