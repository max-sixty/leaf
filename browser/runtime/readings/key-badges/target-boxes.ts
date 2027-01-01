/* What the user can see of a target: the one reading a map of hints takes its members
   and their boxes from.

   One pass constructs this reading once and asks it for every member, so the clips over
   shared ancestors are walked once and every member is admitted and tested for exposure
   against the same chrome.

   Two readings of a member's usable box stand here, and what differs between them is
   which box they start from rather than what the user can see of it. `badgeBox` starts
   at the member's own corner — the corner a badge hangs off, which for an inline run that
   wraps is not the middle of its bounds. `visibleBounds` starts at the member's whole box,
   which is how Select mode both admits a member and seats its chip. Both are then
   held clear of the same room by `clearBox` and tested by the same `exposes`, so both maps
   promise the user the same thing by "visible". `clearPart` answers for a box with no
   element of its own and is the one reading that does subtract the chrome at the foot,
   because what it measures is drawn where it stands rather than moved somewhere legible:
   it reads what the user sees of it as every reading of what is seen does (dom/geometry.js,
   `inFront`, the rule `seenRect` cuts with), so a search match in the band an open panel
   view covers is out of sight there, its part beside the view included. Where a chip may
   stand is a different question, answered by the boxes it keeps clear of whole
   (hints.js, `seatHints`): a chip can move somewhere legible, so it keeps off every pixel of
   the chrome, the side of a view included, but for the surface holding its control,
   whose own controls' chips stand on it (dom/geometry.js, `coverBoxes`). */
import { elementFromPointAcross } from "../passages.js";
import {
  inFront,
  layoutWindow,
  shownParts,
  shownRect,
  startsAt,
} from "../../dom/geometry.js";
import { clamp } from "../../lib/rect.js";
import { intersect, overlaps } from "../../shared/rect.js";
import { renderedUnder } from "../../shared/shadow-tree.js";
import { inChrome } from "../../base/ui-marks.js";
import type { Box } from "../../base/box.js";
import type { ClipCache } from "../../dom/geometry.js";

// A rectangle, or nothing where its edges crossed.
const rect = ({ left, top, right, bottom }: Box) =>
  right > left && bottom > top
    ? { left, top, right, bottom, width: right - left, height: bottom - top }
    : null;

export function targetBoxes() {
  const clips: ClipCache = new Map();
  const room = layoutWindow();

  // What the user can see of a box: the window.
  //
  // Chrome at the foot stays in it, so a map's members are never decided by it: the
  // floating panel's row states the armed map's filter and changes as the user types it,
  // so a map that read it would lose members as it armed and swap codes as its own
  // legend grew. A chip that would land there is moved by the placement pass instead
  // (`seatHints`, hints.js), or withheld where no move leaves it reading as its own
  // target's, and its member stays in the map either way.
  const clearBox = (box: Box | null | undefined) =>
    box ? rect(intersect(box, room)) : null;

  // Where a member begins, held inside the window: the corner a badge hangs off, which for
  // an inline run that wraps is not the middle of its bounds.
  const badgeBox = (item: Element) => clearBox(startsAt(item, clips));
  // An item's whole box, held inside the window, for a member addressed as one block.
  const visibleBounds = (item: Element) => clearBox(shownRect(item, clips));
  // The clip an item's own ancestors put over what it holds, for a box measured from a
  // Range rather than from an element.
  const clipOver = (item: Element) => shownRect(item, clips);
  // What the user sees of a box with no element of its own, through the clip over the
  // element that owns it (`clipOver`), the window and the chrome's covers (see the
  // header).
  const clearPart = (box: Box | null, clip: Box | null, owner: Element) => {
    const seen = box && clip && inFront(intersect(box, clip), owner);
    return seen && rect(seen);
  };

  // Whether the user can see what this box was measured from. Geometry cannot answer it:
  // a panel, a fixed sheet or an ordinary page box covers a member without clipping
  // its rectangle. Ask the rendered stack inside the box, and make the member itself answer,
  // a cover being exactly the case where something else does. Most chrome answers, which is
  // how a card behind the open panel leaves the map. A hint layer takes no presses, so a
  // chip cannot answer for the member under it. A box with no member of its own — a
  // Range's, which may run across several blocks — takes any page element, no one element
  // owning the whole box.
  const exposes = (
    member: Element | null,
    box: Box | null,
    exposure: "across" | "self" = "across",
  ) => {
    if (!box) return false;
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
    return (aims.length ? aims : [box]).some((aim) => {
      const onTop = elementFromPointAcross(
        clamp((aim.left + aim.right) / 2, 0, room.right - 1),
        clamp((aim.top + aim.bottom) / 2, room.top, room.bottom - 1),
      );
      if (!member) return !inChrome(onTop);
      return exposure === "self"
        ? member.contains(onTop)
        : renderedUnder(onTop, member);
    });
  };

  return {
    badgeBox,
    clearPart,
    clipOver,
    exposes,
    visibleBounds,
  };
}
