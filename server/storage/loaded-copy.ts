/**
 * The `browser/` and `packages/` this copy of Leaf ships, held in memory.
 *
 * A harness replaces or removes a copy of Leaf while a server runs it. This
 * `FileSystem` reads both trees once, as its layer is built, and answers for them from
 * there, so every reader in the process sees the copy it started with. Any other path
 * goes to disk.
 */
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { isWithinDir, pluginRoot } from "./files";

export const LoadedCopyLayer = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const root = yield* pluginRoot();
    const trees = ["browser", "packages"].map((name) => pathService.join(root, name));

    const infos = new Map<string, FileSystem.File.Info>();
    const files = new Map<string, Uint8Array>();
    const directories = new Map<string, ReadonlyArray<FileSystem.DirectoryEntry>>();

    const load = Effect.fnUntraced(function* (
      directory: string,
    ): Effect.fn.Return<void, PlatformError.PlatformError> {
      infos.set(directory, yield* fs.stat(directory));
      const entries = (yield* fs.readDirectoryEntries(directory)).filter(
        ({ name }) => !name.endsWith(".ts"),
      );
      directories.set(directory, entries);
      yield* Effect.forEach(
        entries,
        Effect.fnUntraced(function* ({ name, type }) {
          const target = pathService.join(directory, name);
          if (type === "Directory") return yield* load(target);
          infos.set(target, yield* fs.stat(target));
          files.set(target, yield* fs.readFile(target));
        }),
        { concurrency: 16, discard: true },
      );
    });
    yield* Effect.forEach(trees, load, { concurrency: "unbounded", discard: true });

    const held = <A>(
      method: string,
      target: string,
      loaded: A | undefined,
      onDisk: Effect.Effect<A, PlatformError.PlatformError>,
    ): Effect.Effect<A, PlatformError.PlatformError> => {
      if (!trees.some((tree) => isWithinDir(target, tree))) return onDisk;
      return loaded !== undefined
        ? Effect.succeed(loaded)
        : Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method,
              pathOrDescriptor: target,
            }),
          );
    };

    return FileSystem.make({
      ...fs,
      access: (target, options) =>
        held<unknown>(
          "access",
          target,
          infos.get(target),
          fs.access(target, options),
        ).pipe(Effect.asVoid),
      lstat: (target) => held("lstat", target, infos.get(target), fs.lstat(target)),
      stat: (target) => held("stat", target, infos.get(target), fs.stat(target)),
      realPath: (target) =>
        held(
          "realPath",
          target,
          infos.has(target) ? target : undefined,
          fs.realPath(target),
        ),
      readDirectory: (target, options) =>
        held(
          "readDirectory",
          target,
          directories.get(target)?.map(({ name }) => name),
          fs.readDirectory(target, options),
        ),
      readDirectoryEntries: (target) =>
        held(
          "readDirectoryEntries",
          target,
          directories.get(target),
          fs.readDirectoryEntries(target),
        ),
      readFile: (target) =>
        held("readFile", target, files.get(target), fs.readFile(target)),
    });
  }),
);
