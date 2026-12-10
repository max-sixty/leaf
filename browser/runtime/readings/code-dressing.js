/* Compiled from code-dressing.ts by build/typescript.mjs; edit that file. */ /* The page's own code, drawn by the language each `<code>` names
   (syntax-tokens.js, `codeLanguage`): a block coloured by its grammar (syntax.js), a
   formula typeset (formulas.js), and every block's lines boxed so their wrapped rows
   hang from each line's indent (code-lines.js). One pass, which whatever places markup
   runs over what it placed: the page's draw (readings/authored-tree.js, `CodeBlock`), a
   message's draw and a widget's own draw (extending-leaf.md, "Connection and Effect
   lifetimes"), such as a draft's repaint of its body. The lines are boxed first, so the
   tokens land in their lines. */
import { boxLines } from "./code-lines.js";
import { highlightBlocks } from "./syntax.js";
import { typesetFormulas } from "./formulas.js";

export const dressCode = (root                                       ) => {
  boxLines(root);
  return Promise.all([highlightBlocks(root), typesetFormulas(root)]).then(() => {});
};

const activeBlocks = new Set               ();

/** Dress an `AuthoredTree` `CodeBlock` and track it so boot installation awaits its
 *  completion without running a second whole-document `dressCode` pass. */
export const dressCodeBlock = (element         )                => {
  const work = dressCode(element).finally(() => {
    activeBlocks.delete(work);
  });
  activeBlocks.add(work);
  return work;
};

/** Wait until every in-flight `CodeBlock` dressing pass has settled. */
export const whenCodeBlocksDressed = async ()                => {
  while (activeBlocks.size > 0) await Promise.all([...activeBlocks]);
};
