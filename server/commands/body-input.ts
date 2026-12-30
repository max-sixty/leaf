/**
 * Shared CLI body reader (`--text`, `--file PATH`/`-`, or piped stdin) and JSON
 * body parser used by `thread`, `page publish`, and `data set`.
 */
import { Effect, FileSystem, Option, Result, type Stdio } from "effect";
import { readPipedStdin, systemErrorMessage } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { NO_BODY, readStdinBytes } from "../platform/util";
import { decodeUtf8Strict } from "../source/urls";

const utf8Body = (
  bytes: Uint8Array,
  source: string,
): Effect.Effect<string, RefusedError> => {
  const decoded = decodeUtf8Strict(bytes);
  return Result.isSuccess(decoded)
    ? Effect.succeed(decoded.success)
    : Effect.fail(new RefusedError({ reason: `${source} must be UTF-8` }));
};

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
      return yield* readStdinBytes.pipe(
        Effect.mapError(
          (err) =>
            new RefusedError({
              reason: `cannot read stdin: ${systemErrorMessage(err)}`,
            }),
        ),
        Effect.flatMap((bytes) => utf8Body(bytes, "stdin")),
      );
    }
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFile(file.value).pipe(
      Effect.mapError(
        (err) =>
          new RefusedError({
            reason: `cannot read ${file.value}: ${systemErrorMessage(err)}`,
          }),
      ),
      Effect.flatMap((bytes) => utf8Body(bytes, file.value)),
    );
  }
  if (Option.isSome(text)) {
    return text.value;
  }
  const piped = yield* readPipedStdin.pipe(
    Effect.mapError(
      (err) =>
        new RefusedError({ reason: `cannot read stdin: ${systemErrorMessage(err)}` }),
    ),
  );
  return piped === undefined ? undefined : yield* utf8Body(piped, "stdin");
});

/** Read and decode `data set`'s JSON value from `--text`, `--file`, or piped stdin. */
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
      JSON.parse(
        raw,
        (_key, value: unknown, context?: { readonly source?: string }) => {
          if (typeof value !== "number") return value;
          if (!Number.isFinite(value)) throw new Error("non-finite number");
          const written = context?.source ?? "";
          if (!Number.isSafeInteger(value) && /^-?\d+$/.test(written)) {
            throw new Error(
              `${written} is past 2^53, where a whole number loses digits; write it as a string`,
            );
          }
          return value;
        },
      ),
    catch: (error) => {
      const detail = error instanceof Error ? error.message : String(error);
      return new RefusedError({
        reason: `invalid JSON (${detail}); --raw stores text as it is`,
      });
    },
  });
});
