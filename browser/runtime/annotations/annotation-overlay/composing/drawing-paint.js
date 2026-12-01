/* Saved drawing annotations selected from the canonical Thread/target reading.
 *
 * This optional producer supplies generic ink descriptions. It owns no SVG nodes,
 * geometry, cache or scheduled work; native drawing-ink renders its records beside
 * active/draft ink. Page-owned annotation presentation omits this producer entirely.
 */
import { exactTarget } from "../../../readings/resolved-target.js";
import { placedThread } from "../../../records/thread/placement.js";

/** @param {readonly Pick<ReturnType<typeof import("../../../records/thread/state.js").threadList>[number], "id" | "root" | "resolved">[]} threads */
export function postedDrawings(threads) {
  const drawings = [];
  for (const thread of threads) {
    if (thread.resolved || !thread.root.drawing) continue;
    const place = placedThread(thread.id);
    const target = exactTarget(place);
    if (!target) continue;
    drawings.push({
      drawing: thread.root.drawing,
      target,
      className: "lf-drawing-posted",
      id: thread.id,
    });
  }
  return drawings;
}
