import fs from "node:fs";
import path from "node:path";
import { Context, DateTime, Effect, FileSystem, Option, Schema } from "effect";
import { type CliError, Command, CommandSpec } from "effect/cli";
import { DeliveryReadResultSchema } from "../../../server/commands/delivery.ts";
import { errorMessage } from "../../../server/platform/refusals.ts";
import { asUserError, tryAsync, tryUser, userError } from "./errors.ts";

export { asUserError, tryAsync, tryUser, userError };

const ForwardsOptions = Context.Reference<boolean>("leaf-dev/ForwardsOptions", {
  defaultValue: () => false,
});

/** Take the options `command` doesn't declare as operands, for one that hands them to
 *  another program. Its own options may stand before or after them. */
export const forwardsOptions = <const Name extends string, Input, E, R, ContextInput>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
): Command.Command<Name, Input, ContextInput, E, R> =>
  command.pipe(Command.annotate(ForwardsOptions, true));

/** `args`, as `preprocessCommandArgs` leaves them, with each option that a
 *  `forwardsOptions` command doesn't declare, and every operand from the first of them
 *  on, after a `--`. */
export const separateForwarded = (
  root: Command.Command.Any,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  let command = root;
  const names = [root.name];
  for (const arg of args) {
    const sub = command.subcommands
      .flatMap((group) => group.commands)
      .find(({ name }) => name === arg);
    if (sub === undefined) break;
    command = sub;
    names.push(sub.name);
  }
  if (!Context.get(command.annotations, ForwardsOptions) || args.includes("--")) {
    return args;
  }
  const spec = Option.getOrThrow(CommandSpec.resolve(root, names));
  const declared = new Set([
    "--help",
    "-h",
    ...spec.flags.map(({ name }) => `--${name}`),
  ]);
  const own: Array<string> = [];
  const forwarded: Array<string> = [];
  for (const arg of args) {
    const kept = arg.startsWith("-")
      ? declared.has(arg.split("=", 1)[0]!)
      : forwarded.length === 0;
    (kept ? own : forwarded).push(arg);
  }
  return forwarded.length === 0 ? args : [...own, "--", ...forwarded];
};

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
