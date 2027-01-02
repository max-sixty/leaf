/* What a printed page needs that only a script can read: the boxes that scroll, and the
   grounds that would flood the sheet with ink.

   Paper can't scroll, so a box that scrolls prints everything it holds. Leaf's stylesheet
   opens the boxes that carry a scroll mark (`dom/reach.js`; state.css, "Paper can't
   scroll"), in a page without the runtime too. This module adds what CSS can't ask:

   - which other boxes of the author's scroll. Each is marked as printing starts, before
     the browser lays the page out for the sheet.
   - how far what a box holds must shrink to fit its room, once its words have wrapped.
     Chromium lays the page out for the sheet and says so, by the media query's `change`.
     Another browser shrinks the whole page to fit, so there no box holds its width in.
     The scale is an attribute that only print styling reads, so the screen never draws
     it.

   The page prints its colors (state.css, "A browser leaves grounds"), apart from a dark
   page's ground and a dark panel's: one that is or holds prose, where a bar, a chip or a
   heading cell is a mark. Their ink is saved and the browser darkens their words, while
   the marks on them keep their colors. The grounds are read as printing starts, and again
   where the print layout has turned the page's words another color, as Chromium's does to
   a page drawn dark for the user's preference.

   All of it is taken back when the page returns to the screen. */
import { Layer } from "/vendor/effect-ui.js";
import { groundOf } from "../base/color-scheme.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { isAuthoredNode } from "../base/ui-marks.js";
import { registered } from "../lib/effect-helpers.js";
import { paper } from "../lib/paper.js";
import { syncAttrMap } from "../shared/dom-diff.js";
import { userScrollport } from "../shared/scroll-range.js";
import { TEXT_BOX } from "./control-selectors.js";
import { SCROLL_SURFACE } from "./reach.js";
import { queryAllUnder } from "./shadow.js";

const { groundOnPaper, opensOnPaper, scaleOnPaper, scrolls } = PAGE_PAINT_ATTRIBUTE;
const MARKED = `${SCROLL_SURFACE}, [${scrolls}]`;
const PROSE = ":is(h1, h2, h3, h4, h5, h6, p, li, dd, pre)";
const PANEL = `${PROSE}, :has(${PROSE})`;

// Whether the browser says when the sheet is laid out. Nothing it can be asked tells that
// beforehand, so this goes by its name.
const MEASURES = /Chrome\//.test(navigator.userAgent);

/** The boxes that scroll: the marked ones, and the author's that carry no mark. */
const scrollers = () =>
  queryAllUnder(document.body, `:not(${TEXT_BOX})`).filter((el) => {
    if (el.matches(MARKED)) return true;
    if (!isAuthoredNode(el)) return false;
    const { overflowX, overflowY } = getComputedStyle(el);
    return userScrollport(overflowX) || userScrollport(overflowY);
  });

/** The grounds whose ink is saved, and the marks whose color is kept on one. */
function grounds() {
  const { documentElement: root, body } = document;
  const judged = new Map<string, ReturnType<typeof groundOf>>();
  const ground = (el: Element) => {
    const color = getComputedStyle(el).backgroundColor;
    if (!judged.has(color)) judged.set(color, groundOf(color));
    return judged.get(color);
  };
  const marks = new Map<Element, "saved" | "kept">();
  // A page that states no ground stands on the browser's, which its words say the color of.
  const words = groundOf(getComputedStyle(body).color);
  if (
    (ground(body) ?? ground(root) ?? (words === "light" ? "dark" : "light")) === "dark"
  )
    marks.set(body, "saved");
  const saved = (el: Element | null): boolean =>
    el !== null && (marks.get(el) === "saved" || saved(el.parentElement));
  for (const el of body.querySelectorAll("*")) {
    const reads = ground(el);
    if (!reads || !isAuthoredNode(el)) continue;
    if (reads === "dark" && el.matches(PANEL)) marks.set(el, "saved");
    else if (saved(el.parentElement)) marks.set(el, "kept");
  }
  return marks;
}

export const printingLayer = Layer.effectDiscard(
  registered(() => {
    const listening = new AbortController();
    const { signal } = listening;
    const markOpen = syncAttrMap(opensOnPaper);
    const markScale = syncAttrMap(scaleOnPaper);
    const markGround = syncAttrMap(groundOnPaper);
    let opened: { el: Element; left: number; top: number }[] = [];
    let ink = "";
    const pageInk = () => getComputedStyle(document.body).color;
    const beforePrint = () => {
      opened = scrollers().map((el) => ({
        el,
        left: el.scrollLeft,
        top: el.scrollTop,
      }));
      markOpen(new Map(opened.map(({ el }) => [el, MEASURES ? "held" : ""])));
      markGround(grounds());
      ink = pageInk();
    };
    const close = () => {
      markOpen(new Map());
      markScale(new Map());
      markGround(new Map());
      // Chromium multiplies a box's scroll offset as its zoom changes back.
      for (const { el, left, top } of opened)
        if (el.scrollLeft !== left || el.scrollTop !== top)
          el.scrollTo({ left, top, behavior: "instant" });
    };
    const change = () => {
      if (!paper.matches) {
        close();
        opened = [];
        return;
      }
      // Chromium prints a page drawn dark for the user's preference in its light scheme.
      if (opened.length && ink !== pageInk()) markGround(grounds());
      // A box whose contents now fit needs no more, so the innermost come first.
      const scales = new Map<Element, string>();
      for (const { el } of opened.toReversed()) {
        if (el.scrollWidth - el.clientWidth <= 1) continue;
        const zoom = Number(getComputedStyle(el).zoom);
        scales.set(el, String((zoom * el.clientWidth) / el.scrollWidth));
        markScale(scales);
      }
      markOpen(new Map(opened.map(({ el }) => [el, ""])));
    };
    addEventListener("beforeprint", beforePrint, { signal });
    addEventListener("afterprint", close, { signal });
    paper.addEventListener("change", change, { signal });
    return () => listening.abort();
  }),
);
