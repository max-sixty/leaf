/**
 * Shared CLI body reader (`--text`, `--file PATH`/`-`, or piped stdin) and JSON
 * body parser used by `thread`, `page stamp`, and `data set`.
 */
import { Effect, FileSystem, Option, type Stdio } from "effect";
import { readPipedStdin } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { NO_BODY, readStdin } from "../platform/util";

/**
 * Read a command body from `--text`, `--file` (`-` for stdin), or piped stdin,
 * refusing when both `--text` and `--file` are passed.
 */
export const readBodyInput = Effect.fn("cli.readBodyInput")(function* (
  text: Option.Option<string>,
  file: Option.Option<string>,
): Effect.fn.Return<
  string | undefined,
  RefusedError,
  FileSystem.FileSystem | Stdio.Stdio
> {
  if (Option.isSome(text) && Option.isSome(file)) {
    return yield* new RefusedError({
      reason: "give the body as --text or --file, not both",
      exitCode: 2,
    });
  }
  if (Option.isSome(file)) {
    if (file.value === "-") {
      return yield* readStdin.pipe(
        Effect.mapError(
          (err) => new RefusedError({ reason: `cannot read stdin: ${err.message}` }),
        ),
      );
    }
    const fs = yield* FileSystem.FileSystem;
    return yield* fs
      .readFileString(file.value)
      .pipe(
        Effect.mapError(
          (err) =>
            new RefusedError({ reason: `cannot read ${file.value}: ${err.message}` }),
        ),
      );
  }
  if (Option.isSome(text)) {
    return text.value;
  }
  const piped = yield* readPipedStdin.pipe(
    Effect.mapError(
      (err) => new RefusedError({ reason: `cannot read stdin: ${err.message}` }),
    ),
  );
  return piped !== undefined && piped.length > 0 ? piped : undefined;
});

/** Read and decode a required JSON value from `--text`, `--file`, or piped stdin. */
export const parseJsonBody = Effect.fn("cli.parseJsonBody")(function* (
  text: Option.Option<string>,
  file: Option.Option<string>,
): Effect.fn.Return<unknown, RefusedError, FileSystem.FileSystem | Stdio.Stdio> {
  const raw = yield* readBodyInput(text, file);
  if (raw === undefined || raw.trim().length === 0) {
    return yield* new RefusedError({ reason: `no JSON given (${NO_BODY})` });
  }
  return yield* Effect.try({
    try: (): unknown =>
      JSON.parse(raw, (_key, value: unknown) => {
        if (typeof value === "number" && !Number.isFinite(value)) {
          throw new Error("non-finite number");
        }
        return value;
      }),
    catch: (error) => {
      const detail = error instanceof Error ? error.message : String(error);
      return new RefusedError({ reason: `invalid JSON (${detail})` });
    },
  });
});
