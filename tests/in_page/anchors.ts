/* The anchors the page captures for a comment, what they name, and where the page
   stands them (readings/anchor-resolution.ts). An anchor is the log's own record: one
   reaches a test whole only to be passed on, to the log or to another call here, or
   compared whole with the one the log holds. What an anchor names, `reading` says. */
import {
  anchorForRange,
  pageRange,
  resolveAnchor,
  selectionAnchor,
} from "/runtime/check-api.js";
import type { Anchor } from "../../browser/types/domain.js";

/** What an anchor names: the element by its id, the control by its name, and the words
 *  quoted with those before them, each null where it names none; whether it stands
 *  detached from the place it was taken at; and whether the element and the name are
 *  all it holds (`bare`). */
export type AnchorReading = {
  element: string | null;
  name: string | null;
  quote: string | null;
  prefix: string | null;
  detached: boolean;
  bare: boolean;
};

/** What `anchor` names. */
export function reading(anchor: Anchor): AnchorReading {
  const { element, name, ...rest } = anchor;
  return {
    element: element ?? null,
    name: name ?? null,
    quote: rest.quote ?? null,
    prefix: rest.prefix ?? null,
    detached: rest.detached ?? false,
    bare: Object.keys(rest).length === 0,
  };
}

/** Where `anchor` stands: whether on a passage rather than an element, its status,
 *  whether it stands exactly, the element it lands on or the place its passage stands
 *  in, by its id, the datum that element draws (null where it draws none), and that
 *  element's words, trimmed. Null where it stands nowhere on the page. */
export function resolved(anchor: Anchor): {
  passage: boolean;
  status: "exact" | "fallback" | "outdated";
  exact: boolean;
  element: string | null;
  datum: string | null;
  words: string | null;
} | null {
  const target = resolveAnchor(anchor);
  if (!target) return null;
  const element = target.kind === "element" ? target.element : target.place;
  return {
    passage: target.kind === "passage",
    status: target.status,
    exact: target.exact,
    element: element?.id ?? null,
    datum: element?.getAttribute("data-lf-datum") ?? null,
    words: element?.textContent.trim() ?? null,
  };
}

/** What the anchor the page captures for all `target` holds names, as a selection of
 *  it would give a comment, and whether the page stands that anchor exactly. */
export function contentsReading(target: Element): AnchorReading & { exact: boolean } {
  const range = document.createRange();
  range.selectNodeContents(target);
  const anchor = anchorForRange(range);
  if (!anchor) throw new Error(`#${target.id}'s contents capture no anchor`);
  return { ...reading(anchor), exact: resolved(anchor)?.exact ?? false };
}

/** The anchor the page captures for the user's selection, as `c` takes it for a
 *  comment (annotations/composing/capture.ts, `selectionAnchor`), or null where the
 *  range the user drew (`pageRange`) is a caret or holds no words of the page. */
export function selectedAnchor(): Anchor | null {
  const selection = getSelection();
  if (!selection?.rangeCount || pageRange(selection).collapsed) return null;
  return selectionAnchor(selection);
}
