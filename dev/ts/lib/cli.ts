import fs from "node:fs";
import path from "node:path";
import { DateTime, Effect, FileSystem, Schema } from "effect";
import { CliError } from "effect/cli";
import { DeliveryReadResultSchema } from "../../../server/commands/delivery.ts";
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

/** Decode a JSON string against an Effect Schema synchronously, throwing `CliError.UserError`. */
export const decodeJsonSync = <
  S extends Schema.Top & { readonly DecodingServices: never },
>(
  schema: S,
  text: string,
  label?: string,
): S["Type"] => {
  try {
    return Schema.decodeSync(Schema.fromJsonString(schema))(text);
  } catch (err) {
    throw userError(label ? `${label}: ${errorMessage(err)}` : errorMessage(err), err);
  }
};

/** Decode a JSON string against an Effect Schema into `CliError.UserError`. */
export const decodeJson = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  text: string,
  label?: string,
): Effect.Effect<S["Type"], CliError.UserError> =>
  tryUser(() => decodeJsonSync(schema, text, label));

const DeliveryOutputSchema = Schema.Struct({
  ...DeliveryReadResultSchema.fields,
  batches: Schema.Array(
    Schema.Struct({
      events: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          text: Schema.optionalKey(Schema.String),
          answer: Schema.optionalKey(Schema.Struct({ ref: Schema.String })),
        }),
      ),
    }),
  ),
});

export const decodeDeliveryJsonSync = (text: string) =>
  decodeJsonSync(DeliveryOutputSchema, text, "delivery JSON");

export const decodeDeliveryJson = (
  text: string,
  label = "delivery JSON",
): Effect.Effect<typeof DeliveryOutputSchema.Type, CliError.UserError> =>
  decodeJson(DeliveryOutputSchema, text, label);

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
