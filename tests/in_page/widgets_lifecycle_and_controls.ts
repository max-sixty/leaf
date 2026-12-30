/* What tests/e2e/browser/widgets/lifecycle-and-controls.spec.ts does inside the page,
   including what a diagram tells the page's scripts of a click on a named box
   (`NODE_CLICK`, with the box in its detail, `NodeClicked`, which the `lf-diagram`
   widget's module names). The page loads that module as a diagram draws, so this
   module takes only its types, which hold the name it spells here, and the detail it
   reads, to the widget's. */
import type { NODE_CLICK, NodeClicked } from "/widgets/lf-diagram.js";
import { documentRuntime } from "/runtime/check-api.js";
import { Draft } from "/runtime/effect-widget.js";

/** Save `words` as the user's unsent draft for the widget `widget`'s verb `verb`, as
 *  the widget saves what the user types (`Draft`). */
export function saveDraft(widget: string, verb: string, words: string): void {
  documentRuntime.registry.set(Draft.family({ id: widget, verb }), words);
}

const CLICK: typeof NODE_CLICK = "lf-node-click";

type Click = { id: string; target: string | null };
let clicked: Click[] | null = null;

/** Hear each click a diagram tells the page's scripts of from here on: the box it
 *  names and the id of the element it goes out from. */
export function hearNodeClicks(): void {
  const list: Click[] = (clicked = []);
  document.addEventListener(CLICK, (event) => {
    if (!(event instanceof CustomEvent))
      throw new Error(`${CLICK} came without its detail`);
    const { id }: NodeClicked = event.detail;
    list.push({ id, target: event.target instanceof Element ? event.target.id : null });
  });
}

/** Each click a diagram has told of since `hearNodeClicks`, in order. */
export function nodeClicks(): Click[] {
  if (!clicked) throw new Error("nothing hears the diagrams' clicks");
  return clicked;
}
