/** Shared CLI body reader (`--text` or stdin) and JSON body parser. */
import { Effect, Option, Result, type Stdio } from "effect";
import { readPipedStdin, systemErrorMessage } from "../platform/fs-ops";
import { RefusedError } from "../platform/refusals";
import { NO_BODY } from "../platform/util";
import { decodeUtf8Strict } from "../source/urls";

/**
 * Read a command body from `--text`, or else from a pipe or a file on stdin. No option
 * names a file, so the rules a harness keeps about the files a command reads, which it
 * applies to the shell's `< PATH`, cover every file that reaches a page this way.
 */
export const readBodyInput = Effect.fn("cli.readBodyInput")(function* (
  text: Option.Option<string>,
): Effect.fn.Return<string | undefined, RefusedError, Stdio.Stdio> {
  if (Option.isSome(text)) return text.value;
  const piped = yield* readPipedStdin.pipe(
    Effect.mapError(
      (err) =>
        new RefusedError({ reason: `cannot read stdin: ${systemErrorMessage(err)}` }),
    ),
  );
  if (piped === undefined) return undefined;
  const decoded = decodeUtf8Strict(piped);
  if (Result.isSuccess(decoded)) return decoded.success;
  return yield* new RefusedError({ reason: "stdin must be UTF-8" });
});

/** Read and decode `data set`'s JSON value from `--text` or stdin. */
export const parseJsonBody = Effect.fn("cli.parseJsonBody")(function* (
  text: Option.Option<string>,
): Effect.fn.Return<unknown, RefusedError, Stdio.Stdio> {
  const raw = yield* readBodyInput(text);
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
