// ESM entry and the source of the published type declarations.
// The original is CommonJS, so its module object is also the ESM default export.
// The CJS build uses ./entry-cjs.ts (named exports only), so require() does not gain
// an enumerable `default` key.
import { ipModule } from "./ip.js";

export * from "./named.js";
export type { IndexableBuffer, IpModule, Subnet } from "./ip.js";

export default ipModule;
