/**
 * Locate the installed Leaf plugin root by walking upward from this module
 * until `bin/leaf` is found. Kept free of `bun:*` and lock imports so both
 * Bun (`server/`) and Node (`tests/e2e/`) can load `server/render/` probes.
 */
import { Effect, FileSystem, Path, PlatformError } from "effect";

const pluginRootCache = new WeakMap<FileSystem.FileSystem, string>();

/**
 * Locate the installed Leaf plugin root by walking upward until `bin/leaf` is
 * found, memoized per `FileSystem` service instance so both source runs and
 * single-file bundles resolve it without repeated stat walks.
 */
export const pluginRoot = Effect.fn("files.pluginRoot")(function* (): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const cached = pluginRootCache.get(fs);
  if (cached !== undefined) return cached;
  const pathService = yield* Path.Path;
  const startDir = import.meta.dirname;
  let dir = pathService.resolve(startDir);
  while (true) {
    if (yield* fs.exists(pathService.join(dir, "bin", "leaf"))) {
      const resolved = yield* fs.realPath(dir);
      pluginRootCache.set(fs, resolved);
      return resolved;
    }
    const parent = pathService.dirname(dir);
    if (parent === dir) {
      return yield* PlatformError.systemError({
        _tag: "NotFound",
        module: "FileSystem",
        method: "pluginRoot",
        pathOrDescriptor: startDir,
        description: `Could not locate Leaf plugin root above ${startDir}`,
      });
    }
    dir = parent;
  }
});
