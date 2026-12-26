/** Runs one command from `dev/ts/commands/`, which `dev/leaf-dev` has checked is there. */
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { CliConfig, Command, GlobalFlag } from "effect/cli";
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
Command.runWith(root, { version: "" })(args).pipe(
  Effect.provide(
    Layer.merge(BunServices.layer, CliConfig.layer({ builtIns: [GlobalFlag.Help] })),
  ),
  runMain,
);
