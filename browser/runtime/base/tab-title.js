/* Compiled from tab-title.ts by build/typescript.mjs; edit that file. */ /* The tab's title: the page's authored title, with what waits on the user counted in
   front of it while it is above zero ("(2) Finish the ship review").

   The user chose this: someone waiting on the
   agent has the terminal in front of them and the page in a tab, and the favicon says
   the agent's state but not whether anything waits on them. The count is On Me's own
   (`onUserCountAtom`, state/queue-api.js), so the tab and the panel's badge show one number.

   The authored `<title>` is never written. A revision replaces the authored head nodes
   when they differ from its source (features/version.js, `activateHead`), so a prefix written
   into that node would make every revision replace it. The count lives in a second,
   runtime-marked `<title>` placed first in the head, which the browser prefers
   (`document.title` reads the first), and which exists only while the count is above
   zero. At zero the authored title is the tab's, so a page that waits on nobody is
   untouched.

   `authoredTitle()` is what other readers of "this page's title" use, and
   `authoredTitleAtom` what one reading through `get` follows, as packages do through
   `nameOf(document)` (panel/names.js) and the tab's counted title does
   (panel/page-status.js); `document.title` now says the tab's. A revision replaces the
   authored title node (features/version.js, `activateHead`), which the atom's head
   observer follows: its work is one head's, not the page's size. */

import { Atom } from "/vendor/effect-ui.js";
import { labelWords } from "../lib/words.js";

const TAB = document.createElement("title");
TAB.dataset.lfRuntime = "";

export const authoredTitle = (page = document) =>
  labelWords(page.head.querySelector("title:not([data-lf-runtime])")?.textContent);

/** The page's authored title, as a reading through `get` follows it. The head is the
 *  document's own, which no state of Leaf's holds, so the atom watches it while a
 *  reading follows it, as Effect's window-focus atom watches the window. */
export const authoredTitleAtom = Atom.make((get) => {
  const watch = new MutationObserver(() => get.setSelf(authoredTitle()));
  watch.observe(document.head, { childList: true, characterData: true, subtree: true });
  get.addFinalizer(() => watch.disconnect());
  return authoredTitle();
});

/** The tab's title for `count` items waiting on the user and the authored `title`: the
 *  count, then the title, or null at zero, where the authored title is the tab's. */
export const countedTitle = (count        , title        ) =>
  count > 0 ? `(${count}) ${title}`.trim() : null;

/** Show `title` as the tab's, first in the head, or the authored title alone where it is
 *  null; a repeated title writes nothing. */
export function paintTabTitle(title               ) {
  if (title === null) {
    if (TAB.isConnected) TAB.remove();
    return;
  }
  if (TAB.textContent !== title) TAB.textContent = title;
  if (document.head.firstChild !== TAB) document.head.prepend(TAB);
}
