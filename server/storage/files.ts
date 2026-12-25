/**
 * Plugin root discovery, canonical page path resolution, async metadata
 * stamping, and Leaf-owned symlink refusal.
 */
import {
  Effect,
  FileSystem,
  Option,
  Path,
  PlatformError,
  Schema,
  type Scope,
} from "effect";
import { actingOn } from "../platform/command-result";
import { FileLockError } from "../platform/file-lock";
import { errorCode, fsyncDirectories, homeDir } from "../platform/fs-ops";
import { KERNEL_PROTOCOL, SERVER_LOCK, WAITER_LOCK } from "../platform/leases";
import { RefusedError } from "../platform/refusals";

export const EVENTS_FILE = "events.jsonl";
export const OBSERVATIONS_FILE = "observations.jsonl";
export const OBSERVATIONS_ARCHIVE_DIR = "observations";
export const REVISIONS_DIR = "revisions";
export const DATA_DIR = "data";
export const FILE_BINDINGS_FILE = "files.json";
export const READER_FILE = "reader.json";
export const DRAFTS_FILE = "drafts.json";
export const DRAFTS_LOCK = "drafts.lock";
export const PACKAGES_DIR = "package-copies";
export const REVISION_NAME_RE = /^r([1-9][0-9]*)-[a-f0-9]{16}$/;
export const STAGED_NAME_RE = /^\.leaf-[A-Za-z0-9._-]+$/;

export { KERNEL_PROTOCOL, SERVER_LOCK, WAITER_LOCK };

const KernelProtocolSchema = Schema.fromJsonString(
  Schema.Struct({
    $events: Schema.Struct({
      protocol: Schema.Int,
    }),
  }),
);
const decodeKernelProtocol = Schema.decodeUnknownOption(KernelProtocolSchema);

const installedProtocolCache = new WeakMap<
  FileSystem.FileSystem,
  Map<string, { readonly stamp: string; readonly protocol: number | undefined }>
>();

/**
 * Read the page protocol of the Leaf installation at `rootDir` from disk, or
 * `undefined` if unreadable. Cached by `(fs, path, fileStamp)` so periodic
 * checks avoid re-reading and parsing `kernel-registry.json` when unchanged.
 */
export const installedProtocol = Effect.fn("files.installedProtocol")(function* (
  rootDir: string,
): Effect.fn.Return<number | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const registryPath = pathService.join(
    rootDir,
    "browser",
    "runtime",
    "kernel-registry.json",
  );
  const stamp = yield* fileStamp(registryPath).pipe(Effect.orElseSucceed(() => null));
  if (stamp === null) return undefined;
  let byPath = installedProtocolCache.get(fs);
  if (byPath === undefined) {
    byPath = new Map();
    installedProtocolCache.set(fs, byPath);
  }
  const cached = byPath.get(registryPath);
  if (cached !== undefined && cached.stamp === stamp) {
    return cached.protocol;
  }
  const text = yield* fs
    .readFileString(registryPath)
    .pipe(Effect.orElseSucceed(() => undefined));
  if (text === undefined) return undefined;
  const parsed = decodeKernelProtocol(text);
  const protocol = Option.isSome(parsed) ? parsed.value.$events.protocol : undefined;
  byPath.set(registryPath, { stamp, protocol });
  return protocol;
});

const SHAPED_RE = /^([^@/]+)@([0-9]+)((?:\.[^.@/]*)?)$/;

/**
 * Logical name for a shaped record file (`files@50.json` -> `files.json`), or
 * `name` unchanged if unshaped.
 */
export const recordName = (name: string): string => {
  const match = SHAPED_RE.exec(name);
  return match === null ? name : `${match[1]!}${match[3]!}`;
};

/** `since` integer of a shaped record filename (`files@50.json` -> `50`), or `undefined`. */
export const recordSince = (name: string): number | undefined => {
  const match = SHAPED_RE.exec(name);
  return match === null ? undefined : Number.parseInt(match[2]!, 10);
};

/**
 * Filenames in a page directory owned solely by Leaf (`schema.PAGE_WRITTEN`).
 * A symbolic link under any of these names (including shaped `@<since>` forms)
 * is refused so Leaf never writes outside the page directory.
 */
const PAGE_WRITTEN: ReadonlySet<string> = new Set([
  "layer.json",
  EVENTS_FILE,
  OBSERVATIONS_FILE,
  "files.json",
  "drafts.json",
  "waiter.lock",
  "serving.lock",
  "reader.json",
  "drafts.lock",
  "service.json",
  "server.lock",
  "preview.json",
  "revisions",
  "media",
  "data",
  "package-copies",
  OBSERVATIONS_ARCHIVE_DIR,
]);

const pluginRootCache = new WeakMap<FileSystem.FileSystem, string>();

/**
 * Locate the installed Leaf plugin root by walking upward until `bin/leaf` is
 * found, memoized per `FileSystem` service instance so both source runs and
 * single-file bundles resolve it without repeated stat walks.
 */
export const pluginRoot = Effect.fn("files.pluginRoot")(function* (): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const cached = pluginRootCache.get(fs);
  if (cached !== undefined) return cached;
  const pathService = yield* Path.Path;
  const startDir = import.meta.dirname;
  let dir = pathService.resolve(startDir);
  while (true) {
    if (yield* fs.exists(pathService.join(dir, "bin", "leaf"))) {
      const resolved = yield* fs.realPath(dir);
      pluginRootCache.set(fs, resolved);
      return resolved;
    }
    const parent = pathService.dirname(dir);
    if (parent === dir) {
      return yield* PlatformError.systemError({
        _tag: "NotFound",
        module: "FileSystem",
        method: "pluginRoot",
        pathOrDescriptor: startDir,
        description: `Could not locate Leaf plugin root above ${startDir}`,
      });
    }
    dir = parent;
  }
});

/** Path to this Leaf install's `bin/leaf` launcher. */
export const launcher = Effect.fn("files.launcher")(function* (): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const root = yield* pluginRoot();
  const pathService = yield* Path.Path;
  return pathService.join(root, "bin", "leaf");
});

export const isAbsentError = (err: unknown): boolean =>
  (PlatformError.isPlatformError(err) &&
    (err.reason._tag === "NotFound" || err.reason._tag === "BadResource")) ||
  (err instanceof FileLockError &&
    ["ENOENT", "ENOTDIR"].includes(errorCode(err.cause) ?? ""));

export const isWithinDir = (target: string, dir: string): boolean =>
  target === dir || target.startsWith(`${dir}/`);

export const statIfExists = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  FileSystem.File.Info | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .stat(targetPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
});

export const lstatIfExists = Effect.fnUntraced(function* (
  targetPath: string,
): Effect.fn.Return<
  FileSystem.File.Info | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .lstat(targetPath)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
});

export interface FileWrite {
  readonly path: string;
  readonly data: Uint8Array;
  /** Explicit POSIX mode; when omitted, an existing target keeps its mode. */
  readonly mode?: number | undefined;
}

const DEFAULT_FILE_MODE = 0o600;

/**
 * Write `data` to `filePath`, using `options.mode` when given (or `0o600` for
 * newly created files, keeping an existing file's mode), and `fsync(2)` the
 * descriptor before closing.
 */
export const writeFileDurable = Effect.fnUntraced(function* (
  filePath: string,
  data: Uint8Array,
  options?: { readonly mode?: number | undefined },
): Effect.fn.Return<void, PlatformError.PlatformError, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const explicitMode = options?.mode;
  const targetMode =
    explicitMode !== undefined
      ? explicitMode
      : (yield* statIfExists(filePath)) === undefined
        ? DEFAULT_FILE_MODE
        : undefined;
  yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(filePath, {
        flag: "w",
        ...(targetMode !== undefined ? { mode: targetMode } : {}),
      });
      yield* file.writeAll(data);
      if (targetMode !== undefined) yield* fs.chmod(filePath, targetMode);
      yield* file.sync;
    }),
  );
});

/**
 * Stage every write beside its target and `fsync(2)` it, then rename each into
 * place in order and `fsync(2)` the target directories, so a reader sees a whole
 * file and a failed write changes none. A symlink's target is replaced, newly
 * created files receive mode `0o600`, and an existing file keeps its mode.
 */
export const atomicReplaceFiles = Effect.fn("files.atomicReplaceFiles")(function* (
  writes: ReadonlyArray<FileWrite>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const staged = yield* Effect.forEach(
    writes,
    Effect.fnUntraced(function* ({ data, mode, path }) {
      const target = yield* canonicalPath(path);
      const tmp = yield* fs.makeTempFileScoped({
        directory: pathService.dirname(target),
        prefix: ".leaf-",
      });
      const existing = mode === undefined ? yield* statIfExists(target) : undefined;
      const finalMode =
        mode !== undefined
          ? mode & 0o7777
          : existing !== undefined
            ? existing.mode & 0o7777
            : DEFAULT_FILE_MODE;
      yield* writeFileDurable(tmp, data, { mode: finalMode });
      return { tmp, target };
    }),
  );
  yield* Effect.forEach(staged, ({ target, tmp }) => fs.rename(tmp, target), {
    discard: true,
  });
  yield* fsyncDirectories(staged.map(({ target }) => pathService.dirname(target)));
}, Effect.scoped);

/**
 * Canonicalize `targetPath` via `FileSystem.realPath`, following dangling
 * symlinks and walking upward past missing leaf segments so non-existent paths
 * under symlinked parents (e.g. `/var` -> `/private/var`) resolve consistently
 * with Python's `Path.resolve()`.
 */
export const canonicalPath = Effect.fn("files.canonicalPath")(function* (
  targetPath: string,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const tail: Array<string> = [];
  let ancestor = pathService.resolve(targetPath);
  let hops = 0;

  while (true) {
    const resolved = yield* fs
      .realPath(ancestor)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
    if (resolved !== undefined) {
      return tail.length === 0
        ? resolved
        : pathService.join(resolved, ...tail.toReversed());
    }
    if (hops < 40) {
      const linkTarget = yield* fs
        .readLink(ancestor)
        .pipe(Effect.catch(() => Effect.undefined));
      if (linkTarget !== undefined) {
        hops++;
        ancestor = pathService.resolve(pathService.dirname(ancestor), linkTarget);
        continue;
      }
    }
    const parent = pathService.dirname(ancestor);
    if (parent === ancestor) {
      return tail.length === 0
        ? ancestor
        : pathService.join(ancestor, ...tail.toReversed());
    }
    tail.push(pathService.basename(ancestor));
    ancestor = parent;
  }
});

/**
 * First symbolic link in `pageDir` under a Leaf-owned name (`PAGE_WRITTEN`,
 * matching shaped `@<since>` names via `recordName`), or `undefined`.
 */
export const strayLink = Effect.fn("files.strayLink")(function* (
  pageDir: string,
): Effect.fn.Return<
  string | undefined,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const entries = yield* fs
    .readDirectoryEntries(pageDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
  for (const entry of entries) {
    if (entry.type === "SymbolicLink" && PAGE_WRITTEN.has(recordName(entry.name))) {
      return pathService.join(pageDir, entry.name);
    }
  }
  return undefined;
});

/** Refuse a page directory holding a `strayLink`. */
export const refuseStrayLink = Effect.fn("files.refuseStrayLink")(function* (
  pageDir: string,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const link = yield* strayLink(pageDir);
  if (link !== undefined) {
    return yield* new RefusedError({
      reason:
        `${link} is a symbolic link, and Leaf keeps the page's own files there;` +
        " put what it leads to in its place, or remove it",
    });
  }
});

export const expandHome = (rawPath: string, pathService: Path.Path): string => {
  if (rawPath === "~") return homeDir();
  if (rawPath.startsWith("~/")) return pathService.join(homeDir(), rawPath.slice(2));
  return rawPath;
};

/** Whether `pageDir` has an initialized `events.jsonl` regular file. */
export const initialized = Effect.fn("files.initialized")(function* (
  pageDir: string,
): Effect.fn.Return<
  boolean,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const info = yield* statIfExists(pathService.join(pageDir, EVENTS_FILE));
  return info?.type === "File";
});

/**
 * Create `<pageDir>/events.jsonl` durably (with optional initial JSONL lines)
 * and fsync its parent directory (`event_log.start_log`).
 */
export const startLog = Effect.fn("files.startLog")(function* (
  pageDir: string,
  lines: ReadonlyArray<string> = [],
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const target = pathService.join(pageDir, EVENTS_FILE);
  const payload =
    lines.length > 0
      ? new TextEncoder().encode(`${lines.join("\n")}\n`)
      : new Uint8Array(0);
  yield* writeFileDurable(target, payload);
  yield* fsyncDirectories([pageDir]);
});

/**
 * The canonical directory a CLI `PAGE` argument spells, by its own path or by its
 * `index.html`'s, whether or not it holds a page yet.
 */
export const pagePath = Effect.fn("files.pagePath")(function* (dirArg: string) {
  const pathService = yield* Path.Path;
  const expanded = expandHome(dirArg, pathService);
  return yield* canonicalPath(
    pathService.basename(expanded) === "index.html"
      ? pathService.dirname(expanded)
      : expanded,
  );
});

/**
 * Resolve a CLI `PAGE` argument to its `pagePath`, refusing stray Leaf-owned
 * symlinks and uninitialized or missing pages.
 */
export const resolvePageDir = Effect.fn("files.resolvePageDir")(function* (
  dirArg: string,
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const pageDir = yield* pagePath(dirArg);

  yield* refuseStrayLink(pageDir);

  const logStat = yield* statIfExists(pathService.join(pageDir, EVENTS_FILE));
  if (logStat?.type !== "File") {
    const dirStat = yield* statIfExists(pageDir);
    const reason =
      dirStat?.type === "Directory"
        ? `${pageDir} is not an initialized page; \`leaf page init\` makes it one and keeps its files`
        : `no page at ${pageDir}; name the page's whole directory, which \`leaf page list\` prints, or make one with \`leaf page init <directory>\``;
    return yield* new RefusedError({ reason });
  }

  yield* actingOn(pageDir);
  return pageDir;
});

export interface WalkedFileEntry {
  readonly relPath: string;
  readonly fullPath: string;
}

/**
 * Recursively list non-directory entries under `rootDir` in sorted POSIX
 * relative-path order without descending into symlinked directories.
 */
export const walkDirectoryFiles = Effect.fn("files.walkDirectoryFiles")(function* (
  rootDir: string,
  options?: {
    readonly includeDotfiles?: boolean;
    readonly regularFilesOnly?: boolean;
  },
): Effect.fn.Return<
  ReadonlyArray<WalkedFileEntry>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const includeDotfiles = options?.includeDotfiles ?? false;
  const regularFilesOnly = options?.regularFilesOnly ?? false;
  const rootLink = yield* fs
    .lstat(rootDir)
    .pipe(Effect.catchIf(isAbsentError, () => Effect.undefined));
  if (rootLink?.type !== "Directory") return [];

  const found: Array<WalkedFileEntry> = [];
  const walk = Effect.fnUntraced(function* (
    dirPath: string,
    relPrefix: string,
  ): Effect.fn.Return<
    void,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    const entries = yield* fs
      .readDirectoryEntries(dirPath)
      .pipe(Effect.catchIf(isAbsentError, () => Effect.succeed([] as const)));
    for (const entry of entries) {
      if (!includeDotfiles && entry.name.startsWith(".")) continue;
      const fullPath = pathService.join(dirPath, entry.name);
      const relPath = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.type === "Directory") {
        yield* walk(fullPath, relPath);
      } else if (entry.type === "SymbolicLink") {
        const targetStat = yield* statIfExists(fullPath);
        if (targetStat?.type === "Directory") continue;
        if (!regularFilesOnly || targetStat?.type === "File") {
          found.push({ relPath, fullPath });
        }
      } else if (!regularFilesOnly || entry.type === "File") {
        found.push({ relPath, fullPath });
      }
    }
  });

  yield* walk(rootDir, "");
  found.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return found;
});

const formatFileInfoStamp = (info: FileSystem.File.Info): string => {
  const kind = info.type === "File" ? "F" : info.type === "Directory" ? "D" : "O";
  const mtimeMs = Option.match(info.mtime, {
    onNone: () => 0,
    onSome: (date) => date.getTime(),
  });
  const ino = Option.getOrElse(info.ino, () => 0n);
  return `${kind}:${info.size}:${mtimeMs}:${ino}:${info.mode}`;
};

/**
 * Async metadata fingerprint of one path via Effect's `FileSystem`
 * (`kind:size:mtimeMs:ino:mode`), or `null` when absent.
 */
export const fileStamp = Effect.fnUntraced(function* (
  filePath: string,
): Effect.fn.Return<string | null, never, FileSystem.FileSystem> {
  const info = yield* statIfExists(filePath).pipe(
    Effect.orElseSucceed(() => undefined),
  );
  return info !== undefined ? formatFileInfoStamp(info) : null;
});

export interface MetadataStampTarget {
  readonly files?:
    | ReadonlyArray<readonly [label: string, fullPath: string]>
    | undefined;
  readonly dirs?:
    | ReadonlyArray<{
        readonly prefix: string;
        readonly path: string;
        readonly regularFilesOnly?: boolean | undefined;
      }>
    | undefined;
}

/**
 * Async metadata fingerprint across a fixed list of files and directory trees
 * using Effect `FileSystem` without blocking the event loop or descending into
 * symlinked directories.
 */
export const metadataStamp = Effect.fn("files.metadataStamp")(function* (
  target: MetadataStampTarget,
): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const parts: Array<string> = [];

  for (const [label, fullPath] of target.files ?? []) {
    const info = yield* statIfExists(fullPath).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    parts.push(
      info !== undefined ? `${label}:${formatFileInfoStamp(info)}` : `${label}:-`,
    );
  }

  const walk = Effect.fnUntraced(function* (
    dirPath: string,
    prefix: string,
    regularFilesOnly: boolean,
  ): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path> {
    const entries = yield* fs.readDirectoryEntries(dirPath).pipe(
      Effect.map((list) =>
        [...list].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
      ),
      Effect.orElseSucceed(() => [] as const),
    );
    for (const entry of entries) {
      const fullPath = pathService.join(dirPath, entry.name);
      const label = `${prefix}/${entry.name}`;
      if (entry.type === "Directory") {
        yield* walk(fullPath, label, regularFilesOnly);
        continue;
      }
      if (regularFilesOnly) {
        if (entry.type !== "File") continue;
        const info = yield* lstatIfExists(fullPath).pipe(
          Effect.orElseSucceed(() => undefined),
        );
        if (info !== undefined) parts.push(`${label}:${formatFileInfoStamp(info)}`);
        continue;
      }
      if (entry.type !== "File" && entry.type !== "SymbolicLink") continue;
      const info = yield* statIfExists(fullPath).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      if (info?.type === "File") {
        parts.push(`${label}:${formatFileInfoStamp(info)}`);
      }
    }
  });

  for (const dir of target.dirs ?? []) {
    yield* walk(dir.path, dir.prefix, dir.regularFilesOnly === true);
  }
  return parts.join("|");
});
