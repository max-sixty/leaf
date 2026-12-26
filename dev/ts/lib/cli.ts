import { CliError } from "effect/cli";

/** Build a `CliError.UserError` with a user-facing message and optional cause. */
export const userError = (userMessage: string, cause?: unknown): CliError.UserError =>
  new CliError.UserError({ cause, userMessage });
