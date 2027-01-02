/* Whether the user can see what a box was measured from, which admits a target to a map
   of hints and a match to page search.

   Geometry cannot answer it: a panel, a fixed sheet or an ordinary page box covers a
   member without clipping its rectangle. So this asks the rendered stack inside the box,
   and makes the member itself answer, a cover being exactly the case where something else
   does. Most chrome answers, which is how a card behind the open panel leaves the map. A
   hint layer takes no presses, so a chip cannot answer for the member under it. A box
   with no member of its own, such as a Range's, which may run across several blocks,
   takes any page element, no one element owning the whole box.

   The floating panel's row at the window's foot never decides a map's members. It states
   the armed map's filter and changes as the user types it, so a map that read it would
   lose members as it armed and swap codes as its own legend grew. The placement pass
   moves a chip that would land there (`seatHints`, hints.js), or withholds it. */
import { elementFromPointAcross } from "../passages.js";
import { layoutWindow, shownParts } from "../../dom/geometry.js";
import { clamp } from "../../lib/rect.js";
import { intersect, overlaps } from "../../shared/rect.js";
import { renderedUnder } from "../../shared/shadow-tree.js";
import { inChrome } from "../../base/ui-marks.js";
import type { Box } from "../../base/box.js";

export function exposes(
  member: Element | null,
  box: Box,
  exposure: "across" | "self" = "across",
) {
  // Ask inside a box the member actually paints. Its bounds are not always one of them:
  // a `display: contents` element's are the union of its children's, and the space
  // between two of them belongs to whatever stands behind.
  const painted = member ? shownParts(member) : [];
  const aims =
    painted.length === 1 && painted[0] === member
      ? [box]
      : painted
          .map((part) => part.getBoundingClientRect())
          .filter((part) => overlaps(part, box))
          .map((part) => intersect(part, box));
  const room = layoutWindow();
  return (aims.length ? aims : [box]).some((aim) => {
    const onTop = elementFromPointAcross(
      clamp((aim.left + aim.right) / 2, 0, room.right - 1),
      clamp((aim.top + aim.bottom) / 2, room.top, room.bottom - 1),
    );
    if (!member) return !inChrome(onTop);
    return exposure === "self" ? member.contains(onTop) : renderedUnder(onTop, member);
  });
}
