/* What tests/browser/widgets/test_lifecycle_and_controls.py does inside the page. */
import { draft } from "/runtime/widget-api.js";

/** Save `words` as the user's unsent draft for the widget `widget`'s verb `verb`, as
 *  the widget saves what the user types (`draft`). */
export function saveDraft(widget: string, verb: string, words: string): void {
  draft(widget, verb).save(words);
}
