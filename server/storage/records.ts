/**
 * Persisted `@<since>` JSON record codecs, atomic writers, shape isolation
 * (`others` / `removeAll`), and directory standing checks
 * (`src/leaf/base/state.py:Record`).
 *
 * Each record shape lives at `<stem>@<since><suffix>` carrying
 * `"format": "leaf-<kind>/<since>"`. Readers ignore records of other shapes;
 * writers stage bytes atomically (`tmp` + `fsync` + `rename` + parent dir
 * `fsync`) with optional permission mode enforcement (e.g. `0o600` for secret
 * or token records).
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { atomicWriteBytes } from "../platform/fs-ops";
import { isAbsentError, recordName, recordSince } from "./files";

const textEncoder = new TextEncoder();

export class RecordCorruptError extends Schema.TaggedError<
  RecordCorruptError,
  { readonly brand: unique symbol }
>()("RecordCorruptError", {
  path: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * Physical path for a shaped record (`<stem>@<since><suffix>`), matching
 * Python's `path.with_name(f"{path.stem}@{since}{path.suffix}")`.
 */
export const shapedPath = (
  basePath: string,
  since: number,
  pathService: Path.Path,
): string => {
  const parsed = pathService.parse(basePath);
  return pathService.join(parsed.dir, `${parsed.name}@${since}${parsed.ext}`);
};

const decodeJsonUnknown = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

const globToRegExp = (pattern: string): RegExp => {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
  return new RegExp(`^${escaped}$`);
};

export interface DefineRecordOptions<
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> {
  readonly kind: string;
  readonly since: number;
  readonly schema: Schema.Codec<A, I, never, never>;
  /** Default POSIX mode applied atomically on `write` (e.g. `0o600`). */
  readonly mode?: number | undefined;
}

/**
 * Declare a typed read/write/remove/glob/others/removeAll handle for one
 * `@<since>` persisted record (`state.Record`).
 */
export const defineRecord = <
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(
  options: DefineRecordOptions<A, I>,
) => {
  const { kind, mode: defaultMode, schema, since } = options;
  const format = `leaf-${kind}/${since}`;
  const decode = Schema.decodeUnknownEffect(schema);
  const encodeValue = Schema.encodeEffect(schema);

  const file = (basePath: string, pathService: Path.Path): string =>
    shapedPath(basePath, since, pathService);

  const encode = Effect.fn(`Record(${kind}).encode`)(function* (
    value: A,
  ): Effect.fn.Return<Uint8Array, RecordCorruptError> {
    const encoded = yield* encodeValue(value).pipe(
      Effect.mapError(
        (cause) =>
          new RecordCorruptError({
            path: kind,
            message: `Failed encoding ${format}: ${cause.message}`,
            cause,
          }),
      ),
    );
    const stored: Record<string, unknown> = { format };
    for (const [key, item] of Object.entries(encoded)) {
      if (key !== "format") {
        stored[key] = item;
      }
    }
    return textEncoder.encode(`${JSON.stringify(stored)}\n`);
  });

  const read = Effect.fn(`Record(${kind}).read`)(function* (
    basePath: string,
  ): Effect.fn.Return<
    A | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const target = file(basePath, pathService);
    const text = yield* fs
      .readFileString(target)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (text === undefined) return undefined;

    const parsed = yield* decodeJsonUnknown(text).pipe(
      Effect.mapError(
        (cause) =>
          new RecordCorruptError({
            path: target,
            message: `${target} is not a JSON record: ${cause.message}`,
            cause,
          }),
      ),
    );
    if (!Predicate.isObject(parsed) || Array.isArray(parsed)) return undefined;
    if (parsed["format"] !== format) return undefined;

    return yield* decode(parsed).pipe(
      Effect.mapError(
        (cause) =>
          new RecordCorruptError({
            path: target,
            message: `${target} does not match ${format}: ${cause.message}`,
            cause,
          }),
      ),
    );
  });

  const write = Effect.fn(`Record(${kind}).write`)(function* (
    basePath: string,
    value: A,
    writeOptions?: { readonly mode?: number | undefined },
  ): Effect.fn.Return<
    A,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const target = file(basePath, pathService);
    const bytes = yield* encode(value);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    const mode = writeOptions?.mode ?? defaultMode;
    yield* atomicWriteBytes(target, bytes, {
      mode,
      preserveMode: mode === undefined,
    });
    return value;
  });

  const remove = Effect.fn(`Record(${kind}).remove`)(function* (
    basePath: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    yield* fs.remove(file(basePath, pathService), { force: true });
  });

  /**
   * Physical files holding `basePath` at any other `@<since>` shape than this
   * record's own (`state.Record.others`), sorted ascending.
   */
  const others = Effect.fn(`Record(${kind}).others`)(function* (
    basePath: string,
  ): Effect.fn.Return<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = pathService.dirname(basePath);
    const logicalTarget = pathService.basename(basePath);
    const names = yield* fs
      .readDirectory(dir)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
    const found: Array<string> = [];
    for (const name of names) {
      const fileSince = recordSince(name);
      if (fileSince === undefined || fileSince === since) continue;
      if (recordName(name) === logicalTarget) {
        found.push(pathService.join(dir, name));
      }
    }
    found.sort();
    return found;
  });

  /** Remove `basePath` at this shape and every other `@<since>` shape. */
  const removeAll = Effect.fn(`Record(${kind}).removeAll`)(function* (
    basePath: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    yield* remove(basePath);
    for (const other of yield* others(basePath)) {
      yield* fs.remove(other, { force: true });
    }
  });

  /**
   * Logical paths in `directory` holding a record of this shape whose logical
   * filename matches `pattern` (default `"*.json"`).
   */
  const glob = Effect.fn(`Record(${kind}).glob`)(function* (
    directory: string,
    pattern = "*.json",
  ): Effect.fn.Return<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const matcher = globToRegExp(pattern);
    const names = yield* fs
      .readDirectory(directory)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
    const matches: Array<string> = [];
    for (const name of names) {
      if (recordSince(name) !== since) continue;
      const logical = recordName(name);
      if (matcher.test(logical)) {
        matches.push(pathService.join(directory, logical));
      }
    }
    matches.sort();
    return matches;
  });

  return {
    kind,
    since,
    format,
    schema,
    file,
    encode,
    read,
    write,
    remove,
    others,
    removeAll,
    glob,
  };
};

/**
 * Whether `pageDir` still exists as a directory, counting one this process
 * cannot stat (such as `PermissionDenied`) as standing so unreadable paths are
 * never retired (`state.page_stands`).
 */
export const pageStands = Effect.fn("records.pageStands")(function* (
  pageDir: string,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.stat(pageDir).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.catch((err) => Effect.succeed(!isAbsentError(err))),
  );
});
