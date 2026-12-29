/**
 * Read helpers for TypeScript modules Leaf ships under `browser/` and
 * `packages/`, serving them as the JavaScript a browser loads.
 *
 * When a `.js` file exists on disk (plain-JS `syntax-languages.js` or a
 * compiled sibling), `readShipped` returns it verbatim. Otherwise, for a
 * shipped `.js` path (excluding `.d.js`), it lazily strips the sibling `.ts`
 * source with `Bun.Transpiler` and caches the bytes per `FileSystem` instance
 * by `(path, mtimeMs, size, ino)`.
 */
import { Effect, FileSystem, Option, PlatformError } from "effect";
import { tsToJsName } from "./compiled";

const transpiler = new Bun.Transpiler({ loader: "ts" });
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

interface CachedModule {
  readonly mtimeMs: number;
  readonly size: bigint;
  readonly ino: bigint;
  readonly bytes: Uint8Array;
}

const stripCaches = new WeakMap<FileSystem.FileSystem, Map<string, CachedModule>>();

/** Strip TypeScript types from `source`, returning browser-loadable JavaScript. */
export const stripTypeScript = (source: string): string =>
  transpiler.transformSync(source);

/** Map file names to the served `.js` names a browser requests, each once (ignoring `.d.ts`). */
export const servedNames = (names: ReadonlyArray<string>): Array<string> => [
  ...new Set(
    names.flatMap((name) => (name.endsWith(".ts") ? (tsToJsName(name) ?? []) : [name])),
  ),
];

const isNotFound = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound";

const readCachedTs = (
  fs: FileSystem.FileSystem,
  tsPath: string,
): Effect.Effect<Uint8Array, PlatformError.PlatformError> =>
  Effect.gen(function* () {
    const info = yield* fs.stat(tsPath);
    const mtimeMs = Option.match(info.mtime, {
      onNone: () => -1,
      onSome: (date) => date.getTime(),
    });
    const size = BigInt(info.size);
    const ino = Option.getOrElse(info.ino, () => -1n);
    let cache = stripCaches.get(fs);
    if (cache === undefined) {
      cache = new Map();
      stripCaches.set(fs, cache);
    }
    const cached = cache.get(tsPath);
    if (
      cached !== undefined &&
      cached.mtimeMs === mtimeMs &&
      cached.size === size &&
      cached.ino === ino
    ) {
      return cached.bytes;
    }
    const raw = yield* fs.readFile(tsPath);
    const bytes = yield* Effect.try({
      try: () => textEncoder.encode(stripTypeScript(textDecoder.decode(raw))),
      catch: (cause) =>
        PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "readFile",
          pathOrDescriptor: tsPath,
          cause,
        }),
    });
    cache.set(tsPath, { mtimeMs, size, ino, bytes });
    return bytes;
  });

/**
 * Read `target`, or when `shipped` is true (default) and a `.js` file is
 * absent, lazily strip and cache the sibling `.ts` source.
 */
export const readShipped = (
  target: string,
  options?: { readonly shipped?: boolean },
): Effect.Effect<Uint8Array, PlatformError.PlatformError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) => {
    const primary = fs.readFile(target);
    if (
      options?.shipped === false ||
      !target.endsWith(".js") ||
      target.endsWith(".d.js")
    ) {
      return primary;
    }
    const tsPath = `${target.slice(0, -3)}.ts`;
    return primary.pipe(
      Effect.catchIf(isNotFound, (missing) =>
        readCachedTs(fs, tsPath).pipe(
          Effect.catchIf(isNotFound, () => Effect.fail(missing)),
        ),
      ),
    );
  });
