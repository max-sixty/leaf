/* Compiled from work_lists.ts by build/typescript.mjs; edit that file. */ /* The work lists the page's reading holds (the application's `effective.work_lists`):
   what waits on the user and what they have done, each row by its id and the items it
   carries besides its own. */
import { readApplication } from "/runtime/check-api.js";



/** Each row of Questions and of the done list, as its id and what it also carries. */
export function workLists()                                  {
  const lists = readApplication().effective.work_lists;
  const rows = (list                   )       =>
    list.map((row) => [row.id, [...row.also]]);
  return { questions: rows(lists.questions), done: rows(lists.done) };
}
