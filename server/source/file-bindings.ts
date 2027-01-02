/**
 * Explicit page grants for existing local files: any of them for the user to download,
 * and the text ones to edit and to read as `text-document` data sources.
 *
 * Pure path labeling and snapshot validation stay plain TypeScript functions;
 * disk reads use Effect `FileSystem`, `Path`, and `platform/fs-ops`'s
 * `readRegularFileNoFollow`. Zero global caches.
 */
import { stripVTControlCharacters } from "node:util";
import {
  Bytes,
  Effect,
  FileSystem,
  Option,
  Path,
  type PlatformError,
  Result,
  Schema,
} from "effect";
import { errorMessage } from "../platform/refusals";
import { shellQuote } from "../platform/util";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import {
  type NoFollowFileStat,
  readRegularFileNoFollow,
  systemErrorMessage,
} from "../platform/fs-ops";
import {
  EVENTS_FILE,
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
import { HTML_NAME_RE } from "./registry";
import { decodeUtf8Strict } from "./urls";

export const FILE_CONTRACT = "text-document";
const NOT_TEXT = "File must be UTF-8 text.";
/** The largest file the editor opens or saves. */
export const MAX_EDITED_BYTES = 256 * 1024;
const REVISION_HEX_RE = /^[0-9a-f]{64}$/;

/**
 * A file bound to a page. Whether it is text is settled as it is bound. A page reads and
 * edits only text, and only text opens the files beside it (`/api/files/ID/relative`).
 */
const FileBindingSchema = Schema.Struct({
  path: Schema.String,
  text: Schema.Boolean,
});
type FileBinding = typeof FileBindingSchema.Type;

const FileBindingsSchema = Schema.Struct({
  bindings: Schema.Record(Schema.String, FileBindingSchema),
});

export type FileBindingsRecord = typeof FileBindingsSchema.Type;

export const FILE_BINDINGS_RECORD = defineRecord<FileBindingsRecord>({
  kind: "file-bindings",
  schema: FileBindingsSchema,
});

export class FileBindingError extends Schema.TaggedError<
  FileBindingError,
  { readonly brand: unique symbol }
>()("FileBindingError", {
  message: Schema.String,
}) {}

export const FileSnapshotSchema = Schema.Struct({
  label: Schema.String,
  text: Schema.String,
  revision: Schema.String,
});

export type FileSnapshot = typeof FileSnapshotSchema.Type;

export class StaleFileError extends Schema.TaggedError<
  StaleFileError,
  { readonly brand: unique symbol }
>()("StaleFileError", {
  message: Schema.String,
  current: FileSnapshotSchema,
}) {}

export interface NamedFileBinding {
  readonly path: string;
  readonly text: boolean;
  readonly granted: boolean;
}

export interface GrantedFileEntry {
  readonly path: string;
  readonly label?: string;
  readonly error?: string;
}

const textEncoder = new TextEncoder();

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
 * Compute each bound file's browser-visible label:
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
  Readonly<Record<string, FileBinding>>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const stored = yield* FILE_BINDINGS_RECORD.read(recordPath);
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
 * Each binding the page's `files.json` names, sorted by binding id, paired
 * with its resolved path and whether this page is granted access: any file really in
 * its own folder, links followed, and another only where this machine gave it that one.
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
    const { path, text } = own[binding]!;
    const resolved = pathService.resolve(root, path);
    const host = given[binding];
    if (host?.path === resolved) {
      out.set(binding, { ...host, granted: true });
      continue;
    }
    const granted = yield* canonicalPath(resolved).pipe(
      Effect.map((real) => isWithinDir(real, root)),
      Effect.orElseSucceed(() => false),
    );
    out.set(binding, { path: resolved, text, granted });
  }
  return out;
});

/** The path of each text file the page may read, in sorted binding order. */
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
    if (entry.granted && entry.text) out.set(binding, entry.path);
  }
  return out;
});

/** The file of any kind that the page was given as `binding`, where it can be read and no
 *  link has taken its place. */
export const linkedFile = Effect.fn("fileBindings.linkedFile")(function* (
  pageDir: string,
  binding: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const entry = (yield* namedBindings(pageDir)).get(binding);
  if (entry?.granted !== true) return undefined;
  const { path } = entry;
  return yield* fs.access(path, { readable: true }).pipe(
    Effect.andThen(fs.realPath(path)),
    Effect.map((real) => (real === path ? path : undefined)),
    Effect.orElseSucceed(() => undefined),
  );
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
    if (entry.granted && entry.text) grantedMap.set(binding, entry.path);
  }
  const shown = labels(grantedMap);
  const out: Record<string, GrantedFileEntry> = {};
  for (const [binding, entry] of named) {
    if (entry.granted) {
      const label = shown.get(binding);
      out[binding] = { path: entry.path, ...(label === undefined ? {} : { label }) };
    } else {
      const give = ["leaf", "file", "bind", pageDir, binding, entry.path]
        .map(shellQuote)
        .join(" ");
      out[binding] = {
        path: entry.path,
        error: `this page hasn't been given this file; \`${give}\` gives it`,
      };
    }
  }
  return out;
});

/**
 * Why the editor can't open a bound file's `text`, whose bytes are `raw`, and save it
 * again without changing more of it than the user did.
 */
const editRefusal = (raw: Uint8Array, text: string): FileBindingError | null => {
  const refuse = (message: string) => new FileBindingError({ message });
  if (raw.byteLength > MAX_EDITED_BYTES) {
    return refuse("File exceeds the 256 KiB limit.");
  }
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      return refuse("File contains binary control characters.");
    }
  }
  const lone = text.replaceAll("\r\n", "");
  if (lone.includes("\r") || (lone.length < text.length && lone.includes("\n"))) {
    return refuse("File has mixed or unsupported line endings.");
  }
  return null;
};

/** The digest that names the version of a bound file whose bytes are `raw`. */
const fileRevision = (
  canonicalPageDir: string,
  filePath: string,
  raw: Uint8Array,
): string => {
  const granted = textEncoder.encode(
    isWithinDir(filePath, canonicalPageDir)
      ? filePath.slice(canonicalPageDir.length + 1)
      : filePath,
  );
  return sha256Hex(Bytes.concat([granted, Uint8Array.of(0), raw]));
};

const decodeFile = (raw: Uint8Array): Effect.Effect<string, FileBindingError> => {
  const decoded = decodeUtf8Strict(raw);
  return Result.isSuccess(decoded)
    ? Effect.succeed(decoded.success)
    : Effect.fail(
        new FileBindingError({
          message: NOT_TEXT,
        }),
      );
};

/** Read one granted bound file without following symlinks. */
const readBound = Effect.fn("fileBindings.readBound")(function* (
  pageDir: string,
  filePath: string,
): Effect.fn.Return<
  {
    readonly raw: Uint8Array;
    readonly text: string;
    readonly revision: string;
    readonly stat: NoFollowFileStat;
  },
  FileBindingError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const inaccessible = (err: { readonly message: string }) =>
    new FileBindingError({
      message: `Could not access the bound file: ${systemErrorMessage(err)}.`,
    });
  const resolvedReal = yield* fs.realPath(filePath).pipe(
    Effect.catchIf(isAbsentError, () => Effect.succeed(filePath)),
    Effect.mapError(inaccessible),
  );
  if (resolvedReal !== filePath) {
    return yield* new FileBindingError({
      message: "The bound file path now contains a symlink; bind it again.",
    });
  }
  const { bytes: raw, stat } = yield* readRegularFileNoFollow(filePath).pipe(
    Effect.mapError(
      (err) =>
        new FileBindingError({
          message: err.message,
        }),
    ),
  );
  const text = yield* decodeFile(raw);
  const root = yield* canonicalPath(pageDir).pipe(Effect.mapError(inaccessible));
  return { raw, text, revision: fileRevision(root, filePath, raw), stat };
});

/**
 * One granted bound file as the page shows it. A log keeps its place on the page
 * whatever its program prints, so terminal codes are left out and each lone carriage
 * return, as a progress bar prints, starts a line.
 */
export const readShown = Effect.fn("fileBindings.readShown")(function* (
  pageDir: string,
  filePath: string,
  label: string,
) {
  const { revision, stat, text } = yield* readBound(pageDir, filePath);
  const shown = stripVTControlCharacters(text).replace(/\r\n?/g, "\n");
  return {
    snapshot: { label, text: shown, revision } satisfies FileSnapshot,
    stat,
  };
});

/** One granted bound file as the editor opens it, or why the editor can't. */
const readEdited = Effect.fn("fileBindings.readEdited")(function* (
  pageDir: string,
  filePath: string,
  label: string,
) {
  const { raw, revision, text } = yield* readBound(pageDir, filePath);
  const refused = editRefusal(raw, text);
  if (refused !== null) return yield* refused;
  const snapshot: FileSnapshot = {
    label,
    text: text.replaceAll("\r\n", "\n"),
    revision,
  };
  return { snapshot, crlf: text.includes("\r") };
});

const validateBindingId = (binding: string): Effect.Effect<void, FileBindingError> =>
  HTML_NAME_RE.test(binding)
    ? Effect.void
    : Effect.fail(
        new FileBindingError({
          message:
            "Binding id must start with a lowercase letter and use lowercase letters, digits or -.",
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
          message: `Could not access the bound file: ${systemErrorMessage(err)}.`,
        }),
    ),
  );
  const filePath = paths.get(binding);
  if (filePath === undefined) {
    if (
      (yield* linkedFile(pageDir, binding).pipe(
        Effect.orElseSucceed(() => undefined),
      )) === undefined
    )
      return null;
    return yield* new FileBindingError({ message: NOT_TEXT });
  }
  const shown = labels(paths);
  return [filePath, shown.get(binding)!] as const;
});

/** Read one granted bound file, or `null` when unbound. */
export const readFile = Effect.fn("fileBindings.readFile")(function* (
  pageDir: string,
  binding: string,
): Effect.fn.Return<
  FileSnapshot | null,
  FileBindingError,
  FileSystem.FileSystem | Path.Path
> {
  const target = yield* targetForBinding(pageDir, binding);
  if (target === null) return null;
  const [filePath, label] = target;
  const { snapshot } = yield* readEdited(pageDir, filePath, label);
  return snapshot;
});

const pathLockFile = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = pathService.join(yield* stateHomeRoot(), "path-locks");
  yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
  return pathService.join(dir, `${sha256Hex(filePath)}.lock`);
});

export const SaveFilePayloadSchema = Schema.Struct({
  revision: Schema.String,
  text: Schema.String,
});
export type SaveFilePayload = typeof SaveFilePayloadSchema.Type;

/**
 * Compare revision and atomically replace one bound text file, preserving
 * LF/CRLF line endings and file permissions.
 */
export const saveFile = Effect.fn("fileBindings.saveFile")(function* (
  pageDir: string,
  binding: string,
  payload: SaveFilePayload,
): Effect.fn.Return<
  FileSnapshot,
  FileBindingError | StaleFileError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  const { revision, text } = payload;
  if (!REVISION_HEX_RE.test(revision)) {
    return yield* new FileBindingError({
      message: "Invalid file revision.",
    });
  }

  const fileLock = yield* FileLock;
  const mapLockErr = (err: { readonly message: string }) =>
    new FileBindingError({
      message: `Could not access the bound file: ${systemErrorMessage(err)}.`,
    });

  const target = yield* targetForBinding(pageDir, binding);
  if (target === null) {
    return yield* new FileBindingError({
      message: `No file is bound as '${binding}'. Run \`leaf file bind\` to choose one.`,
    });
  }
  const [filePath, label] = target;
  const lockPath = yield* pathLockFile(filePath).pipe(Effect.mapError(mapLockErr));
  return yield* fileLock
    .withLock(lockPath, () =>
      Effect.gen(function* () {
        if (text.includes("\r")) {
          return yield* new FileBindingError({
            message: "Editor text must use LF line endings.",
          });
        }
        const { crlf } = yield* readEdited(pageDir, filePath, label);
        const raw = textEncoder.encode(crlf ? text.replaceAll("\n", "\r\n") : text);
        const root = yield* canonicalPath(pageDir).pipe(Effect.mapError(mapLockErr));
        const refused = editRefusal(raw, text);
        if (refused !== null) return yield* refused;
        const submitted: FileSnapshot = {
          label,
          text,
          revision: fileRevision(root, filePath, raw),
        };
        const unchanged = Effect.gen(function* () {
          const currentTarget = yield* targetForBinding(pageDir, binding);
          if (currentTarget === null || currentTarget[0] !== filePath) {
            return yield* new FileBindingError({
              message: `No file is bound as '${binding}'. Run \`leaf file bind\` to choose one.`,
            });
          }
          const { snapshot: current } = yield* readEdited(pageDir, filePath, label);
          if (current.revision !== revision) {
            return yield* new StaleFileError({
              message: "The file changed since this editor read it.",
              current,
            });
          }
        });
        yield* atomicReplaceFiles([{ path: filePath, data: raw }], unchanged).pipe(
          Effect.catchTag("PlatformError", (e) => Effect.fail(mapLockErr(e))),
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
});

interface FileBindResult {
  readonly binding: string;
  readonly path: string;
  readonly label: string;
  readonly link: string;
  readonly bytes: number;
}

interface FileUnbindResult {
  readonly binding: string;
  readonly bound: false;
}

const regrant = Effect.fnUntraced(function* (
  canonicalPageDir: string,
  binding: string,
  file: FileBinding | null,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const inside = file !== null && isWithinDir(file.path, canonicalPageDir);
  const hostPath = yield* hostBindingsPath(canonicalPageDir);
  yield* fs.makeDirectory(pathService.dirname(hostPath), {
    recursive: true,
    mode: 0o700,
  });

  const targets: ReadonlyArray<readonly [string, FileBinding | null]> = [
    [hostPath, inside ? null : file],
    [
      pathService.join(canonicalPageDir, FILE_BINDINGS_FILE),
      inside
        ? { ...file, path: pathService.relative(canonicalPageDir, file.path) }
        : file,
    ],
  ];

  for (const [recordPath, kept] of targets) {
    const grants: Record<string, FileBinding> = {
      ...(yield* readGrants(recordPath)),
    };
    if (kept === null) {
      delete grants[binding];
    } else {
      grants[binding] = kept;
    }
    yield* FILE_BINDINGS_RECORD.write(recordPath, { bindings: grants });
  }
});

/**
 * Grant `pageDir` read/write access to one existing local text file by its canonical
 * path, or a link to download one that isn't UTF-8 text, such as a Word document.
 */
export const bindFile = Effect.fn("fileBindings.bindFile")(function* (
  pageDir: string,
  binding: string,
  file: string,
): Effect.fn.Return<
  FileBindResult,
  FileBindingError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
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
          message: errorMessage(err),
        }),
    ),
  );

  const canonicalPageDir = yield* canonicalPath(pageDir);
  const ownGrantsPath = yield* canonicalPath(
    pathService.join(canonicalPageDir, FILE_BINDINGS_FILE),
  );
  if (targetPath === ownGrantsPath) {
    return yield* new FileBindingError({
      message: "A page cannot edit its own file access grants.",
    });
  }

  return yield* fileLock.withLock(
    pathService.join(canonicalPageDir, EVENTS_FILE),
    () =>
      Effect.gen(function* () {
        const read = yield* readRegularFileNoFollow(targetPath).pipe(
          Effect.mapError(
            (err) =>
              new FileBindingError({
                message:
                  err.kind === "os" ? `${targetPath}: ${err.strerror}` : err.message,
              }),
          ),
        );
        const text = Result.isSuccess(decodeUtf8Strict(read.bytes));
        yield* regrant(canonicalPageDir, binding, { path: targetPath, text });
        const shown = labels(yield* boundPaths(canonicalPageDir));
        return {
          binding,
          path: targetPath,
          label: shown.get(binding) ?? pathService.basename(targetPath),
          link: `/files/${binding}`,
          bytes: read.bytes.byteLength,
        };
      }),
    { openExisting: true },
  );
});

/**
 * Withdraw one file binding grant from both the page record and this host's
 * record.
 */
export const unbindFile = Effect.fn("fileBindings.unbindFile")(function* (
  pageDir: string,
  binding: string,
): Effect.fn.Return<
  FileUnbindResult,
  FileBindingError | FileLockError | LockTimeoutError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock
> {
  yield* validateBindingId(binding);
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalPageDir = yield* canonicalPath(pageDir);

  yield* fileLock.withLock(
    pathService.join(canonicalPageDir, EVENTS_FILE),
    () => regrant(canonicalPageDir, binding, null),
    { openExisting: true },
  );

  return { binding, bound: false };
});

/**
 * Give `copy`, a copy of `pageDir`, a file of its own for each file bound to the page, so
 * that it shows what the page shows and nothing saved on it reaches the user's file. The
 * copies keep their folders under one made for them, and with them the names the page
 * shows (`labels`). One the page can't read stays missing, and the copy says so.
 */
export const copyBoundFiles = Effect.fn("fileBindings.copyBoundFiles")(function* (
  pageDir: string,
  copy: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const bound = [...(yield* namedBindings(pageDir))].filter(([, file]) => file.granted);
  if (bound.length === 0) return;
  // A folder the page already has could be a link that leads out of the copy.
  const folder = yield* fs.makeTempDirectory({
    directory: copy,
    prefix: "bound-files-",
  });
  const bindings: Record<string, FileBinding> = {};
  for (const [binding, { path, text }] of bound) {
    const target = pathService.join(folder, path);
    bindings[binding] = { path: pathService.relative(copy, target), text };
    const file = yield* linkedFile(pageDir, binding);
    if (file === undefined) continue;
    const read = yield* Effect.option(readRegularFileNoFollow(file));
    if (Option.isNone(read)) continue;
    yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
    yield* fs.writeFile(target, read.value.bytes);
  }
  yield* FILE_BINDINGS_RECORD.write(pathService.join(copy, FILE_BINDINGS_FILE), {
    bindings,
  });
});

/** Remove every host file-binding grant for `pageDir`. */
export const clearBindings = Effect.fn("fileBindings.clearBindings")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const root = yield* canonicalPath(pageDir);
  yield* FILE_BINDINGS_RECORD.remove(yield* hostBindingsPath(root));
});

/**
 * Stat-plus-symlink observation of a bound file without reading its bytes, including
 * sub-millisecond `ctimeMs` so same-millisecond or mtime-restored rewrites move the
 * page's reading.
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
