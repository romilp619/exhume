// Config used only by scripts/templates/differential-report.test.ts to run the
// differential-report fixture in a child vitest process. It includes nothing
// but `*.fixture.ts` in this folder, so the deliberately failing fixture stays
// out of the root test run.
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  test: {
    environment: "node",
    include: ["*.fixture.ts"],
  },
});
