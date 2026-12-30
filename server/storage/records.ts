/**
 * Persisted unversioned JSON record codecs, atomic writers, tolerant optional
 * combinator, and directory standing checks.
 *
 * Each record lives at one unversioned path and ignores unknown fields on
 * decode. `read` returns `undefined` on corrupt JSON or schema mismatch
 * (suitable for operational and cache records); `readStrict` fails with
 * `RecordCorruptError` instead (used where silent loss would overwrite unsent
 * drafts, rotate host credentials, or drop sibling connection grants).
 * Writers stage bytes atomically (`tmp` + `fsync` + `rename` + parent dir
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
import { settledFileStamp } from "../platform/fs-ops";
import { RecordCorruptError } from "../platform/refusals";
import { getOrInsert } from "../platform/util";
import { atomicReplaceFiles, isAbsentError } from "./files";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";

const textEncoder = new TextEncoder();

/** The most records of one kind a process holds, since some kinds have a file per use. */
const KEPT_RECORDS = 64;

/** What reading or writing a record under its lock can fail with. */
export type LockedRecordError =
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError;

const decodeJsonUnknown = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

const globToRegExp = (pattern: string): RegExp =>
  new RegExp(`^${pattern.split("*").map(RegExp.escape).join(".*")}$`);

/**
 * Optional field (`undefined` omitted on JSON encode) that decodes to
 * `undefined` rather than failing the record when its stored value does not
 * match `schema`.
 */
export const tolerantOptional = <S extends Schema.Top>(schema: S) =>
  Schema.optional(Schema.catchDecoding<S>(() => Effect.succeedNone)(schema));

export interface DeclaredRecord {
  readonly kind: string;
  readonly schema: Schema.Top;
}

const DECLARED_RECORDS = new Map<string, DeclaredRecord>();

/** Every JSON record registered via `defineRecord` in loaded modules. */
export const declaredRecords = (): ReadonlyMap<string, DeclaredRecord> =>
  DECLARED_RECORDS;

export interface DefineRecordOptions<
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
> {
  readonly kind: string;
  readonly schema: Schema.Codec<A, I, never, never>;
  /** Default POSIX mode applied atomically on `write` (e.g. `0o600`). */
  readonly mode?: number | undefined;
}

/**
 * Declare a typed read/readStrict/write/remove/glob handle for one unversioned
 * persisted JSON record.
 */
export const defineRecord = <
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(
  options: DefineRecordOptions<A, I>,
) => {
  const { kind, mode, schema } = options;
  if (DECLARED_RECORDS.has(kind)) {
    throw new Error(`record kind ${JSON.stringify(kind)} is already declared`);
  }
  DECLARED_RECORDS.set(kind, { kind, schema });
  const decode = Schema.decodeUnknownEffect(schema);
  const encodeValue = Schema.encodeEffect(schema);
  const keptByFs = new WeakMap<
    FileSystem.FileSystem,
    Map<string, { readonly stamp: string; readonly value: A }>
  >();

  const encode = Effect.fn(`Record(${kind}).encode`)(function* (
    value: A,
  ): Effect.fn.Return<Uint8Array> {
    const encoded = yield* encodeValue(value).pipe(Effect.orDie);
    return textEncoder.encode(`${JSON.stringify(encoded)}\n`);
  });

  const readStrict = Effect.fn(`Record(${kind}).readStrict`)(function* (
    target: string,
  ): Effect.fn.Return<
    A | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const kept = getOrInsert(keptByFs, fs, () => new Map());
    const stamp = yield* settledFileStamp(target);
    const held = kept.get(target);
    if (held !== undefined && held.stamp === stamp) return held.value;
    kept.delete(target);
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
    if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
      return yield* new RecordCorruptError({
        path: target,
        message: `${target} is not a JSON object`,
      });
    }

    const value = yield* decode(parsed).pipe(
      Effect.mapError(
        (cause) =>
          new RecordCorruptError({
            path: target,
            message: `${target} does not match ${kind}: ${cause.message}`,
            cause,
          }),
      ),
    );
    if (stamp !== undefined) kept.set(target, { stamp, value });
    if (kept.size > KEPT_RECORDS) kept.delete(kept.keys().next().value!);
    return value;
  });

  const read = (
    target: string,
  ): Effect.Effect<
    A | undefined,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > =>
    readStrict(target).pipe(
      Effect.catchTag("RecordCorruptError", () => Effect.undefined),
    );

  const write = Effect.fn(`Record(${kind}).write`)(function* (
    target: string,
    value: A,
  ): Effect.fn.Return<
    A,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const bytes = yield* encode(value);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* atomicReplaceFiles([{ path: target, data: bytes, mode }]);
    return value;
  });

  const remove = Effect.fn(`Record(${kind}).remove`)(function* (
    target: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    keptByFs.get(fs)?.delete(target);
    yield* fs.remove(target, { force: true });
  });

  /** Paths in `directory` whose filename matches `pattern` (default `"*.json"`). */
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
      if (matcher.test(name)) {
        matches.push(pathService.join(directory, name));
      }
    }
    matches.sort();
    return matches;
  });

  return {
    kind,
    schema,
    encode,
    read,
    readStrict,
    write,
    remove,
    glob,
  };
};

/**
 * Whether `pageDir` still exists as a directory, counting one this process
 * cannot stat (such as `PermissionDenied`) as standing so unreadable paths are
 * never retired.
 */
export const pageExists = Effect.fn("records.pageExists")(function* (
  pageDir: string,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.stat(pageDir).pipe(
    Effect.map((info) => info.type === "Directory"),
    Effect.catch((error) => Effect.succeed(!isAbsentError(error))),
  );
});
