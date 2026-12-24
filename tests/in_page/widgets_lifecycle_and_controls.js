/* Compiled from widgets_lifecycle_and_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/widgets/lifecycle-and-controls.spec.ts does inside the page,
   including what a diagram tells the page's scripts of a click on a named box
   (`NODE_CLICK`, with the box in its detail, `NodeClicked`, which the `lf-diagram`
   widget's module names). The page loads that module as a diagram draws, so this
   module takes only its types, which hold the name it spells here, and the detail it
   reads, to the widget's. */

import { draft } from "/runtime/widget-api.js";

/** Save `words` as the user's unsent draft for the widget `widget`'s verb `verb`, as
 *  the widget saves what the user types (`draft`). */
export function saveDraft(widget        , verb        , words        )       {
  draft(widget, verb).save(words);
}

const CLICK                    = "lf-node-click";


let clicked                 = null;

/** Hear each click a diagram tells the page's scripts of from here on: the box it
 *  names and the id of the element it goes out from. */
export function hearNodeClicks()       {
  const list          = (clicked = []);
  document.addEventListener(CLICK, (event) => {
    if (!(event instanceof CustomEvent))
      throw new Error(`${CLICK} came without its detail`);
    const { id }              = event.detail;
    list.push({ id, target: event.target instanceof Element ? event.target.id : null });
  });
}

/** Each click a diagram has told of since `hearNodeClicks`, in order. */
export function nodeClicks()          {
  if (!clicked) throw new Error("nothing hears the diagrams' clicks");
  return clicked;
}
