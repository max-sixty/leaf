/**
 * Read and kernel-hashing helpers for TypeScript modules Leaf ships under
 * `browser/` and `packages/`, serving them as the JavaScript a browser loads.
 *
 * When a `.js` file exists on disk (such as plain-JS `syntax-languages.js` or
 * a vendored bundle), `readShipped` returns it verbatim. Otherwise, for a
 * `.js` path (excluding `.d.js`), it lazily strips the sibling `.ts` source
 * with `Bun.Transpiler` and caches the stripped bytes by source text.
 */
import { Effect, FileSystem, Path, PlatformError } from "effect";
import {
  KERNEL_FOLDERS,
  KERNEL_TOP_FILES,
  recordKernelInput,
  sha256Bytes,
} from "./compiled";
import { getOrInsert } from "./util";

const transpiler = new Bun.Transpiler({ loader: "ts" });
const textEncoder = new TextEncoder();

/** Stripped bytes keyed by TypeScript source text, so a process strips each once. */
const strippedCache = new Map<string, Uint8Array>();

/** Strip TypeScript types from `source`, returning browser-loadable JavaScript. */
export const stripTypeScript = (source: string): string =>
  transpiler.transformSync(source);

const isNotFound = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound";

/** Read `target`, or lazily strip the sibling `.ts` source where no `.js` stands. */
export const readShipped = (
  target: string,
): Effect.Effect<Uint8Array, PlatformError.PlatformError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => {
    const primary = fs.readFile(target);
    if (!target.endsWith(".js") || target.endsWith(".d.js")) return primary;
    const tsPath = `${target.slice(0, -3)}.ts`;
    return primary.pipe(
      Effect.catchIf(isNotFound, (missing) =>
        fs.readFileString(tsPath).pipe(
          Effect.catchIf(isNotFound, () => Effect.fail(missing)),
          Effect.flatMap((source) =>
            Effect.try({
              try: () =>
                getOrInsert(strippedCache, source, () =>
                  textEncoder.encode(stripTypeScript(source)),
                ),
              catch: (cause) =>
                PlatformError.systemError({
                  _tag: "Unknown",
                  module: "FileSystem",
                  method: "readFile",
                  pathOrDescriptor: tsPath,
                  cause,
                }),
            }),
          ),
        ),
      ),
    );
  });

/**
 * Canonical SHA-256 hashes of every kernel input under `assetsDir`, read
 * through Effect's `FileSystem` service so `LoadedCopyLayer` hashes its held
 * in-memory copy rather than disk.
 */
export const hashKernelInputsFromFs = Effect.fn("shippedJs.hashKernelInputsFromFs")(
  function* (
    assetsDir: string,
  ): Effect.fn.Return<
    Record<string, string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const inputs = new Map<string, string>();

    const isFile = (target: string) =>
      fs.stat(target).pipe(
        Effect.map((info) => info.type === "File"),
        Effect.catchIf(isNotFound, () => Effect.succeed(false)),
      );

    for (const candidate of KERNEL_TOP_FILES) {
      if (yield* isFile(pathService.join(assetsDir, candidate))) {
        recordKernelInput(inputs, candidate);
      }
    }

    const walk = Effect.fnUntraced(function* (
      folder: (typeof KERNEL_FOLDERS)[number],
      relDir: string,
    ): Effect.fn.Return<void, PlatformError.PlatformError> {
      const dir = pathService.join(assetsDir, relDir);
      const entries = yield* fs
        .readDirectoryEntries(dir)
        .pipe(Effect.catchIf(isNotFound, () => Effect.succeed([] as const)));
      for (const entry of entries) {
        const rel = `${relDir}/${entry.name}`;
        if (entry.type === "Directory") {
          yield* walk(folder, rel);
        } else if (
          entry.type === "File" ||
          (entry.type === "SymbolicLink" &&
            (yield* isFile(pathService.join(assetsDir, rel))))
        ) {
          recordKernelInput(inputs, rel, folder);
        }
      }
    });

    for (const folder of KERNEL_FOLDERS) {
      yield* walk(folder, folder);
    }

    const sorted = [...inputs.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const hashed = yield* Effect.forEach(
      sorted,
      ([logical, source]) =>
        Effect.map(
          fs.readFile(pathService.join(assetsDir, source)),
          (data) => [logical, sha256Bytes(data)] as const,
        ),
      { concurrency: 16 },
    );
    return Object.fromEntries(hashed);
  },
);
