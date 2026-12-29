/**
 * The environment a child agent or an arm's `leaf` runs in: this process's, without the
 * agent session it may itself be running in.
 *
 * A child that inherited that session's identity would sign events as it, and one that
 * found this checkout in a variable or on `PATH` could read the branch's name, or run
 * the checkout's `leaf` in place of its arm's. `CLAUDE_CONFIG_DIR` and
 * `CLAUDE_CODE_OAUTH_TOKEN` stay, since they are where a login lives. Children draw with
 * the pinned headless shell, in one fixed window, unless the caller says otherwise.
 */
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import {
  BROWSER_EXECUTABLE_VAR,
  HARNESS_IDENTITY_ENV_VARS,
} from "../../../../server/platform/env.ts";
import { accountHomeDir } from "../../../../server/platform/fs-ops.ts";
import { REPO_ROOT } from "../repo.ts";

/** Overlay unsetting every invoking harness's session-identity variable (`extendEnv: true`). */
export const SCRUBBED_IDENTITY_ENV: Readonly<Record<string, undefined>> =
  Object.fromEntries(HARNESS_IDENTITY_ENV_VARS.map((key) => [key, undefined]));

/** Current process environment scrubbed of invoking harness session-identity variables,
 *  keeping `PATH` and other caller variables intact. */
export const withoutHarnessIdentity = (
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !(key in SCRUBBED_IDENTITY_ENV)) env[key] = value;
  }
  return { ...env, ...extra };
};

/** Provider keys that would bill a child's work to an API account instead of the
 *  signed-in login's usage. */
const API_KEY_VARIABLES = [
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
] as const;

/** `env` without ambient provider API keys. */
export const scrubApiKeys = <T>(
  env: Readonly<Record<string, T>>,
): Record<string, T> => {
  const keys: ReadonlyArray<string> = API_KEY_VARIABLES;
  return Object.fromEntries(Object.entries(env).filter(([key]) => !keys.includes(key)));
};

/** Where `eval run` tells the effects that Promptfoo calls the host's Claude Code
 *  configuration is (`dev/ts/commands/_eval/promptfoo.ts`). No child is told of it. */
export const HOST_CLAUDE_CONFIG_VARIABLE = "LEAF_EVAL_CLAUDE_CONFIG_DIR";

const IDENTITY_SET = new Set<string>([
  ...HARNESS_IDENTITY_ENV_VARS,
  "LEAF",
  "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
  HOST_CLAUDE_CONFIG_VARIABLE,
]);

const requireFromHere = createRequire(import.meta.url);
let cachedHeadlessShell: string | null | undefined;

const headlessShellExecutable = (): string | undefined => {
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

const isUnderRoot = (entry: string): boolean => {
  if (!entry) return false;
  const rel = path.relative(REPO_ROOT, path.resolve(entry));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const isLeafBinDir = (entry: string): boolean => {
  if (!entry) return false;
  try {
    return fs.statSync(path.join(path.dirname(entry), "skills", "leaf")).isDirectory();
  } catch {
    return false;
  }
};

/** Subprocess environment scrubbed of parent agent session identity and checkout paths. */
export const armEnvironment = (
  extra: Readonly<Record<string, string | undefined>> = {},
  options?: {
    readonly payload?: string | undefined;
    readonly base?: Readonly<Record<string, string | undefined>>;
  },
): Record<string, string> => {
  const source = options?.base ?? process.env;
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (IDENTITY_SET.has(key)) continue;
    if (
      (key.startsWith("CLAUDE") ||
        key.startsWith("CODEX_COMPANION") ||
        key.startsWith("ANTIGRAVITY")) &&
      key !== "CLAUDE_CONFIG_DIR" &&
      key !== "CLAUDE_CODE_OAUTH_TOKEN"
    ) {
      continue;
    }
    if (key !== "PATH" && value.includes(REPO_ROOT)) continue;
    env[key] = value;
  }
  if (!(BROWSER_EXECUTABLE_VAR in env)) {
    const exe = headlessShellExecutable();
    if (exe !== undefined) env[BROWSER_EXECUTABLE_VAR] = exe;
  }
  env["LEAF_RENDER_VIEWPORT"] ??= "fixed";
  env["UV_CACHE_DIR"] ??= path.join(accountHomeDir(), ".cache", "uv");
  const cleanPath = (env["PATH"] ?? "")
    .split(path.delimiter)
    .filter((entry) => entry.length > 0 && !isUnderRoot(entry) && !isLeafBinDir(entry));
  if (options?.payload !== undefined) {
    cleanPath.unshift(path.join(options.payload, "bin"));
  }
  env["PATH"] = cleanPath.join(path.delimiter);
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
};
