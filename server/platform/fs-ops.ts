/**
 * Narrow POSIX descriptor helpers Effect's `FileSystem` does not expose.
 *
 * Keeps raw `node:fs` / `node:os` calls inside `server/platform/` so higher
 * domains use Effect's `FileSystem` and `Path` directly.
 */
import { Effect, PlatformError, Schema } from "effect";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";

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

export const homeDir = (): string => os.homedir();

/**
 * Write one UTF-8 line directly to fd 1 (stdout) or fd 2 (stderr), flushing
 * immediately and surfacing `EPIPE` as `BrokenPipeError`.
 *
 * Bun 1.3.5 silently swallows `EPIPE` on `process.stdout` whereas Bun 1.4.5
 * reports it; this helper can go once the Bun pin moves.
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

/** Synchronously `fsync(2)` a directory descriptor so creates and renames survive crash. */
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

/** `fsync(2)` `dirPath`, so a create or rename in it survives a crash. */
export const fsyncDirectory = (
  dirPath: string,
): Effect.Effect<void, PlatformError.PlatformError> =>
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
  });

/**
 * Probe whether a loopback TCP endpoint accepts a connection within `timeoutMs`.
 * Returns `undefined` when reachable, or the failure message string otherwise.
 */
export const probeTcpConnect = (
  host: string,
  port: number,
  timeoutMs: number,
): Effect.Effect<string | undefined> =>
  Effect.callback<string | undefined>((resume) => {
    const socket = net.createConnection({ host, port });
    const finish = (result: string | undefined) => {
      socket.destroy();
      resume(Effect.succeed(result));
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(undefined));
    socket.once("timeout", () => finish("timed out"));
    socket.once("error", (err) => finish(err.message));
    return Effect.sync(() => socket.destroy());
  });
