/**
 * Persisted `@<since>` JSON record readers and directory standing checks
 * (`src/leaf/base/state.py:Record`).
 *
 * Each record shape lives at `<stem>@<since><suffix>` carrying
 * `"format": "leaf-<kind>/<since>"`. Readers ignore records of other shapes
 * and decode only the fields callers consume so unread or future fields do not
 * break listing.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { atomicReplaceFiles, isAbsentError, recordName, recordSince } from "./files";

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

const textEncoder = new TextEncoder();

/**
 * Standard JSON serialization with `", "` and `": "` separators for persisted
 * `@<since>` records.
 */
export const canonicalJsonString = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJsonString).join(", ")}]`;
  }
  if (Predicate.isObject(value)) {
    return `{${Object.entries(value)
      .map(([k, v]) => `${JSON.stringify(k)}: ${canonicalJsonString(v)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
};

const jsonBytes = (value: unknown): Uint8Array =>
  textEncoder.encode(`${canonicalJsonString(value)}\n`);

/** Declare a read/write/remove/glob handle for one `@<since>` persisted record (`state.Record`). */
export const defineRecord = <A extends Readonly<Record<string, unknown>>>(options: {
  readonly kind: string;
  readonly since: number;
  readonly schema: Schema.Decoder<A>;
}) => {
  const { kind, schema, since } = options;
  const format = `leaf-${kind}/${since}`;
  const decode = Schema.decodeUnknownEffect(schema);

  const file = (basePath: string, pathService: Path.Path): string =>
    shapedPath(basePath, since, pathService);

  const encode = (value: Readonly<Record<string, unknown>>): Uint8Array =>
    jsonBytes({ format, ...value });

  const write = Effect.fn(`Record(${kind}).write`)(function* (
    basePath: string,
    value: Readonly<Record<string, unknown>>,
    writeOptions?: { readonly mode?: number | undefined },
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const pathService = yield* Path.Path;
    const target = file(basePath, pathService);
    yield* atomicReplaceFiles([
      { path: target, data: encode(value), mode: writeOptions?.mode },
    ]);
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

  const glob = Effect.fn(`Record(${kind}).glob`)(function* (
    directory: string,
  ): Effect.fn.Return<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const names = yield* fs
      .readDirectory(directory)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
    const matches: Array<string> = [];
    for (const name of names) {
      if (recordSince(name) !== since) continue;
      const logical = recordName(name);
      if (logical.endsWith(".json") && logical.length > ".json".length) {
        matches.push(pathService.join(directory, logical));
      }
    }
    matches.sort();
    return matches;
  });

  const others = Effect.fn(`Record(${kind}).others`)(function* (
    basePath: string,
  ): Effect.fn.Return<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const parsed = pathService.parse(basePath);
    const logicalName = `${parsed.name}${parsed.ext}`;
    const names = yield* fs
      .readDirectory(parsed.dir)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
    const found: Array<string> = [];
    for (const name of names) {
      const itemSince = recordSince(name);
      if (
        itemSince !== undefined &&
        itemSince !== since &&
        recordName(name) === logicalName
      ) {
        found.push(pathService.join(parsed.dir, name));
      }
    }
    found.sort();
    return found;
  });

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

  return { file, encode, read, write, remove, others, removeAll, glob };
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
