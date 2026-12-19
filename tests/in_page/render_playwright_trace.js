/* Compiled from render_playwright_trace.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_playwright_trace.py runs inside the page. */
import { askWidget } from "/runtime/check-api.js";

let revealed                               = null;

/** Ask `trace`, a page widget, to bring the point `key` into view, as travel to it
 *  does (readings/widget-reveals.ts, `askWidget`), for `revealIs`. */
export function reveal(trace         , key        )       {
  revealed = "waiting";
  void askWidget({ id: trace.id, scope: { kind: "page" } }, key).then(() => {
    revealed = "settled";
  });
}

/** Whether the trip `reveal` asked for stands `waiting` or has `settled`. */
export function revealIs(state                       )          {
  return revealed === state;
}

/** Ask `trace` to settle on its part `id`, as Leaf does to bring a declared part into
 *  view (`lfParts.reveal`, state/visual-parts.ts). */
export function revealPart(trace         , id        )       {
  const reveal = trace.lfParts?.reveal;
  if (!reveal) throw new Error("the trace reveals no parts");
  reveal(id);
}
