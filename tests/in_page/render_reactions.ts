/* What tests/browser/test_render_reactions.py reads inside the page, and the changes
   it makes to a visual, each said as its provider says its layout changed
   (`layoutChanged`). */
import { visualActionAnchor, visualParts } from "/runtime/check-api.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { shownWindow } from "/runtime/widget-api.js";

/** The band a float may stand in, in viewport terms: the window the page shows over the
 *  columns `float` stands across, from its head to any chrome over those columns, such
 *  as the panel's row under the page column (dom/geometry.ts, `shownWindow`), inside
 *  the gutters. */
export function floatRoom(float: Element): {
  top: number;
  bottom: number;
  right: number;
} {
  const { left, right } = float.getBoundingClientRect();
  const shown = shownWindow({ across: { left, right } });
  return {
    top: shown.top,
    bottom: shown.bottom,
    right: Math.min(innerWidth, document.body.getBoundingClientRect().right) - 8,
  };
}

/** Move the part `id` of `diagram` down 60px, as the diagram redraws it, and say so to
 *  Leaf as its provider declares a change of geometry (`layoutChanged`). */
export function movePart(diagram: Element, id: string): void {
  const part = visualParts(diagram).find((one) => one.id === id)?.element;
  if (!part) throw new Error(`the diagram has no part ${id}`);
  part.setAttribute(
    "transform",
    `${part.getAttribute("transform") ?? ""} translate(0 60)`,
  );
  layoutChanged(diagram);
}

type Target = { element: string | null; part: string | null };
const targetOf = (control: Element): Target => {
  const anchor = visualActionAnchor(control);
  if (!anchor) throw new Error("a visual action stands for no target");
  return { element: anchor.element ?? null, part: anchor.part ?? null };
};

/** The element and part each visual action of `controls` stands for. */
export function targets(controls: Element[]): Target[] {
  return controls.map(targetOf);
}

/** The element and part the visual action `control` stands for. */
export function target(control: Element): Target {
  return targetOf(control);
}

/** The part each visual action standing for the element `id` stands for, in the
 *  order the page holds them, null for the element itself. */
export function partsFor(id: string): (string | null)[] {
  return [...document.querySelectorAll(".lf-visual-action")]
    .map(targetOf)
    .filter((one) => one.element === id)
    .map((one) => one.part);
}

/** Whether the visual actions standing for the element `id` stand, in order, for
 *  `parts`. */
export function partsForAre(id: string, parts: (string | null)[]): boolean {
  return JSON.stringify(partsFor(id)) === JSON.stringify(parts);
}

/** Whether `control` still stands, holds the user's focus, and is the last of the
 *  visual actions standing for the element `id`, in the order the page holds them. */
export function focusedLastFor(control: Element, id: string): boolean {
  const standing = [...document.querySelectorAll(".lf-visual-action")].filter(
    (one) => targetOf(one).element === id,
  );
  return (
    control.isConnected &&
    document.activeElement === control &&
    standing.at(-1) === control
  );
}

type FixturePart = { id: string; label: string };
const isFixturePart = (part: unknown): part is FixturePart =>
  typeof part === "object" && part !== null && "id" in part && "label" in part;

/** The parts the visual fixture `visual` states, which it keeps as its own `parts`
 *  (tests/fixtures/widgets/visual-fixture.js) and Leaf reads through its `lfParts`. */
const fixtureParts = (visual: Element): unknown[] => {
  const parts: unknown = Reflect.get(visual, "parts");
  if (!Array.isArray(parts)) throw new Error(`${visual.id} is no visual fixture`);
  return parts;
};

/** Label the part `id` of the visual fixture `visual` `label`, and say so as its
 *  provider does. */
export function relabelPart(visual: Element, id: string, label: string): void {
  const part = fixtureParts(visual).find(
    (one): one is FixturePart => isFixturePart(one) && one.id === id,
  );
  if (!part) throw new Error(`${visual.id} has no part ${id}`);
  part.label = label;
  layoutChanged(visual);
}

/** Reverse the order of the visual fixture `visual`'s parts, and say so as its
 *  provider does. */
export function reverseParts(visual: Element): void {
  fixtureParts(visual).reverse();
  layoutChanged(visual);
}

/** Give `element` the role `role`, or take its role away for null, and say so as a
 *  widget does after changing what it holds. */
export function takeRole(element: Element, role: string | null): void {
  if (role) element.setAttribute("role", role);
  else element.removeAttribute("role");
  layoutChanged(element);
}

/** Stage an empty picture of each id of `ids` in `host`'s shadow tree, and say so as
 *  the widget does. */
export function stagePictures(host: Element, ids: readonly string[]): void {
  const root = host.shadowRoot;
  if (!root) throw new Error(`${host.localName} has no shadow tree`);
  for (const id of ids) {
    const picture = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    picture.id = id;
    picture.setAttribute("viewBox", "0 0 20 20");
    root.append(picture);
  }
  layoutChanged(host);
}
