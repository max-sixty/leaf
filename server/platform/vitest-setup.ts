/**
 * Vitest per-worker environment isolation for `pnpm run test:server`.
 *
 * Points `XDG_STATE_HOME` and `XDG_CONFIG_HOME` at fresh temporary directories
 * before any test file runs so neither in-process layers nor detached child
 * servers ever read or write the developer's real state or config home.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-server-test-"));
const isolatedState = path.join(isolatedRoot, "state");
const isolatedConfig = path.join(isolatedRoot, "config");
fs.mkdirSync(isolatedState, { recursive: true, mode: 0o700 });
fs.mkdirSync(isolatedConfig, { recursive: true, mode: 0o700 });

process.env["XDG_STATE_HOME"] = isolatedState;
process.env["XDG_CONFIG_HOME"] = isolatedConfig;

process.on("exit", () => {
  try {
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup on worker exit.
  }
});
