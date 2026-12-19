/* Compiled from on_lists.ts by build/typescript.mjs; edit that file. */ /* The On lists the page's reading holds (the application's `effective.on_lists`): what
   waits on the user and what they have done, each row by its id and the items it
   carries besides its own. */
import { readApplication } from "/runtime/check-api.js";



/** Each row of On Me and of the done list, as its id and what it also carries. */
export function onLists()                               {
  const lists = readApplication().effective.on_lists;
  const rows = (list                   )       =>
    list.map((row) => [row.id, [...row.also]]);
  return { onUser: rows(lists.on_user), done: rows(lists.done) };
}
