/**
 * The one error a `leaf-dev` command shows its user, and the ways to raise it.
 *
 * Node loads this module for the eval judges (`harnesses/ask.ts`), so it reaches only
 * modules that name no `Bun` global or `bun:*` import and spell out their imports'
 * extensions.
 */
import { Effect } from "effect";
import { CliError } from "effect/cli";
import { errorMessage } from "../../../server/platform/refusals.ts";

/** Build a `CliError.UserError` with a user-facing message and optional cause. */
export const userError = (userMessage: string, cause?: unknown): CliError.UserError =>
  new CliError.UserError({ cause, userMessage });

/** Convert any error into a `CliError.UserError`, preserving existing user errors. */
export const asUserError = (cause: unknown): CliError.UserError =>
  cause instanceof CliError.UserError ? cause : userError(errorMessage(cause), cause);

export const tryUser = <A>(fn: () => A): Effect.Effect<A, CliError.UserError> =>
  Effect.try({ try: fn, catch: asUserError });

export const tryAsync = <A>(
  fn: () => Promise<A>,
): Effect.Effect<A, CliError.UserError> =>
  Effect.tryPromise({ try: fn, catch: asUserError });

export const requireValue = <T>(
  value: T | null | undefined | false,
  message: string,
): Effect.Effect<T, CliError.UserError> =>
  value ? Effect.succeed(value) : Effect.fail(userError(message));

export const checkFlag = (
  condition: boolean,
  message: string,
): Effect.Effect<void, CliError.UserError> =>
  condition ? Effect.void : Effect.fail(userError(message));
