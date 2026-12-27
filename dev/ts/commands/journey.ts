/**
 * A user's journey through Leaf: run one on a real agent harness, chart past runs, hold
 * a live session open, and follow a new user's first run on a bare machine (run, chart,
 * first-run, session).
 */
import { Command } from "effect/cli";
import { chartCommand } from "./_journey/chart.ts";
import { firstRunCommand } from "./_journey/first-run.ts";
import { runCommand } from "./_journey/run.ts";
import { sessionCommand } from "./_journey/session.ts";

export default Command.make("journey").pipe(
  Command.withDescription(
    "A user's journey through Leaf: run one on a real agent harness, chart past runs, " +
      "hold a live session open, and follow a new user's first run on a bare machine.",
  ),
  Command.withSubcommands([runCommand, chartCommand, firstRunCommand, sessionCommand]),
);
