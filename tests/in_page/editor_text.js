/* Compiled from editor_text.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_editor_text.py reads inside the page: the text an editor
   publishes for the widgets beside it (state/widget-output.ts). */
import { readAtom, readWidgetOutput } from "/runtime/check-api.js";


/** The text the page-level editor `id` publishes as its `text` output (the
 *  `text-document` contract), or null before it publishes one. */
export function text(id        )                {
  const published = readWidgetOutput(readAtom, { kind: "page" }, id)?.outputs.text;
  if (published === undefined || published === null) return null;
  // The output a producer of the contract publishes, which the runtime holds untyped.
  const document = published                    ;
  return typeof document === "string" ? document : document.text;
}

/** Whether the editor `id` publishes text that holds `words`. */
export function holds(id        , words        )          {
  return text(id)?.includes(words) ?? false;
}
