/**
 * Persisted `@<since>` JSON record store, atomic file replacement, and
 * gone-page checks (`src/leaf/base/state.py:Record`).
 *
 * Each record shape has files named `<stem>@<since><suffix>` carrying
 * `"format": "leaf-<kind>/<since>"`. Readers ignore records of other shapes
 * and preserve excess fields via `Schema.StructWithRest` so concurrent Leaf
 * versions share the state home without stripping unrecognized fields.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { recordName } from "./files";

const SHAPED_RE = /^([^@/]+)@([0-9]+)((?:\.[^.@/]*)?)$/;
const textEncoder = new TextEncoder();

export class RecordCorruptError extends Schema.TaggedError<
  RecordCorruptError,
  { readonly brand: unique symbol }
>()("RecordCorruptError", {
  path: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/** `since` integer of a shaped record filename (`files@50.json` -> `50`), or `undefined`. */
export const recordSince = (name: string): number | undefined => {
  const match = SHAPED_RE.exec(name);
  if (match === null) return undefined;
  return Number.parseInt(match[2]!, 10);
};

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

const isAbsentError = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound" || err.reason._tag === "BadResource";

const randomHex = (byteCount: number): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  let out = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
};

/** Sync the parent directories of `filePaths` so creations and renames survive crashes. */
const fsyncParents = Effect.fn("records.fsyncParents")(function* (
  filePaths: ReadonlyArray<string>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const parents = new Set(filePaths.map((p) => pathService.dirname(p)));
  for (const parent of parents) {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* fs.open(parent, { flag: "r" });
        yield* dir.sync;
      }),
    );
  }
});

export interface StagedWrite {
  readonly target: string;
  readonly data: Uint8Array;
  readonly preserveMode: boolean;
}

/**
 * Durably stage bytes to `0o600` temp files in each target's parent directory,
 * optionally preserving an existing regular file's mode, fsync each staged
 * file, rename into place, and fsync every parent directory (`state.replace_bytes`).
 */
export const replaceBytes = Effect.fn("records.replaceBytes")(function* (
  writes: ReadonlyArray<StagedWrite>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const staged: Array<{ readonly tmp: string; readonly target: string }> = [];

  yield* Effect.gen(function* () {
    for (const write of writes) {
      const parent = pathService.dirname(write.target);
      const tmp = pathService.join(parent, `.leaf-${randomHex(6)}.tmp`);
      staged.push({ tmp, target: write.target });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(tmp, { flag: "wx", mode: 0o600 });
          yield* file.writeAll(write.data);
          if (write.preserveMode) {
            const existing = yield* fs
              .stat(write.target)
              .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
            if (existing !== undefined) {
              yield* fs.chmod(tmp, existing.mode & 0o7777);
            }
          }
          yield* file.sync;
        }),
      );
    }
    for (const entry of staged) {
      yield* fs.rename(entry.tmp, entry.target);
    }
    yield* fsyncParents(writes.map((w) => w.target));
  }).pipe(
    Effect.ensuring(
      Effect.forEach(
        staged,
        ({ tmp }) => fs.remove(tmp, { force: true }).pipe(Effect.ignore),
        { discard: true },
      ),
    ),
  );
});

export interface PersistedRecord<A extends Readonly<Record<string, unknown>>> {
  readonly kind: string;
  readonly since: number;
  readonly format: string;
  file(basePath: string, pathService: Path.Path): string;
  read(
    basePath: string,
  ): Effect.Effect<
    A | undefined,
    RecordCorruptError | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
  write(
    basePath: string,
    value: A,
  ): Effect.Effect<A, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>;
  remove(
    basePath: string,
  ): Effect.Effect<void, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path>;
  glob(
    directory: string,
    suffix?: string,
  ): Effect.Effect<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
  others(
    basePath: string,
  ): Effect.Effect<
    ReadonlyArray<string>,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
}

/**
 * Declare one `@<since>` persisted record (`state.Record`).
 *
 * Pass an open struct schema (`Schema.StructWithRest(Schema.Struct(...),
 * [Schema.Record(Schema.String, Schema.Unknown)])`) so unknown fields survive
 * decoding.
 */
export const defineRecord = <A extends Readonly<Record<string, unknown>>>(options: {
  readonly kind: string;
  readonly since: number;
  readonly schema: Schema.Decoder<A>;
}): PersistedRecord<A> => {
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

    const parsed = yield* Effect.try({
      try: (): unknown => JSON.parse(text),
      catch: (cause) =>
        new RecordCorruptError({
          path: target,
          message: `${target} is not a JSON record: ${String(cause)}`,
          cause,
        }),
    });
    if (!Predicate.isObject(parsed) || Array.isArray(parsed)) return undefined;
    if (parsed["format"] !== format) return undefined;

    const { format: _format, ...rest } = parsed;
    return yield* decode(rest).pipe(
      Effect.mapError(
        (cause) =>
          new RecordCorruptError({
            path: target,
            message: `${target} does not match ${format}: ${String(cause)}`,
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
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const target = file(basePath, pathService);
    const parent = pathService.dirname(target);
    if (!(yield* fs.exists(parent))) {
      yield* fs
        .makeDirectory(parent, { recursive: true })
        .pipe(
          Effect.catchIf(
            (err) => err.reason._tag === "AlreadyExists",
            () => Effect.void,
          ),
        );
    }
    const { format: _ignored, ...rest } = value;
    const payload = { format, ...rest };
    const data = textEncoder.encode(`${JSON.stringify(payload)}\n`);
    const linkInfo = yield* fs
      .lstat(target)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    const preserveMode = linkInfo?.type !== "SymbolicLink";
    yield* replaceBytes([{ target, data, preserveMode }]);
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
    const names = yield* fs
      .readDirectory(parsed.dir)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as Array<string>)));
    const found: Array<string> = [];
    for (const name of names) {
      const otherSince = recordSince(name);
      if (otherSince === undefined || otherSince === since) continue;
      if (recordName(name) === parsed.base) {
        found.push(pathService.join(parsed.dir, name));
      }
    }
    found.sort();
    return found;
  });

  return { kind, since, format, file, read, write, remove, glob, others };
};

/** Page directories named by a stored record (`state.named_pages`). */
export const namedPages = (
  stored: Readonly<Record<string, unknown>>,
): ReadonlyArray<string> => {
  if (typeof stored["page"] === "string") {
    return [stored["page"]];
  }
  const batches = stored["batches"];
  if (!Array.isArray(batches)) return [];
  const pages: Array<string> = [];
  for (const batch of batches) {
    if (Predicate.isObject(batch) && typeof batch["page"] === "string") {
      pages.push(batch["page"]);
    }
  }
  return pages;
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

/** Whether a record names pages and every one of them is gone (`state.pages_gone`). */
export const pagesGone = Effect.fn("records.pagesGone")(function* (
  pages: ReadonlyArray<string>,
): Effect.fn.Return<boolean, never, FileSystem.FileSystem> {
  if (pages.length === 0) return false;
  for (const page of pages) {
    if (yield* pageStands(page)) return false;
  }
  return true;
});
