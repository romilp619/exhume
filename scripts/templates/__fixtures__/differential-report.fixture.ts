// Fixture for scripts/templates/differential-report.test.ts.
//
// This file is NOT a root test: its name does not match `*.test.ts`, so the
// root `npx vitest --run` never picks it up. The unit test runs it in a child
// vitest process with `vitest.fixture.config.ts`, which includes only
// `*.fixture.ts` in this folder. The second property fails on purpose.
import fc from "fast-check";
import { differentialProperty } from "../differential-report";

/** Passes on every input; 1,500 runs so the count differs from the default. */
differentialProperty("fixture passing property", fc.integer(), () => {}, 1500);

/** Passes on the first nine inputs and fails on the tenth, so `runs` is exactly 10. */
let calls = 0;
differentialProperty("fixture failing property", fc.integer(), () => {
  calls += 1;
  if (calls >= 10) throw new Error("deliberate failure from the fixture");
});
