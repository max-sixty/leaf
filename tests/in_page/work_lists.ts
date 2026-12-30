/* The work lists the page's reading holds (the application's `effective.work_lists`):
   what waits on the user and what they have done, each row by its id and the items it
   carries besides its own. */
import { readApplication } from "/runtime/check-api.js";

type Rows = [id: string, also: string[]][];

/** Each row of Questions and of the done list, as its id and what it also carries. */
export function workLists(): { questions: Rows; done: Rows } {
  const lists = readApplication().effective.work_lists;
  const rows = (list: typeof lists.done): Rows =>
    list.map((row) => [row.id, [...row.also]]);
  return { questions: rows(lists.questions), done: rows(lists.done) };
}
