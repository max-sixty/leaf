/* What a printed page needs that only a script can read: the boxes that scroll, and the
   grounds that would flood the sheet with ink.

   Paper can't scroll, so a box that scrolls prints everything it holds. Leaf's stylesheet
   opens the boxes that carry a scroll mark (`dom/reach.js`; state.css, "Paper can't
   scroll"), in a page without the runtime too. This module adds what CSS can't ask:

   - which other boxes of the author's scroll. Each is marked as printing starts, before
     the browser lays the page out for the sheet.
   - whether an opened box still holds more than its room. Words wrap first. Then the
     browser shrinks the whole page, by a third at most in Chromium, to fit its widest
     box, and the column that holds the box takes the whole sheet. What is still too wide after that, or stands in a narrow column, shrinks by
     itself, once Chromium has the print layout and says so by the media query's `change`.

   The page prints its colors (state.css, "A browser leaves grounds"), apart from a dark
   page's ground and a dark panel's: one that holds prose, where a bar, a chip or a
   heading cell is a mark. Their ink is saved and the browser darkens their words, while
   the marks on them keep their colors. The grounds are read as printing
   starts, and again where the print layout has turned the page's words another color, as
   Chromium's does to a page drawn dark for the user's preference.

   All of it is taken back when the page returns to the screen. */
import { Layer } from "/vendor/effect-ui.js";
import { groundOf } from "../base/color-scheme.js";
import { elementsIn } from "../base/elements-in.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { isAuthoredNode } from "../base/ui-marks.js";
import { registered } from "../lib/effect-helpers.js";
import { paper } from "../lib/paper.js";
import { userScrollport } from "../shared/scroll-range.js";
import { isHTML, treesUnder } from "../shared/shadow-tree.js";
import { stageOf } from "./arrivals.js";
import { TEXT_BOX } from "./control-selectors.js";

const { groundOnPaper, opensOnPaper, scrollSurface, scrolls } = PAGE_PAINT_ATTRIBUTE;
const OPENED = `.lf-scroll, [${scrollSurface}], [${scrolls}], [${opensOnPaper}]`;
const PROSE = "h1, h2, h3, h4, h5, h6, p, li, dd, pre";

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

/** Marks the grounds whose ink is saved, and the marks that stand on one. */
function saveInk() {
  const { documentElement: root, body } = document;
  const judged = new Map<string, ReturnType<typeof groundOf>>();
  const ground = (el: Element) => {
    const color = getComputedStyle(el).backgroundColor;
    if (!judged.has(color)) judged.set(color, groundOf(color));
    return judged.get(color);
  };
  const grounds = everyBox("body *").flatMap((el) => {
    const reads = ground(el);
    return reads && isAuthoredNode(el) ? [{ el, reads }] : [];
  });
  // A page that states no ground stands on the browser's, which its words say the color of.
  const words = groundOf(getComputedStyle(body).color);
  if (
    (ground(body) ?? ground(root) ?? (words === "light" ? "dark" : "light")) === "dark"
  )
    body.setAttribute(groundOnPaper, "saved");
  for (const { el, reads } of grounds) {
    if (reads === "dark" && el.querySelector(PROSE))
      el.setAttribute(groundOnPaper, "saved");
    else if (el.closest(`[${groundOnPaper}="saved"]`))
      el.setAttribute(groundOnPaper, "kept");
  }
}

/** Shrinks each box that holds more than its room, and returns what gives it back the
 *  zoom its author wrote. */
function shrink() {
  const shrunk: (() => void)[] = [];
  const spills = (el: Element) => el.scrollWidth - el.clientWidth > 1;
  for (const column of everyBox(".layout-column").filter(spills))
    column.setAttribute(opensOnPaper, "");
  // Innermost first, since a box whose contents now fit needs no more. The page comes
  // last, for what overflows it from a box that never scrolled, such as a bare formula.
  for (const el of [...everyBox(OPENED).reverse(), document.body]) {
    if (!spills(el)) continue;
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
    let ink = "";
    let giveBack = () => {};
    const unmark = (attribute: string) => {
      for (const el of everyBox(`[${attribute}]`)) el.removeAttribute(attribute);
    };
    const pageInk = () => getComputedStyle(document.body).color;
    const beforePrint = () => {
      open();
      saveInk();
      ink = pageInk();
    };
    const close = () => {
      unmark(opensOnPaper);
      unmark(groundOnPaper);
      giveBack();
      giveBack = () => {};
    };
    const change = () => {
      if (!paper.matches) return close();
      if (ink && ink !== pageInk()) {
        unmark(groundOnPaper);
        saveInk();
      }
      giveBack = shrink();
    };
    addEventListener("beforeprint", beforePrint, { signal });
    addEventListener("afterprint", close, { signal });
    paper.addEventListener("change", change, { signal });
    return () => listening.abort();
  }),
);
