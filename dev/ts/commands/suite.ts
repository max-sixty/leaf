/**
 * The test suites: where their time goes, and which tests fail only under load. (flake,
 * profile)
 */
import { Command } from "effect/cli";
import { flakeCommand } from "./_suite/flake.ts";
import { profileCommand } from "./_suite/profile.ts";

export default Command.make("suite").pipe(
  Command.withDescription(
    "The test suites: where their time goes, and which tests fail only under load.",
  ),
  Command.withSubcommands([flakeCommand, profileCommand]),
);
