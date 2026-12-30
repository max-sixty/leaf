/**
 * Persisted unversioned JSON record codecs, atomic writers, tolerant schema
 * combinators, and directory standing checks.
 *
 * Each record lives at one unversioned path and ignores unknown fields on
 * decode. Operational and cache records default to tolerant reads (unreadable
 * JSON or schema mismatches read as `undefined`); records whose silent loss
 * would overwrite user drafts, rotate host credentials, or drop active
 * session/claim authority set `strict: true` to fail with `RecordCorruptError`.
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
import { atomicReplaceFiles, isAbsentError, STAGED_NAME_RE } from "./files";
import type { FileLockError, LockTimeoutError } from "../platform/file-lock";

const textEncoder = new TextEncoder();

/** The most records of one kind a process holds, since some kinds have a file per use. */
const KEPT_RECORDS = 64;

/** What reading or writing a record under its lock can fail with. */
export type LockedRecordError =
  | RecordCorruptError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError;

const decodeJsonUnknown = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);

const globToRegExp = (pattern: string): RegExp =>
  new RegExp(`^${pattern.split("*").map(RegExp.escape).join(".*")}$`);

/**
 * Decode a field with `schema`, substituting `value` when the key is missing or
 * fails to decode (matching `readPageListing`'s tolerant field decoding).
 */
export const fallback = <S extends Schema.Top>(schema: S, value: S["Type"]) => {
  const caught = Schema.catchDecoding<S>(() => Effect.succeedSome(value))(schema);
  return Schema.withDecodingDefaultTypeKey<typeof caught>(Effect.succeed(value))(
    caught,
  );
};

/**
 * Optional field (`undefined` omitted on JSON encode) that decodes to
 * `undefined` rather than failing the record when its stored value does not
 * match `schema`.
 */
export const tolerantOptional = <S extends Schema.Top>(schema: S) =>
  Schema.optional(Schema.catchDecoding<S>(() => Effect.succeedNone)(schema));

/**
 * Optional-key field that omits the key on decode when missing or unreadable
 * under `schema`.
 */
export const tolerantOptionalKey = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(Schema.catchDecoding<S>(() => Effect.succeedNone)(schema));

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
  Strict extends boolean = false,
> {
  readonly kind: string;
  readonly schema: Schema.Codec<A, I, never, never>;
  /** Default POSIX mode applied atomically on `write` (e.g. `0o600`). */
  readonly mode?: number | undefined;
  /**
   * When `true`, corrupt JSON or a schema mismatch fails with
   * `RecordCorruptError` instead of reading as `undefined`.
   */
  readonly strict?: Strict | undefined;
}

export interface RecordHandle<
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
  ReadErr = PlatformError.PlatformError,
> {
  readonly kind: string;
  readonly schema: Schema.Codec<A, I, never, never>;
  readonly encode: (value: A) => Effect.Effect<Uint8Array>;
  readonly read: (
    target: string,
  ) => Effect.Effect<A | undefined, ReadErr, FileSystem.FileSystem | Path.Path>;
  readonly write: (
    target: string,
    value: A,
    writeOptions?: { readonly mode?: number | undefined },
  ) => Effect.Effect<A, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>;
  readonly remove: (
    target: string,
  ) => Effect.Effect<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
  readonly glob: (
    directory: string,
    pattern?: string,
  ) => Effect.Effect<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
}

/**
 * Declare a typed read/write/remove/glob handle for one unversioned persisted
 * JSON record.
 */
export function defineRecord<
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(
  options: DefineRecordOptions<A, I, true> & { readonly strict: true },
): RecordHandle<A, I, RecordCorruptError | PlatformError.PlatformError>;
export function defineRecord<
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(
  options: DefineRecordOptions<A, I, false>,
): RecordHandle<A, I, PlatformError.PlatformError>;
export function defineRecord<
  A,
  I extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
>(
  options: DefineRecordOptions<A, I, boolean>,
): RecordHandle<A, I, RecordCorruptError | PlatformError.PlatformError> {
  const { kind, mode: defaultMode, schema } = options;
  const strict = options.strict === true;
  if (DECLARED_RECORDS.has(kind)) {
    throw new Error(`record kind ${JSON.stringify(kind)} is already declared`);
  }
  DECLARED_RECORDS.set(kind, { kind, schema });
  const decode = Schema.decodeUnknownEffect(schema);
  const encodeValue = Schema.encodeEffect(schema);
  const kept = new Map<string, { readonly stamp: string; readonly value: A }>();

  const encode = Effect.fn(`Record(${kind}).encode`)(function* (
    value: A,
  ): Effect.fn.Return<Uint8Array> {
    const encoded = yield* encodeValue(value).pipe(Effect.orDie);
    return textEncoder.encode(`${JSON.stringify(encoded)}\n`);
  });

  const read = Effect.fn(`Record(${kind}).read`)(function* (
    target: string,
  ): Effect.fn.Return<
    A | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const stamp = yield* settledFileStamp(target);
    const held = kept.get(target);
    if (held !== undefined && held.stamp === stamp) return held.value;
    kept.delete(target);
    const text = yield* fs
      .readFileString(target)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (text === undefined) return undefined;

    const parsed = yield* decodeJsonUnknown(text).pipe(
      Effect.catch((cause) =>
        strict
          ? new RecordCorruptError({
              path: target,
              message: `${target} is not a JSON record: ${cause.message}`,
              cause,
            })
          : Effect.undefined,
      ),
    );
    if (parsed === undefined) return undefined;
    if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
      if (strict) {
        return yield* new RecordCorruptError({
          path: target,
          message: `${target} is not a JSON object`,
        });
      }
      return undefined;
    }

    const value = yield* decode(parsed).pipe(
      Effect.catch((cause) =>
        strict
          ? new RecordCorruptError({
              path: target,
              message: `${target} does not match ${kind}: ${cause.message}`,
              cause,
            })
          : Effect.undefined,
      ),
    );
    if (value === undefined) return undefined;
    if (stamp !== undefined) kept.set(target, { stamp, value });
    if (kept.size > KEPT_RECORDS) kept.delete(kept.keys().next().value!);
    return value;
  });

  const write = Effect.fn(`Record(${kind}).write`)(function* (
    target: string,
    value: A,
    writeOptions?: { readonly mode?: number | undefined },
  ): Effect.fn.Return<
    A,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const bytes = yield* encode(value);
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    const mode = writeOptions?.mode ?? defaultMode;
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
    kept.delete(target);
    yield* fs.remove(target, { force: true });
  });

  /**
   * Paths in `directory` whose filename matches `pattern` (default `"*.json"`),
   * skipping atomic staging temp files (`STAGED_NAME_RE`).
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
      if (STAGED_NAME_RE.test(name)) continue;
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
    write,
    remove,
    glob,
  };
}

/**
 * Whether `pageDir` still exists as a directory, counting one this process
 * cannot stat (such as `PermissionDenied`) as standing so unreadable paths are
 * never retired.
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
