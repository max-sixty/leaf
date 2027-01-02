/**
 * Read and kernel-hashing helpers for TypeScript modules served as JavaScript
 * (`browser/`, bundled and user packages, and `page/widgets/`).
 *
 * When a `.js` file exists on disk (such as plain-JS `syntax-languages.js` or
 * a vendored bundle), `readShipped` returns it verbatim. Otherwise, for a
 * `.js` path (excluding `.d.js`), it lazily strips the sibling `.ts` source
 * with 1:1 line numbers and preserved comments (`stripTypeScript`) and caches
 * the stripped bytes by source text. An installed copy's own scripts were stripped as it
 * was compiled (`build.ts`), so reading those loads no stripper.
 */
import * as fs from "node:fs";
import { Effect, FileSystem, Path, PlatformError } from "effect";
import {
  compiledFolder,
  KERNEL_FOLDERS,
  KERNEL_TOP_FILES,
  recordKernelInput,
  sha256Bytes,
  strippedFile,
} from "./compiled";
import { findPluginRootSync } from "./fast-entry";
import { stripTypeScript } from "./render-host";

const textEncoder = new TextEncoder();
const utf8Strict = new TextDecoder("utf-8", { fatal: true });

/** Stripped bytes keyed by TypeScript source text, bounded for long-running servers. */
const STRIPPED_CACHE_MAX = 512;
const strippedCache = new Map<string, Uint8Array>();

const isNotFound = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound";

/** What `stripTypeScript` throws, the `cause` of a `stripTypeScript` failure below. */
export interface StripFault {
  readonly message: string;
  readonly startLine: number;
  readonly startColumn: number;
}

const readCompiled = (source: string): Uint8Array | undefined => {
  const root = findPluginRootSync(import.meta.dirname);
  const folder = root === undefined ? undefined : compiledFolder(root);
  if (folder === undefined) return undefined;
  const file = strippedFile(folder, source);
  return fs.existsSync(file) ? fs.readFileSync(file) : undefined;
};

const stripCached = (source: string): Uint8Array => {
  const hit = strippedCache.get(source);
  if (hit !== undefined) return hit;
  const bytes = readCompiled(source) ?? textEncoder.encode(stripTypeScript(source));
  if (strippedCache.size >= STRIPPED_CACHE_MAX) {
    const oldest = strippedCache.keys().next().value;
    if (oldest !== undefined) strippedCache.delete(oldest);
  }
  strippedCache.set(source, bytes);
  return bytes;
};

/** Read a `.ts` file strictly as UTF-8 and strip its types to JavaScript bytes. */
export const readStrippedTs = (
  tsPath: string,
): Effect.Effect<Uint8Array, PlatformError.PlatformError, FileSystem.FileSystem> =>
  FileSystem.FileSystem.use((fs) =>
    fs.readFile(tsPath).pipe(
      Effect.flatMap((raw) =>
        Effect.try({
          try: () => utf8Strict.decode(raw),
          catch: (cause) =>
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "decodeUtf8",
              pathOrDescriptor: tsPath,
              cause,
            }),
        }),
      ),
      Effect.flatMap((source) =>
        Effect.try({
          try: () => stripCached(source),
          catch: (cause) =>
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "stripTypeScript",
              pathOrDescriptor: tsPath,
              cause,
            }),
        }),
      ),
    ),
  );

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
        readStrippedTs(tsPath).pipe(
          Effect.catchIf(isNotFound, () => Effect.fail(missing)),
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
