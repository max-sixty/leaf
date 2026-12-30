/**
 * The `browser/` and `packages/` this copy of Leaf ships, held in memory.
 *
 * A harness replaces or removes a copy of Leaf while a server runs it. This
 * `FileSystem` reads both trees once, as its layer is built, and answers for them from
 * there, so every reader in the process sees the copy it started with. Any other path
 * goes to disk.
 */
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { isWithinDir, pluginRoot, statIfExists } from "./files";

export const LoadedCopyLayer = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const trees = ["browser", "packages"].map((name) => pathService.join(root, name));
    // Type-check configs and shipped package `.d.ts` files are never read at runtime.
    const typesDir = pathService.join(root, "browser", "types");

    const infos = new Map<string, FileSystem.File.Info>();
    const files = new Map<string, Uint8Array>();
    const directories = new Map<string, ReadonlyArray<FileSystem.DirectoryEntry>>();

    const load = Effect.fnUntraced(function* (
      directory: string,
    ): Effect.fn.Return<void, PlatformError.PlatformError, FileSystem.FileSystem> {
      infos.set(directory, yield* fs.stat(directory));
      const entries = yield* fs.readDirectoryEntries(directory);
      directories.set(directory, entries);
      yield* Effect.forEach(
        entries,
        Effect.fnUntraced(function* ({ name, type }) {
          const target = pathService.join(directory, name);
          if (type === "Directory") {
            if (target === typesDir) return;
            return yield* load(target);
          }
          // An editor's lock file is a link to nowhere, which stands for no file here.
          const info = yield* statIfExists(target);
          if (info === undefined) return;
          infos.set(target, info);
          files.set(target, yield* fs.readFile(target));
        }),
        { concurrency: 16, discard: true },
      );
    });
    yield* Effect.forEach(trees, load, { concurrency: "unbounded", discard: true });

    // A caller may end a directory with a slash, as the registry's prefixes do.
    const held = <A>(
      method: string,
      target: string,
      loaded: (path: string) => A | undefined,
      onDisk: Effect.Effect<A, PlatformError.PlatformError>,
    ): Effect.Effect<A, PlatformError.PlatformError> => {
      const path = pathService.resolve(target);
      if (isWithinDir(path, typesDir) || !trees.some((tree) => isWithinDir(path, tree)))
        return onDisk;
      const answer = loaded(path);
      return answer !== undefined
        ? Effect.succeed(answer)
        : Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method,
              pathOrDescriptor: target,
            }),
          );
    };
    const info = (path: string) => infos.get(path);

    return FileSystem.make({
      ...fs,
      access: (target, options) =>
        held<unknown>("access", target, info, fs.access(target, options)).pipe(
          Effect.asVoid,
        ),
      lstat: (target) => held("lstat", target, info, fs.lstat(target)),
      stat: (target) => held("stat", target, info, fs.stat(target)),
      realPath: (target) =>
        held(
          "realPath",
          target,
          (path) => (infos.has(path) ? path : undefined),
          fs.realPath(target),
        ),
      readDirectory: (target, options) =>
        held(
          "readDirectory",
          target,
          (path) => directories.get(path)?.map(({ name }) => name),
          fs.readDirectory(target, options),
        ),
      readDirectoryEntries: (target) =>
        held(
          "readDirectoryEntries",
          target,
          (path) => directories.get(path),
          fs.readDirectoryEntries(target),
        ),
      readFile: (target) =>
        held("readFile", target, (path) => files.get(path), fs.readFile(target)),
    });
  }),
);
