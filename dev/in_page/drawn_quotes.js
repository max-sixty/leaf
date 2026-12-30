/* Compiled from drawn_quotes.ts by build/typescript.mjs; edit that file. */ /* The words a reader can comment on that the browser draws, which the eval harness's
   user selects to comment on a passage (`commentOnPassage`,
   dev/ts/commands/_eval/eval-user.ts). */
import { pageText } from "/runtime/check-api.js";

// The drawn words, each mapped back to its text node, with runs of space collapsed as
// rendering collapses them. `quotable` is the set of text nodes in the page's own
// reading (`pageText`, readings/passages.js), which keeps a tab label or a board's
// column heading and leaves out Leaf's chrome and the copies its routes echo, such as a
// contents outline's copy of a heading; hidden text is skipped too.
function drawn(quotable           ) {
  const chars           = [],
    map                   = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let space = true;
  for (let node; (node = walker.nextNode());) {
    const parent = node.parentElement;
    if (!parent || !quotable.has(node)) continue;
    if (!parent.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      continue;
    const data = node.nodeValue ?? "";
    for (let i = 0; i < data.length; i++) {
      const char = data.charAt(i);
      const blank = /\s/.test(char);
      if (blank && space) continue;
      chars.push(blank ? " " : char);
      map.push([node, i]);
      space = blank;
    }
  }
  return { text: chars.join(""), map };
}

/** Select the first of `quotes` the browser draws whole, scrolled to the window's
 *  middle, and return it, or null where it draws none. */
export function select(quotes                   )                {
  const quotable = new Set(pageText().segments.map((segment) => segment.node));
  const { text, map } = drawn(quotable);
  for (const quote of quotes) {
    const at = text.indexOf(quote);
    if (at < 0) continue;
    const first = map[at],
      last = map[at + quote.length - 1];
    if (!first || !last) continue;
    const [start, from] = first,
      [end, to] = last;
    const range = document.createRange();
    range.setStart(start, from);
    range.setEnd(end, to + 1);
    if (!range.getClientRects().length) continue;
    start.parentElement?.scrollIntoView({ block: "center", behavior: "instant" });
    const selection = getSelection();
    if (!selection) throw new Error("the document has no selection");
    selection.removeAllRanges();
    selection.addRange(range);
    return quote;
  }
  return null;
}
