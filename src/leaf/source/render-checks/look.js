/* The check's two looks at the page a frame apart (render_gate/version.py).
 *
 * The browser's tree gives no signal that its drawing has finished, so the check reads
 * the page once no widget says it is busy and nothing moves (`pageSettled`), looks again
 * a frame later, and says a finding may describe an unfinished draw where anything it
 * draws changed in between. A look is each drawn element's box and its own words. */
import { drawnElements } from "/runtime/lib/shadow-tree.js";
import { at } from "./locate.js";

/** @typedef {{box: string, size: string, words: string}} Seen */

/** @returns {Map<Element, Seen>} */
const read = () => {
  /** @type {Map<Element, Seen>} */
  const seen = new Map();
  const { scrollX, scrollY } = window;
  for (const element of drawnElements(document.body)) {
    const { left, top, width, height } = element.getBoundingClientRect();
    let words = "";
    for (const node of element.childNodes)
      if (node.nodeType === Node.TEXT_NODE) words += /** @type {Text} */ (node).data;
    seen.set(element, {
      box: `${Math.round(left + scrollX)},${Math.round(top + scrollY)}`,
      size: `${Math.round(width)}x${Math.round(height)}`,
      words,
    });
  }
  return seen;
};

/** @type {Map<Element, Seen> | null} */
let first = null;

/** Take the first look, and say how many drawn elements it saw. */
export function look() {
  first = read();
  return first.size;
}

/** Look again, and name up to five elements that changed since the first look: those
 *  that came, went, changed size or words, or else those that only moved. */
export function lookAgain() {
  const before = first ?? new Map();
  first = null;
  const now = read();
  /** @type {Element[]} */
  const changed = [];
  /** @type {Element[]} */
  const moved = [];
  for (const [element, was] of before) {
    const is = now.get(element);
    if (!is || is.size !== was.size || is.words !== was.words) changed.push(element);
    else if (is.box !== was.box) moved.push(element);
  }
  for (const element of now.keys()) if (!before.has(element)) changed.push(element);
  return [...new Set((changed.length ? changed : moved).map(at))].slice(0, 5);
}
