// The module object of querystring@0.2.1 (index.js):
//   exports.decode = exports.parse = require('./decode');
//   exports.encode = exports.stringify = require('./encode');
// `parse` is assigned before `decode`, and `stringify` before `encode`, so the own-key order is
// parse, decode, stringify, encode. `decode === parse` and `encode === stringify` are the same
// function objects.
import { decodeImpl } from "./decode.js";
import type { DecodeFunction } from "./decode.js";
import { encodeImpl } from "./encode.js";
import type { EncodeFunction } from "./encode.js";

export interface QuerystringModule {
  decode: DecodeFunction;
  parse: DecodeFunction;
  encode: EncodeFunction;
  stringify: EncodeFunction;
}

const exportsObject = {} as QuerystringModule;
exportsObject.decode = exportsObject.parse = decodeImpl;
exportsObject.encode = exportsObject.stringify = encodeImpl;

export const querystringModule: QuerystringModule = exportsObject;
