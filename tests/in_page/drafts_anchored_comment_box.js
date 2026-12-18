/* Compiled from drafts_anchored_comment_box.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/drafts/test_anchored_comment_box.py does inside the page. */
import { documentRuntime, fieldCaret } from "/runtime/check-api.js";
import { Atom } from "/vendor/effect-ui.js";

let reads = 0;

/** Mount a reading that follows `field`'s caret through `get` (dom/focus-targets.ts,
 *  `fieldCaret`), as a key that waits on the caret's place reads it, counting each time
 *  it is read again; `caretReads` says how many times. */
export function countCaretReads(field         )       {
  reads = 0;
  documentRuntime.registry.mount(
    Atom.make((get) => {
      fieldCaret(get, field);
      return ++reads;
    }),
  );
}

/** How many times the reading `countCaretReads` mounted has been read. */
export function caretReads()         {
  return reads;
}
