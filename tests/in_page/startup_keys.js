/* Compiled from startup_keys.ts by build/typescript.mjs; edit that file. */ /* The keys tests/e2e/browser/startup/keys.spec.ts declares in the page (keyboard.ts,
   `giveKeys`). */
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
