/**
 * Narrow POSIX descriptor helpers Effect's `FileSystem` does not expose.
 *
 * Keeps raw `node:fs` / `node:os` / `node:util` calls inside `server/platform/`
 * so higher domains use Effect's `FileSystem` and `Path` directly.
 */
import { Effect, FileSystem, Path, PlatformError, Schema } from "effect";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";
import * as tty from "node:tty";
import * as util from "node:util";

export class BrokenPipeError extends Schema.TaggedError<
  BrokenPipeError,
  { readonly brand: unique symbol }
>()("BrokenPipeError", {
  message: Schema.String,
}) {}

const textEncoder = new TextEncoder();

const errorCode = (cause: unknown): string | undefined =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  typeof (cause as { code?: unknown }).code === "string"
    ? (cause as { code: string }).code
    : undefined;

const errorErrno = (cause: unknown): number | undefined => {
  if (typeof cause !== "object" || cause === null) return undefined;
  if ("errno" in cause && typeof (cause as { errno?: unknown }).errno === "number") {
    return (cause as { errno: number }).errno;
  }
  if ("reason" in cause) {
    const reason = (cause as { reason?: unknown }).reason;
    if (typeof reason === "object" && reason !== null && "cause" in reason) {
      return errorErrno((reason as { cause?: unknown }).cause);
    }
  }
  if ("cause" in cause) {
    return errorErrno((cause as { cause?: unknown }).cause);
  }
  return undefined;
};

/**
 * Human-readable POSIX `strerror` for an OS or Effect `PlatformError` without
 * leaking raw temp paths (`util.getSystemErrorMessage`).
 */
export const systemErrorMessage = (cause: unknown): string => {
  const errno = errorErrno(cause);
  if (errno !== undefined && errno !== 0) {
    try {
      const msg = util.getSystemErrorMessage(errno);
      return msg.length > 0 ? `${msg[0]!.toUpperCase()}${msg.slice(1)}` : msg;
    } catch {
      // Fall through if errno is not recognized by libuv.
    }
  }
  if (
    typeof cause === "object" &&
    cause !== null &&
    "reason" in cause &&
    typeof (cause as { reason?: unknown }).reason === "object" &&
    (cause as { reason?: unknown }).reason !== null
  ) {
    const tag = (cause as { reason: { _tag?: unknown } }).reason._tag;
    if (tag === "PermissionDenied") return "Permission denied";
    if (tag === "NotFound") return "No such file or directory";
    if (tag === "AlreadyExists") return "File exists";
    if (tag === "Busy") return "Resource busy";
  }
  return errorCode(cause) ?? "filesystem operation failed";
};

export const homeDir = (): string => os.homedir();

/**
 * Write one UTF-8 line directly to fd 1 (stdout) or fd 2 (stderr), flushing
 * immediately and surfacing `EPIPE` as `BrokenPipeError`.
 *
 * Synchronous fd writes stay required because `runMain` exits explicitly via
 * `process.exit`, which truncates buffered `process.stdout` writes past 64 KiB
 * on Bun; they also surface `EPIPE` uniformly across Bun 1.3.5 and 1.4.5.
 */
export const writeFdLine = Effect.fnUntraced(function* (
  fd: 1 | 2,
  line: string,
): Effect.fn.Return<void, BrokenPipeError | PlatformError.PlatformError> {
  const bytes = textEncoder.encode(`${line}\n`);
  let offset = 0;
  while (offset < bytes.byteLength) {
    const outcome = yield* Effect.try({
      try: ():
        | { readonly _tag: "written"; readonly written: number }
        | { readonly _tag: "again" } => {
        try {
          const written = fs.writeSync(fd, bytes, offset, bytes.byteLength - offset);
          return { _tag: "written", written };
        } catch (cause) {
          const code = errorCode(cause);
          if (code === "EAGAIN" || code === "EWOULDBLOCK") {
            return { _tag: "again" };
          }
          throw cause;
        }
      },
      catch: (cause): BrokenPipeError | PlatformError.PlatformError =>
        errorCode(cause) === "EPIPE"
          ? new BrokenPipeError({
              message: `${fd === 1 ? "stdout" : "stderr"} closed (EPIPE)`,
            })
          : PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "write",
              pathOrDescriptor: fd === 1 ? "stdout" : "stderr",
              cause,
            }),
    });
    if (outcome._tag === "again") {
      yield* Effect.sleep("1 millis");
      continue;
    }
    offset += outcome.written;
  }
});

/** Whether fd 1 (stdout) is attached to a terminal (`tty.isatty(1)`). */
export const stdoutIsTty: Effect.Effect<boolean> = Effect.sync(() => tty.isatty(1));

/** Whether fd 1 (stdout) and fd 2 (stderr) point to different `(dev, ino)` targets. */
export const stdoutStderrApart: Effect.Effect<boolean> = Effect.sync(() => {
  try {
    const out = fs.fstatSync(1, { bigint: true });
    const err = fs.fstatSync(2, { bigint: true });
    return out.dev !== err.dev || out.ino !== err.ino;
  } catch {
    return false;
  }
});

const fdSystemError = (
  method: string,
  fd: number,
  cause: unknown,
): PlatformError.PlatformError =>
  PlatformError.systemError({
    _tag: "Unknown",
    module: "FileSystem",
    method,
    pathOrDescriptor: `fd:${fd}`,
    cause,
  });

/** Read a freshly opened, locked descriptor from its start. */
export const readFdAll = (
  fd: number,
): Effect.Effect<Uint8Array, PlatformError.PlatformError> =>
  Effect.try({
    try: () => fs.readFileSync(fd),
    catch: (cause) => fdSystemError("read", fd, cause),
  });

/**
 * Append `bytes` at `offset` on an already-locked descriptor via positional
 * `pwrite` + `fsync`, rolling back via `ftruncate(fd, offset)` on any failure
 * so records land together or not at all (`event_log.append_records_unlocked`).
 */
export const appendFdAtomic = Effect.fn("fsOps.appendFdAtomic")(function* (
  fd: number,
  bytes: Uint8Array,
  offset: number,
): Effect.fn.Return<void, PlatformError.PlatformError> {
  if (bytes.byteLength === 0) return;
  yield* Effect.try({
    try: () => {
      try {
        let written = 0;
        while (written < bytes.byteLength) {
          const n = fs.writeSync(
            fd,
            bytes,
            written,
            bytes.byteLength - written,
            offset + written,
          );
          if (n <= 0) {
            throw new Error("short pwrite returned 0 bytes");
          }
          written += n;
        }
        fs.fsyncSync(fd);
      } catch (cause) {
        fs.ftruncateSync(fd, offset);
        throw cause;
      }
    },
    catch: (cause) => fdSystemError("append", fd, cause),
  });
});

export interface AtomicReplaceEntry {
  readonly path: string;
  readonly data: Uint8Array;
  readonly preserveMode?: boolean | undefined;
}

/** Fsync `dirPath` after creating or renaming entries inside it. */
export const fsyncDirectory = (dirPath: string): Effect.Effect<void> =>
  Effect.sync(() => {
    let fd: number | undefined;
    try {
      fd = fs.openSync(dirPath, fs.constants.O_RDONLY);
      fs.fsyncSync(fd);
    } catch {
      // Some filesystems disallow fsync on directory fds; ignore EINVAL/EBADF.
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close failure
        }
      }
    }
  });

/**
 * Durably replace one or more files via `.leaf-<hex>.tmp` staging + `sync` +
 * `rename` + parent-directory `fsync` using Effect `FileSystem`.
 */
export const replaceFilesAtomic = Effect.fn("fsOps.replaceFilesAtomic")(function* (
  entries: ReadonlyArray<AtomicReplaceEntry>,
): Effect.fn.Return<
  void,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> {
  if (entries.length === 0) return;
  const fsSvc = yield* FileSystem.FileSystem;
  const pathSvc = yield* Path.Path;
  const staged: Array<{ readonly tmp: string; readonly target: string }> = [];
  const parents = new Set<string>();

  yield* Effect.gen(function* () {
    for (const entry of entries) {
      const dir = pathSvc.dirname(entry.path);
      parents.add(dir);
      let preservedMode: number | undefined;
      if (entry.preserveMode) {
        const info = yield* fsSvc
          .lstat(entry.path)
          .pipe(Effect.catch(() => Effect.undefined));
        if (info !== undefined && info.type === "File") {
          preservedMode = info.mode & 0o7777;
        }
      }
      const tmp = pathSvc.join(
        dir,
        `.leaf-${crypto.randomBytes(8).toString("hex")}.tmp`,
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fsSvc.open(tmp, {
            flag: "wx",
            mode: preservedMode ?? 0o666,
          });
          staged.push({ tmp, target: entry.path });
          yield* file.writeAll(entry.data);
          if (preservedMode !== undefined) {
            yield* fsSvc.chmod(tmp, preservedMode);
          }
          yield* file.sync;
        }),
      );
    }
    for (const { tmp, target } of staged) {
      yield* fsSvc.rename(tmp, target);
    }
    for (const dir of parents) {
      yield* fsyncDirectory(dir);
    }
  }).pipe(
    Effect.onError(() =>
      Effect.forEach(staged, ({ tmp }) =>
        fsSvc.remove(tmp, { force: true }).pipe(Effect.ignore),
      ),
    ),
  );
});

export interface NoFollowFileStat {
  readonly ino: bigint;
  readonly mtimeMs: number;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly size: bigint;
  readonly mode: number;
}

export class RegularFileReadError extends Schema.TaggedError<
  RegularFileReadError,
  { readonly brand: unique symbol }
>()("RegularFileReadError", {
  kind: Schema.Literals(["not_regular", "os"]),
  strerror: Schema.String,
  message: Schema.String,
}) {}

/**
 * Open `filePath` with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, check `S_ISREG`
 * via `fstat`, and read up to `maxBytes` from the same descriptor
 * (`file_bindings._read_stat`).
 */
export const readRegularFileNoFollow = Effect.fn("fsOps.readRegularFileNoFollow")(
  function* (
    filePath: string,
    maxBytes: number,
  ): Effect.fn.Return<
    { readonly bytes: Uint8Array; readonly stat: NoFollowFileStat },
    RegularFileReadError
  > {
    return yield* Effect.try({
      try: () => {
        const flags =
          fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
        const fd = fs.openSync(filePath, flags);
        try {
          const st = fs.fstatSync(fd, { bigint: true });
          if (!st.isFile()) {
            throw { _notRegular: true };
          }
          const chunks: Array<Uint8Array> = [];
          let total = 0;
          const buf = new Uint8Array(Math.min(65536, maxBytes));
          while (total < maxBytes) {
            const toRead = Math.min(buf.byteLength, maxBytes - total);
            const n = fs.readSync(fd, buf, 0, toRead, null);
            if (n <= 0) break;
            chunks.push(buf.slice(0, n));
            total += n;
          }
          const out = new Uint8Array(total);
          let pos = 0;
          for (const chunk of chunks) {
            out.set(chunk, pos);
            pos += chunk.byteLength;
          }
          return {
            bytes: out,
            stat: {
              ino: st.ino,
              mtimeMs: Number(st.mtimeNs / 1_000_000n),
              mtimeNs: st.mtimeNs,
              ctimeNs: st.ctimeNs,
              size: st.size,
              mode: Number(st.mode),
            },
          };
        } finally {
          fs.closeSync(fd);
        }
      },
      catch: (cause) => {
        if (typeof cause === "object" && cause !== null && "_notRegular" in cause) {
          return new RegularFileReadError({
            kind: "not_regular",
            strerror: "not a regular file",
            message: "The bound path is not a regular file.",
          });
        }
        const strerror = systemErrorMessage(cause);
        return new RegularFileReadError({
          kind: "os",
          strerror,
          message: `Could not access the bound file: ${strerror}.`,
        });
      },
    });
  },
);

/** Whether `filePath` is executable (`os.access(path, os.X_OK)`). */
export const isExecutableFile = (filePath: string): Effect.Effect<boolean> =>
  Effect.sync(() => {
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

/** Resolve an executable on `PATH` (`shutil.which`). */
export const whichExecutable = (name: string): Effect.Effect<string | null> =>
  Effect.sync(() => (typeof Bun !== "undefined" ? Bun.which(name) : null));

interface MetadataStampDir {
  readonly prefix: string;
  readonly path: string;
  readonly regularFilesOnly?: boolean | undefined;
}

export interface MetadataStampTarget {
  readonly files?:
    | ReadonlyArray<readonly [label: string, fullPath: string]>
    | undefined;
  readonly dirs?: ReadonlyArray<MetadataStampDir> | undefined;
}

const formatBigIntStat = (label: string, st: fs.BigIntStats): string => {
  const kind = st.isFile() ? "F" : st.isDirectory() ? "D" : "O";
  return `${label}:${kind}:${st.size}:${st.mtimeNs}:${st.ino}`;
};

/**
 * Synchronous POSIX metadata fingerprint (`type:size:mtimeNs:ino`) for a fixed
 * list of paths and directory trees. Never follows symlinked directories; when
 * `regularFilesOnly` is true, records only regular files (including dotfiles).
 */
export const statMetadataStamp = (target: MetadataStampTarget): string => {
  const parts: Array<string> = [];

  for (const [label, fullPath] of target.files ?? []) {
    try {
      parts.push(formatBigIntStat(label, fs.statSync(fullPath, { bigint: true })));
    } catch {
      parts.push(`${label}:-`);
    }
  }

  const walk = (dirPath: string, prefix: string, regularFilesOnly: boolean): void => {
    let entries: Array<fs.Dirent>;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const fullPath = nodePath.join(dirPath, entry.name);
      const label = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(fullPath, label, regularFilesOnly);
        continue;
      }
      if (regularFilesOnly) {
        if (!entry.isFile()) continue;
        try {
          parts.push(formatBigIntStat(label, fs.lstatSync(fullPath, { bigint: true })));
        } catch {
          // File disappeared during scan.
        }
        continue;
      }
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      try {
        const st = fs.statSync(fullPath, { bigint: true });
        if (st.isFile()) parts.push(formatBigIntStat(label, st));
      } catch {
        // Broken symlink or vanished file.
      }
    }
  };

  for (const dir of target.dirs ?? []) {
    walk(dir.path, dir.prefix, dir.regularFilesOnly === true);
  }
  return parts.join("|");
};
