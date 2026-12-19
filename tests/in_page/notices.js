/* Compiled from notices.ts by build/typescript.mjs; edit that file. */ /* A moment's news in the panel's seat for passing words (transport/notifications.ts,
   `notice`), said as Leaf says it. */
import { notice } from "/runtime/check-api.js";

/** Say `words` as news from the user's own act, which takes the seat. */
export function say(words        )       {
  notice(words);
}

/** Say `words` as background news, which gives the seat to the user's own and comes
 *  back once theirs has passed. */
export function sayInBackground(words        )       {
  notice(words, { background: true });
}
