/* What tests/e2e/browser/widgets/lifecycle-and-controls.spec.ts does inside the page. */
import { documentRuntime } from "/runtime/check-api.js";
import { Draft } from "/runtime/leaf.js";

/** Save `words` as the user's unsent draft for the widget `widget`'s verb `verb`, as
 *  the widget saves what the user types (`Draft`). */
export function saveDraft(widget: string, verb: string, words: string): void {
  documentRuntime.registry.set(Draft.family({ id: widget, verb }), words);
}
