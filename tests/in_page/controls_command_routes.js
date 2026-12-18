/* Compiled from controls_command_routes.ts by build/typescript.mjs; edit that file. */ /* The keys tests/journeys/controls/test_command_routes.py gives the scope around its
   probe widget (keyboard.ts, `giveKeys`), and how often they have run. */
import { giveKeys } from "./keyboard.js";

let runs = 0;

/** Give `element`, which stands around the probe widget, a command of its own by `1`,
 *  as the widget's own answers take. */
export function giveOuterDigit(element             )       {
  giveKeys(element, {
    title: "Outside the widget",
    rows: [
      {
        command: "probe.outer",
        keys: ["1"],
        title: "Apply the outer action",
        run: () => {
          runs += 1;
        },
      },
    ],
  });
}

/** How many times the outer command has run. */
export function outerRuns()         {
  return runs;
}
