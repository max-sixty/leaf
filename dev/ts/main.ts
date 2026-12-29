/**
 * `leaf-dev`: developer commands loaded only when selected.
 *
 * Each module in `dev/ts/commands/` default-exports the command named after its file.
 * Naming one loads it alone; anything else loads them all, to list them or to refuse a
 * name that is none of them.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, Layer } from "effect";
import { CliConfig, Command, GlobalFlag } from "effect/cli";
import { preprocessCommandArgs } from "../../server/platform/cli-presenter.ts";
import { runMain } from "../../server/platform/run-main.ts";
import { separateForwarded } from "./lib/cli.ts";

type LeafDevCommand = Command.Command<
  string,
  unknown,
  {},
  unknown,
  BunServices.BunServices
>;

const args = process.argv.slice(2);
const names = readdirSync(path.join(import.meta.dirname, "commands"))
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .map((file) => file.slice(0, -".ts".length))
  .sort();
const selected = names.includes(args[0] ?? "") ? [args[0]!] : names;
const commands: ReadonlyArray<LeafDevCommand> = await Promise.all(
  selected.map(async (name) => {
    const command: LeafDevCommand = (await import(`./commands/${name}.ts`)).default;
    // The list shows a description whole where a command gives no short one.
    return command.pipe(
      Command.withShortDescription(
        command.shortDescription ?? command.description?.split("\n\n")[0] ?? "",
      ),
    );
  }),
);
const root = Command.make("leaf-dev").pipe(
  Command.withDescription("Leaf's developer tooling."),
  Command.withSubcommands(commands),
);
Command.runWith(root, { version: "" })(
  separateForwarded(root, preprocessCommandArgs(root, root, [root.name], args)),
).pipe(
  Effect.provide(
    Layer.merge(BunServices.layer, CliConfig.layer({ builtIns: [GlobalFlag.Help] })),
  ),
  runMain,
);
