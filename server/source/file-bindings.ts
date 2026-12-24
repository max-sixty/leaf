/**
 * Explicit page grants for editing existing local text files and exposing them
 * as `text-document` data sources.
 *
 * Pure path labeling and snapshot validation stay plain TypeScript functions;
 * disk reads use Effect `FileSystem`, `Path`, and `platform/fs-ops`'s
 * `readRegularFileNoFollow`. Zero global caches.
 */
import {
  Effect,
  FileSystem,
  Path,
  type PlatformError,
  Predicate,
  Schema,
} from "effect";
import { FileLock } from "../platform/file-lock";
import { type NoFollowFileStat, readRegularFileNoFollow } from "../platform/fs-ops";
import {
  FILE_BINDINGS_FILE,
  atomicReplaceFiles,
  canonicalPath,
  expandHome,
  fileStamp,
  isAbsentError,
  isWithinDir,
} from "../storage/files";
import { defineRecord } from "../storage/records";
import { pageKeyOfCanonical, sha256Hex, stateHomeRoot } from "../storage/state-home";
import { HTML_NAME } from "./registry";
import { decodeUtf8Strict } from "./urls";

export const FILE_CONTRACT = "text-document";
export const MAX_FILE_BYTES = 256 * 1024;
const BINDING_ID_RE = new RegExp(`^${HTML_NAME}$`);
const REVISION_HEX_RE = /^[0-9a-f]{64}$/;

const FileBindingsSchema = Schema.Struct({
  bindings: Schema.Record(Schema.String, Schema.String),
});

export type FileBindingsRecord = typeof FileBindingsSchema.Type;

export const FILE_BINDINGS_RECORD = defineRecord<FileBindingsRecord>({
  kind: "file-bindings",
  since: 50,
  schema: FileBindingsSchema,
});

export class FileBindingError extends Schema.TaggedError<
  FileBindingError,
  { readonly brand: unique symbol }
>()("FileBindingError", {
  message: Schema.String,
  access: Schema.Boolean,
}) {}

export class StaleFileError extends Schema.TaggedError<
  StaleFileError,
  { readonly brand: unique symbol }
>()("StaleFileError", {
  message: Schema.String,
  current: Schema.Struct({
    label: Schema.String,
    text: Schema.String,
    revision: Schema.String,
  }),
}) {}

export interface NamedFileBinding {
  readonly path: string;
  readonly granted: boolean;
}

export interface GrantedFileEntry {
  readonly path: string;
  readonly label?: string;
  readonly error?: string;
}

export interface FileSnapshot {
  readonly label: string;
  readonly text: string;
  readonly revision: string;
}

const textEncoder = new TextEncoder();

const SHLEX_SAFE_RE = /^[a-zA-Z0-9_@%+=:,./-]+$/;

const shlexQuote = (arg: string): string => {
  if (arg.length === 0) return "''";
  if (SHLEX_SAFE_RE.test(arg)) return arg;
  return `'${arg.replaceAll("'", "'\"'\"'")}'`;
};

const shlexJoin = (args: ReadonlyArray<string>): string =>
  args.map(shlexQuote).join(" ");

const splitPosixParts = (absPath: string): Array<string> => {
  const trimmed = absPath.replace(/^\/+/, "");
  return trimmed.length === 0 ? ["/"] : ["/", ...trimmed.split("/")];
};

const commonParentDir = (paths: ReadonlyArray<string>): string => {
  const parentParts = paths.map((p) => {
    const parts = splitPosixParts(p);
    return parts.length > 1 ? parts.slice(0, -1) : parts;
  });
  let commonLen = parentParts[0]!.length;
  for (let i = 1; i < parentParts.length; i++) {
    const current = parentParts[i]!;
    const maxLen = Math.min(commonLen, current.length);
    let k = 0;
    while (k < maxLen && parentParts[0]![k] === current[k]) k++;
    commonLen = k;
  }
  if (commonLen <= 1) return "/";
  return `/${parentParts[0]!.slice(1, commonLen).join("/")}`;
};

/**
 * Compute each bound file's browser-visible label (`file_bindings.labels`):
 * relative path below the deepest common folder holding all bound files, or
 * minimal unique trailing path segments when their only common ancestor is `/`.
 */
export const labels = (paths: ReadonlyMap<string, string>): Map<string, string> => {
  const out = new Map<string, string>();
  if (paths.size === 0) return out;
  const allPaths = [...paths.values()];
  const folder = commonParentDir(allPaths);
  if (folder !== "/") {
    const prefix = `${folder}/`;
    for (const [binding, filePath] of paths) {
      out.set(
        binding,
        filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath,
      );
    }
    return out;
  }

  const uniquePaths = new Set(allPaths);
  const endings = new Map<string, number>();
  for (const filePath of uniquePaths) {
    const parts = splitPosixParts(filePath);
    for (let count = 1; count < parts.length; count++) {
      const key = parts.slice(-count).join("/");
      endings.set(key, (endings.get(key) ?? 0) + 1);
    }
  }

  for (const [binding, filePath] of paths) {
    const parts = splitPosixParts(filePath);
    let chosen = parts[parts.length - 1]!;
    for (let count = 1; count < parts.length; count++) {
      const candidate = parts.slice(-count).join("/");
      if (endings.get(candidate) === 1) {
        chosen = candidate;
        break;
      }
    }
    out.set(binding, chosen);
  }
  return out;
};

const readGrants = Effect.fnUntraced(function* (
  recordPath: string,
): Effect.fn.Return<
  Readonly<Record<string, string>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const stored = yield* FILE_BINDINGS_RECORD.read(recordPath).pipe(
    Effect.catchTag("RecordCorruptError", () => Effect.undefined),
  );
  return stored?.bindings ?? {};
});

export const hostBindingsPath = Effect.fnUntraced(function* (
  canonicalPageDir: string,
): Effect.fn.Return<string, never, Path.Path> {
  const pathService = yield* Path.Path;
  return pathService.join(
    yield* stateHomeRoot(),
    "file-bindings",
    `${pageKeyOfCanonical(canonicalPageDir)}.json`,
  );
});

/**
 * Each binding the page's `files@50.json` names, sorted by binding id, paired
 * with its resolved path and whether this page is granted access
 * (`file_bindings._named`).
 */
export const namedBindings = Effect.fn("fileBindings.namedBindings")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, NamedFileBinding>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const root = yield* canonicalPath(pageDir);
  const own = yield* readGrants(pathService.join(root, FILE_BINDINGS_FILE));
  const out = new Map<string, NamedFileBinding>();
  const keys = Object.keys(own).sort();
  if (keys.length === 0) return out;
  const given = yield* readGrants(yield* hostBindingsPath(root));
  for (const binding of keys) {
    const raw = own[binding]!;
    const resolved = pathService.resolve(root, raw);
    const granted = isWithinDir(resolved, root) || given[binding] === resolved;
    out.set(binding, { path: resolved, granted });
  }
  return out;
});

/** Each granted binding's resolved path, in sorted binding order (`file_bindings.bound_paths`). */
export const boundPaths = Effect.fn("fileBindings.boundPaths")(function* (
  pageDir: string,
): Effect.fn.Return<
  Map<string, string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const named = yield* namedBindings(pageDir);
  const out = new Map<string, string>();
  for (const [binding, entry] of named) {
    if (entry.granted) out.set(binding, entry.path);
  }
  return out;
});

/**
 * Agent-facing binding table for `leaf page state`: path + browser label when
 * granted, or path + grant command error when ungranted.
 */
export const grantedFiles = Effect.fn("fileBindings.grantedFiles")(function* (
  pageDir: string,
): Effect.fn.Return<
  Record<string, GrantedFileEntry>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const named = yield* namedBindings(pageDir);
  const grantedMap = new Map<string, string>();
  for (const [binding, entry] of named) {
    if (entry.granted) grantedMap.set(binding, entry.path);
  }
  const shown = labels(grantedMap);
  const out: Record<string, GrantedFileEntry> = {};
  for (const [binding, entry] of named) {
    if (entry.granted) {
      out[binding] = { path: entry.path, label: shown.get(binding)! };
    } else {
      const give = shlexJoin(["leaf", "file", "bind", pageDir, binding, entry.path]);
      out[binding] = {
        path: entry.path,
        error: `this page hasn't been given this file; \`${give}\` gives it`,
      };
    }
  }
  return out;
});

/**
 * Validate raw bytes of a bound text file and build its `{ label, text, revision }`
 * snapshot (`file_bindings._snapshot`).
 */
export const buildFileSnapshot = (
  canonicalPageDir: string,
  filePath: string,
  raw: Uint8Array,
  label: string,
): FileSnapshot | FileBindingError => {
  if (raw.byteLength > MAX_FILE_BYTES) {
    return new FileBindingError({
      message: "File exceeds the 256 KiB limit.",
      access: false,
    });
  }
  const decoded = decodeUtf8Strict(raw);
  if (decoded._tag === "Failure") {
    return new FileBindingError({
      message: "File must be UTF-8 text.",
      access: false,
    });
  }
  const text = decoded.success;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      return new FileBindingError({
        message: "File contains binary control characters.",
        access: false,
      });
    }
  }
  const hasCrlf = text.includes("\r\n");
  const normalized = text.replaceAll("\r\n", "\n");
  if (
    normalized.includes("\r") ||
    (hasCrlf && text.replaceAll("\r\n", "").includes("\n"))
  ) {
    return new FileBindingError({
      message: "File has mixed or unsupported line endings.",
      access: false,
    });
  }
  const granted = isWithinDir(filePath, canonicalPageDir)
    ? filePath.slice(canonicalPageDir.length + 1)
    : filePath;
  const grantedBytes = textEncoder.encode(granted);
  const digestInput = new Uint8Array(grantedBytes.byteLength + 1 + raw.byteLength);
  digestInput.set(grantedBytes, 0);
  digestInput[grantedBytes.byteLength] = 0;
  digestInput.set(raw, grantedBytes.byteLength + 1);
  return {
    label,
    text: normalized,
    revision: sha256Hex(digestInput),
  };
};

/**
 * Read one granted bound file without following symlinks and validate its text
 * and line endings (`file_bindings.read_bound`).
 */
export const readBound = Effect.fn("fileBindings.readBound")(function* (
  pageDir: string,
  filePath: string,
  label: string,
): Effect.fn.Return<
  { readonly snapshot: FileSnapshot; readonly stat: NoFollowFileStat },
  FileBindingError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const resolvedReal = yield* fs.realPath(filePath).pipe(
    Effect.catchIf(isAbsentError, () => Effect.succeed(filePath)),
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: `Could not access the bound file: ${err.message}.`,
          access: true,
        }),
    ),
  );
  if (resolvedReal !== filePath) {
    return yield* new FileBindingError({
      message: "The bound file path now contains a symlink; bind it again.",
      access: false,
    });
  }
  const read = yield* readRegularFileNoFollow(filePath, MAX_FILE_BYTES + 1).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: err.message,
          access: err.kind === "os",
        }),
    ),
  );
  const root = yield* canonicalPath(pageDir).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: `Could not access the bound file: ${err.message}.`,
          access: true,
        }),
    ),
  );
  const snap = buildFileSnapshot(root, filePath, read.bytes, label);
  if (snap instanceof FileBindingError) {
    return yield* snap;
  }
  return { snapshot: snap, stat: read.stat };
});

const validateBindingId = (binding: string): Effect.Effect<void, FileBindingError> =>
  BINDING_ID_RE.test(binding)
    ? Effect.void
    : Effect.fail(
        new FileBindingError({
          message:
            "Binding id must start with a lowercase letter and use lowercase letters, digits or -.",
          access: false,
        }),
      );

const targetForBinding = Effect.fnUntraced(function* (
  pageDir: string,
  binding: string,
): Effect.fn.Return<
  readonly [filePath: string, label: string] | null,
  FileBindingError,
  FileSystem.FileSystem | Path.Path
> {
  yield* validateBindingId(binding);
  const paths = yield* boundPaths(pageDir).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: `Could not access the bound file: ${err.message}.`,
          access: true,
        }),
    ),
  );
  const filePath = paths.get(binding);
  if (filePath === undefined) return null;
  const shown = labels(paths);
  return [filePath, shown.get(binding)!] as const;
});

/** Read one granted bound file under the page lock, or `null` when unbound (`file_bindings.read_file`). */
export const readFile = Effect.fn("fileBindings.readFile")(function* (
  pageDir: string,
  binding: string,
): Effect.fn.Return<
  FileSnapshot | null,
  FileBindingError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const fileLock = yield* FileLock;
  return yield* fileLock
    .withLock(
      pageDir,
      () =>
        Effect.gen(function* () {
          const target = yield* targetForBinding(pageDir, binding);
          if (target === null) return null;
          const [filePath, label] = target;
          const { snapshot } = yield* readBound(pageDir, filePath, label);
          return snapshot;
        }),
      { directory: true },
    )
    .pipe(
      Effect.catchTags({
        FileLockError: (err) =>
          Effect.fail(
            new FileBindingError({
              message: `Could not access the bound file: ${err.message}.`,
              access: true,
            }),
          ),
        LockTimeoutError: (err) =>
          Effect.fail(
            new FileBindingError({
              message: `Could not access the bound file: ${err.message}.`,
              access: true,
            }),
          ),
      }),
    );
});

const pathLockFile = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = pathService.join(yield* stateHomeRoot(), "path-locks");
  yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
  return pathService.join(dir, `${sha256Hex(filePath)}.lock`);
});

/**
 * Compare revision and atomically replace one bound text file, preserving
 * LF/CRLF line endings and file permissions (`file_bindings.save_file`).
 */
export const saveFile = Effect.fn("fileBindings.saveFile")(function* (
  pageDir: string,
  binding: string,
  posted: Readonly<Record<string, unknown>>,
): Effect.fn.Return<
  FileSnapshot,
  FileBindingError | StaleFileError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const keys = Object.keys(posted);
  if (
    keys.length !== 2 ||
    !Predicate.isString(posted["revision"]) ||
    !Predicate.isString(posted["text"])
  ) {
    return yield* new FileBindingError({
      message: "Save requires only revision and text strings.",
      access: false,
    });
  }
  const revision = posted["revision"];
  const text = posted["text"];
  if (!REVISION_HEX_RE.test(revision)) {
    return yield* new FileBindingError({
      message: "Invalid file revision.",
      access: false,
    });
  }

  const fileLock = yield* FileLock;
  const mapLockErr = (err: { readonly message: string }) =>
    new FileBindingError({
      message: `Could not access the bound file: ${err.message}.`,
      access: true,
    });

  return yield* fileLock
    .withLock(
      pageDir,
      () =>
        Effect.gen(function* () {
          const target = yield* targetForBinding(pageDir, binding);
          if (target === null) {
            return yield* new FileBindingError({
              message: `No file is bound as '${binding}'. Run \`leaf file bind\` to choose one.`,
              access: false,
            });
          }
          const [filePath, label] = target;
          const lockPath = yield* pathLockFile(filePath).pipe(
            Effect.mapError(mapLockErr),
          );
          return yield* fileLock
            .withLock(lockPath, () =>
              Effect.gen(function* () {
                const { snapshot: current } = yield* readBound(
                  pageDir,
                  filePath,
                  label,
                );
                if (revision !== current.revision) {
                  return yield* new StaleFileError({
                    message: "The file changed since this editor read it.",
                    current,
                  });
                }
                if (text.includes("\r")) {
                  return yield* new FileBindingError({
                    message: "Editor text must use LF line endings.",
                    access: false,
                  });
                }
                const beforeRead = yield* readRegularFileNoFollow(
                  filePath,
                  MAX_FILE_BYTES + 1,
                ).pipe(
                  Effect.mapError(
                    (err) =>
                      new FileBindingError({
                        message: err.message,
                        access: err.kind === "os",
                      }),
                  ),
                );
                const hasCrlf = new TextDecoder("utf-8", { fatal: false })
                  .decode(beforeRead.bytes)
                  .includes("\r\n");
                const raw = textEncoder.encode(
                  hasCrlf ? text.replaceAll("\n", "\r\n") : text,
                );
                const root = yield* canonicalPath(pageDir).pipe(
                  Effect.mapError(mapLockErr),
                );
                const submitted = buildFileSnapshot(root, filePath, raw, label);
                if (submitted instanceof FileBindingError) {
                  return yield* submitted;
                }
                const { snapshot: latest } = yield* readBound(pageDir, filePath, label);
                if (latest.revision !== current.revision) {
                  return yield* new StaleFileError({
                    message: "The file changed since this editor read it.",
                    current: latest,
                  });
                }
                yield* atomicReplaceFiles([{ path: filePath, data: raw }]).pipe(
                  Effect.mapError(mapLockErr),
                );
                return submitted;
              }),
            )
            .pipe(
              Effect.catchTags({
                FileLockError: (e) => Effect.fail(mapLockErr(e)),
                LockTimeoutError: (e) => Effect.fail(mapLockErr(e)),
              }),
            );
        }),
      { directory: true },
    )
    .pipe(
      Effect.catchTags({
        FileLockError: (e) => Effect.fail(mapLockErr(e)),
        LockTimeoutError: (e) => Effect.fail(mapLockErr(e)),
      }),
    );
});

interface FileBindResult {
  readonly binding: string;
  readonly path: string;
  readonly label: string;
  readonly bytes: number;
}

interface FileUnbindResult {
  readonly binding: string;
  readonly bound: false;
}

const regrant = Effect.fnUntraced(function* (
  canonicalPageDir: string,
  binding: string,
  targetPath: string | null,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const inside = targetPath !== null && isWithinDir(targetPath, canonicalPageDir);
  const hostPath = yield* hostBindingsPath(canonicalPageDir);
  yield* fs.makeDirectory(pathService.dirname(hostPath), {
    recursive: true,
    mode: 0o700,
  });

  const targets: ReadonlyArray<readonly [string, string | null]> = [
    [hostPath, inside ? null : targetPath],
    [
      pathService.join(canonicalPageDir, FILE_BINDINGS_FILE),
      targetPath === null
        ? null
        : inside
          ? pathService.relative(canonicalPageDir, targetPath)
          : targetPath,
    ],
  ];

  for (const [recordPath, kept] of targets) {
    const grants: Record<string, string> = { ...(yield* readGrants(recordPath)) };
    if (kept === null) {
      delete grants[binding];
    } else {
      grants[binding] = kept;
    }
    yield* FILE_BINDINGS_RECORD.write(recordPath, { bindings: grants });
  }
});

/**
 * Grant `pageDir` read/write access to one existing local UTF-8 text file by
 * its canonical path, validating readability, size, encoding, and line endings
 * before recording the grant.
 */
export const bindFile = Effect.fn("fileBindings.bindFile")(function* (
  pageDir: string,
  binding: string,
  file: string,
): Effect.fn.Return<
  FileBindResult,
  FileBindingError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  yield* validateBindingId(binding);
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;

  const expanded = expandHome(file, pathService);
  const targetPath = yield* fs.realPath(expanded).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: err.message,
          access: false,
        }),
    ),
  );

  const canonicalPageDir = yield* canonicalPath(pageDir);
  const ownGrantsPath = yield* canonicalPath(
    FILE_BINDINGS_RECORD.file(
      pathService.join(canonicalPageDir, FILE_BINDINGS_FILE),
      pathService,
    ),
  );
  if (targetPath === ownGrantsPath) {
    return yield* new FileBindingError({
      message: "A page cannot edit its own file access grants.",
      access: false,
    });
  }

  return yield* fileLock
    .withLock(
      canonicalPageDir,
      () =>
        Effect.gen(function* () {
          const read = yield* readRegularFileNoFollow(
            targetPath,
            MAX_FILE_BYTES + 1,
          ).pipe(
            Effect.mapError(
              (err) =>
                new FileBindingError({
                  message:
                    err.kind === "os" ? `${targetPath}: ${err.strerror}` : err.message,
                  access: err.kind === "os",
                }),
            ),
          );
          const snap = buildFileSnapshot(
            canonicalPageDir,
            targetPath,
            read.bytes,
            pathService.basename(targetPath),
          );
          if (snap instanceof FileBindingError) {
            return yield* snap;
          }
          yield* regrant(canonicalPageDir, binding, targetPath);
          const label = labels(yield* boundPaths(canonicalPageDir)).get(binding)!;
          return {
            binding,
            path: targetPath,
            label,
            bytes: read.bytes.byteLength,
          };
        }),
      { directory: true },
    )
    .pipe(
      Effect.catchTags({
        FileLockError: (err) =>
          Effect.fail(
            new FileBindingError({
              message: `Could not lock page directory: ${err.message}.`,
              access: true,
            }),
          ),
        LockTimeoutError: (err) =>
          Effect.fail(
            new FileBindingError({
              message: `Could not lock page directory: ${err.message}.`,
              access: true,
            }),
          ),
      }),
    );
});

/**
 * Withdraw one file binding grant from both the page record and this host's
 * record, clearing any records of other shapes as well.
 */
export const unbindFile = Effect.fn("fileBindings.unbindFile")(function* (
  pageDir: string,
  binding: string,
): Effect.fn.Return<
  FileUnbindResult,
  FileBindingError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  yield* validateBindingId(binding);
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalPageDir = yield* canonicalPath(pageDir);

  yield* fileLock
    .withLock(
      canonicalPageDir,
      () =>
        Effect.gen(function* () {
          yield* regrant(canonicalPageDir, binding, null);
          const records = [
            pathService.join(canonicalPageDir, FILE_BINDINGS_FILE),
            yield* hostBindingsPath(canonicalPageDir),
          ];
          for (const recordPath of records) {
            for (const other of yield* FILE_BINDINGS_RECORD.others(recordPath)) {
              yield* fs.remove(other, { force: true });
            }
          }
        }),
      { directory: true },
    )
    .pipe(
      Effect.catchTags({
        FileLockError: (err) =>
          Effect.fail(
            new FileBindingError({
              message: `Could not lock page directory: ${err.message}.`,
              access: true,
            }),
          ),
        LockTimeoutError: (err) =>
          Effect.fail(
            new FileBindingError({
              message: `Could not lock page directory: ${err.message}.`,
              access: true,
            }),
          ),
      }),
    );

  return { binding, bound: false };
});

/** Remove every host file-binding grant for `pageDir` across all record shapes. */
export const clearBindings = Effect.fn("fileBindings.clearBindings")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const root = yield* canonicalPath(pageDir);
  yield* FILE_BINDINGS_RECORD.removeAll(yield* hostBindingsPath(root));
});

/**
 * Stat-plus-symlink observation of a bound file without reading its bytes
 * (`file_bindings.observed`).
 */
export const observedFile = Effect.fnUntraced(function* (
  filePath: string,
): Effect.fn.Return<string, never, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const direct = yield* fs.realPath(filePath).pipe(
    Effect.map((resolved) => resolved === filePath),
    Effect.orElseSucceed(() => false),
  );
  const stamp = yield* fileStamp(filePath);
  return `${stamp ?? "-"}:${direct ? "1" : "0"}`;
});
