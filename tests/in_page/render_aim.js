/* Compiled from render_aim.ts by build/typescript.mjs; edit that file. */ /* What tests/browser/test_render_aim.py and its journeys namesake read inside the
   page. */
import { RUNTIME_PAINT_ATTRIBUTE, WORKS } from "/runtime/check-api.js";
import { upFrom } from "/runtime/lib/shadow-tree.js";
import { scrollGesture } from "./scrolling.js";

/** Scroll `box` as `scrollGesture` does, reading on each frame the top of each
 *  select-mode chip, by its code, among those clear of the window's head and foot. */
export function chipTops(box         , by        , frames        ) {
  return scrollGesture(box, by, frames, () => {
    const foot = 40;
    return Object.fromEntries(
      [
        ...document.querySelectorAll             (
          ".lf-select-mode-hint[data-lf-hint-code]",
        ),
      ]
        .map(
          (chip) =>
            [chip.dataset.lfHintCode, chip.getBoundingClientRect().top]         ,
        )
        .filter(([, top]) => top > foot && top < innerHeight - 120),
    );
  });
}

/** What the arm says about the next press at `x`, `y`, in the one property on screen
 *  before the box is read: the cursor of the deepest element there, where the aim
 *  stands its hand, and whether that element is in a control, which keeps a cursor of
 *  its own (panel/page-geometry.ts). */
export function cursorAt(
  x        ,
  y        ,
)                                              {
  let el = document.elementFromPoint(x, y);
  for (
    let inner = el?.shadowRoot?.elementFromPoint(x, y);
    el && inner && inner !== el;
  ) {
    el = inner;
    inner = el.shadowRoot?.elementFromPoint(x, y);
  }
  let control = false;
  for (let at = el; at && !control; at = upFrom(at)) control = at.matches(WORKS);
  return { cursor: el ? getComputedStyle(el).cursor : null, control };
}

/** The page as a press leaves it, against the layer over it, where an effect nobody
 *  asked for shows. It is read as markup because a widget acting states itself there
 *  however it renders: an attribute picked, a panel hidden, an editor opened.
 *
 *  The runtime's paint (`RUNTIME_PAINT_ATTRIBUTE`, base/page-paint.ts), such as where
 *  the pointer rests and the marks Leaf has a box draw round itself, comes off, as
 *  source snapshots take it off, and so does the generated binding seat. Generated text
 *  is blanked, since a widget may render a clock and a clock turning is no press. Leaf
 *  names the box a comment stands against in an element's inline style (`nameAnchor`,
 *  css-anchors.ts), which comes off too, and the rest of the style is compared by its
 *  declarations, since a CSSOM write reserializes the whole attribute. An emptied class
 *  attribute is the outline coming off an element with no class of its own, which
 *  DOMTokenList leaves behind as `class=""`. */
export function pageMarkup()         {
  const paints = Object.values(RUNTIME_PAINT_ATTRIBUTE);
  return [...document.body.children]
    .filter((n) => !n.classList.contains("lf-chrome"))
    .map((n) => {
      const c = n.cloneNode(true);
      if (!(c instanceof Element)) throw new Error("a body child cloned as no element");
      for (const g of c.querySelectorAll("[data-lf-gen]")) g.textContent = "";
      if (c instanceof HTMLElement && c.dataset.lfGen !== undefined) c.textContent = "";
      for (const el of [c, ...c.querySelectorAll("*")]) {
        el.classList.remove("lf-binding-seat");
        for (const paint of paints) el.removeAttribute(paint);
        if (
          !(
            el instanceof HTMLElement ||
            el instanceof SVGElement ||
            el instanceof MathMLElement
          )
        )
          continue;
        el.style.removeProperty("anchor-name");
        if (el.style.cssText) el.setAttribute("style", el.style.cssText);
        else el.removeAttribute("style");
      }
      return c.outerHTML;
    })
    .join("")
    .replaceAll(' class=""', "");
}
