/* Compiled from render_work.ts by build/typescript.mjs; edit that file. */ /* What tests/e2e/browser/projection/work-status.spec.ts reads inside the page: the words a work
   item's generated status says, and the passages comments on it capture and resolve
   to (readings/anchor-resolution.ts). */
import { anchorForRange, readAtom, resolveAnchor } from "/runtime/check-api.js";
import { readThreads } from "/runtime/threads.js";
import { says } from "/runtime/widget-api.js";

/** The words `status` says, the passage a comment on all of its words captures, by the
 *  element it stands in, its words and the words around them, and what that passage
 *  resolves to: its kind and whether it resolves exactly. */
export function statusReading(status         )









  {
  const range = document.createRange();
  range.selectNodeContents(status);
  const anchor = anchorForRange(range);
  if (!anchor) throw new Error("a comment on the status captures no passage");
  const resolved = resolveAnchor(anchor);
  return {
    words: says(readAtom, status),
    anchor: {
      element: anchor.element ?? null,
      quote: anchor.quote ?? null,
      prefix: anchor.prefix ?? null,
      suffix: anchor.suffix ?? null,
    },
    kind: resolved?.kind ?? null,
    exact: resolved && "exact" in resolved ? resolved.exact : null,
  };
}

/** For each thread `ids` names, the quote its admitted anchor holds and whether that
 *  anchor resolves to it exactly now. */
export function threadQuotes(
  ids          ,
)                                             {
  const threads = readThreads(readAtom).threads;
  return ids.map((id) => {
    const anchor = threads.find((thread) => thread.id === id)?.anchor;
    if (!anchor) throw new Error(`the page holds no thread ${id} about a passage`);
    const found = resolveAnchor(anchor);
    return {
      quote: anchor.quote ?? null,
      exact: (found && "exact" in found ? found.exact : false) ?? false,
    };
  });
}
