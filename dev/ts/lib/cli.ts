import { CliError } from "effect/cli";
import { errorMessage } from "../../../server/platform/refusals.ts";

/** Build a `CliError.UserError` with a user-facing message and optional cause. */
export const userError = (userMessage: string, cause?: unknown): CliError.UserError =>
  new CliError.UserError({ cause, userMessage });

/** Convert any error into a `CliError.UserError`, preserving existing user errors. */
export const asUserError = (cause: unknown): CliError.UserError =>
  cause instanceof CliError.UserError ? cause : userError(errorMessage(cause), cause);
