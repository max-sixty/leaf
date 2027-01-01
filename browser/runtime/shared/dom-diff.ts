/* Internal DOM attribute-tracking helpers and safe inline-style access for runtime
   owners. Public write-if-changed guards live in `lib/dom-diff.js`. */

import { setAttrIfChanged } from "../lib/dom-diff.js";
import { builtIn } from "./shadow-tree.js";

// A flag one element wears at a time, as a cursor's paint stands on the element under
// the pointer: the returned call moves it to `element`, or takes it off with null,
// writing only when that changes. An element can arrive wearing it already, as a copy
// of the one that wore it does.
export function trackSingleAttr(name: string) {
  let on: Element | null = null;
  return (element: Element | null) => {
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
export function syncAttrMap(name: string) {
  let on: ReadonlyMap<Element, unknown> = new Map();
  return (next: ReadonlyMap<Element, unknown>) => {
    for (const element of on.keys())
      if (!next.has(element)) setAttrIfChanged(element, name, null);
    for (const [element, value] of next) setAttrIfChanged(element, name, value);
    on = next;
  };
}

/** Native inline style belongs to HTML, SVG and MathML elements, in any window. */
const isStyledElement = (
  node: Element,
): node is HTMLElement | SVGElement | MathMLElement =>
  node.namespaceURI === "http://www.w3.org/1999/xhtml" ||
  node.namespaceURI === "http://www.w3.org/2000/svg" ||
  node.namespaceURI === "http://www.w3.org/1998/Math/MathML";

// The inline style of `element`, or a TypeError where it has none, as an element in
// another namespace has none.
export function inlineStyle(element: Element) {
  if (isStyledElement(element)) return builtIn(element, "style");
  throw new TypeError("This element has no native inline style");
}
