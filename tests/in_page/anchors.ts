/* Where the page stands a comment's anchor (readings/anchor-resolution.ts,
   `resolveAnchor`) and the anchor it captures for a range. An anchor is the log's own
   record, which the server captures and stores, so it crosses whole, typed as the log
   types it. */
import {
  anchorForRange,
  pageRange,
  resolveAnchor,
  selectionAnchor,
} from "/runtime/check-api.js";
import type { Anchor } from "../../browser/types/domain.js";

/** Where `anchor` stands: its status, whether it stands exactly, whether the element
 *  it lands on is the one the anchor names (`named`), the datum that element draws
 *  (null where it draws none), and that element's words. Null where it stands nowhere
 *  on the page. */
export function resolved(anchor: Anchor): {
  status: "exact" | "fallback" | "outdated";
  exact: boolean;
  named: boolean;
  datum: string | null;
  words: string | null;
} | null {
  const target = resolveAnchor(anchor);
  if (!target) return null;
  const element = target.kind === "element" ? target.element : target.place;
  return {
    status: target.status,
    exact: target.exact,
    named: Boolean(element && anchor.element && element.id === anchor.element),
    datum: element?.getAttribute("data-lf-datum") ?? null,
    words: element?.textContent.trim() ?? null,
  };
}

/** The anchor the page captures for all the words `target` holds, as a selection of
 *  them would give a comment. */
export function anchorForWords(target: Element): Anchor | null {
  const range = document.createRange();
  range.selectNodeContents(target);
  return anchorForRange(range);
}

/** The anchor the page captures for the user's selection, as `c` takes it for a
 *  comment (annotations/composing/capture.ts, `selectionAnchor`), or null where the
 *  range the user drew (`pageRange`) is a caret or holds no words of the page. */
export function selectedAnchor(): Anchor | null {
  const selection = getSelection();
  if (!selection?.rangeCount || pageRange(selection).collapsed) return null;
  return selectionAnchor(selection);
}
