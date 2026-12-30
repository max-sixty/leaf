/* Compiled from paper.ts by build/typescript.mjs; edit that file. */ /* Whether the page is on paper: the one reading of the print media query that every
   reader of it shares, so the annotations that stand as the screen last showed them
   while the page prints and a widget measured afresh once the page is back on screen
   agree on when printing begins and ends. */
import { Atom } from "/vendor/effect-ui.js";

const queries = new WeakMap                        ();
const printQuery = () => {
  let query = queries.get(window);
  if (!query) queries.set(window, (query = matchMedia("print")));
  return query;
};

/** The print media query, whose `change` says the page went to paper or came back. */
export const paper = {
  get matches() {
    return printQuery().matches;
  },
  addEventListener: (...args                                                ) =>
    printQuery().addEventListener(...args),
  removeEventListener: (...args                                                   ) =>
    printQuery().removeEventListener(...args),
};

/** Whether the page is printing, read through `get`, so a reading follows it. */
export const onPaper = Atom.make((get) => {
  const query = printQuery();
  const changed = () => Atom.batch(() => get.setSelf(query.matches));
  query.addEventListener("change", changed);
  get.addFinalizer(() => query.removeEventListener("change", changed));
  return query.matches;
});
