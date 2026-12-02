import { querystringModule } from "./querystring.js";

// The 4 named exports of querystring@0.2.1. Each is the same function object as the property of
// the module object, so `decode === parse`, `encode === stringify` and `decode === default.decode`.
export const decode = querystringModule.decode;
export const parse = querystringModule.parse;
export const encode = querystringModule.encode;
export const stringify = querystringModule.stringify;
