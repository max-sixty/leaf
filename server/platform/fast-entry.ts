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

/**
 * Enforce `Bun.version >= 1.4.5` before importing Effect. Returns `true` if
 * the process should exit immediately (with `process.exitCode` already set).
 */
export const enforceBunFloor = (
  rawArgs: ReadonlyArray<string>,
  version: string = typeof Bun !== "undefined" ? Bun.version : "0.0.0",
): boolean => {
  const why = bunFloorError(version);
  if (why === undefined) return false;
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
