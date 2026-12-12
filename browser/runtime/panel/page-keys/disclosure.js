/* Compiled from disclosure.ts by build/typescript.mjs; edit that file. */ /* What a disclosure answers to, from where the user is rather than declared per row.

   A disclosure adds ← and →, which no browser answers, so its row runs the press itself —
   through the element's own click, so keyboard and pointer stay one behaviour. They sit
   on the row that already carries Enter and Space rather than a row of their own, because
   two rows changing one thing spend two hints saying one word twice.

   Only the direction that changes something is bound: → over a shut section, ← over an
   open one, mirrored in right-to-left text, where the marker points left. So every key a
   surface names is a key that works, and the row's one word covers the keys it binds.

   `DISCLOSE` answers that for the control the user is on, and the page's one row over
   every disclosure reads it (page.js), a widget's among them, so a widget declares no row
   for its own. A disclosure in Leaf's chrome, such as one in a widget a Thread reply
   holds, keeps the platform's pair alone.

   One row covers both spellings (dom/keyboard/text-entry.ts, `DISCLOSURE`), because a
   user on a settled group cannot see which of the two they are on. A widget keeping the
   pattern is covered by keeping it rather than by being named. Which way a disclosure
   stands, and which way its words run, are facts of where the user is
   (dom/keyboard/key-location.ts), which follows its attribute as it toggles. */
import { arrowsFor, PRESS } from "../../lib/keys.js";


/** The keys the disclosure the user is on answers. One in Leaf's chrome (`chrome`) keeps
 *  the platform's pair. */
export const DISCLOSE = (
  { expanded, rtl }                        ,
  chrome         ,
)                    => {
  if (expanded === null || chrome) return PRESS;
  const [back, ahead] = arrowsFor(rtl);
  return [...PRESS, expanded ? back : ahead];
};
