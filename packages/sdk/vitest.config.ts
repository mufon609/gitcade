import { defineConfig } from "vitest/config";

// The SDK's own unit tests. They import from `src/`, so no build step is needed.
//
// Coverage thresholds are a RATCHET, not a target: each is set just under the level the
// suite already holds, so a change that reduces coverage fails CI while normal work never
// trips it. Raise them when the real number rises — never lower them to make a build pass.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary", "html"],
      include: ["src/**/*.ts"],
      // `cli.ts` is the argv/exit-code shell around `validateGame` and is exercised through
      // the `validate:*` scripts, not vitest — counting it here would only mask the engine.
      exclude: ["src/cli.ts", "src/**/index.ts", "src/**/*.d.ts"],
      thresholds: { statements: 88, branches: 89, functions: 90, lines: 88 },
    },
  },
});
