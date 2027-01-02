/* What the page says in each of its text blocks, beside what the server's history of it
   holds (`GET /api/history`). */
import { TEXT_BLOCK, inPage, queryAllUnder } from "/runtime/check-api.js";
import { readAtom, passageText } from "/runtime/leaf.js";

/** The words of each text block the page shows, in the order it shows them. */
export const textBlocks = (): string[] =>
  queryAllUnder(document, TEXT_BLOCK)
    .filter((block) => inPage(block) && !block.closest(".lf-ui"))
    .map((block) => passageText(readAtom, block))
    .filter(Boolean);

/** Whether an element of `tag` is a text block. */
export const isTextBlock = (tag: string) => TEXT_BLOCK.split(",").includes(tag);
