/** Per-test isolated Leaf environment and shared suite timing/path/browser constants.
 *  Imports no `playwright/test` value, so `leaf-dev` (`dev/ts/lib/browser.ts`) can load
 *  it outside the Playwright test runner. */
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HARNESS_IDENTITY_ENV_VARS,
  SANDBOX_ENV_VARS,
} from "../../../server/platform/env.ts";

export {
  HANDOVER_DEADLINE_MS,
  PROBE_POLL_MS,
  SERVED_TIMEOUT_MS,
} from "../../../server/render/readiness.ts";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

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

/** An example's media file, by the name `leaf page media` gives it. The assets repository
 *  names its files by digest alone, without a picture's size. */
export const exampleMediaBytes = (name: string): Buffer =>
  fs.readFileSync(path.join(exampleMediaDir(), name.replace(/\.\d+x\d+(?=\.)/, "")));

/** This checkout's launcher. */
export const LEAF = path.join(REPO_ROOT, "bin", "leaf");

const FAILING_HARNESS_PROGRAMS = path.join(
  REPO_ROOT,
  "tests",
  "fixtures",
  "programs",
  "failing",
);

export const LINUX_FONTCONFIG = path.join(REPO_ROOT, "tests", "fonts.conf");

// Firefox's own smooth scroll reads the host's reduced-motion setting, which a
// context's `reduced_motion` emulates only for the page's media queries. On a host
// that asks for reduced motion, every smooth scroll lands in one step while the page
// reads no preference, and a test that needs a scroll under way never has one. So
// Firefox answers no preference, as the page's context does.
//
// Bounce-tracking protection classifies a host the tab passed through without user
// activation, after the host stored state, as a tracker, and logs a console warning on
// the page then showing. Tests serve every page from 127.0.0.1 and navigate by script,
// so any test can trip it, and the browser fixtures fail a test on that warning as on
// one the page raised. Mode 0 (`nsIBounceTrackingProtection.MODE_DISABLED`) leaves the
// feature off.
//
// A page reading the clipboard that another page or program wrote makes Firefox ask
// the user to press a Paste menu first, which no headless run can press, so the read
// never settles and a test waits out its worker. Firefox's own testing switch reads it
// unasked, as Chromium does once its context holds the permission.
//
// Firefox sends a wheel to the box the last wheel scrolled until 1.5 s have passed
// without one (`mousewheel.transaction.timeout`), wherever the pointer has gone since
// within that box, so a wheel over a scrolling box inside a page the last wheel
// scrolled scrolls the page, or the box, by how soon it came. At 0 each wheel scrolls
// what stands under the pointer, as each of Chromium's wheel gestures does.
export const FIREFOX_PREFS = {
  "ui.prefersReducedMotion": 0,
  "privacy.bounceTrackingProtection.mode": 0,
  "dom.events.testing.asyncClipboard": true,
  "mousewheel.transaction.timeout": 0,
} as const;

const SCRUBBED_ENV_VARS: readonly string[] = [
  ...HARNESS_IDENTITY_ENV_VARS,
  ...SANDBOX_ENV_VARS,
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
];

const requireFromHere = createRequire(import.meta.url);
let cachedHeadlessShell: string | null | undefined;

/** Playwright's pinned headless shell, which its tests drive, for each `leaf` they run.
 *  Playwright names only full Chromium publicly, and that needs a Unix socket to start,
 *  which Tend's sandbox refuses. */
export const headlessShellExecutable = (): string | undefined => {
  if (cachedHeadlessShell !== undefined) return cachedHeadlessShell ?? undefined;
  try {
    const coreDir = path.dirname(
      requireFromHere.resolve("playwright-core/package.json"),
    );
    const { registry } = requireFromHere(path.join(coreDir, "lib/coreBundle.js")) as {
      readonly registry: {
        readonly registry: {
          findExecutable(name: string): { executablePath(): string } | undefined;
        };
      };
    };
    const exe = registry.registry
      .findExecutable("chromium-headless-shell")
      ?.executablePath();
    cachedHeadlessShell = exe && fs.existsSync(exe) ? exe : null;
  } catch {
    cachedHeadlessShell = null;
  }
  return cachedHeadlessShell ?? undefined;
};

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
  // Leaf reads this as neither an SSH session nor a container, on whatever runs the tests,
  // so its pages say what they say to a user at the machine (`pageLinks`).
  env["SSH_CONNECTION"] = "";
  env["TERM_PROGRAM"] = "vscode";
  env["LEAF_RENDER_VIEWPORT"] = "fixed";
  env["LEAF_RENDER_PASS"] = "off";
  env["LEAF_BROWSER_EXECUTABLE"] = headlessShellExecutable();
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
