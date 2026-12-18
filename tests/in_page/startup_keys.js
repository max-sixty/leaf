/* Compiled from startup_keys.ts by build/typescript.mjs; edit that file. */ /* The keys tests/browser/startup/test_keys.py declares in the page (keyboard.ts,
   `giveKeys`). */
import { readApplication } from "/runtime/check-api.js";
import { giveKeys } from "./keyboard.js";

/** Give `element` a row the browser answers, under the heading a draft's scope uses,
 *  as a project widget declaring there would. */
export function declareUnderDraftHeading(element             )       {
  giveKeys(element, {
    title: "On a draft",
    rows: [
      {
        command: "test.project-widget",
        keys: ["F2"],
        does: "browser",
        title: "a project widget using the same heading",
      },
    ],
  });
}

/** Where the application stands in taking in the page's state (state/semantic-state.ts,
 *  `readApplication`): waiting, or the phase it has reached. */
export function applicationPhase()         {
  return readApplication().phase;
}
