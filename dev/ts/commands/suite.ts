/**
 * The Python test suite: where its time goes, which tests fail only under load, and
 * whether a branch's tests catch the bug it removes. (bugback, flake, profile)
 */
import { Command } from "effect/cli";
import { bugbackCommand } from "./_suite/bugback.ts";
import { flakeCommand } from "./_suite/flake.ts";
import { profileCommand } from "./_suite/profile.ts";

export default Command.make("suite").pipe(
  Command.withDescription(
    "The Python test suite: where its time goes, which tests fail only under load, and " +
      "whether a branch's tests catch the bug it removes.",
  ),
  Command.withSubcommands([bugbackCommand, flakeCommand, profileCommand]),
);
