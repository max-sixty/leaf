/* Compiled from render_commands.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_commands.py does inside the page. */
import { readAtom, says } from "/runtime/widget-api.js";

/** What `shot` says whole (`says`), and for each source label it shows, its words and
 *  what it says. */
export function sourceWords(shot         )


  {
  return {
    whole: says(readAtom, shot),
    visible: [...shot.querySelectorAll(".lf-shotcap")]
      .filter((label) => label.checkVisibility())
      .map((label) => ({ text: label.textContent, said: says(readAtom, label) })),
  };
}
