/* Compiled from control-labels.ts by build/typescript.mjs; edit that file. */ /* Leaf's search field; an ordinary host needs no page services to build one. Which
   kind of word a label is, and the markers that say so, is base/ui-marks.js's. */
import { searchFieldMarks } from "../lib/controls.js";
import { keepFieldKeys } from "../base/field-keys.js";



// Runtime searches share the vendor's native editor, frame and focus band. Callers
// own their query and results; an auxiliary reading, such as a match count, belongs
// in the control's `end` slot so it stays inside that same frame. Keys typed into it
// stop at it (base/field-keys.js). The marks that make a `wa-input` Leaf's search field
// are the library's (`searchFieldMarks`, lib/controls.js): `searchField` writes them on
// one it makes, and an Effect UI view draws the attributes on its own and hands it to
// `asSearchField` from a Mount, as the Page Map does (panel/page-map-dialog.ts).

/** Make `field`, a `wa-input` carrying the marks' attributes, Leaf's search field. */
export function asSearchField(
  field                                   ,
  { properties }                                     ,
) {
  Object.assign(field, properties);
  keepFieldKeys(field);
  return field;
}

export function searchField(cls        , options               ) {
  const marks = searchFieldMarks(cls, options);
  const field = document.createElement("wa-input");
  for (const [name, value] of Object.entries(marks.attributes))
    field.setAttribute(name, value);
  return asSearchField(field, marks);
}
