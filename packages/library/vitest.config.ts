import { defineConfig } from "vitest/config";

// The library's own unit tests (one per part) + the catalog test. They import
// part implementations from source, so no build step is needed to run them. The
// reuse-proof DEMOS live in proofs/* as their own workspace packages (each with
// its own smoke test + `gitcade validate`), because they consume @gitcade/library
// as a built, published-shaped package — exactly as ecosystem games do.
// Coverage thresholds are a RATCHET, not a target: each sits just under the level the suite
// already holds, so a change that reduces coverage fails CI while normal work never trips it.
// Raise them when the real number rises — never lower them to make a build pass.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary", "html"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/index.ts", "src/**/*.d.ts"],
      thresholds: { statements: 90, branches: 79, functions: 91, lines: 90 },
    },
  },
});
