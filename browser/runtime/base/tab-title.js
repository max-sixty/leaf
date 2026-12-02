/* Compiled from tab-title.ts by build/typescript.mjs; edit that file. */ /* The tab's title: the page's authored title, with what waits on the user counted in
   front of it while it is above zero ("(2) Finish the ship review").

   The user chose this: someone waiting on the
   agent has the terminal in front of them and the page in a tab, and the favicon says
   the agent's state but not whether anything waits on them. The count is On Me's own
   (`onUserCount`, state/queue-api.js), so the tab and the panel's badge show one number.

   The authored `<title>` is never written. A revision replaces the authored head nodes
   when they differ from its source (features/version-patch.js, `activateHead`), so a prefix written
   into that node would make every revision replace it. The count lives in a second,
   runtime-marked `<title>` placed first in the head, which the browser prefers
   (`document.title` reads the first). It is placed the first time the count rises
   above zero, so a page that never waits on the user is untouched, and then stays,
   repeating the authored title at zero. The margin hears a change to the head's
   children as one that may move the page, and lays itself out again
   (annotations/annotation-overlay/margin-layout.js, `heardPage`), so a title taken
   out and put back would cost that pass each time On Me empties or fills.

   `authoredTitle()` is what other readers of "this page's title" use, packages through
   `nameOf(document)` (panel/names.js); `document.title` now says the tab's. A revision
   replaces the authored title node (features/version-patch.js, `activateHead`), which the head observer
   follows: its work is one head's, not the page's size. */

import { labelWords } from "../lib/words.js";

const TAB = document.createElement("title");
TAB.dataset.lfRuntime = "";

export const authoredTitle = (page = document) =>
  labelWords(page.head.querySelector("title:not([data-lf-runtime])")?.textContent);

let counted = 0;
let watch                          = null;

function draw() {
  if (counted <= 0 && !TAB.isConnected) return;
  const text = `${counted > 0 ? `(${counted}) ` : ""}${authoredTitle()}`.trim();
  if (TAB.textContent !== text) TAB.textContent = text;
  if (document.head.firstChild !== TAB) document.head.prepend(TAB);
}

/** Show `count` in the tab's title; a repeated reading writes nothing. */
export function paintTabTitle(count        ) {
  counted = count;
  if (!watch) {
    watch = new MutationObserver(draw);
    watch.observe(document.head, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }
  draw();
}
