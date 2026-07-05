/**
 * The GitCade storage bridge: the only sanctioned persistence path for
 * ecosystem-tier games. Exports the wire protocol (so the platform web host
 * implements the parent side against it), the production {@link BridgeStorage} adapter, the
 * {@link MemoryStorage}/{@link FileStorage} dev-shims used by `npm run dev` and
 * headless tests, and {@link autoStorage} — the embedded-vs-standalone selection every game
 * bootstrap runs.
 */
export * from "./protocol.js";
export * from "./adapters.js";
export * from "./bridge.js";
export * from "./auto.js";
