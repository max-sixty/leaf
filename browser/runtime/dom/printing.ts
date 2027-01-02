/* Paper can't scroll, so a box that scrolls prints everything it holds. Leaf's stylesheet
   opens the boxes that carry a scroll mark (`dom/reach.js`; state.css, "Paper can't
   scroll"), in a page without the runtime too. This module adds what CSS can't ask:

   - which other boxes of the author's scroll. Each is marked as printing starts, before
     the browser lays the page out for the sheet.
   - whether an opened box still holds more than its room. Words wrap first. Then the
     browser shrinks the whole page, by a third at most in Chromium, to fit its widest
     box. What is still too wide after that, or stands in a narrow column, shrinks by
     itself, once Chromium has the print layout and says so by the media query's `change`.

   All of it is taken back when the page returns to the screen. */
import { Layer } from "/vendor/effect-ui.js";
import { elementsIn } from "../base/elements-in.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { isAuthoredNode } from "../base/ui-marks.js";
import { registered } from "../lib/effect-helpers.js";
import { paper } from "../lib/paper.js";
import { userScrollport } from "../shared/scroll-range.js";
import { isHTML, treesUnder } from "../shared/shadow-tree.js";
import { stageOf } from "./arrivals.js";
import { TEXT_BOX } from "./control-selectors.js";

const { opensOnPaper, scrollSurface, scrolls } = PAGE_PAINT_ATTRIBUTE;
const OPENED = `.lf-scroll, [${scrollSurface}], [${scrolls}], [${opensOnPaper}]`;

const everyBox = (selector: string) =>
  treesUnder(document.documentElement, stageOf)
    .flatMap((tree) => elementsIn(tree, selector))
    .filter((el) => isHTML(el));

/** Marks the boxes of the author's that scroll and carry no mark of their own. */
function open() {
  const scrolling = everyBox(`body :not(${TEXT_BOX}, ${OPENED})`).filter((el) => {
    const { overflowX, overflowY } = getComputedStyle(el);
    return (
      (userScrollport(overflowX) || userScrollport(overflowY)) && isAuthoredNode(el)
    );
  });
  for (const el of scrolling) el.setAttribute(opensOnPaper, "");
}

/** Shrinks each box that holds more than its room, and returns what gives it back the
 *  zoom its author wrote. */
function shrink() {
  const shrunk: (() => void)[] = [];
  // Innermost first, since a box whose contents now fit needs no more. The page comes
  // last, for what overflows it from a box that never scrolled, such as a bare formula.
  for (const el of [...everyBox(OPENED).reverse(), document.body]) {
    if (el.scrollWidth - el.clientWidth <= 1) continue;
    const written = el.style.zoom;
    const zoom = Number(getComputedStyle(el).zoom || 1);
    el.style.zoom = String((zoom * el.clientWidth) / el.scrollWidth);
    shrunk.push(() => (el.style.zoom = written));
  }
  return () => shrunk.forEach((giveBack) => giveBack());
}

export const printingLayer = Layer.effectDiscard(
  registered(() => {
    const listening = new AbortController();
    const { signal } = listening;
    let giveBack = () => {};
    const close = () => {
      for (const el of everyBox(`[${opensOnPaper}]`)) el.removeAttribute(opensOnPaper);
      giveBack();
      giveBack = () => {};
    };
    const change = () => {
      if (!paper.matches) return close();
      giveBack = shrink();
    };
    addEventListener("beforeprint", open, { signal });
    addEventListener("afterprint", close, { signal });
    paper.addEventListener("change", change, { signal });
    return () => listening.abort();
  }),
);
