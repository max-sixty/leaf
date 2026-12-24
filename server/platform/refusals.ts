/**
 * Canonical Leaf refusal contract (`src/leaf/base/refusals.py`,
 * `src/leaf/base/output_streams.py`).
 */
import { Config, Effect, Option, Schema } from "effect";
import { stdoutStderrApart } from "./fs-ops";

export interface RefusalJson {
  readonly error: string;
  readonly findings: ReadonlyArray<unknown>;
  readonly usage?: string | undefined;
}

export class RefusedError extends Schema.TaggedError<
  RefusedError,
  { readonly brand: unique symbol }
>()("RefusedError", {
  reason: Schema.String,
  findings: Schema.optional(Schema.Array(Schema.Unknown)),
  exitCode: Schema.optional(Schema.Int),
}) {
  override get message(): string {
    return this.reason;
  }
}

/**
 * Quiet non-zero process exit for a command whose output already carried the
 * result (such as a check report or a package script's own status).
 */
export class ExitStatusError extends Schema.TaggedError<
  ExitStatusError,
  { readonly brand: unique symbol }
>()("ExitStatusError", {
  exitCode: Schema.Int,
}) {}

export const toRefusalJson = (refusal: RefusedError): RefusalJson => ({
  error: refusal.reason,
  findings: refusal.findings ?? [],
});

/**
 * Env variable set by a relaying parent (bridge or MCP tool) to `"1"` or `"0"`:
 * whether the caller's stderr goes somewhere its stdout doesn't.
 */
export const STDERR_APART_ENV = "LEAF_STDERR_APART";

/**
 * Determine whether this command's stderr goes somewhere its stdout doesn't
 * (`src/leaf/base/output_streams.py:stderr_apart`): checks `LEAF_STDERR_APART`
 * first via Effect `Config`, falling back to `fstat` `(dev, ino)` comparison of
 * fd 1 and fd 2.
 */
export const detectStderrApart: Effect.Effect<boolean> = Effect.gen(function* () {
  const relayed = yield* Config.option(Config.String(STDERR_APART_ENV)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  if (Option.isSome(relayed)) {
    return relayed.value === "1";
  }
  return yield* stdoutStderrApart;
});
