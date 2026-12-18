/* The On lists the page's reading holds (the application's `effective.on_lists`): what
   waits on the user and what they have done, each row by its id and the items it
   carries besides its own. */
import { readApplication } from "/runtime/check-api.js";

type Rows = [id: string, also: string[]][];

/** Each row of On Me and of the done list, as its id and what it also carries. */
export function onLists(): { onUser: Rows; done: Rows } {
  const lists = readApplication().effective.on_lists;
  const rows = (list: typeof lists.done): Rows =>
    list.map((row) => [row.id, [...row.also]]);
  return { onUser: rows(lists.on_user), done: rows(lists.done) };
}
