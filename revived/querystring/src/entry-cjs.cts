// CJS entry. The original is a CommonJS module whose `module.exports` is a plain object holding
// the 4 functions. `export =` makes this build do the same, so `require("@exhume/querystring")`
// returns that plain object: exactly the 4 export names, no `default` key and no `__esModule`
// marker (which would break `import qs from` interop in transpiled consumers).
import { querystringModule } from "./querystring.js";

export = querystringModule;
