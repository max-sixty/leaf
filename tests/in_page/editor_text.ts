/* What tests/browser/test_editor_text.py reads inside the page: the text an editor
   publishes for the widgets beside it (state/widget-output.ts). */
import { PAGE_OUTPUT_SCOPE, readAtom, readWidgetOutput } from "/runtime/check-api.js";

/** The text the editor `id` publishes as its `text` output (`text-document`), or null
 *  before it publishes one. */
export function text(id: string): string | null {
  const published = readWidgetOutput(readAtom, PAGE_OUTPUT_SCOPE, id)?.outputs.text;
  if (published === undefined || published === null) return null;
  if (typeof published !== "object" || !("text" in published))
    throw new Error(`#${id} publishes no text document`);
  const { text: words } = published;
  if (typeof words !== "string") throw new Error(`#${id} publishes no text`);
  return words;
}

/** Whether the editor `id` publishes text that holds `words`. */
export function holds(id: string, words: string): boolean {
  return text(id)?.includes(words) ?? false;
}
