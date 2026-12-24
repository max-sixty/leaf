/**
 * Narrow POSIX descriptor helpers Effect's `FileSystem` does not expose.
 *
 * Keeps raw `node:fs` / `node:os` calls inside `server/platform/` so higher
 * domains use Effect's `FileSystem` and `Path` directly.
 */
import { Effect, PlatformError, Schema } from "effect";
import * as fs from "node:fs";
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

export interface AtomicAppendIo {
  readonly writeSync?: (
    fd: number,
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => number;
  readonly fsyncSync?: (fd: number) => void;
  readonly ftruncateSync?: (fd: number, len: number) => void;
}

/**
 * Append `bytes` at `offset` on an already-locked descriptor via positional
 * `pwrite` + `fsync`, rolling back via `ftruncate(fd, offset)` on any failure
 * so records land together or not at all (`event_log.append_records_unlocked`).
 */
export const appendFdAtomic = Effect.fn("fsOps.appendFdAtomic")(function* (
  fd: number,
  bytes: Uint8Array,
  offset: number,
  io?: AtomicAppendIo,
): Effect.fn.Return<void, PlatformError.PlatformError> {
  if (bytes.byteLength === 0) return;
  const writeSync = io?.writeSync ?? fs.writeSync;
  const fsyncSync = io?.fsyncSync ?? fs.fsyncSync;
  const ftruncateSync = io?.ftruncateSync ?? fs.ftruncateSync;
  yield* Effect.try({
    try: () => {
      try {
        let written = 0;
        while (written < bytes.byteLength) {
          const n = writeSync(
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
        fsyncSync(fd);
      } catch (cause) {
        ftruncateSync(fd, offset);
        throw cause;
      }
    },
    catch: (cause) => fdSystemError("append", fd, cause),
  });
});
