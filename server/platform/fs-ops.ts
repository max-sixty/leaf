/**
 * Narrow POSIX descriptor, atomic-write, crypto, and socket helpers Effect's
 * `FileSystem` does not expose.
 *
 * Keeps raw `node:*` calls inside `server/platform/` so higher domains use
 * Effect's `FileSystem`, `Path`, and `Config` directly.
 */
import { Effect, PlatformError, Schema, type Scope } from "effect";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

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

const closeFdQuiet = (fd: number): void => {
  try {
    fs.closeSync(fd);
  } catch {
    // Descriptor already closed during unwind.
  }
};

/** Flush directory entries on `dirPath` so creates and renames survive crashes. */
const fsyncDirectorySync = (dirPath: string): void => {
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

/**
 * Durably replace `targetPath` via temp-file write + `fsync` + `rename` +
 * parent-directory `fsync` (`src/leaf/base/state.py:replace_bytes`).
 *
 * Applies `mode` (or preserves an existing regular target's permission bits
 * when `preserveMode` is set) after writing and before `fsync`.
 */
export const atomicWriteBytes = Effect.fn("fsOps.atomicWriteBytes")(function* (
  targetPath: string,
  bytes: Uint8Array,
  options?: {
    readonly mode?: number | undefined;
    readonly preserveMode?: boolean | undefined;
  },
): Effect.fn.Return<void, PlatformError.PlatformError> {
  yield* Effect.try({
    try: () => {
      const dir = path.dirname(targetPath);
      const tmpPath = path.join(dir, `.leaf-${process.pid}-${randomHex(6)}.tmp`);
      const initialMode = options?.mode ?? 0o600;
      let fd: number | undefined;
      let renamed = false;
      try {
        fd = fs.openSync(
          tmpPath,
          fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
          initialMode,
        );
        let offset = 0;
        while (offset < bytes.byteLength) {
          const written = fs.writeSync(fd, bytes, offset, bytes.byteLength - offset);
          if (written <= 0) {
            throw new Error("short write returned 0 bytes");
          }
          offset += written;
        }
        let finalMode = options?.mode;
        if (finalMode === undefined && options?.preserveMode) {
          try {
            const st = fs.lstatSync(targetPath);
            if (st.isFile()) {
              finalMode = st.mode & 0o7777;
            }
          } catch (cause) {
            if (errorCode(cause) !== "ENOENT") throw cause;
          }
        }
        if (finalMode !== undefined) {
          fs.fchmodSync(fd, finalMode);
        }
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        fs.renameSync(tmpPath, targetPath);
        renamed = true;
        fsyncDirectorySync(dir);
      } finally {
        if (fd !== undefined) closeFdQuiet(fd);
        if (!renamed) {
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // Best-effort temp cleanup.
          }
        }
      }
    },
    catch: (cause) => toPlatformError("atomicWriteBytes", targetPath, cause),
  });
});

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

/** Write all bytes to an open raw file descriptor (used by detached child handoff). */
export const writeRawFd = Effect.fnUntraced(function* (
  fd: number,
  bytes: Uint8Array,
): Effect.fn.Return<void, PlatformError.PlatformError> {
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
      catch: (cause) => toPlatformError("write", `fd:${fd}`, cause),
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
          : toPlatformError("write", fd === 1 ? "stdout" : "stderr", cause),
    });
    if (outcome._tag === "again") {
      yield* Effect.sleep("1 millis");
      continue;
    }
    offset += outcome.written;
  }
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

/** Whether `value` is a valid IPv4 or IPv6 literal address. */
export const isIpAddress = (value: string): boolean => net.isIP(value) !== 0;

const parseIpv4Octets = (
  ip: string,
): readonly [number, number, number, number] | undefined => {
  const parts = ip.split(".");
  if (parts.length !== 4) return undefined;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
};

const expandIpv6Groups = (ip: string): ReadonlyArray<number> | undefined => {
  const lower = ip.toLowerCase();
  const v4Idx = lower.lastIndexOf(":");
  let working = lower;
  let trailingV4: readonly [number, number, number, number] | undefined;
  if (v4Idx !== -1 && lower.slice(v4Idx + 1).includes(".")) {
    trailingV4 = parseIpv4Octets(lower.slice(v4Idx + 1));
    if (trailingV4 === undefined) return undefined;
    working = `${lower.slice(0, v4Idx)}:${((trailingV4[0] << 8) | trailingV4[1]).toString(16)}:${((trailingV4[2] << 8) | trailingV4[3]).toString(16)}`;
  }
  const halves = working.split("::");
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 ? missing !== 0 : missing < 0) return undefined;
  const groups = [
    ...left,
    ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => "0"),
    ...right,
  ];
  if (groups.length !== 8) return undefined;
  const parsed: Array<number> = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined;
    parsed.push(Number.parseInt(group, 16));
  }
  return parsed;
};

/**
 * Whether `host` is a loopback IP address (`127.0.0.0/8`, `::1`, or IPv4-mapped
 * `::ffff:127.0.0.0/8`). Hostnames such as `"localhost"` return `false`, matching
 * `src/leaf/base/server.py:is_loopback`.
 */
export const isLoopbackAddress = (host: string): boolean => {
  const family = net.isIP(host);
  if (family === 4) {
    const octets = parseIpv4Octets(host);
    return octets !== undefined && octets[0] === 127;
  }
  if (family === 6) {
    const groups = expandIpv6Groups(host);
    if (groups === undefined) return false;
    // ::1
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0 &&
      groups[6] === 0 &&
      groups[7] === 1
    ) {
      return true;
    }
    // ::ffff:127.0.0.0/104
    if (
      groups[0] === 0 &&
      groups[1] === 0 &&
      groups[2] === 0 &&
      groups[3] === 0 &&
      groups[4] === 0 &&
      groups[5] === 0xffff &&
      groups[6]! >> 8 === 127
    ) {
      return true;
    }
  }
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

/**
 * Attempt a bounded TCP connect to `host:port`, returning `undefined` on success
 * or the error message on failure (used by Antigravity sandbox detection).
 */
export const tcpConnectProbe = (
  host: string,
  port: number,
  timeoutMs = 1000,
): Effect.Effect<string | undefined> =>
  Effect.callback<string | undefined>((resume) => {
    let settled = false;
    const finish = (errorMessage: string | undefined) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resume(Effect.succeed(errorMessage));
    };
    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.on("connect", () => finish(undefined));
    socket.on("timeout", () => finish("connection timed out"));
    socket.on("error", (err) => finish(err.message));
    return Effect.sync(() => {
      settled = true;
      socket.destroy();
    });
  });
