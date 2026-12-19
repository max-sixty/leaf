/* Compiled from keeps.ts by build/typescript.mjs; edit that file. */ /* Writes that say only what changed.

   A write that restates what a node already says still reaches everything watching
   the page: the mutation stream a screen reader rebuilds its buffer from, a fresh dirty
   box for whatever reads next, and, while CSS highlight ranges hold a quoted
   comment's marks, Chrome's paint of the whole document. A render that runs on every change of
   the state it draws writes at that rate on a page nobody has touched, and a placement
   that follows the scroll writes at the scroll's.

   The guards here are the door for the attributes, flags and words that have no other.
   `toggleAttribute` keeps the rule for a flag by construction, where the `disabled` and
   `hidden` setters rewrite the attribute on every set, and `classList.toggle(name,
   force)` keeps it for a class, where `add` and `remove` rewrite the attribute whether
   or not the class changes. An inline style property set to the value and priority it
   holds, or removed where it is absent, is no write in Chromium, Firefox and WebKit, so
   a style write needs no guard reading the property first. Effect UI writes a binding
   only when its value moved. Leaf's suite fails a write that changes nothing
   (tests/write_watch.js).

   The comparison is against what the node would read back, not what the caller held:
   `getAttribute` and `textContent` answer with a string and their setters stringify,
   so a boolean or a count compared raw is never equal to what already stands and
   rewrites on every pass.

   A length measured off the page is written to a style property through `layoutPx`.
   Layout resolves lengths to a fixed unit, 1/64px in Chromium and WebKit and 1/60px in
   Firefox, but a length recombined from client coordinates and a fractional scroll
   offset differs below that from one pass to the next on a box that has not moved, so
   `layoutPx` rounds to the unit of the engine it runs in. Rounded to the other engine's
   unit, a length near a half-step of it lands on either side from pass to pass. The
   style serializer keeps six significant digits, so the property reads back the same
   while the set still rewrites the style attribute. A custom
   property keeps its text verbatim instead, so the same drift there is a write of
   different text; a measured length written to one goes through `layoutPx` too. */

import { holdingElement } from "./shadow-tree.js";

// Set attribute `name` on `node` to `value` as a string, or remove it for null or
// undefined, writing only where the attribute would read back differently. Pass a
// boolean or a count as it is. A missing node writes nothing.
export const keeps = (
  node                            ,
  name        ,
  value         ,
) => {
  const next = value == null ? null : String(value);
  if (!node || node.getAttribute(name) === next) return;
  if (next === null) node.removeAttribute(name);
  else node.setAttribute(name, next);
};

// Give `node` the attributes a record names, as it moves from `last` to `next`: each
// that `next` names as `next` has it, and none that only `last` named, writing only what
// changes. A missing node writes nothing.
export function keepsAttributes(
  node                            ,
  last                                  ,
  next                                  ,
) {
  for (const name of new Set([...Object.keys(last), ...Object.keys(next)]))
    keeps(node, name, next[name]);
}

// Set `node.hidden`, writing only where it changes; `"until-found"` is a value too.
export function keepsHidden(
  node                                ,
  hidden                       ,
) {
  if (node && node.hidden !== hidden) node.hidden = hidden;
}

// Set the words of `node` to `text` as a string, writing only where they differ. Null
// clears the words, as the `textContent` setter reads it.
export function keepsText(node                         , text         ) {
  const said = String(text ?? "");
  if (node && node.textContent !== said) node.textContent = said;
}

// A flag one element wears at a time, as a cursor's paint stands on the element under
// the pointer: the returned call moves it to `element`, or takes it off with null,
// writing only when that changes. An element can arrive wearing it already, as a copy
// of the one that wore it does.
export function keepsOnOne(name        ) {
  let on                 = null;
  return (element                ) => {
    if (element === on) return;
    on?.removeAttribute(name);
    element?.toggleAttribute(name, true);
    on = element;
  };
}

// An attribute a set of elements wears, as a mark stands on each box an element shows
// through: the returned call gives it to each element `next` names, with the value it
// names, and takes it off every other element an earlier call gave it to, writing only
// what changes. It must be the attribute's only writer: it finds what to take the
// attribute off by what it gave it to, not by a query of the page.
export function keepsOnEach(name        ) {
  let on                                = new Map();
  return (next                               ) => {
    for (const element of on.keys()) if (!next.has(element)) keeps(element, name, null);
    for (const [element, value] of next) keeps(element, name, value);
    on = next;
  };
}

// A flag worn by every element holding the ends of CSS highlight ranges (`marks.css`),
// so each highlight rule can name the elements it paints without a universal selector.
// `add` marks each range's holding element (`holdingElement`); `replace` runs `fill`
// against a fresh held set and removes the flag from elements `fill` didn't keep,
// avoiding remove-and-readd churn on elements that stay marked; `clear` removes the
// flag from every held element.
export function holdWords(name        ) {
  let held = new Set         ();
  const add = (ranges                         ) => {
    for (const range of ranges)
      for (const node of [range.startContainer, range.endContainer]) {
        const element = holdingElement(node);
        if (!element || held.has(element)) continue;
        held.add(element);
        if (!element.hasAttribute(name)) element.setAttribute(name, "");
      }
  };
  const replace = (fill            ) => {
    const before = held;
    held = new Set();
    fill();
    for (const element of before)
      if (!held.has(element) && element.hasAttribute(name))
        element.removeAttribute(name);
  };
  const clear = () => {
    for (const element of held)
      if (element.hasAttribute(name)) element.removeAttribute(name);
    held.clear();
  };
  return { add, replace, clear };
}

let unit                    ;
// How many steps layout divides a pixel into: 60 in Firefox, 64 in Chromium and WebKit.
// Read once from a box a third of a pixel wide, which layout resolves to 20/60 or 21/64;
// a document that lays nothing out (no browser) reads 0, which takes 64.
function layoutUnit() {
  if (unit !== undefined) return unit;
  const probe = document.createElement("div");
  // Leaf's own, so no reading of the page hears it, and clear of the page's rules.
  probe.dataset.lfRuntime = "";
  probe.style.cssText =
    "all: initial; position: fixed; left: 0; top: 0; width: calc(1px / 3)";
  document.body.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  const off = (steps        ) => Math.abs(width * steps - Math.round(width * steps));
  unit = off(60) < off(64) ? 60 : 64;
  return unit;
}

// `length` rounded to layout's unit, for a measure written where a unit can't go, such
// as a scale.
export const atLayoutPrecision = (length        ) =>
  Math.round(length * layoutUnit()) / layoutUnit();

// `length` in pixels at layout's unit, for a measure written into a style.
export const layoutPx = (length        ) => `${atLayoutPrecision(length)}px`;

// A room a box must fit in, at layout precision and never past it: rounding a room
// up would leave its box a fraction too large for the space it was measured from.
export const roomPx = (length        ) =>
  `${Math.floor(length * layoutUnit()) / layoutUnit()}px`;

/** Native inline style belongs to HTML, SVG and MathML elements, in any window. */
const isStyledElement = (
  node         ,
)                                                   =>
  node.namespaceURI === "http://www.w3.org/1999/xhtml" ||
  node.namespaceURI === "http://www.w3.org/2000/svg" ||
  node.namespaceURI === "http://www.w3.org/1998/Math/MathML";

// The inline style of `element`, or a TypeError where it has none, as an element in
// another namespace has none.
export function inlineStyle(element         ) {
  if (isStyledElement(element)) return element.style;
  throw new TypeError("This element has no native inline style");
}
