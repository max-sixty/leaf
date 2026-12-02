/* Compiled from control-labels.ts by build/typescript.mjs; edit that file. */ /* Leaf's search field; an ordinary host needs no page services to build one. Which
   kind of word a label is, and the markers that say so, is base/ui-marks.js's. */
import { offerElement, searchFieldMarks } from "../lib/controls.js";
import { keepFieldKeys } from "../base/field-keys.js";



// Runtime searches share a light-DOM frame (`.lf-search-field`) holding a native
// `<input type="search">`, a Clear button when non-empty, and any trailing reading such
// as a match count. Keys typed into the field stop at it (base/field-keys.js). The marks
// are the library's (`searchFieldMarks`, lib/controls.js): an Effect UI view draws the
// wrapper and input from them and passes the input to `asSearchField` from a Mount, as
// the Page Map does (panel/page-map-dialog.ts); `searchField` builds a standalone input
// for surfaces whose own frame surrounds it (such as the floating panel's page search).

/** Keep keys typed into a search field with Leaf (base/field-keys.js). */
export function asSearchField                       (field   )    {
  keepFieldKeys(field);
  return field;
}

export function searchField(cls        , options               )                   {
  const { input } = searchFieldMarks(cls, options);
  const field = document.createElement("input");
  for (const [name, value] of Object.entries(input)) field.setAttribute(name, value);
  offerElement(field, `${input.class} ${cls}`);
  return asSearchField(field);
}
