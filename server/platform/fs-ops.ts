/**
 * Narrow POSIX descriptor helpers Effect's `FileSystem` does not expose.
 *
 * Keeps raw `node:fs` / `node:os` / `node:util` calls inside `server/platform/`
 * so higher domains use Effect's `FileSystem` and `Path` directly.
 */
import { Effect, PlatformError, Schema } from "effect";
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
      // Descriptor already closed during unwind.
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

/** Resolve an executable on `PATH`. */
export const whichExecutable = (name: string): Effect.Effect<string | null> =>
  Effect.sync(() => (typeof Bun !== "undefined" ? Bun.which(name) : null));

/** Synchronously close a raw POSIX file descriptor, ignoring errors. */
export const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Already closed.
  }
};

/** Write `bytes` completely to a raw POSIX descriptor (for detached answer pipes). */
export const writeRawFdAll = (fd: number, bytes: Uint8Array): void => {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = fs.writeSync(fd, bytes, offset, bytes.byteLength - offset);
    if (written <= 0) throw new Error("short write returned 0 bytes");
    offset += written;
  }
};

/** Truncate, write `payload`, and fsync a held lease descriptor (`server.lock`). */
export const writeLeaseFd = (
  fd: number,
  payload: string,
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.try({
    try: () => {
      const bytes = textEncoder.encode(payload);
      fs.ftruncateSync(fd, 0);
      let offset = 0;
      while (offset < bytes.byteLength) {
        const written = fs.writeSync(
          fd,
          bytes,
          offset,
          bytes.byteLength - offset,
          offset,
        );
        if (written <= 0) throw new Error("short write returned 0 bytes");
        offset += written;
      }
      fs.fsyncSync(fd);
    },
    catch: (cause) => fdSystemError("writeLease", fd, cause),
  });

/** Account home directory from passwd (`os.userInfo().homedir`), ignoring `HOME` overrides. */
export const accountHomeDir = (): string => {
  try {
    return os.userInfo().homedir;
  } catch {
    return os.homedir();
  }
};

/** Append bytes to a held lock descriptor at its current end and flush (for observations). */
export const appendAndStatFd = (
  fd: number,
  bytes: Uint8Array,
): Effect.Effect<
  { readonly size: bigint; readonly mtimeMs: number },
  PlatformError.PlatformError
> =>
  Effect.try({
    try: () => {
      const before = fs.fstatSync(fd, { bigint: true });
      let offset = 0;
      while (offset < bytes.byteLength) {
        const n = fs.writeSync(
          fd,
          bytes,
          offset,
          bytes.byteLength - offset,
          Number(before.size) + offset,
        );
        if (n <= 0) throw new Error("short write returned 0 bytes");
        offset += n;
      }
      const after = fs.fstatSync(fd, { bigint: true });
      return { size: after.size, mtimeMs: Number(after.mtimeNs / 1_000_000n) };
    },
    catch: (cause) => fdSystemError("appendAndStatFd", fd, cause),
  });

/** `fstat` one raw file descriptor (for observations rotation checks). */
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
