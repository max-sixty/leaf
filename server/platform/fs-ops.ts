/**
 * Narrow raw-fd, `O_NOFOLLOW`, `ctime`, directory-`fsync`, and POSIX primitives
 * that Effect's `FileSystem` and Bun do not expose directly.
 *
 * Keeps raw `node:*` calls isolated in `server/platform/`.
 */
import {
  Bytes,
  Clock,
  Effect,
  PlatformError,
  Predicate,
  Schema,
  type Scope,
  type Stdio,
} from "effect";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as tty from "node:tty";
import * as util from "node:util";
import { STDIN_PIPED_ENV, readEnv, readStdinBytes } from "./util";

export class BrokenPipeError extends Schema.TaggedError<
  BrokenPipeError,
  { readonly brand: unique symbol }
>()("BrokenPipeError", {
  message: Schema.String,
}) {}

const textEncoder = new TextEncoder();

export const errorCode = (cause: unknown): string | undefined =>
  Predicate.isObject(cause) && Predicate.isString(cause["code"])
    ? cause["code"]
    : undefined;

const toPlatformError = (
  method: string,
  pathOrDescriptor: string | number,
  cause: unknown,
): PlatformError.PlatformError => {
  const code = errorCode(cause);
  const tag =
    code === "ENOENT"
      ? "NotFound"
      : code === "EACCES" || code === "EPERM"
        ? "PermissionDenied"
        : code === "EEXIST"
          ? "AlreadyExists"
          : code === "ENOTDIR" || code === "EISDIR" || code === "EBADF"
            ? "BadResource"
            : "Unknown";
  return PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method,
    pathOrDescriptor,
    cause,
  });
};

const fdSystemError = (
  method: string,
  fd: number,
  cause: unknown,
): PlatformError.PlatformError => toPlatformError(method, fd, cause);

const errorErrno = (cause: unknown): number | undefined => {
  if (!Predicate.isObject(cause)) return undefined;
  if (Predicate.isNumber(cause["errno"])) return cause["errno"];
  if (Predicate.isObject(cause["reason"]) && "cause" in cause["reason"]) {
    return errorErrno(cause["reason"]["cause"]);
  }
  return "cause" in cause ? errorErrno(cause["cause"]) : undefined;
};

const PLATFORM_REASON_MESSAGES: Readonly<Record<string, string>> = {
  PermissionDenied: "Permission denied",
  NotFound: "No such file or directory",
  AlreadyExists: "File exists",
  Busy: "Resource busy",
};

/** Human-readable POSIX `strerror` for an OS or Effect `PlatformError`. */
export const systemErrorMessage = (cause: unknown): string => {
  const errno = errorErrno(cause);
  if (errno !== undefined && errno !== 0) {
    try {
      const msg = util.getSystemErrorMessage(errno);
      return msg.length > 0 ? `${msg[0]!.toUpperCase()}${msg.slice(1)}` : msg;
    } catch {
      // Unrecognized errno on this platform; fall through to reason/code.
    }
  }
  const tag =
    Predicate.isObject(cause) &&
    Predicate.isObject(cause["reason"]) &&
    Predicate.isString(cause["reason"]["_tag"])
      ? cause["reason"]["_tag"]
      : undefined;
  return (
    (tag !== undefined ? PLATFORM_REASON_MESSAGES[tag] : undefined) ??
    errorCode(cause) ??
    (cause instanceof Error ? cause.message : "filesystem operation failed")
  );
};

export const homeDir = (): string => os.homedir();

/** Account home directory from passwd (`os.userInfo().homedir`), ignoring `HOME`. */
export const accountHomeDir = (): string => {
  try {
    return os.userInfo().homedir;
  } catch {
    return os.homedir();
  }
};

export const isDarwin: boolean = process.platform === "darwin";

export const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Descriptor already closed during unwind.
  }
};

/** Close a raw POSIX file descriptor, ignoring `EBADF` if already closed. */
export const closeFd = (fd: number): Effect.Effect<void> =>
  Effect.sync(() => closeFdQuiet(fd));

/** Flush a descriptor's kernel buffers asynchronously on the I/O thread pool. */
export const fsyncFd = (fd: number): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.callback<void, PlatformError.PlatformError>((resume) => {
    fs.fsync(fd, (cause) => {
      resume(
        cause === null ? Effect.void : Effect.fail(fdSystemError("fsync", fd, cause)),
      );
    });
  });

/** Flush directory entries on `dirPath` asynchronously so creates and renames survive crashes. */
export const fsyncDirectory = (
  dirPath: string,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.acquireUseRelease(
    Effect.try({
      try: () =>
        fs.openSync(dirPath, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0)),
      catch: (cause) =>
        PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "fsyncDirectory",
          pathOrDescriptor: dirPath,
          cause,
        }),
    }),
    (dirFd) =>
      fsyncFd(dirFd).pipe(
        Effect.mapError((err) =>
          PlatformError.systemError({
            _tag: "Unknown",
            module: "FileSystem",
            method: "fsyncDirectory",
            pathOrDescriptor: dirPath,
            cause: err.reason.cause,
          }),
        ),
      ),
    (dirFd) => closeFd(dirFd),
  );

/** `fsync(2)` each unique directory in `dirPaths` asynchronously so directory entries survive a crash. */
export const fsyncDirectories = (
  dirPaths: Iterable<string>,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.forEach(new Set(dirPaths), fsyncDirectory, { discard: true });

/** Synchronously write every byte of `bytes` to `fd` starting at `startOffset`. */
export const writeAllSync = (
  fd: number,
  bytes: Uint8Array,
  writeFn: (
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => number = fs.writeSync,
  startOffset = 0,
): void => {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = writeFn(
      fd,
      bytes,
      offset,
      bytes.byteLength - offset,
      startOffset + offset,
    );
    if (written <= 0) {
      throw new Error("short write returned 0 bytes");
    }
    offset += written;
  }
};

/** Open a raw POSIX file descriptor scoped to the caller's `Scope`. */
export const openFileDescriptor = (
  filePath: string,
  mode: "append" | "write" | "read",
  fileMode = 0o600,
): Effect.Effect<number, PlatformError.PlatformError, Scope.Scope> => {
  const flags =
    mode === "append"
      ? fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND
      : mode === "write"
        ? fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC
        : fs.constants.O_RDONLY;
  return Effect.acquireRelease(
    Effect.try({
      try: () => fs.openSync(filePath, flags, fileMode),
      catch: (cause) => toPlatformError("open", filePath, cause),
    }),
    (fd) => Effect.sync(() => closeFdQuiet(fd)),
  );
};

/**
 * Write all bytes to an open raw POSIX descriptor, retrying `EAGAIN` /
 * `EWOULDBLOCK` and surfacing `EPIPE` as `BrokenPipeError`.
 */
export const writeRawFd = Effect.fnUntraced(function* (
  fd: number,
  bytes: Uint8Array,
  label = `fd:${fd}`,
): Effect.fn.Return<void, BrokenPipeError | PlatformError.PlatformError> {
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
          if (code === "EAGAIN" || code === "EWOULDBLOCK") return { _tag: "again" };
          throw cause;
        }
      },
      catch: (cause): BrokenPipeError | PlatformError.PlatformError =>
        errorCode(cause) === "EPIPE"
          ? new BrokenPipeError({ message: `${label} closed (EPIPE)` })
          : toPlatformError("write", label, cause),
    });
    if (outcome._tag === "again") {
      yield* Effect.sleep("1 millis");
      continue;
    }
    offset += outcome.written;
  }
});

/** Write one UTF-8 line directly to fd 1 or fd 2, surfacing `EPIPE` as `BrokenPipeError`. */
export const writeFdLine = (
  fd: 1 | 2,
  line: string,
): Effect.Effect<void, BrokenPipeError | PlatformError.PlatformError> =>
  writeRawFd(fd, textEncoder.encode(`${line}\n`), fd === 1 ? "stdout" : "stderr");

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

export const stdinIsPipeOrFile: Effect.Effect<boolean> = Effect.sync(() => {
  try {
    const st = fs.fstatSync(0);
    return st.isFIFO() || st.isFile();
  } catch {
    return false;
  }
});

/**
 * Read piped stdin only when `LEAF_STDIN_PIPED` is `"1"` or fd 0 is a FIFO
 * pipe or regular file (refusing terminals and open sockets immediately);
 * returns `undefined` on empty or non-piped input.
 */
export const readPipedStdin: Effect.Effect<
  Uint8Array | undefined,
  PlatformError.PlatformError,
  Stdio.Stdio
> = Effect.gen(function* () {
  const relayed = yield* readEnv(STDIN_PIPED_ENV);
  const piped = relayed !== undefined ? relayed === "1" : yield* stdinIsPipeOrFile;
  if (!piped) return undefined;
  const bytes = yield* readStdinBytes;
  return bytes.length > 0 ? bytes : undefined;
});

/** Raise this process's nice value (lower scheduling priority); ignores OS denials. */
export const lowerProcessPriority = (niceness: number): Effect.Effect<void> =>
  Effect.sync(() => {
    try {
      os.setPriority(0, niceness);
    } catch {
      // Sandboxed or unprivileged environments may disallow setpriority.
    }
  });

/** Read a freshly opened, locked descriptor from its start. */
export const readFdAll = (
  fd: number,
): Effect.Effect<Uint8Array, PlatformError.PlatformError> =>
  Effect.try({
    try: () => fs.readFileSync(fd),
    catch: (cause) => fdSystemError("read", fd, cause),
  });

/** Positional read of `length` bytes at `offset` from an already-open descriptor. */
export const preadFdRange = (
  fd: number,
  offset: number,
  length: number,
): Effect.Effect<Uint8Array, PlatformError.PlatformError> =>
  length <= 0
    ? Effect.succeed(new Uint8Array(0))
    : Effect.try({
        try: () => {
          const buffer = new Uint8Array(length);
          let total = 0;
          while (total < length) {
            const n = fs.readSync(fd, buffer, total, length - total, offset + total);
            if (n <= 0) break;
            total += n;
          }
          return total === length ? buffer : buffer.subarray(0, total);
        },
        catch: (cause) => fdSystemError("pread", fd, cause),
      });

/** `fstat` inode and byte size on an already-open descriptor. */
export const fstatFdIdentity = (
  fd: number,
): Effect.Effect<
  { readonly ino: bigint; readonly size: number },
  PlatformError.PlatformError
> =>
  Effect.try({
    try: () => {
      const st = fs.fstatSync(fd, { bigint: true });
      return { ino: st.ino, size: Number(st.size) };
    },
    catch: (cause) => fdSystemError("fstat", fd, cause),
  });

/**
 * Append `bytes` at `offset` on an already-locked descriptor via positional
 * `pwrite` + async `fsync`, rolling back via `ftruncate(fd, offset)` on failure.
 */
export const appendFdAtomic = Effect.fn("fsOps.appendFdAtomic")(function* (
  fd: number,
  bytes: Uint8Array,
  offset: number,
  syncFd: (
    targetFd: number,
  ) => Effect.Effect<void, PlatformError.PlatformError> = fsyncFd,
): Effect.fn.Return<void, PlatformError.PlatformError> {
  if (bytes.byteLength === 0) return;
  const rollback = () =>
    Effect.try({
      try: () => {
        fs.ftruncateSync(fd, offset);
      },
      catch: (cause) => fdSystemError("append", fd, cause),
    });
  yield* Effect.try({
    try: () => {
      writeAllSync(fd, bytes, fs.writeSync, offset);
    },
    catch: (cause) => fdSystemError("append", fd, cause),
  }).pipe(
    Effect.andThen(syncFd(fd)),
    Effect.tapError(() => rollback()),
  );
});

/** Truncate, write `payload`, and asynchronously `fsync` a held lease descriptor (`server.lock` / leases). */
export const writeLeaseFd = Effect.fn("fsOps.writeLeaseFd")(function* (
  fd: number,
  payload: Uint8Array | string,
): Effect.fn.Return<void, PlatformError.PlatformError> {
  const bytes = typeof payload === "string" ? textEncoder.encode(payload) : payload;
  yield* Effect.try({
    try: () => {
      fs.ftruncateSync(fd, 0);
      writeAllSync(fd, bytes, fs.writeSync, 0);
    },
    catch: (cause) => fdSystemError("writeLease", fd, cause),
  });
  yield* fsyncFd(fd).pipe(
    Effect.mapError((err) => fdSystemError("writeLease", fd, err.reason.cause)),
  );
});

/** `fstat` one raw file descriptor (size + mtimeMs for log rotation checks). */
export const fstatFd = (
  fd: number,
): Effect.Effect<
  { readonly size: bigint; readonly mtimeMs: number },
  PlatformError.PlatformError
> =>
  Effect.try({
    try: () => {
      const st = fs.fstatSync(fd, { bigint: true });
      return { size: st.size, mtimeMs: Number(st.mtimeNs / 1_000_000n) };
    },
    catch: (cause) => fdSystemError("fstat", fd, cause),
  });

/** Whether `filePath` is an existing regular file executable by this user (`X_OK`). */
export const isExecutable = (filePath: string): Effect.Effect<boolean> =>
  Effect.sync(() => {
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
      return fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  });

/** Send UTF-8 frames over a Unix domain stream socket with a bounded timeout. */
export const sendUnixSocket = (
  socketPath: string,
  payload: string,
  timeoutMs = 1000,
): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resume(Effect.succeed(ok));
    };
    const socket = net.createConnection({ path: socketPath });
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => {
      socket.end(payload, "utf8", () => finish(true));
    });
    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
    return Effect.sync(() => {
      settled = true;
      socket.destroy();
    });
  });

/**
 * How long after its last write a file's stamp can still miss the next one. The kernel
 * may date files by its tick, 10 ms at the longest, and ext4 gives a replacement the
 * inode just freed, so two replacements within a tick can leave the first one's stamp.
 */
const STAMP_SETTLES_MS = 100;

/**
 * What changes whenever `filePath` is written or replaced, or undefined where it can't be
 * read or was written too recently for that to hold.
 */
export const settledFileStamp = (filePath: string): Effect.Effect<string | undefined> =>
  Effect.map(Clock.currentTimeMillis, (now) => {
    try {
      const info = fs.statSync(filePath, { bigint: true });
      if (now - Number(info.mtimeMs) < STAMP_SETTLES_MS) return undefined;
      return `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch {
      return undefined;
    }
  });

/** Return a regular file's inode change time (`ctimeMs`), or `undefined` if absent. */
export const fileCtimeMs = (filePath: string): Effect.Effect<number | undefined> =>
  Effect.sync(() => {
    try {
      const st = fs.statSync(filePath);
      return st.isFile() ? st.ctimeMs : undefined;
    } catch {
      return undefined;
    }
  });

/** Return a path's nanosecond modification time (`mtimeNs`), or `undefined` if absent. */
export const pathMtimeNs = (filePath: string): Effect.Effect<bigint | undefined> =>
  Effect.sync(() => {
    try {
      return fs.statSync(filePath, { bigint: true }).mtimeNs;
    } catch {
      return undefined;
    }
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

/** Open with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, verify `S_ISREG`, and read up to `maxBytes`. */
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
        const fd = fs.openSync(
          filePath,
          fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
        );
        try {
          const st = fs.fstatSync(fd, { bigint: true });
          if (!st.isFile()) throw { _notRegular: true };
          const chunks: Array<Uint8Array> = [];
          let total = 0;
          const buf = new Uint8Array(Math.min(65536, maxBytes));
          while (total < maxBytes) {
            const n = fs.readSync(
              fd,
              buf,
              0,
              Math.min(buf.byteLength, maxBytes - total),
              null,
            );
            if (n <= 0) break;
            chunks.push(buf.slice(0, n));
            total += n;
          }
          return {
            bytes: Bytes.concat(chunks),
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
        if (Predicate.isObject(cause) && "_notRegular" in cause) {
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
