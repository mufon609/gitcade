// GitCade web app config. The web app loads the SAME repo-root .env the worker
// and artifact-server use (DATABASE_URL, GitHub OAuth, S3/artifact base URL) so
// there is one source of truth for secrets — see src/lib/env.ts, which all
// server modules import. We also pre-load it here so Next's own build/runtime
// process.env is populated before any module evaluates.
import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(here, "..", "..", ".env") });

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // @gitcade/sdk is an ESM workspace package, and the API routes read game.json through its
  // manifest schema. Transpile it so Next bundles it into them.
  transpilePackages: ["@gitcade/sdk"],
  // This repo's static-analysis gate is `tsc --noEmit` (the `typecheck` script),
  // not ESLint — keep `next build` from attempting an eslint pass it has no config for.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
