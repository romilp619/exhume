// ESM entry and the source of the published type declarations.
// The original is CommonJS, so its module object is also the ESM default export.
// The CJS build uses ./entry-cjs.cts (no default key), so require() does not gain
// an enumerable `default` key.
import { querystringModule } from "./querystring.js";

export * from "./named.js";
export type { DecodeFunction, DecodeResult } from "./decode.js";
export type { EncodeFunction } from "./encode.js";
export type { QuerystringModule } from "./querystring.js";

export default querystringModule;
