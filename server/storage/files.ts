/**
 * Plugin root discovery, canonical page path resolution, and Leaf-owned
 * symlink refusal (`src/leaf/base/state.py`, `src/leaf/commands/cli.py`).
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
import { fsyncDirectories, homeDir } from "../platform/fs-ops";
import { KERNEL_PROTOCOL } from "../platform/leases";
import { RefusedError } from "../platform/refusals";

export const EVENTS_FILE = "events.jsonl";
export const OBSERVATIONS_FILE = "observations.jsonl";
export const OBSERVATIONS_ARCHIVE_DIR = "observations";
export const REVISIONS_DIR = "revisions";
export const DATA_DIR = "data";
export const FILE_BINDINGS_FILE = "files.json";
export const READER_FILE = "reader.json";
export const REVISION_NAME_RE = /^r([1-9][0-9]*)-[a-f0-9]{16}$/;
export { KERNEL_PROTOCOL };

const KernelProtocolSchema = Schema.fromJsonString(
  Schema.Struct({
    $events: Schema.Struct({
      protocol: Schema.Int,
    }),
  }),
);
const decodeKernelProtocol = Schema.decodeUnknownOption(KernelProtocolSchema);

/**
 * Read the page protocol of the Leaf installation at `rootDir` from disk
 * (`src/leaf/base/state.py:installed_protocol`), or `undefined` if unreadable.
 */
export const installedProtocol = Effect.fn("files.installedProtocol")(function* (
  rootDir: string,
): Effect.fn.Return<number | undefined, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const text = yield* fs
    .readFileString(
      pathService.join(rootDir, "browser", "runtime", "kernel-registry.json"),
    )
    .pipe(Effect.orElseSucceed(() => undefined));
  if (text === undefined) return undefined;
  const parsed = decodeKernelProtocol(text);
  return Option.isSome(parsed) ? parsed.value.$events.protocol : undefined;
});

const SHAPED_RE = /^([^@/]+)@([0-9]+)((?:\.[^.@/]*)?)$/;

/**
 * Logical name for a shaped record file (`files@50.json` -> `files.json`), or
 * `name` unchanged if unshaped (`src/leaf/base/state.py:record_name`).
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

/**
 * Locate the installed Leaf plugin root by walking upward until `bin/leaf` is
 * found, so both source runs and single-file bundles resolve it without
 * assuming directory depth.
 */
export const pluginRoot = Effect.fn("files.pluginRoot")(function* (): Effect.fn.Return<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const startDir = import.meta.dirname;
  let dir = pathService.resolve(startDir);
  while (true) {
    if (yield* fs.exists(pathService.join(dir, "bin", "leaf"))) {
      return yield* fs.realPath(dir);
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

export const isAbsentError = (err: PlatformError.PlatformError): boolean =>
  err.reason._tag === "NotFound" || err.reason._tag === "BadResource";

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
  readonly mode?: number | undefined;
}

/**
 * Stage every write beside its target, then rename each into place in order, so a
 * reader sees a whole file and a failed write changes none. A symlink's target is
 * replaced, and an existing file keeps its mode.
 */
/** Write `data` to `filePath` and `fsync(2)` the descriptor before closing. */
export const writeFileDurable = Effect.fnUntraced(function* (
  filePath: string,
  data: Uint8Array,
  options?: { readonly mode?: number | undefined },
): Effect.fn.Return<void, PlatformError.PlatformError, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(filePath, {
        flag: "w",
        ...(options?.mode !== undefined ? { mode: options.mode } : {}),
      });
      yield* file.writeAll(data);
      yield* file.sync;
    }),
  );
});

/**
 * Durably stage and atomically replace a batch of files: every file is written
 * and `fsync`ed before any target is replaced, an existing file keeps its mode,
 * and every target's parent directory is `fsync`ed afterward.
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
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(tmp, { flag: "w" });
          yield* file.writeAll(data);
          const finalMode =
            mode ?? (existing !== undefined ? existing.mode & 0o7777 : undefined);
          if (finalMode !== undefined) yield* fs.chmod(tmp, finalMode);
          yield* file.sync;
        }),
      );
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

export const expandHome = (rawPath: string, pathService: Path.Path): string => {
  if (rawPath === "~") return homeDir();
  if (rawPath.startsWith("~/")) return pathService.join(homeDir(), rawPath.slice(2));
  return rawPath;
};

/**
 * Resolve a CLI `PAGE` argument (`PAGE` directory or `PAGE/index.html`) to its
 * canonical page directory, refusing stray Leaf-owned symlinks and uninitialized
 * or missing pages (`src/leaf/commands/cli.py:resolve_dir` with `renew=False`).
 */
export const resolvePageDir = Effect.fn("files.resolvePageDir")(function* (
  dirArg: string,
): Effect.fn.Return<
  string,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  const pathService = yield* Path.Path;
  const expanded = expandHome(dirArg, pathService);
  const candidate =
    pathService.basename(expanded) === "index.html"
      ? pathService.dirname(expanded)
      : expanded;
  const pageDir = yield* canonicalPath(candidate);

  const link = yield* strayLink(pageDir);
  if (link !== undefined) {
    return yield* new RefusedError({
      reason:
        `${link} is a symbolic link, and Leaf keeps the page's own files there;` +
        " put what it leads to in its place, or remove it",
    });
  }

  const logStat = yield* statIfExists(pathService.join(pageDir, EVENTS_FILE));
  if (logStat?.type !== "File") {
    const dirStat = yield* statIfExists(pageDir);
    const reason =
      dirStat?.type === "Directory"
        ? `${pageDir} is not an initialized page; \`leaf page init\` makes it one and keeps its files`
        : `no page at ${pageDir}; name the page's whole directory, which \`leaf page list\` prints, or make one with \`leaf page init <directory>\``;
    return yield* new RefusedError({ reason });
  }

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
