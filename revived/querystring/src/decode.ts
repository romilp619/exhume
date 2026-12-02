// Port of querystring@0.2.1 decode.js (the legacy Node querystring parser), reproduced line by line.
// The original runs in strict mode ('use strict'); ES modules are strict too.
//
// The parameters are typed `unknown` because the original accepts any value at runtime: a
// non-string `qs` returns {}, a truthy non-string `sep` goes to String.prototype.split, a truthy
// non-string `eq` goes to String.prototype.indexOf. Only the runtime operations of the original
// are reproduced; the casts below change types, never behavior.

/** The result of `decode`: a plain object (prototype Object.prototype) of decoded keys. */
export type DecodeResult = Record<PropertyKey, unknown>;

/**
 * Parses a URL query string into a collection of key and value pairs.
 *
 * @param qs The URL query string to parse
 * @param sep The substring used to delimit key and value pairs in the query string (default `&`)
 * @param eq The substring used to delimit keys and values in the query string (default `=`)
 * @param options `options.maxKeys` is the maximum number of pairs to parse (default 1000, 0 or less
 * means no limit). `options.decodeURIComponent` is accepted for compatibility and ignored.
 */
export type DecodeFunction = (
  qs?: unknown,
  sep?: unknown,
  eq?: unknown,
  options?: unknown,
) => DecodeResult;

// If obj.hasOwnProperty has been overridden, then calling
// obj.hasOwnProperty(prop) will break.
// See: https://github.com/joyent/node/issues/1707
function hasOwnProperty(obj: object, prop: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, prop);
}

// The original assigns an anonymous function expression to module.exports, so the function has
// an empty `name` and `length` 4. Returning the expression from a factory keeps `name` empty
// (a `const decode = function () {}` binding would infer the name "decode").
function createDecode(): DecodeFunction {
  return function (qs: unknown, sep: unknown, eq: unknown, options: unknown): DecodeResult {
    sep = sep || "&";
    eq = eq || "=";
    const obj: Record<string, unknown> = {};

    if (typeof qs !== "string" || qs.length === 0) {
      return obj;
    }

    const regexp = /\+/g;
    // The original reassigns `qs` to the split result and keeps using the name `qs`; the same
    // names are kept here so that V8 error messages (which quote the source text) are identical.
    // `sep` may be any truthy value, and String.prototype.split handles it (strings, numbers,
    // regular expressions, arrays, ...).
    qs = qs.split(sep as string);

    let maxKeys: unknown = 1000;
    if (options && typeof (options as { maxKeys?: unknown }).maxKeys === "number") {
      maxKeys = (options as { maxKeys?: unknown }).maxKeys;
    }

    let len = (qs as string[]).length;
    // maxKeys <= 0 means that we should not limit keys count
    if ((maxKeys as number) > 0 && len > (maxKeys as number)) {
      len = maxKeys as number;
    }

    for (let i = 0; i < len; ++i) {
      const x = (qs as string[])[i]!.replace(regexp, "%20");
      const idx = x.indexOf(eq as string);
      let kstr: string;
      let vstr: string;

      if (idx >= 0) {
        kstr = x.substr(0, idx);
        vstr = x.substr(idx + 1);
      } else {
        kstr = x;
        vstr = "";
      }

      const k = decodeURIComponent(kstr);
      const v = decodeURIComponent(vstr);

      if (!hasOwnProperty(obj, k)) {
        obj[k] = v;
      } else if (Array.isArray(obj[k])) {
        (obj[k] as unknown[]).push(v);
      } else {
        obj[k] = [obj[k], v];
      }
    }

    return obj;
  };
}

export const decodeImpl: DecodeFunction = createDecode();
