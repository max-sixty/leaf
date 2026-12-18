/* Compiled from widgets_lifecycle_and_controls.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/widgets/test_lifecycle_and_controls.py does inside the page. */
import { draft } from "/runtime/widget-api.js";

/** Save `words` as the user's unsent draft for the widget `widget`'s verb `verb`, as
 *  the widget saves what the user types (`draft`). */
export function saveDraft(widget        , verb        , words        )       {
  draft(widget, verb).save(words);
}
