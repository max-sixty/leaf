/**
 * What happened on real Leaf pages, read from their logs and the sessions that held
 * them (response-times, timeline, turn-end-budget, usage).
 */
import { Command } from "effect/cli";
import { responseTimesCommand } from "./_logs/response-times.ts";
import { timelineCommand } from "./_logs/timeline.ts";
import { turnEndBudgetCommand } from "./_logs/turn-end-budget.ts";
import { usageCommand } from "./_logs/usage.ts";

export default Command.make("logs").pipe(
  Command.withDescription(
    "What happened on real Leaf pages, read from their logs and the sessions that held them.",
  ),
  Command.withSubcommands([
    responseTimesCommand,
    timelineCommand,
    turnEndBudgetCommand,
    usageCommand,
  ]),
);
