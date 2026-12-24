/**
 * Narrow POSIX descriptor, atomic-write, crypto, and socket helpers Effect's
 * `FileSystem` does not expose.
 *
 * Keeps raw `node:*` calls inside `server/platform/` so higher domains use
 * Effect's `FileSystem`, `Path`, and `Config` directly.
 */
import { Config, Effect, Option, PlatformError, Schema, type Scope } from "effect";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as tty from "node:tty";

export class BrokenPipeError extends Schema.TaggedError<
  BrokenPipeError,
  { readonly brand: unique symbol }
>()("BrokenPipeError", {
  message: Schema.String,
}) {}

const textEncoder = new TextEncoder();

const LOOPBACK_BLOCKS = new net.BlockList();
LOOPBACK_BLOCKS.addSubnet("127.0.0.0", 8, "ipv4");
LOOPBACK_BLOCKS.addAddress("::1", "ipv6");
LOOPBACK_BLOCKS.addSubnet("::ffff:127.0.0.0", 104, "ipv6");

export const errorCode = (cause: unknown): string | undefined =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  typeof (cause as { code?: unknown }).code === "string"
    ? (cause as { code: string }).code
    : undefined;

const toPlatformError = (
  method: string,
  pathOrDescriptor: string,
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

export const homeDir = (): string => os.homedir();

export const randomHex = (byteLength: number): string =>
  crypto.randomBytes(byteLength).toString("hex");

export const randomBase64Url = (byteLength: number): string =>
  crypto.randomBytes(byteLength).toString("base64url");

/** Constant-time UTF-8 string comparison for bearer/bridge token verification. */
export const timingSafeEqualString = (left: string, right: string): boolean => {
  const leftBuf = textEncoder.encode(left);
  const rightBuf = textEncoder.encode(right);
  if (leftBuf.byteLength !== rightBuf.byteLength) return false;
  return crypto.timingSafeEqual(leftBuf, rightBuf);
};

/** POSIX single-quote shell escaping matching Python's `shlex.quote`. */
export const shellQuote = (value: string): string => {
  if (value.length === 0) return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
};

export const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Descriptor already closed during unwind.
  }
};

/** Flush directory entries on `dirPath` so creates and renames survive crashes. */
export const fsyncDirectorySync = (dirPath: string): void => {
  const dirFd = fs.openSync(
    dirPath,
    fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0),
  );
  try {
    fs.fsyncSync(dirFd);
  } finally {
    closeFdQuiet(dirFd);
  }
};

/** Synchronously write every byte of `bytes` to `fd` starting at offset 0. */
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
): void => {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const written = writeFn(fd, bytes, offset, bytes.byteLength - offset, offset);
    if (written <= 0) {
      throw new Error("short write returned 0 bytes");
    }
    offset += written;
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
        catch: (cause) => toPlatformError("fsyncDirectory", dirPath, cause),
      }),
    { discard: true },
  );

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
          if (code === "EAGAIN" || code === "EWOULDBLOCK") {
            return { _tag: "again" };
          }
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

/** Close a raw POSIX file descriptor, ignoring `EBADF` if already closed. */
export const closeFd = (fd: number): Effect.Effect<void> =>
  Effect.sync(() => closeFdQuiet(fd));

/**
 * Write one UTF-8 line directly to fd 1 (stdout) or fd 2 (stderr), flushing
 * immediately and surfacing `EPIPE` as `BrokenPipeError`.
 *
 * Synchronous fd writes stay required because `runMain` exits explicitly via
 * `process.exit`, which truncates buffered `process.stdout` writes past 64 KiB
 * on Bun; they also surface `EPIPE` uniformly across Bun 1.3.5 and 1.4.5.
 */
export const writeFdLine = (
  fd: 1 | 2,
  line: string,
): Effect.Effect<void, BrokenPipeError | PlatformError.PlatformError> =>
  writeRawFd(fd, textEncoder.encode(`${line}\n`), fd === 1 ? "stdout" : "stderr");

/** Whether fd 1 (stdout) is attached to a terminal (`tty.isatty(1)`). */
export const stdoutIsTty: Effect.Effect<boolean> = Effect.sync(() => tty.isatty(1));

/** Whether fd 0 (stdin) is attached to a terminal (`tty.isatty(0)`). */
const stdinIsTty: Effect.Effect<boolean> = Effect.sync(() => tty.isatty(0));

/** Read all UTF-8 text from fd 0 (stdin). */
export const readStdin: Effect.Effect<string, PlatformError.PlatformError> = Effect.try(
  {
    try: () => fs.readFileSync(0, "utf8"),
    catch: (cause) => toPlatformError("readStdin", "stdin", cause),
  },
);

/** Read piped stdin when fd 0 is not a TTY; returns `undefined` on a TTY or empty input. */
export const readPipedStdin: Effect.Effect<
  string | undefined,
  PlatformError.PlatformError
> = Effect.gen(function* () {
  if (yield* stdinIsTty) return undefined;
  const text = yield* readStdin;
  return text.length > 0 ? text : undefined;
});

/**
 * Canonical exponential backoff ladder (`src/leaf/base/detached.py:retry_delay`):
 * 1s, 2s, 4s, 8s, 16s capped at 16s.
 */
export const retryDelaySeconds = (attempt: number): number =>
  Math.min(16, 2 ** Math.max(0, attempt - 1));

/**
 * Scan `filePath` for complete UTF-8 lines containing literal `marker`, oldest
 * first, returning `[]` on missing or unreadable files (`harnesses/base.py:lines_holding`).
 */
export const linesHolding = (
  filePath: string,
  marker: string,
): Effect.Effect<ReadonlyArray<string>> =>
  Effect.sync(() => {
    if (marker.length === 0) return [];
    let data: Buffer;
    try {
      data = fs.readFileSync(filePath);
    } catch {
      return [];
    }
    const needle = Buffer.from(marker, "utf8");
    const lines: Array<string> = [];
    let at = 0;
    while (at < data.byteLength) {
      const hit = data.indexOf(needle, at);
      if (hit === -1) break;
      const prevNl = data.lastIndexOf(0x0a, hit);
      const start = prevNl === -1 ? 0 : prevNl + 1;
      const nextNl = data.indexOf(0x0a, hit);
      const end = nextNl === -1 ? data.byteLength : nextNl;
      at = end + 1;
      lines.push(data.subarray(start, end).toString("utf8"));
    }
    return lines;
  });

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

/** Whether `filePath` exists and is executable by this user (`os.access(p, X_OK)`). */
export const isExecutable = (filePath: string): Effect.Effect<boolean> =>
  Effect.sync(() => {
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
      return fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  });

/** Locate an executable on `pathEnv` (`PATH` entries separated by `path.delimiter`). */
export const findOnPath = (
  command: string,
  pathEnv: string | undefined,
): Effect.Effect<string | undefined> =>
  Effect.sync(() => {
    if (!pathEnv) return undefined;
    for (const dir of pathEnv.split(path.delimiter)) {
      if (!dir) continue;
      const candidate = path.join(dir, command);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        continue;
      }
    }
    return undefined;
  });

/** Locate an executable on the ambient `PATH`. */
export const findExecutable = (command: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String("PATH")).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
    Effect.flatMap((pathEnv) => findOnPath(command, Option.getOrUndefined(pathEnv))),
  );

/** Whether the host platform is macOS (`darwin`). */
export const isDarwin: boolean = process.platform === "darwin";

/** Whether `value` is a valid IPv4 or IPv6 literal address. */
export const isIpAddress = (value: string): boolean => net.isIP(value) !== 0;

/**
 * Whether `host` is a loopback IP address (`127.0.0.0/8`, `::1`, or IPv4-mapped
 * `::ffff:127.0.0.0/8`). Hostnames such as `"localhost"` return `false`, matching
 * `src/leaf/base/server.py:is_loopback`.
 */
export const isLoopbackAddress = (host: string): boolean => {
  const family = net.isIP(host);
  if (family === 4) return LOOPBACK_BLOCKS.check(host, "ipv4");
  if (family === 6) return LOOPBACK_BLOCKS.check(host, "ipv6");
  return false;
};

/**
 * Send UTF-8 frames over a Unix domain stream socket with a bounded timeout,
 * returning whether the peer accepted the bytes (`message_claude_code_session`).
 */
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
