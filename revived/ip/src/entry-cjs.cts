// CJS entry. The original is a CommonJS module whose `module.exports` is a plain object holding
// the 20 functions. `export =` makes this build do the same, so `require("@exhume/ip")` returns
// that plain object: exactly the 20 export names, no `default` key and no `__esModule` marker
// (which would break `import ip from` interop in transpiled consumers).
import { ipModule } from "./ip.js";

export = ipModule;
