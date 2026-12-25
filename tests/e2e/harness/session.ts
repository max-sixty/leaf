/** Per-test isolated Leaf environment and shared suite timing/path constants. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright/test";
import {
  HARNESS_IDENTITY_ENV_VARS,
  SANDBOX_ENV_VARS,
} from "../../../server/platform/env.ts";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

export const VENV_PYTHON = path.join(REPO_ROOT, ".venv", "bin", "python");

export function exampleMediaDir(): string {
  const lock = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, ".config", "leaf-assets.json"), "utf8"),
  ) as { revision: string };
  const cacheRoot = process.env["XDG_CACHE_HOME"] || path.join(os.homedir(), ".cache");
  return path.join(
    cacheRoot,
    "leaf-dev",
    "leaf-assets",
    lock.revision,
    "examples",
    "media",
  );
}

/** Canonical Leaf CLI command (matching `dev/leaf_dev/__init__.py:LEAF_COMMAND`):
 *  uses `.venv/bin/python -P -m leaf` directly so tests never trigger `bin/leaf`'s
 *  `uv run --no-dev` sync against the shared dev environment; override via `LEAF_BIN`
 *  for dual-server runs. */
export const LEAF_COMMAND: readonly [string, ...string[]] = process.env["LEAF_BIN"]
  ? [process.env["LEAF_BIN"]]
  : fs.existsSync(VENV_PYTHON)
    ? [VENV_PYTHON, "-P", "-m", "leaf"]
    : [path.join(REPO_ROOT, "bin", "leaf")];

/** Bound on one browser probe, action, expectation, or CLI wait (matches Python SERVED_TIMEOUT_MS). */
export const SERVED_TIMEOUT_MS = 120_000;

/** Bound on a page handover making no progress (matches Python HANDOVER_DEADLINE_MS). */
export const HANDOVER_DEADLINE_MS = 240_000;

/** Poll interval for synchronous browser probes (matches Python PROBE_POLL_MS). */
export const PROBE_POLL_MS = 4;

const FAILING_HARNESS_PROGRAMS = path.join(
  REPO_ROOT,
  "tests",
  "fixtures",
  "programs",
  "failing",
);

export const LINUX_FONTCONFIG = path.join(REPO_ROOT, "tests", "fonts.conf");

const SCRUBBED_ENV_VARS: readonly string[] = [
  ...HARNESS_IDENTITY_ENV_VARS,
  ...SANDBOX_ENV_VARS,
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
];

export interface IsolatedSession {
  readonly dir: string;
  readonly env: NodeJS.ProcessEnv;
  cleanup(): void;
}

export function createIsolatedSession(): IsolatedSession {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "leaf-e2e-")));
  const stateDir = path.join(dir, "state");
  const configDir = path.join(dir, "config");
  const codexDir = path.join(dir, "codex");
  const claudeDir = path.join(dir, "claude");
  for (const sub of [stateDir, configDir, codexDir, claudeDir]) {
    fs.mkdirSync(sub);
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of SCRUBBED_ENV_VARS) {
    delete env[key];
  }

  const currentPath = env["PATH"] ?? "";
  env["PATH"] = currentPath
    ? `${FAILING_HARNESS_PROGRAMS}${path.delimiter}${currentPath}`
    : FAILING_HARNESS_PROGRAMS;
  env["XDG_STATE_HOME"] = stateDir;
  env["XDG_CONFIG_HOME"] = configDir;
  env["CODEX_HOME"] = codexDir;
  env["CLAUDE_CONFIG_DIR"] = claudeDir;
  env["CLAUDE_CODE_SESSION_ID"] = `playwright-${process.pid}`;
  env["CLAUDE_PID"] = String(process.pid);
  env["LEAF_DELIVERS"] = String(process.pid);
  env["LEAF_RENDER_VIEWPORT"] = "fixed";
  env["LEAF_RENDER_PASS"] = "off";
  env["LEAF_BROWSER_EXECUTABLE"] = chromium.executablePath();
  if (process.platform === "linux") {
    env["FONTCONFIG_FILE"] = LINUX_FONTCONFIG;
  }

  return {
    dir,
    env,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
