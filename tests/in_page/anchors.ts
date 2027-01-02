/* The anchors the page captures for a comment, what they name, and where the page
   stands them (readings/anchor-resolution.ts). An anchor is the log's own record, so one
   reaches a test whole only to be put on the log, compared with the one the log holds,
   or handed to another call here; what it names, `reading` says. */
import {
  anchorForRange,
  holdsRange,
  pageRange,
  resolveAnchor,
  selectionAnchor,
} from "/runtime/check-api.js";
import type { Anchor } from "../../browser/types/domain.js";

/** What `anchor` names: the element by its id, the control by its name, the words quoted
 *  with those before them, and the datum with the page source it is drawn from and the
 *  revision of that source, each null where it names none; whether it stands detached
 *  from the place it was taken at; and whether the element and the name are all it
 *  holds (`bare`). */
export function reading(anchor: Anchor) {
  const { element, name, ...rest } = anchor;
  return {
    element: element ?? null,
    name: name ?? null,
    quote: rest.quote ?? null,
    prefix: rest.prefix ?? null,
    item: rest.item ?? null,
    source: rest.source ?? null,
    revision: rest.source_revision ?? null,
    detached: rest.detached ?? false,
    bare: Object.keys(rest).length === 0,
  };
}
export type AnchorReading = ReturnType<typeof reading>;

/** Where `anchor` stands: whether on a passage rather than an element, its status,
 *  whether it stands exactly, the element it lands on or the place its passage stands
 *  in, by its id, the datum that element draws (null where it draws none), and that
 *  element's words, trimmed. Null where it stands nowhere on the page. */
export function resolved(anchor: Anchor): {
  passage: boolean;
  status: "exact" | "fallback" | "outdated";
  exact: boolean;
  element: string | null;
  item: string | null;
  words: string | null;
} | null {
  const target = resolveAnchor(anchor);
  if (!target) return null;
  const element = target.kind === "element" ? target.element : target.place;
  return {
    passage: target.kind === "passage",
    status: target.status,
    exact: target.status === "exact",
    element: element?.id ?? null,
    item: element?.getAttribute("data-lf-item") ?? null,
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

/** What the anchor the page captures for the user's selection names, as `c` takes it
 *  for a comment (annotations/composing/capture.ts, `selectionAnchor`), with the anchor
 *  itself to pass on. Null where the range the user drew (`pageRange`) is a caret or
 *  lies in nothing a comment can be about. */
export function selectedPassage(): (AnchorReading & { anchor: Anchor }) | null {
  const selection = getSelection();
  if (!holdsRange(selection) || pageRange(selection).collapsed) return null;
  const anchor = selectionAnchor(selection);
  return anchor && { ...reading(anchor), anchor };
}
