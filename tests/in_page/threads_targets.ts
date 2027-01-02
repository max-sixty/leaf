/* What tests/e2e/browser/threads/targets.spec.ts reads inside the page. */
import { readAtom, resolveAnchor, shownParts } from "/runtime/check-api.js";
import { readThreads } from "/runtime/leaf.js";

/** How `element` draws, read at once: its height, its `display`, and each part it shows
 *  through (dom/geometry.ts, `shownParts`), by its id or else its tag. */
export function drawing(element: Element): {
  height: number;
  display: string;
  parts: string[];
} {
  return {
    height: element.getBoundingClientRect().height,
    display: getComputedStyle(element).display,
    parts: shownParts(element).map((part) => part.id || part.localName),
  };
}

/** What the anchor of the thread `id` resolves to on the page now
 *  (readings/anchor-resolution.ts, `resolveAnchor`): an element or a passage, whether it
 *  holds exactly what the anchor quoted, and its status; null where it resolves to
 *  nothing. */
export function anchorReading(
  id: string,
): { kind: string; exact: boolean; status: string } | null {
  const thread = readThreads(readAtom).threads.find((one) => one.id === id);
  if (!thread?.anchor) throw new Error(`the page holds no thread ${id} on an anchor`);
  const target = resolveAnchor(thread.anchor);
  return (
    target && {
      kind: target.kind,
      exact: target.status === "exact",
      status: target.status,
    }
  );
}
