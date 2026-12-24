/* Compiled from drafts_anchored_comment_box.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/drafts/anchored-comment-box.spec.ts does inside the page. */
import { documentRuntime, fieldCaret } from "/runtime/check-api.js";
import { Atom } from "/vendor/effect-ui.js";
import { band } from "./landing.js";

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

/** Where `element` stands against the band the page lands targets in, read at once:
 *  its top and bottom, and the band's (`landing.band`). */
export function againstBand(element         )




  {
  const { top, bottom } = element.getBoundingClientRect();
  const shown = band();
  return { top, bottom, low: shown.top, high: shown.bottom };
}
