/**
 * Zero-Effect fast-path helpers executed at the top of `server/main.ts` before
 * loading `effect` or any subcommand module (`--root`, `--version`, and Bun
 * minimum version floor enforcement).
 */
import * as fs from "node:fs";
import * as path from "node:path";

const MIN_BUN_MAJOR = 1;
const MIN_BUN_MINOR = 4;
const MIN_BUN_PATCH = 5;

export const bunMeetsFloor = (version: string): boolean => {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (match === null) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major !== MIN_BUN_MAJOR) return major > MIN_BUN_MAJOR;
  if (minor !== MIN_BUN_MINOR) return minor > MIN_BUN_MINOR;
  return patch >= MIN_BUN_PATCH;
};

export const bunFloorError = (version: string): string | undefined => {
  if (bunMeetsFloor(version)) return undefined;
  const label = /^[0-9A-Za-z._+-]+$/.test(version) ? version : "unknown";
  return `Leaf needs bun >= ${MIN_BUN_MAJOR}.${MIN_BUN_MINOR}.${MIN_BUN_PATCH}, found ${label}. Upgrade it with: bun upgrade`;
};

const writeSyncLine = (fd: 1 | 2, line: string): void => {
  try {
    fs.writeSync(fd, `${line}\n`);
  } catch {
    // Ignore EPIPE on closed stdout/stderr.
  }
};

const BUN_FALLBACK_GUARD_ENV = "LEAF_BUN_FALLBACK";

const safeRealpath = (p: string): string => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

const isExecutableFile = (p: string): boolean => {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Search `PATH` and `$HOME/.bun/bin` for an alternate `bun >= 1.4.5` binary
 * distinct from the currently running interpreter.
 */
export const findQualifyingBun = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  currentExecPath: string = process.execPath,
): string | undefined => {
  if (typeof Bun === "undefined") return undefined;
  const searchDirs: Array<string> = [];
  if (env["PATH"]) {
    for (const dir of env["PATH"].split(path.delimiter)) {
      searchDirs.push(dir || ".");
    }
  }
  if (env["HOME"]) {
    searchDirs.push(path.join(env["HOME"], ".bun", "bin"));
  }
  const seen = new Set<string>([currentExecPath, safeRealpath(currentExecPath)]);
  const probeEnv: Record<string, string | undefined> = { ...env, BUN_OPTIONS: "" };

  for (const dir of searchDirs) {
    const cand = path.join(dir, "bun");
    if (seen.has(cand)) continue;
    seen.add(cand);
    if (!isExecutableFile(cand)) continue;
    const resolved = safeRealpath(cand);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    try {
      const probe = Bun.spawnSync(
        [cand, "--config=/dev/null", "--print", "Bun.version"],
        {
          env: probeEnv,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "ignore",
        },
      );
      if (probe.exitCode === 0) {
        const ver = new TextDecoder().decode(probe.stdout).trim();
        if (bunMeetsFloor(ver)) return cand;
      }
    } catch {
      // Skip non-runnable candidates.
    }
  }
  return undefined;
};

/**
 * Enforce `Bun.version >= 1.4.5` before importing Effect. When the current
 * interpreter is older than 1.4.5, scans `PATH` + `$HOME/.bun/bin` for a
 * qualifying `bun >= 1.4.5` and delegates execution to it before refusing.
 * Returns `true` if the process should exit immediately (with `process.exitCode`
 * already set).
 */
export const enforceBunFloor = (
  rawArgs: ReadonlyArray<string>,
  version: string = typeof Bun !== "undefined" ? Bun.version : "0.0.0",
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>> | undefined;
    readonly currentExecPath?: string | undefined;
    readonly delegateArgs?: ReadonlyArray<string> | undefined;
  },
): boolean => {
  const why = bunFloorError(version);
  if (why === undefined) return false;
  const env = options?.env ?? process.env;
  if (typeof Bun !== "undefined" && env[BUN_FALLBACK_GUARD_ENV] !== "1") {
    const alternate = findQualifyingBun(env, options?.currentExecPath);
    if (alternate !== undefined) {
      const delegateArgs = options?.delegateArgs ?? [
        ...process.execArgv,
        ...process.argv.slice(1),
      ];
      const delegated = Bun.spawnSync([alternate, ...delegateArgs], {
        env: { ...env, [BUN_FALLBACK_GUARD_ENV]: "1" },
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });
      process.exitCode = delegated.exitCode ?? 1;
      return true;
    }
  }
  if (rawArgs[0] === "hook" && rawArgs[1] === "--harness" && rawArgs[2] === "codex") {
    let stdinText = "";
    try {
      stdinText = fs.readFileSync(0, "utf8");
    } catch {
      stdinText = "";
    }
    if (stdinText.includes('"SessionStart"')) {
      writeSyncLine(1, JSON.stringify({ systemMessage: why }));
    }
    process.exitCode = 0;
    return true;
  }
  writeSyncLine(2, why);
  process.exitCode = 127;
  return true;
};

/**
 * Handle `--root` and `--version` directly without loading Effect or CLI modules.
 * Returns `true` when the invocation was answered and `server/main.ts` can return.
 */
export const handleFastMainFlags = (
  rawArgs: ReadonlyArray<string>,
  protocol: number,
): boolean => {
  if (rawArgs.length !== 1) return false;
  if (rawArgs[0] === "--version") {
    writeSyncLine(1, `leaf effect-v4/protocol-${protocol}`);
    return true;
  }
  if (rawArgs[0] === "--root") {
    let dir = path.resolve(import.meta.dirname);
    while (true) {
      if (fs.existsSync(path.join(dir, "bin", "leaf"))) {
        writeSyncLine(1, fs.realpathSync(dir));
        return true;
      }
      const parent = path.dirname(dir);
      if (parent === dir) return false;
      dir = parent;
    }
  }
  return false;
};
