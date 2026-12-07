/* Compiled from batched.ts by build/typescript.mjs; edit that file. */ /* Leaf's batches of writes.

   Leaf makes its writes to the document's registry inside `batched`, which opens one
   Effect batch: what the writes move is rebuilt, and every listener hears it, before
   that batch returns. A batch opened inside another joins it, so listeners hear the
   outermost batch's writes once, as it returns. */
import { Atom } from "/vendor/effect-ui.js";

/** Make `writes` in one batch, and return what they return. */
export function batched   (writes         )    {
  let result    ;
  Atom.batch(() => {
    result = writes();
  });
  return result;
}
