/* The check's two looks at the page a frame apart (server/render/version.ts).
 *
 * The browser's tree gives no signal that its drawing has finished, so the check reads
 * the page once no widget says it is busy, nothing moves (`pageSettled`) and Leaf's
 * rendering has settled (`rendered`), looks again a frame later, and says a finding may
 * describe an unfinished draw where anything it draws changed in between. A look is
 * each drawn element's box and its own words. */
import { drawnElements, isText } from "/runtime/lib/shadow-tree.js";
import { at } from "./locate.js";

interface Seen {
  box: string;
  size: string;
  words: string;
}

const read = (): Map<Element, Seen> => {
  const seen = new Map<Element, Seen>();
  const { scrollX, scrollY } = window;
  for (const element of drawnElements(document.body)) {
    const { left, top, width, height } = element.getBoundingClientRect();
    let words = "";
    for (const node of element.childNodes) if (isText(node)) words += node.data;
    seen.set(element, {
      box: `${Math.round(left + scrollX)},${Math.round(top + scrollY)}`,
      size: `${Math.round(width)}x${Math.round(height)}`,
      words,
    });
  }
  return seen;
};

let first: Map<Element, Seen> | null = null;

/** Take the first look. */
export function look(): void {
  first = read();
}

/** Look again, and name up to five elements that changed since the first look: those
 *  that came, went, changed size or words, or else those that only moved. */
export function lookAgain(): string[] {
  const before = first ?? new Map<Element, Seen>();
  first = null;
  const now = read();
  const changed: Element[] = [];
  const moved: Element[] = [];
  for (const [element, was] of before) {
    const is = now.get(element);
    if (!is || is.size !== was.size || is.words !== was.words) changed.push(element);
    else if (is.box !== was.box) moved.push(element);
  }
  for (const element of now.keys()) if (!before.has(element)) changed.push(element);
  return [...new Set((changed.length ? changed : moved).map(at))].slice(0, 5);
}
