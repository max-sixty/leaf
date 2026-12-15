/* Compiled from visual-mark-paint.ts by build/typescript.mjs; edit that file. */ /* Element-target marks, each standing from the call that draws it until the release it
 * returns.
 *
 * Each box a target's surface's marks stand on (`markedParts`) draws its own mark,
 * named by its states in `data-lf-mark` (element-marks.css), and each target wears
 * `data-lf-projected-mark`, so the focus floor leaves the mark to say where focus is.
 * Two targets can stand on one box, as a part does on the frame its parent is drawn
 * in, and the box draws both their states. Importing this module writes nothing. */

import { keeps } from "../lib/keeps.js";
import { markedParts, readMarkRoom } from "../dom/geometry.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";

const { elementMark: ELEMENT_MARK, projectedMark: PROJECTED_MARK } =
  RUNTIME_PAINT_ATTRIBUTE;

export function createVisualMarkPaint() {
  // Each box's marks, by the standing that drew it.
  const onBox = new Map                              ();
  const draw = (box         ) => {
    const held = new Set(
      [...(onBox.get(box)?.values() ?? [])].flatMap((states) => states.split(" ")),
    );
    if (!held.size) onBox.delete(box);
    keeps(box, ELEMENT_MARK, held.size ? [...held].sort().join(" ") : null);
  };
  return {
    /** Draw `states` (space-separated) on each box `surface`'s marks stand on. */
    stand(surface         , states        ) {
      const standing = Symbol();
      const boxes = markedParts(surface);
      const room = readMarkRoom(boxes);
      for (const box of boxes) {
        onBox.set(box, new Map(onBox.get(box)).set(standing, states));
        draw(box);
      }
      room();
      return () => {
        for (const box of boxes) {
          onBox.get(box)?.delete(standing);
          draw(box);
        }
      };
    },
    /** Have `element` wear `data-lf-projected-mark`. */
    project(element         ) {
      keeps(element, PROJECTED_MARK, "");
      return () => keeps(element, PROJECTED_MARK, null);
    },
  };
}
