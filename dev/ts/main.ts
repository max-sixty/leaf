/** Runs one command from `dev/ts/commands/`, which `dev/leaf-dev` has checked is there. */
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { CliConfig, Command, GlobalFlag } from "effect/cli";
import { preprocessCommandArgs } from "../../server/platform/cli-presenter.ts";
import { runMain } from "../../server/platform/run-main.ts";
import { loadNodeOptionRequires } from "./lib/cli.ts";

type LeafDevCommand = Command.Command<
  string,
  unknown,
  {},
  unknown,
  BunServices.BunServices
>;

const args = process.argv.slice(2);
Effect.gen(function* () {
  yield* loadNodeOptionRequires;
  const command = yield* Effect.promise(() =>
    import(`./commands/${args[0]}.ts`).then((m) => m.default as LeafDevCommand),
  );
  const root = Command.make("leaf-dev").pipe(Command.withSubcommands([command]));
  yield* Command.runWith(root, { version: "" })(
    preprocessCommandArgs(root, root, [root.name], args),
  );
}).pipe(
  Effect.provide(
    Layer.merge(BunServices.layer, CliConfig.layer({ builtIns: [GlobalFlag.Help] })),
  ),
  runMain,
);
