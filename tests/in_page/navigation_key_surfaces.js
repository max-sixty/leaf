/* Compiled from navigation_key_surfaces.ts by build/typescript.mjs; edit that file. */ /* The key tests/browser/navigation/test_key_surfaces.py gives an element of its own
   (keyboard.ts, `giveKeys`), and how often it has run. */
import { giveKeys } from "./keyboard.js";

let runs = 0;

/** Give `owner` F2 for a command that runs before the browser answers the same press
 *  (`native`). */
export function giveNativeCompanion(owner             )       {
  giveKeys(owner, {
    title: "A native companion",
    rows: [
      {
        command: "test.native-companion",
        keys: ["F2"],
        title: "Run before the browser",
        native: true,
        run: () => {
          runs += 1;
        },
      },
    ],
  });
}

/** How many times the native companion's command has run. */
export function companionRuns()         {
  return runs;
}
