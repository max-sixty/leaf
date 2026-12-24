/**
 * Persisted `@<since>` JSON record readers/writers, atomic durable replacement,
 * and directory standing checks (`src/leaf/base/state.py:Record`).
 *
 * Each record shape lives at `<stem>@<since><suffix>` carrying
 * `"format": "leaf-<kind>/<since>"`. Readers strip `format`, ignore records of
 * other shapes, and decode through Effect `Schema`. Writers stage temp files at
 * mode `0o600`, fsync file contents, atomically rename, and fsync parent
 * directories.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { fsyncDirectory } from "../platform/fs-ops";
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

/**
 * Durably replace `target` with `bytes` at mode `0o600`: stage beside it, fsync,
 * rename, and fsync the directory (`state.replace_bytes`).
 */
const replaceFile = Effect.fnUntraced(function* (
  target: string,
  bytes: Uint8Array,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const parent = pathService.dirname(target);
  yield* fs.makeDirectory(parent, { recursive: true });
  const tmp = pathService.join(parent, `.leaf-${crypto.randomUUID()}.tmp`);
  yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* fs.open(tmp, { flag: "wx", mode: 0o600 });
      yield* handle.writeAll(bytes);
      yield* handle.sync;
    }),
  ).pipe(
    Effect.andThen(fs.rename(tmp, target)),
    Effect.onError(() => fs.remove(tmp, { force: true }).pipe(Effect.ignore)),
  );
  yield* fsyncDirectory(parent);
});

const decodeJsonUnknown = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

/**
 * Declare a read/write/remove/glob handle for one `@<since>` persisted record
 * (`state.Record`).
 */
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
    const { format: stored, ...body } = parsed as Record<string, unknown>;
    if (stored !== format) return undefined;

    return yield* decode(body).pipe(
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
  ): Effect.fn.Return<
    A,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const target = file(basePath, yield* Path.Path);
    const line = `${JSON.stringify({ format, ...value })}\n`;
    yield* replaceFile(target, textEncoder.encode(line));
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

  const glob = Effect.fn(`Record(${kind}).glob`)(function* (
    directory: string,
    suffix = ".json",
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
      if (logical.endsWith(suffix) && logical.length > suffix.length) {
        matches.push(pathService.join(directory, logical));
      }
    }
    matches.sort();
    return matches;
  });

  return { file, read, write, remove, glob };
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
