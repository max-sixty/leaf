/** Per-test isolated Leaf environment and shared suite timing/path constants. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright/test";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

const VENV_PYTHON = path.join(REPO_ROOT, ".venv", "bin", "python");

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

let cachedScrubbedEnvVars: readonly string[] | undefined;

/** Read harness identity and sandbox env names once per worker from their
 *  canonical Python homes (`leaf.base.harness.IDENTITY_VARIABLES` and
 *  `leaf.base.machine.SANDBOX_REMEDIES`). Switch to a direct TypeScript import
 *  once Stage 3 retires Python's harness modules. */
function scrubbedEnvVars(): readonly string[] {
  if (cachedScrubbedEnvVars !== undefined) return cachedScrubbedEnvVars;
  const query =
    "import json; from leaf.base import harness, machine; " +
    "print(json.dumps(sorted((*harness.IDENTITY_VARIABLES, *machine.SANDBOX_REMEDIES))))";
  const [exec, args]: readonly [string, readonly string[]] = fs.existsSync(VENV_PYTHON)
    ? [VENV_PYTHON, ["-P", "-c", query]]
    : [
        "uv",
        ["run", "-q", "--no-dev", "--project", REPO_ROOT, "python", "-P", "-c", query],
      ];
  const stdout = execFileSync(exec, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: SERVED_TIMEOUT_MS,
  });
  cachedScrubbedEnvVars = [
    "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
    ...(JSON.parse(stdout) as string[]),
  ];
  return cachedScrubbedEnvVars;
}

export interface IsolatedSession {
  readonly dir: string;
  readonly env: NodeJS.ProcessEnv;
  cleanup(): void;
}

export function createIsolatedSession(): IsolatedSession {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leaf-e2e-"));
  const stateDir = path.join(dir, "state");
  const configDir = path.join(dir, "config");
  const codexDir = path.join(dir, "codex");
  const claudeDir = path.join(dir, "claude");
  for (const sub of [stateDir, configDir, codexDir, claudeDir]) {
    fs.mkdirSync(sub);
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of scrubbedEnvVars()) {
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
