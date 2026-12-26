import fs from "node:fs";
import path from "node:path";
import { DateTime, Effect, FileSystem } from "effect";
import { CliError } from "effect/cli";
import { errorMessage } from "../../../server/platform/refusals.ts";

/** Build a `CliError.UserError` with a user-facing message and optional cause. */
export const userError = (userMessage: string, cause?: unknown): CliError.UserError =>
  new CliError.UserError({ cause, userMessage });

/** Convert any error into a `CliError.UserError`, preserving existing user errors. */
export const asUserError = (cause: unknown): CliError.UserError =>
  cause instanceof CliError.UserError ? cause : userError(errorMessage(cause), cause);

/** Human-readable error text for `CliError.UserError` or any other failure value. */
export const userErrorMessage = (error: unknown): string =>
  error instanceof CliError.UserError
    ? (error.userMessage ?? error.message)
    : errorMessage(error);

export const tryUser = <A>(fn: () => A): Effect.Effect<A, CliError.UserError> =>
  Effect.try({ try: fn, catch: asUserError });

export const tryAsync = <A>(
  fn: () => Promise<A>,
): Effect.Effect<A, CliError.UserError> =>
  Effect.tryPromise({ try: fn, catch: asUserError });

/** Allocate one evidence directory named `run-YYYYMMDD-HHMMSS-…` under `parent`. */
export const evidenceDirectory = Effect.fn("dev.evidenceDirectory")(function* (
  parent: string,
) {
  const stamp = DateTime.formatLocal(DateTime.nowUnsafe(), {
    locale: "sv",
    dateStyle: "short",
    timeStyle: "medium",
  });
  return yield* tryUser(() => {
    fs.mkdirSync(parent, { recursive: true });
    const name = stamp.replace(/[-:]/g, "").replace(" ", "-");
    return fs.mkdtempSync(path.join(parent, `run-${name}-`));
  });
});

/** Allocate one invocation's evidence dir named `run-YYYYMMDD-HHMMSS-…`, and a scratch
 * directory in it that is removed when the scope closes. */
export const runDirectory = Effect.fn("dev.runDirectory")(function* (
  root: string,
  command: string,
) {
  const outDir = yield* evidenceDirectory(path.join(root, ".tmp", command));
  const files = yield* FileSystem.FileSystem;
  const scratch = yield* files
    .makeTempDirectoryScoped({ directory: outDir, prefix: "work-" })
    .pipe(Effect.mapError(asUserError));
  return { outDir, scratch };
});
