/* The anchors the page captures and resolves (readings/anchor-resolution.ts): a
   comment's anchor crosses whole, in the form the page's log records it. */
import {
  aimTargetAt,
  aimTargets,
  anchorForRange,
  captured,
  resolveAnchor,
  selectionAnchor as capturedSelection,
} from "/runtime/check-api.js";
import { inlineText } from "/runtime/lib/inline.js";
import { anchorLabel, readAtom } from "/runtime/widget-api.js";
import type { Anchor } from "../../browser/types/domain.js";

type Target = NonNullable<ReturnType<typeof resolveAnchor>>;

// The status a resolution reports (readings/resolved-target.ts), in the words the
// tests compare: the table names every status the runtime's type allows, so one it
// renames or adds fails here.
const STATUS = {
  exact: "exact",
  fallback: "fallback",
  outdated: "outdated",
} as const satisfies Record<Target["status"], string>;

/** How the page resolves `anchor` now (`resolveAnchor`): whether it finds words rather
 *  than an element, whether exactly, the status it reports, and the id of the element
 *  holding it, or null where it finds none. */
export function resolution(anchor: Anchor): {
  passage: boolean;
  exact: boolean;
  status: (typeof STATUS)[Target["status"]];
  element: string | null;
} | null {
  const target = resolveAnchor(anchor);
  if (!target) return null;
  return {
    passage: target.kind === "passage",
    exact: target.exact,
    status: STATUS[target.status],
    element: "element" in target ? target.element.id : null,
  };
}

/** The words of the element `anchor` resolves to, trimmed, or null where it resolves to
 *  no element. */
export function resolvedWords(anchor: Anchor): string | null {
  const target = resolveAnchor(anchor);
  return target && "element" in target
    ? (target.element.textContent?.trim() ?? "")
    : null;
}

/** The anchor the user's selection captures, as `c` would comment on it, or null where
 *  it captures none. */
export function selectionAnchor(): Anchor | null {
  const selection = getSelection();
  if (!selection) throw new Error("the document has no selection");
  return capturedSelection(selection);
}

/** The anchor a range over all of `element`'s contents captures, or null where it
 *  captures none. */
export function contentsAnchor(element: Element): Anchor | null {
  const range = document.createRange();
  range.selectNodeContents(element);
  return anchorForRange(range);
}

type AimTarget = NonNullable<ReturnType<typeof aimTargetAt>>;

const designReading = (target: AimTarget) => {
  const resolved = resolveAnchor(target.anchor);
  return {
    anchor: target.anchor,
    label: target.label,
    exact: resolved?.exact ?? null,
    status: resolved ? STATUS[resolved.status] : null,
  };
};

/** Each target Design mode offers the picker, as its capture commits it: its anchor
 *  and the words it is announced by, with how the page resolves that anchor. */
export function designOffers() {
  return aimTargets({ design: true }).map((offer) => designReading(captured(offer)));
}

/** The target a press on `control` reads in Design mode, as its capture commits it,
 *  or null where it reads none: its anchor and announcement, how the page resolves
 *  the anchor, the names Threads gives it as a comment's anchor and as a design
 *  comment's, and the picker's entry for that same control, as offered and as captured,
 *  with how many offers share its element and name. */
export function designTarget(control: Element) {
  const target = captured(aimTargetAt(control, { design: true }));
  if (!target) return null;
  const inventory = aimTargets({ design: true });
  const identity = (one: AimTarget) => one.controlElement ?? one.element;
  const listed = inventory.find((offer) => identity(offer) === identity(target));
  const chosen = captured(listed);
  return {
    ...designReading(target),
    ordinary: inlineText(anchorLabel(readAtom, target.anchor)),
    design: inlineText(anchorLabel(readAtom, target.anchor, "design")),
    listed: listed?.anchor ?? null,
    offers: inventory.filter(
      (offer) =>
        offer.anchor.element === target.anchor.element &&
        offer.anchor.name === target.anchor.name,
    ).length,
    chosen: chosen ? { anchor: chosen.anchor, label: chosen.label } : null,
  };
}
