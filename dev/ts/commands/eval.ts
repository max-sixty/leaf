/** The eval catalog: run it through Promptfoo, and render its runs as a Leaf page. (run,
 *  report) */
import { Command } from "effect/cli";
import { evalReportCommand } from "./_eval/report.ts";
import { evalRunCommand } from "./_eval/run.ts";

export default Command.make("eval").pipe(
  Command.withDescription(
    "The eval catalog: run it through Promptfoo, and render its runs as a Leaf page.",
  ),
  Command.withSubcommands([evalRunCommand, evalReportCommand]),
);
