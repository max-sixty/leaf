/**
 * Narrow POSIX descriptor helpers Effect's `FileSystem` does not expose.
 *
 * Keeps raw `node:fs` / `node:os` calls inside `server/platform/` so higher
 * domains use Effect's `FileSystem` and `Path` directly.
 */
import { Effect, PlatformError, Schema } from "effect";
import * as fs from "node:fs";
import * as os from "node:os";
import * as tty from "node:tty";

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

/**
 * Read one UTF-8 line (or all remaining bytes on EOF without trailing newline)
 * from stdin without blocking the event loop, so concurrent fibers (such as
 * eager Chromium launch) keep running while waiting for the caller's request.
 */
export const readStdinLine: Effect.Effect<
  string | undefined,
  PlatformError.PlatformError
> = Effect.callback<string | undefined, PlatformError.PlatformError>((resume) => {
  const stdin = process.stdin;
  stdin.setEncoding("utf8");
  let buffer = "";
  let settled = false;

  const cleanup = () => {
    stdin.off("data", onData);
    stdin.off("end", onEnd);
    stdin.off("error", onError);
    stdin.pause();
  };

  const finish = (
    effect: Effect.Effect<string | undefined, PlatformError.PlatformError>,
  ) => {
    if (settled) return;
    settled = true;
    cleanup();
    resume(effect);
  };

  const onData = (chunk: string | Buffer) => {
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    const newline = buffer.indexOf("\n");
    if (newline >= 0) {
      finish(Effect.succeed(buffer.slice(0, newline).replace(/\r$/, "")));
    }
  };

  const onEnd = () => {
    const trimmed = buffer.replace(/\r$/, "");
    finish(Effect.succeed(trimmed.length > 0 ? trimmed : undefined));
  };

  const onError = (cause: unknown) => {
    finish(
      Effect.fail(
        PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "read",
          pathOrDescriptor: "stdin",
          cause,
        }),
      ),
    );
  };

  stdin.on("data", onData);
  stdin.on("end", onEnd);
  stdin.on("error", onError);
  stdin.resume();

  return Effect.sync(() => {
    settled = true;
    cleanup();
  });
});
