/**
 * What `server/main.ts` answers before loading `effect` or any subcommand module
 * (`--root`).
 */
import * as fs from "node:fs";
import * as path from "node:path";

/** Locate the installed Leaf plugin root synchronously without loading Effect. */
export const findPluginRootSync = (startDir: string): string | undefined => {
  let dir = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(dir, "bin", "leaf"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
};

/**
 * Handle `--root` directly without loading Effect or CLI modules.
 * Returns `true` when the invocation was answered and `server/main.ts` can return.
 */
export const handleFastMainFlags = (rawArgs: ReadonlyArray<string>): boolean => {
  if (rawArgs[0] !== "--root") return false;
  const root = findPluginRootSync(import.meta.dirname);
  if (root === undefined) return false;
  try {
    fs.writeSync(1, `${fs.realpathSync(root)}\n`);
  } catch {
    // Ignore EPIPE on closed stdout.
  }
  return true;
};
