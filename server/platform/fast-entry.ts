/**
 * What `server/main.ts` answers before loading `effect` or any subcommand module
 * (`--root`).
 */
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Handle `--root` directly without loading Effect or CLI modules.
 * Returns `true` when the invocation was answered and `server/main.ts` can return.
 */
export const handleFastMainFlags = (rawArgs: ReadonlyArray<string>): boolean => {
  if (rawArgs.length !== 1 || rawArgs[0] !== "--root") return false;
  let dir = path.resolve(import.meta.dirname);
  while (true) {
    if (fs.existsSync(path.join(dir, "bin", "leaf"))) {
      try {
        fs.writeSync(1, `${fs.realpathSync(dir)}\n`);
      } catch {
        // Ignore EPIPE on closed stdout.
      }
      return true;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
};
