/**
 * Narrow POSIX descriptor helpers Effect's `FileSystem` does not expose.
 *
 * Keeps raw `node:fs` / `node:os` / `node:tty` / `node:util` calls inside
 * `server/platform/` so higher domains use Effect's `FileSystem` and `Path`.
 */
import { Effect, PlatformError, Predicate, Schema } from "effect";
import * as fs from "node:fs";
import * as os from "node:os";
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
  Predicate.isObject(cause) && Predicate.isString(cause["code"])
    ? cause["code"]
    : undefined;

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
    "filesystem operation failed"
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

/**
 * Write one UTF-8 line directly to fd 1 or fd 2, flushing immediately and
 * surfacing `EPIPE` as `BrokenPipeError`.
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
          if (code === "EAGAIN" || code === "EWOULDBLOCK") return { _tag: "again" };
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

const writeAllSync = (
  fd: number,
  bytes: Uint8Array,
  position: number | null = null,
): void => {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = fs.writeSync(
      fd,
      bytes,
      offset,
      bytes.byteLength - offset,
      position !== null ? position + offset : null,
    );
    if (written <= 0) throw new Error("short write returned 0 bytes");
    offset += written;
  }
};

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
 * `pwrite` + `fsync`, rolling back via `ftruncate(fd, offset)` on failure.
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
        writeAllSync(fd, bytes, offset);
        fs.fsyncSync(fd);
      } catch (cause) {
        fs.ftruncateSync(fd, offset);
        throw cause;
      }
    },
    catch: (cause) => fdSystemError("append", fd, cause),
  });
});

/** Truncate, write `payload`, and fsync a held lease descriptor (`server.lock`). */
export const writeLeaseFd = (
  fd: number,
  payload: string,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.try({
    try: () => {
      fs.ftruncateSync(fd, 0);
      writeAllSync(fd, textEncoder.encode(payload), 0);
      fs.fsyncSync(fd);
    },
    catch: (cause) => fdSystemError("writeLease", fd, cause),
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

/** Synchronously `fsync(2)` a directory descriptor so creates/renames survive a crash. */
export const fsyncDirectorySync = (dirPath: string): void => {
  const dirFd = fs.openSync(
    dirPath,
    fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0),
  );
  try {
    fs.fsyncSync(dirFd);
  } finally {
    try {
      fs.closeSync(dirFd);
    } catch {
      // Already closed.
    }
  }
};

/** `fsync(2)` each unique directory in `dirPaths` so directory entries survive a crash. */
export const fsyncDirectories = (
  dirPaths: Iterable<string>,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.forEach(
    new Set(dirPaths),
    (dirPath) =>
      Effect.try({
        try: () => fsyncDirectorySync(dirPath),
        catch: (cause) =>
          PlatformError.systemError({
            _tag: "Unknown",
            module: "FileSystem",
            method: "fsyncDirectory",
            pathOrDescriptor: dirPath,
            cause,
          }),
      }),
    { discard: true },
  );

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
          const merged = Buffer.concat(chunks, total);
          return {
            bytes: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength),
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

/** Resolve an executable on `PATH` (used by `server/agents/harnesses.ts`). */
export const whichExecutable = (name: string): Effect.Effect<string | null> =>
  Effect.sync(() => (typeof Bun !== "undefined" ? Bun.which(name) : null));
