import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

// Unit tests only — pure logic + the storage-bridge protocol round-trip. The
// integration test (real worker + DB) lives in vitest.integration.config.ts so
// `npm test` stays fast and infra-free.
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(here, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    globals: true,
    // Coverage here is LOW and the threshold is deliberately honest about it: the unit suite
    // covers `src/lib/*` logic, while the 14 API route handlers and every React component are
    // untested. Scoped to `src/lib` so the number measures what the suite actually claims to
    // cover — the routes/components gap is tracked as work, not hidden behind a wide denominator.
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary", "html"],
      include: ["src/lib/**/*.ts"],
      exclude: ["src/lib/**/*.d.ts"],
      thresholds: { statements: 45, branches: 69, functions: 59, lines: 45 },
    },
  },
});
