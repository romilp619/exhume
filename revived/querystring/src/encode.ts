// Port of querystring@0.2.1 encode.js (the legacy Node querystring serializer), reproduced line by
// line. The original runs in strict mode ('use strict'); ES modules are strict too.
//
// The parameters are typed `unknown` because the original accepts any value at runtime. Only the
// runtime operations of the original are reproduced; the casts below change types, never behavior.

/**
 * Serializes the passed object into a string. Numeric values must be finite. Any other input
 * values (null, undefined, objects, bigint, symbols, functions, non-finite numbers) are coerced
 * to empty strings.
 *
 * @param obj The object to serialize into a URL query string
 * @param sep The substring used to delimit key and value pairs in the query string (default `&`)
 * @param eq The substring used to delimit keys and values in the query string (default `=`)
 * @param name Used as the key when `obj` is not an object
 */
export type EncodeFunction = (obj?: unknown, sep?: unknown, eq?: unknown, name?: unknown) => string;

const stringifyPrimitive = function (v: unknown): string | number {
  switch (typeof v) {
    case "string":
      return v;

    case "boolean":
      return v ? "true" : "false";

    case "number":
      return isFinite(v) ? v : "";

    default:
      return "";
  }
};

// The original assigns an anonymous function expression to module.exports, so the function has
// an empty `name` and `length` 4. Returning the expression from a factory keeps `name` empty
// (a `const encode = function () {}` binding would infer the name "encode").
function createEncode(): EncodeFunction {
  return function (obj: unknown, sep: unknown, eq: unknown, name: unknown): string {
    sep = sep || "&";
    eq = eq || "=";
    if (obj === null) {
      obj = undefined;
    }

    if (typeof obj === "object") {
      // `obj` is read twice per key (Array.isArray, then the value), as in the original. The name
      // `obj` is kept so that V8 error messages (which quote the source text) are identical.
      return Object.keys(obj as object)
        .map(function (k) {
          const ks = encodeURIComponent(stringifyPrimitive(k)) + (eq as string);
          if (Array.isArray((obj as Record<string, unknown>)[k])) {
            return ((obj as Record<string, unknown>)[k] as unknown[])
              .map(function (v) {
                return ks + encodeURIComponent(stringifyPrimitive(v));
              })
              .join(sep as string);
          } else {
            return ks + encodeURIComponent(stringifyPrimitive((obj as Record<string, unknown>)[k]));
          }
        })
        .filter(Boolean)
        .join(sep as string);
    }

    if (!name) return "";
    return (
      encodeURIComponent(stringifyPrimitive(name)) +
      (eq as string) +
      encodeURIComponent(stringifyPrimitive(obj))
    );
  };
}

export const encodeImpl: EncodeFunction = createEncode();
