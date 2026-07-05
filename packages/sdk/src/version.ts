/**
 * The SDK's own version, as a browser-safe LITERAL (a `package.json` read can't ship in the
 * runtime bundle, and the CLI must not depend on its install layout to know itself). The ONE
 * place the version string lives in source: the run recorder stamps it into a recording's
 * provenance (`RunRecording.sdkVersion`) and the `gitcade` CLI prints it. Keep in sync with this
 * package's `package.json` "version" — the replay provenance test asserts the pairing, so a
 * release that bumps one without the other fails loudly.
 */
export const SDK_VERSION = "1.14.0";
