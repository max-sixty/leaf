/* What tests/browser/test_render_reactions.py reads inside the page. */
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
