/* What a printed page needs that only a script can do. Paper can't scroll, so a box that
   scrolls prints everything it holds: the stylesheet opens the marked ones (state.css,
   "Paper can't scroll"), and as printing starts this module marks the author's others
   and the grounds whose ink is saved (dom/paper-marks.js).

   Once its words have wrapped, a box may still hold more than its room. Chromium lays the
   page out for the sheet and says so, by the media query's `change`, so there the box
   shrinks by itself. Another browser shrinks the whole page to fit, so there no box holds
   its width in.

   Chrome's print dialog lays the page out again for each change of paper, orientation or
   margins, between one `beforeprint` and one `afterprint`. So the marks stand throughout,
   which only print styling reads, and each layout is measured afresh. The grounds are
   read again where the print layout has turned the page's words another color, as
   Chromium's does to a page drawn dark for the user's preference. */
import { Layer } from "/vendor/effect-ui.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { registered } from "../lib/effect-helpers.js";
import { paper } from "../lib/paper.js";
import { syncAttrMap } from "../shared/dom-diff.js";
import { setScroll } from "./arrivals.js";
import { MARKED, grounds, growing, unmarkedScrollers } from "./paper-marks.js";
import { queryAllUnder } from "./shadow.js";

const { groundOnPaper, growsOnPaper, opensOnPaper, scaleOnPaper } =
  PAGE_PAINT_ATTRIBUTE;

// Whether the browser says when the sheet is laid out. Nothing it can be asked tells that
// beforehand, so this goes by its name.
const MEASURES = /Chrome\//.test(navigator.userAgent);

const NONE: ReadonlyMap<Element, string> = new Map();

export const printingLayer = Layer.effectDiscard(
  registered(() => {
    const listening = new AbortController();
    const { signal } = listening;
    const markOpen = syncAttrMap(opensOnPaper);
    const markGrow = syncAttrMap(growsOnPaper);
    const markScale = syncAttrMap(scaleOnPaper);
    const markGround = syncAttrMap(groundOnPaper);
    let opened: { el: Element; left: number; top: number }[] = [];
    let ink = "";
    const pageInk = () => getComputedStyle(document.body).color;
    const beforePrint = () => {
      const unmarked = new Set(unmarkedScrollers());
      opened = queryAllUnder(document.body, "*")
        .filter((el) => unmarked.has(el) || el.matches(MARKED))
        .map((el) => ({ el, left: el.scrollLeft, top: el.scrollTop }));
      markOpen(new Map(opened.map(({ el }) => [el, MEASURES ? "held" : ""])));
      markGrow(new Map(growing(opened.map(({ el }) => el)).map((el) => [el, ""])));
      markGround(grounds());
      ink = pageInk();
    };
    /** Fits each box to the room this layout gives it, and lets go of its width. */
    const fit = () => {
      const spills = (el: Element) => el.scrollWidth - el.clientWidth > 1;
      const scales = new Map<Element, string>();
      // A box whose contents now fit needs no more, so the innermost come first.
      for (const { el } of opened.toReversed()) {
        if (!spills(el)) continue;
        // With a scale, the box takes the room it has, whatever width it states.
        const { zoom } = getComputedStyle(el);
        markScale(scales.set(el, zoom));
        if (spills(el))
          markScale(
            scales.set(el, String((Number(zoom) * el.clientWidth) / el.scrollWidth)),
          );
      }
      for (const { el } of opened) if (!scales.has(el)) scales.set(el, "");
      markScale(scales);
    };
    // Chromium multiplies a box's scroll offset as its zoom changes back.
    const unfit = () => {
      markScale(NONE);
      for (const { el, left, top } of opened) setScroll(el, { left, top });
    };
    const change = () => {
      if (!paper.matches) return unfit();
      if (ink && ink !== pageInk()) markGround(grounds());
      fit();
    };
    const afterPrint = () => {
      markOpen(NONE);
      markGrow(NONE);
      markGround(NONE);
      unfit();
      opened = [];
      ink = "";
    };
    addEventListener("beforeprint", beforePrint, { signal });
    addEventListener("afterprint", afterPrint, { signal });
    paper.addEventListener("change", change, { signal });
    return () => listening.abort();
  }),
);
