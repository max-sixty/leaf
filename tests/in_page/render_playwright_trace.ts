/* What tests/browser/test_render_playwright_trace.py runs inside the page. */
import { askWidget } from "/runtime/check-api.js";

let revealed: "waiting" | "settled" | null = null;

/** Ask `trace`, a page widget, to bring the point `key` into view, as travel to it
 *  does (readings/widget-reveals.ts, `askWidget`), for `revealIs`. */
export function reveal(trace: Element, key: string): void {
  revealed = "waiting";
  void askWidget({ id: trace.id, scope: { kind: "page" } }, key).then(() => {
    revealed = "settled";
  });
}

/** Whether the trip `reveal` asked for stands `waiting` or has `settled`. */
export function revealIs(state: "waiting" | "settled"): boolean {
  return revealed === state;
}

/** Ask `trace` to settle on its part `id`, as Leaf does to bring a declared part into
 *  view (`lfParts.reveal`, state/visual-parts.ts). */
export function revealPart(trace: Element, id: string): void {
  const reveal = trace.lfParts?.reveal;
  if (!reveal) throw new Error("the trace reveals no parts");
  reveal(id);
}
