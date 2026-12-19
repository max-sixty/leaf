/* Compiled from quotes.ts by build/typescript.mjs; edit that file. */ /* Words found in the page's text, which leaf_dev's page code aims at, selects and
   measures by. */

/** The range of the first run of `words` in the text under `root`, across text nodes
 *  as a passage may run, or null where the text holds none. */
export function quoteRange(root      , words        )               {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes                   = [];
  let text = "";
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    nodes.push([node, text.length]);
    text += node.nodeValue ?? "";
  }
  const start = text.indexOf(words);
  if (start < 0) return null;
  const at = (offset        )                 => {
    const found = nodes.findLast(([, base]) => base <= offset);
    if (!found) throw new Error(`no text under ${root.nodeName} holds “${words}”`);
    const [node, base] = found;
    return [node, offset - base];
  };
  const range = document.createRange();
  range.setStart(...at(start));
  range.setEnd(...at(start + words.length));
  return range;
}

/** Select the first run of `text` in the element `selector` names, and return what the
 *  selection holds, or null where its text holds none. */
export function selectWords(selector        , text        )                {
  const root = document.querySelector(selector);
  if (!root) throw new Error(`no element matches ${selector}`);
  const range = quoteRange(root, text);
  if (!range) return null;
  const selection = getSelection();
  if (!selection) throw new Error("the document has no selection");
  selection.removeAllRanges();
  selection.addRange(range);
  return selection.toString();
}
