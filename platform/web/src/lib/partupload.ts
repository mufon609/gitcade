// PART UPLOAD (v1-simple) — an owner publishes a custom behavior/entity from their
// game's src/custom-behaviors/ to the public catalog. Per the locked decisions:
//   • Submission runs schema validation + the part's UNIT TEST in the SANDBOX (the
//     worker's isolated builder IMAGE + the docker-sibling pattern — NOT the web
//     process). A part that fails validation or its test is rejected with readable
//     errors.
//   • License selection (MIT for code / CC-BY for assets) is MANDATORY.
//   • User parts are VENDORED into forks at remix time (sourceCode stored here);
//     the library stays frozen and is NEVER written to — there is no private registry.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prisma } from "./prisma";
import { env } from "./env";
import { bucketFor } from "./catalog";
import { readCatalog } from "./catalog-ingest";
import {
  dockerRun,
  imageExists,
  createVolume,
  removeVolume,
  copyIntoVolume,
  type RunResult,
} from "./sandbox-docker";

export interface PartUploadInput {
  id: string;
  kind: "behavior" | "entity";
  category: string;
  tags: string[];
  description: string;
  license: "MIT" | "CC-BY-4.0";
  /** The implementation module source (a self-contained BehaviorFn / entity def). */
  source: string;
  /** A vitest unit test exercising the implementation. REQUIRED — it is the gate. */
  test: string;
  /** Optional default instance params for the catalog definition. */
  params?: Record<string, unknown>;
  ownerId: string;
  ownerLogin?: string | null;
  sourceRepoUrl?: string | null;
  sourcePath?: string | null;
  /** Injectable sandbox runner for deterministic unit tests of this service. */
  runSandbox?: (input: SandboxInput) => Promise<SandboxResult>;
}

export interface SandboxInput {
  id: string;
  kind: string;
  partJson: unknown;
  source: string;
  test: string;
  fileExt: string;
}
export interface SandboxResult {
  ok: boolean;
  stage: "schema" | "test" | "image" | "infra";
  log: string;
}

const PART_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Cheap web-process pre-checks (instant, readable) BEFORE spinning the sandbox. */
export function precheckPartUpload(input: PartUploadInput): string[] {
  const errors: string[] = [];
  if (!PART_ID_RE.test(input.id)) errors.push(`id "${input.id}" must be kebab-case ([a-z0-9-]).`);
  if (!input.description?.trim()) errors.push("A description is required.");
  if (input.license !== "MIT" && input.license !== "CC-BY-4.0")
    errors.push("A license (MIT for code, CC-BY-4.0 for assets) MUST be selected.");
  if (!input.source?.trim()) errors.push("The implementation source is empty.");
  if (!input.test?.trim()) errors.push("A unit test is required — it is the validation gate.");
  // Shown as a link on the part's page.
  if (input.sourceRepoUrl && !/^https?:\/\//i.test(input.sourceRepoUrl)) errors.push("The source repository must be an http(s) address.");
  return errors;
}

/**
 * Who may write the part row for `partId`. Runs BEFORE the sandbox so a rejected upload
 * never burns a container, and returns null when the id is free to claim.
 *
 * Two distinct conflicts. Both were silently accepted while this wrote through a bare
 * `upsert`, whose key is `{partId, version, source}` with `version`/`source` hardcoded —
 * making `partId` ALONE the row identity, with no owner in the key and none on the update:
 *
 *  1. **Another user's part.** The update rewrote `sourceCode`/`definition` but never
 *     `ownerId`, so the row kept crediting the original author while serving someone else's
 *     code — and `remix.ts` vendors that `sourceCode` verbatim into a THIRD user's fork,
 *     committed under their GitHub token. A part id belongs to whoever published it first.
 *  2. **A frozen catalog id.** A user row sharing a `@gitcade/library` part id shadows it in
 *     the remix engine while the marketplace page still renders the real part. The catalog is
 *     the standard games are built against; its ids are not available to claim.
 */
async function checkIdClaim(
  partId: string,
  version: string,
  ownerId: string,
): Promise<PartUploadFailure | null> {
  // The catalog check reads CATALOG.json ITSELF, not the DB mirror. The mirror lazily
  // self-heals only from EMPTY, so a catalog that grew after first ingest leaves its newest
  // ids unmirrored — and an id resolved against the stale mirror is claimable: the attacker's
  // code then renders under a trusted catalog name and gets vendored into forks. The file is
  // the source of truth and is immune to mirror lag.
  const [mine, catalogClaims] = await Promise.all([
    prisma.part.findUnique({
      where: { partId_version_source: { partId, version, source: "user" } },
      select: { ownerId: true },
    }),
    Promise.resolve().then(() => readCatalog().parts.some((p) => p.id === partId)),
  ]);
  if (catalogClaims) {
    return {
      ok: false,
      stage: "conflict",
      errors: [`"${partId}" is a @gitcade/library catalog part id and cannot be reused — pick a different id.`],
    };
  }
  if (mine && mine.ownerId !== ownerId) {
    return {
      ok: false,
      stage: "conflict",
      errors: [`The part id "${partId}" is already published by another user — pick a different id.`],
    };
  }
  return null;
}

/** Construct the catalog-part metadata object the schema validates. */
export function buildPartJson(input: PartUploadInput, version = "1.0.0") {
  return {
    id: input.id,
    kind: input.kind,
    version,
    category: input.category || (input.kind === "behavior" ? "custom" : "entities"),
    tags: input.tags ?? [],
    description: input.description,
    license: input.license,
    dependencies: [] as string[],
    definition: { type: input.id, params: input.params ?? {} },
  };
}

/** The SDK + library versions the part sandbox validates against. NOT a frozen pin:
 *  we read the CURRENT monorepo package versions so a user part is checked against
 *  the SAME release the marketplace catalog mirrors. The release process bumps +
 *  publishes @gitcade/sdk and @gitcade/library to npm in lockstep, so the local
 *  package.json version is the latest one the sandbox can `npm install`. (Hardcoding
 *  an old version validated parts against an API the platform no longer ships —
 *  silently rejecting valid parts that import newer library exports.) */
function sandboxDepPins(): { sdk: string; library: string } {
  const read = (pkg: string): string =>
    (
      JSON.parse(
        fs.readFileSync(path.join(env.repoRoot, "packages", pkg, "package.json"), "utf8"),
      ) as { version: string }
    ).version;
  return { sdk: read("sdk"), library: read("library") };
}

/** Write the throwaway sandbox project to a host temp dir + run it in the builder
 *  image: STAGE 1 (network) install, STAGE 2 (network none) schema check + vitest. */
async function defaultRunSandbox(si: SandboxInput): Promise<SandboxResult> {
  if (!imageExists(env.builderImage)) {
    return {
      ok: false,
      stage: "image",
      log: `Builder image '${env.builderImage}' not found. Build it with: npm --prefix platform/worker run build:image`,
    };
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "gc-part-"));
  const volume = `gc-part-ws-${path.basename(work)}`;
  const cname1 = `gc-part-s1-${path.basename(work)}`;
  const cname2 = `gc-part-s2-${path.basename(work)}`;
  const pins = sandboxDepPins();
  try {
    // package.json — SDK/library pinned to the CURRENT published versions from public
    // npm (sandboxDepPins), the same release the marketplace catalog mirrors.
    fs.writeFileSync(
      path.join(work, "package.json"),
      JSON.stringify(
        {
          name: `gitcade-part-${si.id}`,
          private: true,
          type: "module",
          scripts: { test: "vitest run" },
          dependencies: { "@gitcade/sdk": pins.sdk, "@gitcade/library": pins.library },
          devDependencies: { vitest: "^2.1.8", ajv: "^8.17.1" },
        },
        null,
        2,
      ),
    );
    fs.mkdirSync(path.join(work, "src"));
    fs.mkdirSync(path.join(work, "tests"));
    fs.writeFileSync(path.join(work, "src", `${si.id}.${si.fileExt}`), si.source);
    fs.writeFileSync(path.join(work, "tests", `${si.id}.test.${si.fileExt}`), si.test);
    fs.writeFileSync(path.join(work, "part.json"), JSON.stringify(si.partJson, null, 2));
    fs.writeFileSync(path.join(work, "catalog.schema.json"), readCatalogSchema());
    fs.writeFileSync(path.join(work, "validate-part.mjs"), VALIDATE_PART_MJS);

    createVolume(volume);
    copyIntoVolume(volume, env.builderImage, work);

    const baseRun = (name: string, network: string[], cmd: string): string[] => [
      "run",
      "--rm",
      "--name",
      name,
      "-v",
      `${volume}:/workspace`,
      "--cpus",
      env.sandboxCpuLimit,
      "--memory",
      env.sandboxMemoryLimit,
      ...network,
      "-w",
      "/workspace",
      env.builderImage,
      "bash",
      "-lc",
      cmd,
    ];

    // STAGE 1 — install (network ON; default bridge unless BUILD_NETWORK is set).
    const net1 = env.sandboxNetwork ? ["--network", env.sandboxNetwork] : [];
    const s1: RunResult = await dockerRun(
      baseRun(cname1, net1, "npm install --no-audit --no-fund"),
      { timeoutMs: env.sandboxTimeoutMs, containerName: cname1 },
    );
    if (s1.code !== 0) {
      return { ok: false, stage: "infra", log: `[stage 1: install]\n${s1.log}` };
    }

    // STAGE 2 — schema check THEN the unit test (NETWORK NONE — no exfiltration).
    const s2: RunResult = await dockerRun(
      baseRun(
        cname2,
        ["--network", "none"],
        "echo '== schema ==' && node validate-part.mjs && echo '== test ==' && npx --no-install vitest run",
      ),
      { timeoutMs: env.sandboxTimeoutMs, containerName: cname2 },
    );
    if (s2.code !== 0) {
      const stage = /schema validation FAILED/.test(s2.log) ? "schema" : "test";
      return { ok: false, stage, log: s2.log };
    }
    return { ok: true, stage: "test", log: s2.log };
  } finally {
    removeVolume(volume);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function readCatalogSchema(): string {
  return fs.readFileSync(path.join(env.repoRoot, "packages", "library", "catalog.schema.json"), "utf8");
}

// A standalone ajv check of part.json against catalog.schema.json's part definition.
const VALIDATE_PART_MJS = `
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Ajv = require("ajv");
const schema = JSON.parse(readFileSync("./catalog.schema.json", "utf8"));
const part = JSON.parse(readFileSync("./part.json", "utf8"));
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema.definitions.part);
if (!validate(part)) {
  console.error("schema validation FAILED:");
  for (const e of validate.errors ?? []) console.error("  -", (e.instancePath || "(root)"), e.message);
  process.exit(1);
}
console.log("part.json is schema-valid:", part.id + "@" + part.version, "(" + part.kind + ")");
`;

export interface PartUploadResult {
  ok: true;
  partId: string;
  version: string;
  bucket: string;
  log: string;
}
export interface PartUploadFailure {
  ok: false;
  stage: SandboxResult["stage"] | "precheck" | "conflict";
  errors: string[];
  log?: string;
}

/**
 * Publish a user part: pre-check → ID CLAIM → SANDBOX (schema + unit test) → on success,
 * write the Part row (source=user) carrying the vendored sourceCode, scoped to its owner.
 * The library is never touched. A failure returns readable errors (and the verbatim
 * sandbox log).
 */
export async function publishUserPart(input: PartUploadInput): Promise<PartUploadResult | PartUploadFailure> {
  const pre = precheckPartUpload(input);
  if (pre.length) return { ok: false, stage: "precheck", errors: pre };

  const version = "1.0.0";
  const claim = await checkIdClaim(input.id, version, input.ownerId);
  if (claim) return claim;

  const partJson = buildPartJson(input, version);
  const fileExt = /\bexport\s+(?:const|function|default)\b|:\s*\w+|<\w+>/.test(input.source) ? "ts" : "js";

  const run = input.runSandbox ?? defaultRunSandbox;
  const sandbox = await run({ id: input.id, kind: input.kind, partJson, source: input.source, test: input.test, fileExt });
  if (!sandbox.ok) {
    return {
      ok: false,
      stage: sandbox.stage,
      errors: [
        sandbox.stage === "schema"
          ? "The part metadata failed schema validation."
          : sandbox.stage === "test"
            ? "The part's unit test failed in the sandbox."
            : sandbox.stage === "image"
              ? "The build sandbox image is missing."
              : "The sandbox could not install/run the part.",
      ],
      log: sandbox.log,
    };
  }

  const bucket = bucketFor(input.kind, partJson.category);
  const shared = {
    kind: input.kind,
    category: partJson.category,
    tags: input.tags ?? [],
    description: input.description,
    license: input.license,
    definition: partJson.definition as object,
    sandboxLog: sandbox.log.slice(-8000),
    sourceCode: input.source,
    sourceRepoUrl: input.sourceRepoUrl ?? null,
    sourcePath: input.sourcePath ?? null,
  };

  // Owner-scoped update, then create — NOT an upsert. `upsert` keys on
  // {partId, version, source}, which carries no owner, so its update branch would happily
  // rewrite another user's row (see checkIdClaim). Scoping the update by `ownerId` and letting
  // the unique constraint reject the create makes the ownership rule ATOMIC rather than a
  // check-then-write: two simultaneous first-uploads of the same id can both clear the
  // pre-check, but only one can win the create — the loser lands here as a conflict.
  const updated = await prisma.part.updateMany({
    where: { partId: input.id, version, source: "user", ownerId: input.ownerId },
    data: shared,
  });
  if (updated.count === 0) {
    try {
      await prisma.part.create({
        data: {
          ...shared,
          partId: input.id,
          version,
          source: "user",
          dependencies: [],
          preview: { kind: input.kind === "behavior" ? "behavior" : "none", behaviorType: input.id, bucket } as object,
          ownerId: input.ownerId,
        },
      });
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") {
        return {
          ok: false,
          stage: "conflict",
          errors: [`The part id "${input.id}" was just claimed by another user — pick a different id.`],
          log: sandbox.log,
        };
      }
      throw e;
    }
  }

  return { ok: true, partId: input.id, version, bucket, log: sandbox.log };
}
