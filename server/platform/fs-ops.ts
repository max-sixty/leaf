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

/**
 * Read the entire file behind an open descriptor from position 0 without
 * advancing its seek offset.
 */
export const readFdAll = Effect.fn("fsOps.readFdAll")(function* (
  fd: number,
): Effect.fn.Return<Uint8Array, PlatformError.PlatformError> {
  return yield* Effect.try({
    try: () => {
      const size = fs.fstatSync(fd).size;
      if (size === 0) return new Uint8Array(0);
      const chunks: Array<Uint8Array> = [];
      let total = 0;
      let pos = 0;
      const initial = new Uint8Array(size);
      while (pos < size) {
        const n = fs.readSync(fd, initial, pos, size - pos, pos);
        if (n === 0) break;
        pos += n;
      }
      if (pos < size) {
        return initial.subarray(0, pos);
      }
      chunks.push(initial);
      total = pos;
      // Handle rare growth beyond initial stat size while reading.
      const extra = new Uint8Array(8192);
      while (true) {
        const n = fs.readSync(fd, extra, 0, extra.byteLength, pos);
        if (n === 0) break;
        chunks.push(extra.slice(0, n));
        pos += n;
        total += n;
      }
      if (chunks.length === 1) return chunks[0]!;
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return merged;
    },
    catch: (cause) => fdSystemError("read", fd, cause),
  });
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
        try {
          ftruncateSync(fd, offset);
        } catch {
          // Best-effort rollback on failed write/fsync.
        }
        throw cause;
      }
    },
    catch: (cause) => fdSystemError("append", fd, cause),
  });
});

const NEWLINE_BYTE = new Uint8Array([0x0a]);

/**
 * Append a trailing LF byte at `existing.byteLength` on an already-locked
 * descriptor when `existing` is non-empty and does not end with LF, returning
 * the repaired byte buffer without re-reading the file.
 */
export const ensureTrailingNewlineFd = Effect.fn("fsOps.ensureTrailingNewlineFd")(
  function* (
    fd: number,
    existing: Uint8Array,
    io?: AtomicAppendIo,
  ): Effect.fn.Return<Uint8Array, PlatformError.PlatformError> {
    if (existing.byteLength === 0 || existing[existing.byteLength - 1] === 0x0a) {
      return existing;
    }
    yield* appendFdAtomic(fd, NEWLINE_BYTE, existing.byteLength, io);
    const repaired = new Uint8Array(existing.byteLength + 1);
    repaired.set(existing, 0);
    repaired[existing.byteLength] = 0x0a;
    return repaired;
  },
);
