/**
 * Vitest global setup for `pnpm run test:server`.
 *
 * Points `XDG_STATE_HOME`, `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` at fresh temporary
 * directories for the test run so neither in-process layers nor detached child servers
 * ever read or write the developer's real state, config or cache home, and removes them
 * on teardown. Playwright on Linux finds its installed browsers under `XDG_CACHE_HOME`,
 * so the run keeps reading them where they were installed.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export default function setup(): () => void {
  const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-server-test-"));
  const isolatedState = path.join(isolatedRoot, "state");
  const isolatedConfig = path.join(isolatedRoot, "config");
  fs.mkdirSync(isolatedState, { recursive: true, mode: 0o700 });
  fs.mkdirSync(isolatedConfig, { recursive: true, mode: 0o700 });

  process.env["XDG_STATE_HOME"] = isolatedState;
  process.env["XDG_CONFIG_HOME"] = isolatedConfig;
  if (process.platform === "linux") {
    const realCache =
      process.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
    process.env["PLAYWRIGHT_BROWSERS_PATH"] ??= path.join(realCache, "ms-playwright");
  }
  process.env["XDG_CACHE_HOME"] = path.join(isolatedRoot, "cache");

  return () => {
    fs.rmSync(isolatedRoot, { recursive: true, force: true });
  };
}
