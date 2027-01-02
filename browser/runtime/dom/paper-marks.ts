/* What a page's markup doesn't say of how it prints: which of the author's boxes scroll,
   and which grounds would flood the sheet with ink. Neither depends on the sheet, so a
   page marks them as printing starts (dom/printing.js) and an export writes them into its
   copy, which runs no script (`server/pages/static-export.js`).

   A page prints its colors (state.css, "A browser leaves grounds"), apart from a dark
   page's ground and a dark panel's: one that is or holds prose, where a bar, a chip or a
   heading cell is a mark. Their ink is saved and the browser darkens their words, while
   the marks on them keep their colors. */
import { TEXT_BOX } from "./control-selectors.js";
import { userScrollport } from "../shared/scroll-range.js";
import { groundBehind, groundOf, groundUnder } from "../base/color-scheme.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { isAuthoredNode } from "../base/ui-marks.js";

const { scrollSurface, scrolls } = PAGE_PAINT_ATTRIBUTE;
/** The boxes that carry a scroll mark, which the stylesheet opens by itself. */
export const MARKED = `.lf-scroll, [${scrollSurface}], [${scrolls}]`;
const PROSE = ":is(h1, h2, h3, h4, h5, h6, p, li, dd, pre)";
const PANEL = `${PROSE}, :has(${PROSE})`;

/** Whether `el` stands out of the flow where it can't open: fixed, which paper repeats on
 *  each sheet, or absolute over a page that goes on below it. What holds such a box can't
 *  grow for it, so opened it would print over what follows. One with nothing of the page
 *  below it, as where a page's own app scrolls in a box that fills the window, can. */
function overPage(el: Element, position: string) {
  if (position !== "absolute") return position === "fixed";
  const { bottom } = el.getBoundingClientRect();
  for (let at = el; at !== document.body && at.parentElement; at = at.parentElement)
    for (const beside of at.parentElement.children)
      if (
        beside !== at &&
        beside.getBoundingClientRect().bottom > bottom + 1 &&
        !["absolute", "fixed"].includes(getComputedStyle(beside).position) &&
        isAuthoredNode(beside)
      )
        return true;
  return false;
}

/** The author's boxes that scroll and carry no scroll mark, but for those that stand over
 *  the page (`overPage`). */
export const unmarkedScrollers = () =>
  [...document.body.querySelectorAll(`:not(${TEXT_BOX}, ${MARKED})`)].filter((el) => {
    const { overflowX, overflowY, position } = getComputedStyle(el);
    return (
      (userScrollport(overflowX) || userScrollport(overflowY)) &&
      isAuthoredNode(el) &&
      !overPage(el, position)
    );
  });

/** The boxes that grow with an opened one: itself and each that holds it. One that stands
 *  at the least height its author gave it is left out, since the least height that grows a
 *  box takes that one's place. */
export const growing = (opened: Iterable<Element>) => {
  const seen = new Set<Element>();
  for (const box of opened)
    for (let el: Element | null = box; el && !seen.has(el); el = el.parentElement)
      seen.add(el);
  return [...seen].filter((el) => {
    const { height, minHeight } = getComputedStyle(el);
    const least = parseFloat(minHeight);
    return !(least > 0) || (!minHeight.endsWith("%") && parseFloat(height) > least);
  });
};

/** The grounds whose ink is saved, and the marks whose color is kept. */
export function grounds() {
  const { body } = document;
  const judged = new Map<string, ReturnType<typeof groundOf>>();
  const ground = (el: Element) => {
    const color = getComputedStyle(el).backgroundColor;
    if (!judged.has(color)) judged.set(color, groundOf(color));
    return judged.get(color);
  };
  const marks = new Map<Element, "saved" | "kept">();
  // A page that states no ground stands on the browser's, which its words say the color of.
  const sheet = groundBehind(body) ?? groundUnder(body);
  marks.set(body, sheet === "dark" ? "saved" : "kept");
  for (const el of body.querySelectorAll("*")) {
    const reads = ground(el);
    if (reads && isAuthoredNode(el))
      marks.set(el, reads === "dark" && el.matches(PANEL) ? "saved" : "kept");
  }
  return marks;
}
