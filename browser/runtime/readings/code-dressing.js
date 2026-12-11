/* Compiled from code-dressing.ts by build/typescript.mjs; edit that file. */ /* The page's own code, drawn by the language each `<code>` names
   (syntax-tokens.js, `codeLanguage`): a block coloured by its grammar (syntax.js), a
   formula typeset (formulas.js), and every block's lines boxed so their wrapped rows
   hang from each line's indent (code-lines.js). One pass, which whatever places markup
   runs over what it placed: the page's draw (readings/authored-tree.js, `CodeBlock`), a
   message's draw and a widget's own draw (extending-leaf.md, "Connection and Effect
   lifetimes"), and the Copy watch for a block a page's script wrote
   (records/code-copy.js). The lines are boxed first, so the
   tokens land in their lines. Syntax highlighting paints only connected blocks
   (syntax.js), so dress markup once it stands in the page. */
import { PendingTaskEvent } from "../lib/pending-task.js";
import { boxLines } from "./code-lines.js";
import { highlightBlocks } from "./syntax.js";
import { typesetFormulas } from "./formulas.js";

export const dressCode = (root                                       ) => {
  boxLines(root);
  return Promise.all([highlightBlocks(root), typesetFormulas(root)]).then(() => {});
};

/** Dispatch `dressCode` completion as a `pending-task` for the Mount's owner element. */
export const dressBlock = (element         ) => {
  element.dispatchEvent(new PendingTaskEvent(dressCode(element)));
};
