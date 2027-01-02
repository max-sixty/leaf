/* What tests/e2e/browser/aim/ and tests/e2e/journeys/render-aim.spec.ts read inside the
   page. */
import {
  aimTargetAt,
  aimTargets,
  anchorForRange,
  captured,
  findQuote,
  markedParts,
  pageText,
  resolveAnchor,
  reveal,
  RUNTIME_PAINT_ATTRIBUTE,
  segmentsIn,
  spanIn,
  visualParts,
  WORKS,
} from "/runtime/check-api.js";
import { setButtonAttributes } from "/runtime/lib/controls.js";
import { inlineText } from "/runtime/lib/inline.js";
import { upFrom } from "/runtime/lib/composed-tree.js";
import { anchorLabel, readAtom, retainUserIntent } from "/runtime/leaf.js";
import { quoteRange } from "../../dev/in_page/quotes.js";
import { bringBack } from "./anchored_box.js";
import { type AnchorReading, reading, resolved } from "./anchors.js";
import { scrollGesture } from "./scrolling.js";

/** Scroll `box` as `scrollGesture` does, reading on each frame the top of each
 *  select-mode chip, by its code, among those clear of the window's head and foot. */
export function chipTops(box: Element, by: number, frames: number) {
  return scrollGesture(box, by, frames, () => {
    const foot = 40;
    return Object.fromEntries(
      [
        ...document.querySelectorAll<HTMLElement>(
          ".lf-select-mode-hint[data-lf-hint-code]",
        ),
      ]
        .map(
          (chip) =>
            [chip.dataset.lfHintCode, chip.getBoundingClientRect().top] as const,
        )
        .filter(([, top]) => top > foot && top < innerHeight - 120),
    );
  });
}

/** What the arm says about the next press at `x`, `y`, in the one property on screen
 *  before the box is read: the cursor of the deepest element there, where the aim
 *  stands its hand, and whether that element is in a control, which keeps a cursor of
 *  its own (annotations/page-geometry.ts). */
export function cursorAt(
  x: number,
  y: number,
): { cursor: string | null; control: boolean } {
  let el = document.elementFromPoint(x, y);
  for (
    let inner = el?.shadowRoot?.elementFromPoint(x, y);
    el && inner && inner !== el;
  ) {
    el = inner;
    inner = el.shadowRoot?.elementFromPoint(x, y);
  }
  let control = false;
  for (let at = el; at && !control; at = upFrom(at)) control = at.matches(WORKS);
  return { cursor: el ? getComputedStyle(el).cursor : null, control };
}

/** The page as a press leaves it, against the layer over it, where an effect nobody
 *  asked for shows. It is read as markup because a widget acting states itself there
 *  however it renders: an attribute picked, a panel hidden, an editor opened.
 *
 *  The runtime's paint (`RUNTIME_PAINT_ATTRIBUTE`, base/page-paint.ts), such as where
 *  the pointer rests and the marks Leaf has a box draw round itself, comes off, as
 *  source snapshots take it off, and so does the generated binding seat. Generated text
 *  is blanked, since a widget may render a clock and a clock turning is no press. Leaf
 *  names the box a comment stands against in an element's inline style (`nameAnchor`,
 *  css-anchors.ts), which comes off too, and the rest of the style is compared by its
 *  declarations, since a CSSOM write reserializes the whole attribute. An emptied class
 *  attribute is the outline coming off an element with no class of its own, which
 *  DOMTokenList leaves behind as `class=""`. Attributes are compared in name order,
 *  since one removed and set again moves to the end, as a key badge's `hidden` does
 *  when focus comes back to its control and leaves again. */
export function pageMarkup(): string {
  const paints = Object.values(RUNTIME_PAINT_ATTRIBUTE);
  return [...document.body.children]
    .filter((n) => !n.classList.contains("lf-chrome"))
    .map((n) => {
      const c = n.cloneNode(true);
      if (!(c instanceof Element)) throw new Error("a body child cloned as no element");
      for (const g of c.querySelectorAll("[data-lf-gen]")) g.textContent = "";
      if (c instanceof HTMLElement && c.dataset.lfGen !== undefined) c.textContent = "";
      for (const el of [c, ...c.querySelectorAll("*")]) {
        el.classList.remove("lf-binding-slot");
        for (const paint of paints) el.removeAttribute(paint);
        const attributes = [...el.attributes]
          .map(({ name, value }) => [name, value] as const)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        for (const [name] of attributes) el.removeAttribute(name);
        for (const [name, value] of attributes) el.setAttribute(name, value);
        if (
          !(
            el instanceof HTMLElement ||
            el instanceof SVGElement ||
            el instanceof MathMLElement
          )
        )
          continue;
        el.style.removeProperty("anchor-name");
        if (el.style.cssText) el.setAttribute("style", el.style.cssText);
        else el.removeAttribute("style");
      }
      return c.outerHTML;
    })
    .join("")
    .replaceAll(' class=""', "");
}

/** Whether `element` is one of the page's own controls (dom/control-selectors.ts,
 *  `WORKS`), which keep their press and their cursor. */
export function isControl(element: Element): boolean {
  return element.matches(WORKS);
}

/** Give each of `rows` a Delete row press Leaf draws (lib/controls.ts, `setButtonAttributes`),
 *  with no words of its own: generated chrome, as a widget's would be. */
export function offerDeleteRow(rows: Element[]): void {
  for (const row of rows) {
    const button = setButtonAttributes(document.createElement("button"), "word");
    button.textContent = "Remove";
    button.setAttribute("aria-label", "Delete row");
    row.append(button);
  }
}

/** What the anchor a range captures over the first run of `words` in `element` names,
 *  and whether the page resolves it to the very words the range held. */
export function capturedWords(
  element: Element,
  words: string,
): AnchorReading & { resolvesThere: boolean } {
  const range = quoteRange(element, words);
  if (!range)
    throw new Error(
      `no text under ${element.id || element.localName} holds “${words}”`,
    );
  const anchor = anchorForRange(range);
  if (!anchor) throw new Error(`the range over “${words}” captures no anchor`);
  const target = resolveAnchor(anchor);
  const wanted = spanIn(pageText(), segmentsIn(range));
  const found = target?.kind === "passage" ? spanIn(pageText(), target.segments) : null;
  return {
    ...reading(anchor),
    resolvesThere: JSON.stringify(found) === JSON.stringify(wanted),
  };
}

type AimTarget = NonNullable<ReturnType<typeof aimTargetAt>>;

const designReading = (target: AimTarget) => {
  const at = resolved(target.anchor);
  return {
    ...reading(target.anchor),
    anchor: target.anchor,
    label: target.label,
    exact: at?.exact ?? null,
    status: at?.status ?? null,
  };
};

/** Each target Design mode offers the picker, as its capture commits it: what its
 *  anchor names, the anchor itself, for comparing with the log's, the words it is
 *  announced by, and how the page resolves that anchor. */
export function designOffers() {
  return aimTargets({ design: true }).map((offer) => designReading(captured(offer)));
}

/** The target a press on `control` reads in Design mode, as its capture commits it
 *  (as `designOffers` gives one), or null where it reads none; with the names Threads
 *  gives its anchor as a comment's and as a design comment's, what the picker's entry
 *  for that same control names as offered, how many offers share its element and name,
 *  and that entry's anchor and announcement as captured. */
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
    listed: listed ? reading(listed.anchor) : null,
    offers: inventory.filter(
      (offer) =>
        offer.anchor.element === target.anchor.element &&
        offer.anchor.name === target.anchor.name,
    ).length,
    chosen: chosen ? { anchor: chosen.anchor, label: chosen.label } : null,
  };
}

/** For each of `quotes`, whether the page's reading finds it within `within`
 *  (readings/passages.ts, `findQuote`). */
export function findsQuotes(within: Element, quotes: string[]): boolean[] {
  return quotes.map((quote) => findQuote(pageText(), quote, {}, within).length > 0);
}

/** For each of `diagrams`, by its id, each part it admits (state/visual-parts.ts): its
 *  id and label, and each box its marks stand on, by tag and by the id of the shape
 *  group that draws it. */
export function partMarks(diagrams: Element[]) {
  return Object.fromEntries(
    diagrams.map((diagram) => [
      diagram.id,
      visualParts(diagram).map((part) => [
        part.id,
        part.label,
        markedParts(part.surface ?? part.element).map((shown) => [
          shown.localName,
          shown.closest<SVGElement | HTMLElement>("g[data-id]")?.dataset["id"] ?? null,
        ]),
      ]),
    ]),
  );
}

/** Reveal `element`, as a widget's reveal brings a hidden view of its own forward
 *  (dom/widget-elements.ts, `reveal`), on behalf of what the user is doing now. */
export function revealView(element: Element): void {
  reveal(element, retainUserIntent());
}

/** Give back the reach stop Leaf lent `element`, keeping a tabindex another owner has
 *  set since (dom/focus-targets.ts, `releaseReachStop`). */
export { releaseReachStop } from "/runtime/check-api.js";

const frame = () => new Promise((done) => requestAnimationFrame(done));

/** Scroll the window to 500, change `paragraph` under the comment box's Range by
 *  `change` (rewriting its words or replacing it), and bring the comment box's surface
 *  back at once in the same task (`bringBack`), before any observer of the change runs:
 *  the window's scroll before the bring-back and two frames after it. */
export async function changeThenBringBack(
  paragraph: Element,
  change: "text" | "replacement",
): Promise<{ before: number; after: number }> {
  const field = document.querySelector(".lf-response-control");
  if (!field) throw new Error("the page has no comment box open");
  window.scrollTo(0, 500);
  if (change === "text") {
    if (!(paragraph.firstChild instanceof Text))
      throw new Error("the paragraph holds no text");
    paragraph.firstChild.data = "Repeated failed text.";
  } else {
    const replacement = document.createElement("p");
    replacement.textContent = "Replacement passage.";
    paragraph.replaceWith(replacement);
  }
  const before = scrollY;
  bringBack(field);
  await frame();
  await frame();
  return { before, after: scrollY };
}
