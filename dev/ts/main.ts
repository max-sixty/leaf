/** Runs one command from `dev/ts/commands/`, which `dev/leaf-dev` has checked is there. */
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { CliConfig, Command, GlobalFlag } from "effect/cli";
import { preprocessCommandArgs } from "../../server/platform/cli-presenter.ts";
import { ExitStatusError } from "../../server/platform/refusals.ts";
import { runMain } from "../../server/platform/run-main.ts";

type LeafDevCommand = Command.Command<
  string,
  unknown,
  {},
  unknown,
  BunServices.BunServices
>;

const args = process.argv.slice(2);
const command: LeafDevCommand = (await import(`./commands/${args[0]}.ts`)).default;
const root = Command.make("leaf-dev").pipe(Command.withSubcommands([command]));
Command.runWith(root, { version: "" })(
  preprocessCommandArgs(root, root, [root.name], args),
).pipe(
  Effect.catchIf(
    (err): err is ExitStatusError => err instanceof ExitStatusError,
    (err) =>
      Effect.sync(() => {
        process.exitCode = err.exitCode;
      }),
  ),
  Effect.provide(
    Layer.merge(BunServices.layer, CliConfig.layer({ builtIns: [GlobalFlag.Help] })),
  ),
  runMain,
);
