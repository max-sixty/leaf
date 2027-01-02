/* Where a comment's surfaces stand: the comment box the user types in
   (annotations/composing/box.js) and the thread card the sent comment becomes
   (margin-card.js). They are one comment at two moments, so one rule places
   both, and Send changes the surface without moving the place. What a reader sees
   them do is stated rule by rule in `placement-rules.json`, beside this module; this
   header says how the code keeps each rule, by its id, and which designs it rejected.
   Floating UI does the placing (floating.js): this module chooses the side and names
   the boxes, and Floating UI's offset, size and shift do the rest.

   A comment stands by what it is about. `clear` is the box it keeps
   clear of, as the page shows it: the paragraph holding a passage, the element, or the
   row a pointing gesture named in it (readings/anchor-line.js). A part of a drawing,
   such as a chart's point or a diagram's box, is such a row of the drawing, so beside it
   a surface leaves in view what the part is compared with. `extent` is that box whole,
   however much of it a scroll has clipped, which is what the room around it is measured
   from. `row` is the line it stands level with beside `clear`, and `firstRow` and
   `lastRow` the first and last it may be held level with: a passage's first line for
   all three, unless the passage is all the words of the block it stands at (`whole`,
   readings/resolved-target.js, `passageBlock`), whose top and foot are then the first
   and last, else `extent`'s top for the first two and its foot for the last. All come from
   the unclipped box: the top of a clipped box is the window's edge, and a card level
   with it in the page's plane would be carried by each scroll frame and placed back.
   `column` is where a passage's quoted words start: the left edge of their first line,
   or its right edge where their text's `direction` is right-to-left (`direction`); or
   the left edge of a drawing's part.
   Under or over, a card's place keeps room for the measure (`--lf-thread-card`), or the
   boundary's width where that is narrower, running from `column` the way the words
   read, so where it would carry the card past the boundary's edge it stands further in
   rather than narrowing (`place-under-or-over`). Without a passage, it starts at
   `clear`'s left edge, or ends at the boundary's right edge where the element is
   `cramped` (below). A slim box or card stands at the end of that place nearer the
   quoted words' first character, or on a whole element at whichever edge its place is
   set from, and widens toward the other end, so the comment box stands where its card
   will. `margin` is where across the page the margin row for it stands, or would stand
   in the rail once its thread is sent (margin-layout.js, `marginSpot`), or nothing
   where no row stands and its rows would be pins. A target that is not drawn has no
   attachment: the card withholds its native editing state until it returns, and an
   open comment box stands beside the window's top-left corner instead, a subject the
   size of a point (`windowCorner`), so the user goes on writing in it. A drawn target's
   geometry may have zero area; its whole extent still supplies the fallback seat.
   The comment box is solved again at each scroll, as the card is
   (`composing/floating-response.js`).

   Both stand in one boundary (`commentBoundary`), the room the rules' `room-*` rows
   give: the part of the window the page shows, within the place whose flow holds the
   pointed row, else the target, where that place holds a card, else within the page
   shell. `flowOf` (margin-layout.js) walks outward from `enclosingScroller` past every
   scrolling box inside the flow (`blocks`) to the place holding them (`flow`), and
   returns `frame` alongside `flow` (the bounded region's host when the context sits in
   its chrome outside its body, else `flow`). Margin entries still read `flow` alone, so
   a standalone bounded pane's chrome keeps its card in the pane while its row stays in
   the column's flow. The boundary's `cut` holds the place's edges and each edge of a scrolling box
   around the row that the row has crossed (`scroll-cut`). The cut never bounds
   the room, so a crossed edge never moves the card (`scroll-with-text`). A region in
   flow scrolls nothing itself, so a surface on words in a pane the page scrolls stands
   in the page, or in whatever box scrolls that pane; which boxes scroll is the
   stylesheet's to say (readings/reading-regions.js). Rejected: the
   block that scrolls the row, which capped a card on a log row at the log's height and,
   once a short log filled, moved its card from the rail into the log; and unwrapping
   only `data-scrollable` blocks, which trapped cards inside short widget scrollers such as a
   playground's sticky toolbar or a trace's metadata box. Also rejected:
   the innermost reading region around the row, whether or not it scrolled, which
   stopped a card on words in a pane the page scrolls at that pane's foot while the
   window had room; the innermost box with rows to scroll, which stood a comment in a
   workspace pane whose rows all show over the pane beside it; and the region that
   scrolls the target, which stood a comment pointed at a row deep in a pane that is
   itself the target over the pane beside it.

   `commentSide` chooses the side (`side-order`, `side-under-or-over`) for the thread's
   footprint rather than the box's, so the box stands where its card can. It counts
   what the reading region can still scroll toward a side's room only where neither
   under nor over shows the least height. A thread card on a touch screen prefers under
   (`coarse`): opening there brings its words to the window's top with it, so both stay in
   view as a keyboard takes the window's foot.
   `commentPlacement` holds the side (`side-held`) until the boundary's `key`, the
   chrome over the columns the surface landed across, or `extent`'s width changes.

   On every side it stands clear of what it is about by `subjectGap` (`place-clear`).
   Beside (`place-beside`), message width takes priority over keeping the margin row
   clear: where clearing it would narrow the message, the surface stands over the row,
   and the card carries its own close and step controls, so the row shows again once
   it closes. Neither choice reads the surface's own width or height, so the box and
   the card make the same one. Under or over (`place-under-or-over`), its place
   follows `column`, independently of the block it keeps clear. That clearance chooses
   the initial seat. Once seated, quoted
   words carry both coordinates through scrolling, including out of view, even when the
   containing scrollport stays still (`scroll-with-text`). Held offsets use the
   passage's line and column, so renewing the seat cannot put it back beside a
   stationary scrollport.

   It grows away from what it is about (`size-grows-away`; floating.js, `held`).
   Floating UI's shift keeps it inside the boundary (`scroll-held-in`), and its limiter
   lets it leave beside with `firstRow` or `lastRow`, whichever the scroll carries away, or
   with `clear` under or over; held in beside an element, or a whole block's words,
   whose top has scrolled away, it stands in the window's plane. Arrival and departure use this same attachment
   limit, including the first placement: an offscreen target carries its surface into
   view as scrolling approaches it. Under or over, where the boundary is at least
   `LEAST_CAPPED_HEIGHT` taller than `extent` and the gap (`clearHeight`), `fit` is
   offered no more than that difference at every placement. So a scroll that shows more
   room never grows the card, and `makeRoom` can always scroll a card that tall clear of
   its subject. The comment box takes its whole room either way
   (composing/floating-response.js). Where the boundary holds less (`cramped`), a
   surface that outgrows the room on its side slides inside the boundary, over its
   passage or element if it must, and once it fills the boundary scrolls its own
   content. Only `makeRoom` scrolls, for a card opening under
   or over its target (`size-page-still`). A surface is opening until it first
   stands. The first move Leaf then starts, before any later input, in its scroller or
   a box inside it that carries its subject (dom/scrolling.js, `scrollStarts`) opens it
   once more, until it stands again. A walk opens its card before its landing brings
   the card's words in from beyond the window, so the card makes its room again where
   that landing leaves them, on the side it chose, and drops the spot it stood at
   before the landing, which was measured from where the words stood then. A scroll
   a later input makes, or one Leaf doesn't start, such as a keeper holding the
   reader's place, makes no room, so a card growing as an answer arrives never moves
   the page.

   A surface keeps one line of itself still as its content changes (`keeps`), in
   client pixels from the rule's line: `row` beside, and under or over the edge of
   `clear` it stands clear of, so a reflow of what it is about carries it. The line is
   its top, its foot, or a line of its own, which stands as far above its foot as the
   surface says (`under`). What stands over the kept line grows the surface up, and
   what stands under it grows it down: the card's reply box keeps its top that way as
   a turn joins the transcript above it and as the words typed in it wrap. A surface
   keeping its top has the room below that top, and any other the room above its
   foot, which stands as far below the kept line as what is under the line reaches.
   So what stands over the line scrolls once the surface's top meets the boundary's,
   and the boundary's foot lifts the surface, line and all, once what stands under
   the line passes it. When a non-rising surface stands clear of the boundary and
   grows past the boundary's top or foot—for example, a comment box adding or pasting
   lines near the window's top or foot, or a reply box growing beside its subject near
   the foot—`shift` tightens its boundary on that side to where the edge stood
   (`pin`). Growth then moves only the opposite edge instead of splitting across both,
   and scrolling or shrinking releases the pin once the surface fits on its rule's
   line again.

   A held surface grows no taller than that room, or than the tallest it has stood
   since the rule's line last moved (`fit`'s `stood`), whichever is more
   (`size-room`). The tallest is of what stood over its own line, with what stands
   under that line now, so a surface the boundary's head holds in, as one beside a
   tall element scrolled part out of the window is, still grows down as its user
   types, and a line taken from the draft gives its height back rather than room to
   the transcript, which would move the line. Over its subject, a surface counts what
   stands under its line this way only once it covers the words it is about, as where
   the boundary's head holds it over an element taller than the window. Any other
   surface under or over its subject caps at the tallest it has stood, so a draft never
   grows a card clear of its words down over them. What joins it under its line never
   stands it taller than the room, unless it has stood that tall: in a card that
   fills the room, the transcript gives way to the draft and the line rises. One
   that `rises` (`size-rises`, decided in margin-card.js)
   holds its line but has the boundary's whole height, so the boundary
   holds it in as it outgrows the room on that line's side: it lifts one held by its
   top, whose held top is the spot before that lift, so shrinking brings it back down
   to where it stood, and holds one held by its foot at its head, so it grows down
   from there. Against
   the window's foot the boundary keeps a card's foot, so content that shrinks it, a
   rewrite opening over long words, a fold, an edit, lowers its top, and growing back
   raises it again to where it stood. A scroll moves the line and keeps only the
   height the card stands at. Its top rising this way also lets a reply drafted after
   shorter words were saved grow the card back up the page. Rejected: keeping only the
   height it last stood at, which made every shrink at the foot permanent, so an
   unchanged rewrite closed as a clipped scrolling box; holding its top where the
   window had kept it as it shrank, which a press holding its foot undid; and a floor
   in the rewrite for that one cause of shrinking.

   The comment box's frame reserves its card's header and reply rows around the field
   as transparent padding (`--lf-comment-frame-top` and `--lf-comment-frame-bottom` in
   `chrome.css`, applied in `annotation-chrome.css`). Placement clamps the whole frame
   inside the boundary just as it clamps the card, so the card that Send opens stands
   in the same rectangle and the typed words stay stationary. Near the bottom of the
   window (including above the floating panel), clamping the full frame pins its bottom
   edge to the boundary. Adding lines then shifts the field upward while the unpainted
   reply row still looks empty below it, and clamping can pull the field up onto the
   target's bottom edge. The maintainer chose to keep this unpainted frame despite
   those downsides so typed words do not move at Send. Rejected alternatives:
   - Dropping the transparent padding (and gliding the card into bounds during Send's
     `cardMotion` in `margin-card.js`), which uses the empty edge space while typing
     and clamps onto nearby targets less often, but moves the typed words at Send near
     viewport edges or when placed above or below a target.
   - Letting the reserved row on the growing edge overhang the boundary, which lets the
     field grow into that space while typing, but adds overhang bookkeeping and still
     moves the typed words at Send by that row.
   - Painting the frame as the card while writing, which removes the unexplained empty
     space, but adds visual weight before Send and leaves Send nothing to expand.
   - Opening the card out of the box with the words riding down with it, which needs no
     frame, but moves the typed words 32 px at every Send.
   - Growing it as a view transition between the box and the card, whose first picture
     is taken once Send has emptied the field, so the words vanish and fade back in.

   Send hands the editor's frame to the card (`adopt`). Its next choice keeps the
   frame's side, the inline edge it held and where that edge stood, where the boundary
   still matches, and returns its block offsets for the card to hold. The attachment is then the card's current one:
   scrolling retains it, while a boundary or target-width change chooses afresh.
   A surface the user carries by its grip (surface-grip.js) adopts its own dropped frame
   the same way, marked `moved` (`place-carried`). A moved surface carries its inline offset on every
   side, the left included, and its attachment limit stretches to take in the spot it
   was dropped at, so it stands there and still leaves with what it is about.

   The card's preview (`margin-card.js`) chooses the edge to preserve.
   This solver knows only its physical attachment and landed rectangle. Focus and
   transcript landing at Send belong to `records/thread/reply-landing.js`; width retention
   belongs to the preview's lifetime (`margin-card.js`).

   The maintainer approved the user-visible placement behavior this module shares with
   `margin-card.js`: the comment box's unpainted card-sized frame, typing-width growth
   and slim-to-wide card widening (`size-width`), split growth around the reply box
   (`under`, `stood`, `rises`), inner `data-scrollable` block clipping (`room-block`), and
   under/over height capping when at least `LEAST_CAPPED_HEIGHT` clears the subject with
   right-edge alignment otherwise (`place-under-or-over`, `size-grows-away`). That approval
   covers the user-visible outcome, not the implementation; a simpler design that
   preserves the same behavior can replace this code.

   Every box here is a client rectangle. Floating UI works in the surface's positioning
   space, which a transformed ancestor scales, so each length crosses by the reference's
   scale, and `fit` is handed lengths in that space, as CSS sizes the surface in it. */

import { scrollAxes } from "../../dom/element-axes.js";
import {
  declaredVisualSelector,
  visualOwner,
} from "../../readings/anchor-resolution.js";
import { inChrome } from "../../base/ui-marks.js";
import { visibleTargetParts } from "../../readings/visible-target-parts.js";
import {
  carried,
  layoutWindow,
  shellRight,
  coverBoxes,
  shownWindow,
  shownExtent,
  shownParts,
  shownRect,
  shownRectHeld,
} from "../../dom/geometry.js";
import { fits } from "../../readings/landing-scroll.js";
import { markRoom } from "../../readings/mark-room.js";
import { clamp, union } from "../../lib/rect.js";
import { glideGoal, glideTo } from "../../dom/arrivals.js";
import {
  moveScrollerBy,
  pageScroller,
  reachable,
  scrollStarts,
} from "../../dom/scrolling.js";
import { inputCount } from "../../dom/user-inputs.js";
import { enclosingScroller, scrollersOf } from "../../readings/scroll-containers.js";
import { windowHoldsCard } from "../../readings/content-layout.js";
import { pointBand } from "../../readings/anchor-line.js";
import { flowOf, marginSpot } from "./margin-layout.js";
import { floatingUi as ui, positioningScale } from "./floating.js";
import type {
  ComputePositionReturn,
  Coords,
  Middleware,
  MiddlewareState,
  Placement,
  Side,
} from "@floating-ui/dom";
import type { Box } from "../../base/box.js";
import type { Holders } from "../../dom/geometry.js";
import type { MarkRoom } from "../../readings/mark-room.js";
import type { CapturedPlacement } from "../../records/thread/destination.js";

export type { Side };

// One fresh mechanical reading for the editor and the card it becomes. Resolving the
// durable subject or passage remains with the caller; both surfaces read its boxes here.
type Extent = Box & { width: number; height: number };
type Columns = Pick<Box, "left" | "right">;
type Position = ComputePositionReturn;
type BoundaryKey = readonly number[];
type Room = DOMRectReadOnly & {
  holders: { top: Element | null; bottom: Element | null };
};
type Boundary = Room & {
  across: (columns: Columns | null) => Room;
  // The chrome's boxes this room was read with, as the side chosen in it was.
  covers: readonly Box[];
  cut: Box | null;
  frame: Element;
  inRegion: boolean;
  scroller: Element;
  key: BoundaryKey;
};
type AdoptedFrame = { box: Extent; placement: CapturedPlacement };
type Chrome = { columns: Columns; top: number; bottom: number };
type HeldBox = { top: number; height: number; under: number };
type EdgePin = { edge: "top" | "bottom"; at: number };
type Direction = "ltr" | "rtl";
type PlacementRequest = {
  clear: Extent;
  extent?: Extent | null | undefined;
  room?: MarkRoom | undefined;
  row: number;
  firstRow?: number | undefined;
  lastRow?: number | undefined;
  column?: number | null | undefined;
  direction?: Direction | undefined;
  margin?: Columns | null | undefined;
  boundary: Boundary;
  fit: (room: {
    side: Side;
    width: number;
    height: number;
    room: DOMRectReadOnly;
    stood: number;
    stationary: boolean;
    scale: { x: number; y: number };
  }) => void;
  keeps?: "top" | "foot" | "line" | undefined;
  under?: (() => number) | null | undefined;
  rises?: boolean | undefined;
};
type PlacementOptions = {
  reference: DOMRect;
  placement: Placement;
  middleware: Middleware[];
  plane: (answer: Position) => "page" | "window" | Element;
};
type Clearance = {
  element: Element;
  clear: Extent;
  extent: Extent;
  room: MarkRoom;
};
type Attachment = {
  element: Element;
  contextNode: Node;
  clear: Extent;
  extent: Extent;
  room: MarkRoom;
  row: number;
  firstRow: number;
  lastRow: number;
  column: number | null;
  direction: Direction;
  margin: ReturnType<typeof marginSpot>;
  scroller: Element;
};
type AttachmentRequest = {
  target: Element;
  point?: Element | null | undefined;
  passage?:
    | {
        range?: Range | undefined;
        contextNode?: Node | null | undefined;
        attachment?: Extent | null | undefined;
        box?: Extent | null | undefined;
        whole?: boolean | undefined;
      }
    | null
    | undefined;
};
type ScaledData = {
  scale: { x: number; y: number };
  column: number;
  end: number;
  attachmentInline: number;
  line: number;
  first: number;
  last: number;
};

// The drawing a part such as a chart's point belongs to (`side-drawing`), or `about`
// itself where it is no drawing's part.
export const drawingOf = (about: Element) =>
  visualOwner(about, { unclaimed: false })?.element ?? about;

// The sides of `drawing`, level with `part`, on which a surface would stand over another
// of the page's drawings, and so read as being about that one (`side-drawing`).
function drawnSides(drawing: Element, part: Element) {
  const own = drawing.getBoundingClientRect();
  const { top } = part.getBoundingClientRect();
  const reach = cardMinimum() + COMMENT_GAP;
  const meets = (box: Box) => box.top < top + LEAST_HEIGHT && box.bottom > top;
  const others = [...document.querySelectorAll(declaredVisualSelector() || "#none")]
    .filter((other) => other !== drawing && !inChrome(other))
    .map((other) => other.getBoundingClientRect())
    .filter((box) => box.width && box.height && meets(box));
  return {
    left: others.some((box) => box.right <= own.left && box.right > own.left - reach),
    right: others.some((box) => box.left >= own.right && box.left < own.right + reach),
  };
}

// What a surface attached to `target`, or to the row `point` names in it, stands clear
// of (`clear`) and beside (`extent`), read where the page stands; null where the target
// isn't drawn. A part of a drawing is a row of the drawing (`side-drawing`), whose
// `column` is the part's left edge. What stands in a table's cell is cleared as its
// whole row (`side-table`). A side another drawing stands on leaves no room at any width.
// A surface making its room reads this alone (`makeRoom`).
export function attachmentClearance(
  target: Element,
  point: Element | null = null,
): (Clearance & { column: number | null }) | null {
  if (!visibleTargetParts(target).length) return null;
  const about = point ?? target;
  const drawing = drawingOf(about);
  const cell = drawing === about ? about.closest("td, th") : null;
  const tableRow = cell?.closest("tr");
  const [subject, row] = tableRow
    ? [tableRow, null]
    : drawing === about
      ? [target, point]
      : [drawing, about];
  // A cell that spans rows reaches past its own row's box.
  const reaching = tableRow && cell ? [cell] : [];
  const clips = new Map();
  const shown = union(
    [...shownParts(subject), ...reaching]
      .map((part: Element) => shownRect(part, clips))
      .filter((box) => box !== null),
  );
  const own = shownExtent(subject) ?? subject.getBoundingClientRect();
  const whole = union([own, ...reaching.map((part) => part.getBoundingClientRect())]);
  const extent = row ? pointBand(whole, row) : whole;
  const room = markRoom(subject, own, COMMENT_GAP, commentMarkSpan());
  const drawn = drawing === about ? null : drawnSides(drawing, about);
  if (drawn?.left) room.left = Infinity;
  if (drawn?.right) room.right = Infinity;
  return {
    element: row ?? subject,
    clear: row ? extent : (shown ?? whole),
    extent,
    room,
    column: drawing === about ? null : about.getBoundingClientRect().left,
  };
}
export function commentAttachment({
  target,
  point = null,
  passage = null,
}: AttachmentRequest): Attachment | null {
  // A target that is not drawn has none. A drawn target may have a zero-area box, as an
  // SVG line does, and still supplies the geometry fallback below.
  const near = attachmentClearance(target, point);
  if (!near) return null;
  const { extent } = near;
  const first = passage?.attachment;
  // A passage whose words are hidden (`!first`, as inside an open draft) has no drawn
  // box to anchor to, so `context` falls back to `target` along with `row` and `column`.
  const words = first ? passage?.contextNode : null;
  const context = point ?? words ?? target;
  // Quoted words read the way their text's element declares, which sets the edge of
  // their first line they start at.
  const holder = words?.nodeType === Node.TEXT_NODE ? words.parentElement : words;
  const direction: Direction =
    holder instanceof Element && getComputedStyle(holder).direction === "rtl"
      ? "rtl"
      : "ltr";
  // An element, or a whole block's words, holds its surface from its top to its foot.
  const held = !first || passage?.whole;
  // A window too narrow for cards has no margin and turns the box into no card there, so
  // the box stands over or under the selected words' own lines, over the rest of their
  // paragraph or table row, rather than past it over whatever comes next. One side of a
  // line always has room there, as neither side of a tall row may.
  const lines =
    first && passage?.box && !windowHoldsCard()
      ? new DOMRect(extent.left, passage.box.top, extent.width, passage.box.height)
      : null;
  return {
    ...near,
    ...(lines && { clear: lines, extent: lines, room: NO_ROOM }),
    contextNode: context,
    row: (first ?? extent).top,
    firstRow: held ? extent.top : first.top,
    lastRow: held ? extent.bottom : first.top,
    column: first ? (direction === "rtl" ? first.right : first.left) : near.column,
    direction,
    margin: marginSpot(target, point, passage?.range),
    scroller: enclosingScroller(context),
  };
}

/** The window's top-left corner, as the attachment of a subject the size of a point,
 *  which an open comment box stands beside where the page doesn't draw its own subject
 *  (composing/floating-response.js). The draft keeps its anchor; this is geometry only. */
export function windowCorner(): Attachment {
  const element = document.documentElement;
  const { left, top } = commentBoundary();
  const corner = new DOMRect(left, top, 0, 0);
  return {
    element,
    contextNode: element,
    clear: corner,
    extent: corner,
    room: NO_ROOM,
    row: top,
    firstRow: top,
    lastRow: top,
    column: null,
    direction: "ltr",
    margin: null,
    scroller: pageScroller,
  };
}

// The clear box chooses the initial seat; quoted words carry that seat through
// scrolling on every side, including under or over their stationary scrollport.
export function commentReference(place: Attachment, reference: DOMRectReadOnly) {
  return {
    contextElement: place.element,
    contextNode: place.contextNode,
    getBoundingClientRect: () => reference,
  };
}

// The gap a surface keeps from the edge of its room, and beside its text, from above
// the text's first line.
export const COMMENT_GAP = 8;
// The room no mark takes, round a subject with none (`windowCorner`).
const NO_ROOM: MarkRoom = { left: 0, top: 0, right: 0, bottom: 0 };
// The least room a surface stands in: a floor chosen to hold the comment box's words
// and its controls over a few lines, which a reading region must show for a surface to
// stand in it.
export const LEAST_HEIGHT = 96;
// The least clear height under or over a subject that a thread card caps to rather than
// taking the room's full height (and aligning a whole-element surface to the room's
// right edge): enough to show a card header, message content, and the reply box.
export const LEAST_CAPPED_HEIGHT = 320;
const AXES: readonly ("x" | "y")[] = ["x", "y"];

// The room both surfaces stand in: the part of the window the page shows, within the
// shown bounds of the region whose flow holds the surfaces' row (`flowOf` the box that
// scrolls the row, `scroller`), where those hold the card's minimum width and the least
// height, else within the page shell, whose right edge stops short of the root
// scrollport's gutter (`right`). A
// pane a resize narrowed, or a short strip of one a scroll left, so yields to the window,
// which carries the surface rather than withdrawing a draft the user is writing. The
// boundary names the box that bounds that room (`frame`, which is a bounded region's
// host when `context` sits in its chrome outside its body, else `flow`), the box that
// scrolls it (`scroller`, always `flow`), which makes room for a surface, and the edges
// that cut the card (`cut`), or null where none do: the
// region's, and each edge of a scrolling box around the row (`blocks`) that the
// attachment `at` (the row's line and column) has crossed. Crossing an edge cuts
// the card and never moves it: bounding the room there pushed a card hanging past a
// log's foot up over its row once the row's line passed the foot. Its
// `key` is what holds the side (`choose`): the window's size and the room's right
// edge, or the region's whole box size and the window's, since a scroll of the
// page moves and clips a region's shown bounds without changing the room it has, and a
// resize changes it. The chrome holds the side too, but only over the columns the
// surface landed across (`chromeRoom`), so a panel view opening beside a card the user
// carried leaves the card where they put it.
// It spans every column the surface could stand in, so the side is chosen from it;
// `across(columns)` is the same room for a surface standing in those columns, where
// chrome beside them, such as the floating panel's row under the page column, takes
// none of its height (`shownWindow`). The chrome counts where it comes to rest, since a
// surface places itself again as the chrome's change starts (floating.js,
// `watchCovers`). Each room names the box holding its top and its
// foot (`holders`): the region, or a box whose band clips the region there
// (`shownRectHeld`), where that edge cuts the room further in than the window and the
// chrome's covers alone do, and null where they bound it.
// Both surfaces stand in the layout viewport, as fixed chrome and margin rows do, so
// pinch-zooming magnifies the page without moving open cards or comment boxes into the
// zoomed view. An on-screen keyboard over the window's foot shortens that room.
export function commentBoundary({
  context = null,
  scroller = context ? enclosingScroller(context) : pageScroller,
  at = null,
}: {
  scroller?: Element | undefined;
  at?: { x: number; y: number } | null | undefined;
  context?: Node | null | undefined;
} = {}): Boundary {
  const covers = coverBoxes(null, { rest: true });
  const room = (within: Partial<Box> & { holders?: Holders }) => {
    const across = (columns: Columns | null): Room => {
      const shown = shownWindow({
        within,
        gap: COMMENT_GAP,
        viewport: "layout",
        across: columns,
        covers,
      });
      const held = within.holders;
      if (!held) return Object.assign(shown, { holders: { top: null, bottom: null } });
      const open = chromeRoom(columns, covers);
      return Object.assign(shown, {
        holders: {
          top: shown.top > open.top ? held.top : null,
          bottom: shown.bottom < open.bottom ? held.bottom : null,
        },
      });
    };
    return Object.assign(across(null), { across });
  };
  const { blocks, flow, frame } = flowOf(scroller, context);
  const bounds = frame !== pageScroller ? shownRectHeld(frame, new Map()) : null;
  const region = bounds ? { bounds, room: room(bounds) } : null;
  const inRegion =
    region &&
    Math.ceil(region.room.width) >= Math.ceil(cardMinimum()) &&
    region.room.height >= LEAST_HEIGHT
      ? region
      : null;
  const shownBlocks = at
    ? blocks.flatMap((block) => shownRect(block, new Map()) ?? [])
    : [];
  const edges = inRegion
    ? {
        left: inRegion.bounds.left,
        top: inRegion.bounds.top,
        right: inRegion.bounds.right,
        bottom: inRegion.bounds.bottom,
      }
    : { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
  if (at) {
    for (const shown of shownBlocks) {
      if (at.y < shown.top) edges.top = Math.max(edges.top, shown.top);
      if (at.y > shown.bottom) edges.bottom = Math.min(edges.bottom, shown.bottom);
      if (at.x < shown.left) edges.left = Math.max(edges.left, shown.left);
      if (at.x > shown.right) edges.right = Math.min(edges.right, shown.right);
    }
  }
  const cut = inRegion || Object.values(edges).some(Number.isFinite) ? edges : null;
  const shell = inRegion ? inRegion.room : room({ right: shellRight() });
  const whole = inRegion ? frame.getBoundingClientRect() : shell;
  const layout = layoutWindow();
  const key: BoundaryKey = inRegion
    ? [whole.width, whole.height, layout.right, layout.bottom]
    : [whole.right, layout.right, layout.bottom];
  return Object.assign(shell, {
    covers,
    cut,
    frame,
    inRegion: Boolean(inRegion),
    scroller: flow,
    key,
  });
}

// How many moves Leaf has started in the boxes whose scroll carries `element`, out
// to the boundary's `scroller`: a walk can land its subject by scrolling a box inside
// the boundary, as a long document's lines are.
function startsUnder(node: Node, scroller: Element) {
  let count = 0;
  for (const box of scrollersOf(node)) {
    count += scrollStarts(box);
    if (box === scroller) return count;
  }
  return count + scrollStarts(scroller);
}

// The window less the chrome over `columns`, where the chrome comes to rest
// (`commentBoundary`).
const chromeRoom = (
  columns: Columns | null,
  covers: readonly Box[] = coverBoxes(null, { rest: true }),
) => shownWindow({ gap: COMMENT_GAP, viewport: "layout", across: columns, covers });

// Whether the chrome over the columns a surface landed across has moved since.
const chromeMoved = ({ columns, top, bottom }: Chrome) => {
  const now = chromeRoom(columns);
  return Math.abs(now.top - top) > 0.5 || Math.abs(now.bottom - bottom) > 0.5;
};

const sameBoundary = (a: BoundaryKey, b: BoundaryKey) =>
  a.length === b.length && a.every((edge, i) => Math.abs(edge - b[i]!) <= 0.5);

const vertical = (side: Side | null) => side === "top" || side === "bottom";

// When bounded inside a `frame` that rides with `scroller` (such as a pane's header or
// footer), scrolling `scroller` moves `frame` and the subject together, so only
// `frame`'s clipped overhang on `side` can open new room.
function frameOverhang(side: "top" | "bottom", boundary: Boundary, scroller: Element) {
  if (!boundary.inRegion || boundary.frame === scroller) return Infinity;
  const rect = boundary.frame.getBoundingClientRect();
  return Math.max(
    0,
    (side === "top" ? boundary.top - rect.top : rect.bottom - boundary.bottom) -
      COMMENT_GAP,
  );
}

// How far, in viewport pixels, scrolling `scroller` toward the end that brings room in
// on `side` carries `element` before it first stops riding (dom/geometry.js, `carried`).
// The browser scrolls in local CSS pixels, which the scroller's transformed axis
// projects; an inverted axis reverses which local end brings room in on that side.
function roomTravel(
  side: "top" | "bottom",
  scroller: Element,
  element: Element,
  boundary: Boundary,
) {
  const projection = scrollAxes(scroller).y.y;
  const way = (side === "top" ? -1 : 1) * Math.sign(projection);
  return Math.min(
    Math.abs(carried(element, scroller, way * scroller.scrollHeight) * projection),
    frameOverhang(side, boundary, scroller),
  );
}

// The room on `side` of `extent` the page can make: what shows there plus the room a
// scroll of `scroller` brings in (`roomTravel`), never more than the boundary holds.
function reachableRoom(
  side: "top" | "bottom",
  extent: Extent,
  room: MarkRoom,
  boundary: Boundary,
  scroller: Element,
  element: Element,
) {
  const gap = subjectGap(room, side);
  const shown =
    side === "top"
      ? extent.top - boundary.top - gap
      : boundary.bottom - extent.bottom - gap;
  return {
    shown,
    reachable: Math.max(
      0,
      Math.min(
        boundary.height - extent.height - gap,
        shown + roomTravel(side, scroller, element, boundary),
      ),
    ),
  };
}

// Keep both the subject and the opening card visible if they fit together.
// A sticky subject travels only until it reaches its sticking point. While a walk's
// glide is still bringing the subject in, the room is measured where the glide will
// leave the subject, and the move is added to the glide's goal, so the page moves once.
export function makeRoom(
  side: "top" | "bottom",
  near: Clearance | null,
  height: number,
  boundary: Boundary,
  scroller: Element,
) {
  if (!near) return false;
  const { clear, extent, room, element } = near;
  const gap = subjectGap(room, side);
  const projection = scrollAxes(scroller).y.y;
  if (!projection || !fits(extent.height + gap + height, boundary.height)) return false;
  // The scroll the glide has still to make, and how far it carries the subject.
  const goal = glideGoal(scroller);
  const ahead = goal === null ? 0 : reachable(scroller, goal - scroller.scrollTop);
  const rides = carried(element, scroller, ahead);
  const overflow = Math.min(
    side === "top"
      ? boundary.top - (clear.top - rides * projection - gap - height)
      : clear.bottom - rides * projection + gap + height - boundary.bottom,
    frameOverhang(side, boundary, scroller),
  );
  if (overflow <= 0.5) return false;
  const by =
    carried(
      element,
      scroller,
      ahead + ((side === "top" ? -1 : 1) * overflow) / projection,
    ) - rides;
  if (Math.abs(by * projection) <= 0.5) return false;
  if (goal !== null) {
    glideTo(scroller, scroller.scrollTop + ahead + by);
    return true;
  }
  const before = scroller.scrollTop;
  moveScrollerBy(scroller, by);
  return scroller.scrollTop !== before;
}

// Whether the room beside `clear` on `side` holds `width`, clear of its marks.
const besideFits = (
  side: "left" | "right",
  {
    clear,
    room,
    boundary,
    width,
  }: { clear: Extent; room: MarkRoom; boundary: Boundary; width: number },
) =>
  Math.ceil(
    (side === "right" ? boundary.right - clear.right : clear.left - boundary.left) -
      subjectGap(room, side),
  ) >= Math.ceil(width);

// The side a comment's surface takes, as a Floating UI side.
export function commentSide({
  clear,
  extent,
  room,
  boundary,
  width,
  scroller,
  element,
  coarse = false,
}: {
  clear: Extent;
  extent: Extent;
  room: MarkRoom;
  boundary: Boundary;
  width: number;
  scroller: Element;
  element: Element;
  coarse?: boolean;
}): Side {
  if (besideFits("right", { clear, room, boundary, width })) return "right";
  if (besideFits("left", { clear, room, boundary, width })) return "left";
  const below = reachableRoom("bottom", extent, room, boundary, scroller, element);
  const above = reachableRoom("top", extent, room, boundary, scroller, element);
  // Prefer a side that already shows the compact surface.
  const fitsBelow = below.shown >= LEAST_HEIGHT;
  const fitsAbove = above.shown >= LEAST_HEIGHT;
  if (fitsBelow !== fitsAbove) return fitsBelow ? "bottom" : "top";
  if (coarse && below.reachable >= LEAST_HEIGHT) return "bottom";
  // Where both show it, the side showing more room: growing never scrolls the page
  // (`size-page-still`), so an answer arriving under the text has only the room that
  // shows. Where neither does, the room depends on what opening can scroll (`makeRoom`).
  const [down, up] = fitsBelow
    ? [below.shown, above.shown]
    : [below.reachable, above.reachable];
  return down > up || (down === up && below.shown > above.shown) ? "bottom" : "top";
}

// The minimum width chooses the side: a side whose room holds less stands nothing. The
// measure is the widest a box or card stands (`size-width`), and decides whether
// clearing the margin row would sacrifice it. `commentPlacement` reads both, so the comment box and its sent
// card share the same placement rule.
const rootLength = (name: string) =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
export const cardMinimum = () => rootLength("--lf-thread-card-min");
export const commentMarkSpan = () => ({ x: cardMinimum(), y: LEAST_HEIGHT });
export const cardMeasure = () => rootLength("--lf-thread-card");
// How far a card's first message stands below its top (`--lf-card-line`,
// surfaces.css). Beside its passage the card stands that message level with the
// passage's row (`place-beside`), and a comment box, whose frame reserves the same
// line, stands where its card will.
const cardLine = () => rootLength("--lf-card-line");
// Where `size-width` widens a card by its text: a block of words wider than it is tall
// reads at a glance at the least width; a taller one reads as a column, which the
// measure's lines halve. The shape needs no constant, so it follows the card's width
// and face (margin-card.js records the choice).
/** Whether any of `texts`, laid out at the width it stands at, stands taller than wide. */
export const standsTall = (texts: Iterable<Element>) => {
  for (const text of texts) {
    const style = getComputedStyle(text);
    const height =
      text.scrollHeight -
      parseFloat(style.paddingTop) -
      parseFloat(style.paddingBottom);
    const width =
      text.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (height > width) return true;
  }
  return false;
};
// How far a surface on `side` stands from what it is about (`place-clear`): the room the
// marks round it take past its box on that side (the attachment's `room`, readings/mark-room.js
// `markRoom`), their gap and band and any reach over a list marker, then the gap the
// surface keeps from the edge of its room, so the mark's line and the surface's edge
// have that gap between them too. It holds whether or not a mark shows, since one
// comes and goes under the pointer and the surface stays where it stands.
export const subjectGap = (room: MarkRoom, side: Side) => room[side] + COMMENT_GAP;

// The height the boundary leaves a surface under or over its subject.
const clearHeight = (boundary: Boundary, extent: Extent, room: MarkRoom, side: Side) =>
  vertical(side) ? boundary.height - extent.height - subjectGap(room, side) : Infinity;

// The block edge a surface on `side` is attached by, which it keeps still as it grows
// unless asked to keep another line (`keeps`): its foot above what it is about, its top
// elsewhere.
export const attachedEdge = (side: Side): "top" | "foot" =>
  side === "top" ? "foot" : "top";

/* One surface's placement: the side it holds and its inline attachment.

   `choose` holds a side, choosing one where none is held, the boundary or `extent`'s
   width has changed, or the room beside its subject on the side it holds no longer
   holds the least width, as when a transform carries the words toward that edge.
   Motion the words share with their room, such as a sideways scroll of a box around
   them, keeps the side while it still has room. It says whether it chose afresh, and
   whether the surface is opening (`opening`). `options` then gives
   `computePosition` the reference to stand by, its placement and its middleware.
   `landed` takes where the answer stands the edge it holds, and where the rule stood
   the surface's top and foot before the boundary shifted it in, from the rule's line.
   `options` keeps the requested line of that rectangle (`keeps`); `landed` returns the
   surface's `scale`. `plane` names the constraint that bound the answer (floating.js):
   `"page"` where the rule's line holds the surface, and where the boundary shifted it
   in, the edge it stands against and that edge's client line.
   `forget` drops the side so the next placement chooses again, and `scrolled` keeps it
   across the scroll the surface itself asked for (`makeRoom`).

   `capture` is an opaque reading carried inside the editor's frame, whose `box` is a
   client rectangle. `adopt(frame)` queues that handoff for the next `choose`, which
   reports `adopted` until `landed` confirms a position. A superseded computation
   retains that hold. The placement owns its carried inline offset, of the edge it holds
   from the passage's column, else `extent`'s left edge, which a scroll that clips
   `clear` still carries with its content. That column moves with quoted
   words even when their scrollport stays still. When a quoted passage hides or returns
   while its element stays drawn (as an open draft does), both held offsets rebase
   between the passage's and the element's origins so the surface stays still. Every landing owns the same offset, on
   every side, so renewing placement follows the attachment native motion carries: a
   surface under words near a line's end, whose place the boundary held short of them,
   crosses a log scrolled sideways with them as one beside them does. `keeps` supplied
   to `options` names the line the surface keeps still, relative to the passage's line
   when quoted, else the initial side's clearance edge. Without one, the landed seat
   keeps its growing surface's foot above and top elsewhere, so an editor needs no
   transcript reading to keep its attachment while typing; before that landing, an
   adopted frame's offsets are the ones held. `under` reads, at each placement and
   landing, how far above its foot the surface's own line stands, in client pixels,
   whichever line it keeps, so the line it keeps next is known from its last landing.
   `rises` offers the surface the boundary's whole height for `fit`, rather than the
   room on its kept line's side.

   `fit({ side, width, height, room, stood, scale, stationary })` sizes the surface for the room its
   side gives, in its positioning space; `room` is the client rectangle that room stands
   in, the boundary across the surface's columns (`commentBoundary`, `across`); `stood`
   is the height a held surface caps no lower than, or 0. `stationary` says its
   attachment line has not moved since its last landing. Its width is limited only by the
   boundary, never by its passage's column.

   A surface narrower than the measure, as the box and a slim card are, widens with its
   words away from the inline edge the placement holds (`holds`, `size-width`), in the
   same way wherever it stands: beside its subject, the edge facing it; under or over,
   the end of its place nearer the quoted words, or on a whole element its left edge or
   the room's right edge where the element is `cramped`, a place that reserves the
   measure's width (`place-under-or-over`); carried, its left edge where the user
   dropped it. So a change of its room moves its far edge and never carries it across the words it
   comments on. Held by the edge its words end at, its words move as it widens. A first
   line typed into the box then slides the words before the caret toward its start,
   and a card's one widening moves its words where elsewhere it moves its far
   controls.

   Rejected: holding the edge its words start at. Left of its subject, or under words
   its place starts left of, a slim surface held that way would stand apart from them,
   so it took the measure at once and opened much wider than beside a paragraph, which
   the user saw as an inconsistency. Also rejected: standing a slim surface at its
   place's start everywhere, which keeps its words still but stands a box left of its
   subject as far from it as the measure has width to spare. Choosing the edge facing
   the subject over that design was an agent's call. */
export function commentPlacement() {
  let side: Side | null = null;
  let input: { boundary: BoundaryKey; width: number } | null = null;
  let pending: AdoptedFrame | null = null;
  let carriedInline: number | null = null;
  let initialHold: HeldBox | null = null;
  // Whether the user carried the surface to where it stands (surface-grip.js).
  let moved = false;
  // Where the rule last stood the surface: its unshifted top in client pixels from the
  // attachment line, its height, how much of it stood under its own line, and whether
  // it covered the words it is about.
  let held: (HeldBox & { covers: boolean }) | null = null;
  // A boundary edge tightened to where the surface stood in viewport client pixels when
  // growth would cross a room edge it stood clear of (`shift` subtracts it like any
  // other boundary clamp, so `held.top` stays the rule's own line).
  let pin: EdgePin | null = null;
  // The columns the surface last landed across, and the room the chrome left it there
  // (`chromeRoom`), which holds the side as the boundary's key does.
  let chrome: Chrome | null = null;
  // The tallest the surface, and what stands over its own line, have each stood since
  // the rule's line last moved, that line, and whether the boundary itself has clamped
  // it at that line.
  let tallest: { whole: number; over: number; line: number; clamped: boolean } | null =
    null;
  // How much of the surface stands under its own line, as the last request reads it
  // (`under`), which each landing records.
  let underLine: (() => number) | null = null;
  // The input that opened the surface, and how many moves Leaf had started in its
  // scroller when it opened or last made room, until that input's landing reopens it.
  let opened: { input: number; starts: number } | null = null;
  // Whether that landing has reopened the surface, and no placement has stood it
  // since.
  let reopened = false;
  // Whether the opening has asked for its room. It asks once: with a keyboard up, an
  // iPhone reports where its window stands only in the next frame, so until then the room
  // reads as short as before the scroll, and asking again would scroll on to the page's end.
  let asked = false;
  // The inline edge the placement holds the surface by, chosen with its side and held
  // with it, so words carried across their place's middle by a sideways scroll never
  // swap it.
  let holds: "left" | "right" | null = null;
  // Whether held offsets use the passage or element origin, plus the passage's last
  // offset from the element's origin for rebasing when quoted words hide or return.
  let origin: { passage: boolean; dx: number; dy: number } | null = null;
  const forget = () => {
    side = null;
    holds = null;
    origin = null;
    input = null;
    opened = null;
    reopened = false;
    asked = false;
    pending = null;
    carriedInline = null;
    initialHold = null;
    moved = false;
    held = null;
    pin = null;
    tallest = null;
    underLine = null;
    chrome = null;
  };
  function options(
    side: Side,
    {
      clear,
      extent = clear,
      room = NO_ROOM,
      row,
      firstRow = row,
      lastRow = row,
      column = null,
      direction = "ltr",
      margin = null,
      boundary,
      fit,
      keeps = attachedEdge(side),
      under = null,
      rises = false,
    }: PlacementRequest,
  ): PlacementOptions {
    underLine = under;
    const minimumWidth = cardMinimum();
    const across = vertical(side);
    const gap = subjectGap(room, side);
    // What the carried inline offset is measured from: the quoted words' column, else
    // the whole box's left edge, which moves with its content where a scroll clips it.
    const from = column ?? (extent ?? clear).left;
    // Beside on the right, keep the margin row usable when the room past it
    // holds the whole message measure; otherwise give that space to the message.
    const past = (scale: { x: number }) =>
      side === "right" &&
      margin &&
      margin.right > clear.right + 0.5 &&
      boundary.right - margin.right - gap >= cardMeasure() * scale.x
        ? margin.right
        : null;
    const box = new DOMRect(
      clear.left,
      clear.top,
      (past({ x: 1 }) ?? clear.right) - clear.left,
      clear.height,
    );
    // Under or over, the compact editor and its sent card share one place, which
    // leaves the surface its whole width in client pixels at its positioning scale: the
    // measure, or the boundary's width where that is narrower.
    const span = (scale: { x: number }) =>
      Math.min(cardMeasure() * scale.x, boundary.width);
    const most = clearHeight(boundary, extent ?? clear, room, side);
    const cramped = most < LEAST_CAPPED_HEIGHT;
    const rightEdge = column === null && cramped;
    const start = column ?? (rightEdge ? boundary.right : box.left);
    const inlineStart = (scale: { x: number }) =>
      clamp(
        (column !== null && direction === "rtl") || rightEdge
          ? start - span(scale)
          : start,
        boundary.left,
        boundary.right - span(scale),
      );
    // Beside its subject the surface holds the edge facing it. Under or over,
    // it holds the end of its clamped place nearest the start of its attachment.
    const holdsLeft = (scale: { x: number }) => {
      if (carriedInline !== null) return holds !== "right";
      holds ??= !across
        ? side === "left"
          ? "right"
          : "left"
        : start - inlineStart(scale) <= span(scale) / 2
          ? "left"
          : "right";
      return holds === "left";
    };
    let heldIn = false;
    let activePin: EdgePin | null = null;
    const attachment = ui.limitShift(() => ({
      mainAxis: !across,
      crossAxis: across,
    }));
    // Client pixels per positioning-space pixel, the rule's line there, and beside, the
    // last line the surface may still stand level with.
    const scaled: Middleware = {
      name: "scaled",
      async fn(state) {
        const { rects } = state;
        const scale = await positioningScale(state);
        // The platform knows the surface's actual positioning scale. Renew the
        // reference once in that space before offset and size read its rectangle.
        const right = past(scale) ?? clear.right;
        if (box.right !== right) {
          box.width = right - box.left;
          return { reset: { rects: true } };
        }
        return {
          data: {
            scale,
            column: rects.reference.x + (inlineStart(scale) - box.left) / scale.x,
            end:
              rects.reference.x +
              (inlineStart(scale) + span(scale) - box.left) / scale.x,
            attachmentInline: rects.reference.x + (from - box.left) / scale.x,
            line:
              column !== null
                ? rects.reference.y + (row - box.top) / scale.y
                : side === "bottom"
                  ? rects.reference.y + rects.reference.height
                  : side === "top"
                    ? rects.reference.y
                    : rects.reference.y + (row - box.top) / scale.y,
            first: rects.reference.y + (firstRow - box.top) / scale.y,
            last: rects.reference.y + (lastRow - box.top) / scale.y,
          },
        };
      },
    };
    const measure = (state: Pick<MiddlewareState, "middlewareData">): ScaledData =>
      state.middlewareData.scaled;
    // The room across the columns the surface stands in where the boundary lets it
    // stand, so chrome beside it takes none of its height (`commentBoundary`). The last
    // one read when the surface reads its answer (`plane`) is the room the answer stood
    // in.
    let shown: Room = boundary;
    let columns: Columns | null = null;
    // The room from the edge the surface is held by to the boundary, in client pixels,
    // and no more than the boundary's width where that edge has scrolled past it.
    const lane = (scale: { x: number }) =>
      Math.min(
        boundary.width,
        carriedInline !== null
          ? holds === "right"
            ? from + carriedInline - boundary.left
            : boundary.right - from - carriedInline
          : across
            ? holdsLeft(scale)
              ? boundary.right - inlineStart(scale)
              : inlineStart(scale) + span(scale) - boundary.left
            : side === "right"
              ? boundary.right - box.right - gap
              : clear.left - boundary.left - gap,
      );
    // A surface may widen away from its held edge, to the measure or its lane where
    // that is narrower, without being placed again (`size-width`), so it stands clear
    // of chrome across every column it may widen into, as of the window's foot.
    const overflow = (state: MiddlewareState) => {
      const { scale } = measure(state);
      const width = state.rects.floating.width * scale.x;
      const reach = Math.min(
        clamp(cardMeasure() * scale.x, width, lane(scale)),
        boundary.width,
      );
      const left = clamp(
        box.left + (state.x - state.rects.reference.x) * scale.x,
        boundary.left,
        boundary.right - width,
      );
      const start = clamp(
        holdsLeft(scale) ? left : left + width - reach,
        boundary.left,
        boundary.right - reach,
      );
      columns = { left: start, right: start + reach };
      shown = boundary.across(columns);
      return { boundary: [], rootBoundary: shown, padding: 0 };
    };
    const spot = held ?? initialHold;
    // How much of a surface `height` tall stands under the line it keeps, where `own`
    // of it stands under its own line.
    const underKept = (height: number, own: number) =>
      keeps === "top" ? height : keeps === "foot" ? 0 : own;
    // Where a solve stands a landed surface's top, in positioning pixels from the rule's
    // line: where the line it keeps stays as far from the rule's as it landed, with what
    // stands under that line now under it.
    const heldTop = (state: MiddlewareState, spot: HeldBox) => {
      const { scale } = measure(state);
      const height = state.rects.floating.height * scale.y;
      const kept = spot.top + spot.height - underKept(spot.height, spot.under);
      return (kept + underKept(height, under?.() ?? 0) - height) / scale.y;
    };
    // It also names the block edge floating.js stands the surface by, so growth moves
    // the other edge in the layout that grows it: its top where it keeps that, else
    // its foot. Where it keeps its own line, what grows over the line then grows it up
    // in that layout, and what grows under the line waits for the placement, which
    // lands before the frame paints.
    const holding: Middleware | false = (spot || carriedInline !== null || across) && {
      name: "hold",
      fn(state: MiddlewareState) {
        // A carried inline offset holds the edge it names, whichever side the surface
        // stands on, so a field growing as it is typed in grows away from it. Under or
        // over, the surface stands at the end of its place it is held by, in every
        // writing direction.
        const { line, attachmentInline, column, end, scale } = measure(state);
        const width = state.rects.floating.width;
        const edge =
          carriedInline !== null || across
            ? holdsLeft(scale)
              ? "left"
              : "right"
            : null;
        const data = {
          edge: spot && (keeps === "top" ? "top" : "bottom"),
          inline: edge,
        };
        const position: Partial<Coords> = {};
        if (carriedInline !== null)
          position.x =
            attachmentInline + carriedInline / scale.x - (edge === "right" ? width : 0);
        else if (edge === "left") position.x = column;
        else if (edge === "right") position.x = end - width;
        if (spot && !across) position.y = line + heldTop(state, spot);
        // Where the rule stands it before the boundary shifts it in, which a carried
        // surface's attachment limit takes in.
        const rule = Object.assign({ x: state.x, y: state.y }, position);
        return { ...position, data: { ...data, spot: rule } };
      },
    };
    const size = ui.size((state) => ({
      ...overflow(state),
      apply(state) {
        const { scale, line } = measure(state);
        // The height a held surface caps no lower than (the header's `stood`): the
        // tallest what stands over its own line has stood while the rule's line
        // stood where it stands now, else what last stood over it (until a sent card
        // first lands, the comment box whose frame it adopted), with what stands
        // under that line now. The room is read from where the rule stands the
        // surface, so where the boundary's head holds it in, lower than that, only
        // this lets what joins it under its line grow it. It grows that way as far
        // as the room's height, or the tallest the whole surface has stood, and past
        // that what stands over the line gives way. Over its subject, it grows that
        // way only where it covers the words it is about (`covers`); under or over
        // them, it otherwise caps at the tallest it has stood.
        const stationary = Boolean(tallest && Math.abs(tallest.line - line) < 0.5);
        const tall =
          spot &&
          (stationary && tallest
            ? tallest
            : { whole: spot.height, over: spot.height - spot.under });
        const stood = !tall
          ? 0
          : (across && !held?.covers
              ? tall.whole
              : Math.min(
                  tall.over + (under?.() ?? 0),
                  Math.max(tall.whole, shown.height),
                )) / scale.y;
        // Floating UI's available width runs from the edge its placement names, while a
        // surface under or over, or carried, may be held by its other edge, so the lane,
        // measured from the held edge, gives the width.
        fit({
          side,
          width: Math.max(
            Math.min(minimumWidth, boundary.width) / scale.x,
            lane(scale) / scale.x,
          ),
          height: rises
            ? shown.height / scale.y
            : cramped
              ? state.availableHeight
              : Math.min(state.availableHeight, most / scale.y),
          room: shown,
          stationary,
          stood,
          scale,
        });
      },
    }));
    // A fresh surface may slide into the complete clipping rectangle: size after
    // shift. A held one grows toward the boundary its kept line faces away from: size
    // before shift, reading the edge it stands by as its sizing direction without
    // changing its attachment. Drop the preceding pass's shift data when size resets
    // the measurements; its permission to shift must not widen a held surface's
    // available height.
    const sizing: Middleware = spot
      ? {
          ...size,
          fn(state: MiddlewareState) {
            const { shift, ...middlewareData } = state.middlewareData;
            const foot = keeps !== "top";
            return size.fn({
              ...state,
              placement: across
                ? `${foot ? "top" : "bottom"}-start`
                : `${side}-${foot ? "end" : "start"}`,
              middlewareData,
            });
          },
        }
      : size;
    // Tightens `shift`'s boundary on the side a stationary non-rising surface would
    // outgrow while clear of it, so growth moves only the opposite edge instead of
    // splitting across both (`size-grows-away`).
    const shiftBoundary = (state: MiddlewareState) => {
      const base = overflow(state);
      let rootBoundary: DOMRectReadOnly = shown;
      activePin = null;
      if (!held) return { ...base, rootBoundary };
      const { line, scale } = measure(state);
      const height = state.rects.floating.height * scale.y;
      const yClient = box.top + (state.y - state.rects.reference.y) * scale.y;
      if (pin) {
        const holds =
          pin.edge === "top"
            ? yClient < pin.at - 0.5 && pin.at > shown.top + 0.5
            : yClient + height > pin.at + 0.5 && pin.at < shown.bottom - 0.5;
        if (holds) activePin = pin;
      } else if (
        !rises &&
        tallest &&
        !tallest.clamped &&
        Math.abs(tallest.line - line) < 0.5 &&
        height > held.height + 0.5
      ) {
        const prevTop = box.top + (line - state.rects.reference.y) * scale.y + held.top;
        const prevBottom = prevTop + held.height;
        if (
          yClient < shown.top - 0.5 &&
          prevTop > shown.top + 0.5 &&
          prevTop + height <= shown.bottom + 0.5
        ) {
          activePin = { edge: "top", at: prevTop };
        } else if (
          yClient + height > shown.bottom + 0.5 &&
          prevBottom < shown.bottom - 0.5 &&
          prevBottom - height >= shown.top - 0.5
        ) {
          activePin = { edge: "bottom", at: prevBottom };
        }
      }
      if (activePin) {
        if (activePin.edge === "top") {
          const top = Math.max(
            shown.top,
            Math.min(activePin.at, shown.bottom - height),
          );
          if (top > shown.top + 0.5) {
            activePin = { edge: "top", at: top };
            rootBoundary = new DOMRect(
              shown.left,
              top,
              shown.width,
              shown.bottom - top,
            );
          } else {
            activePin = null;
          }
        } else {
          const bottom = Math.min(
            shown.bottom,
            Math.max(activePin.at, shown.top + height),
          );
          if (bottom < shown.bottom - 0.5) {
            activePin = { edge: "bottom", at: bottom };
            rootBoundary = new DOMRect(
              shown.left,
              shown.top,
              shown.width,
              bottom - shown.top,
            );
          } else {
            activePin = null;
          }
        }
      }
      return { ...base, rootBoundary };
    };
    const middleware = [
      scaled,
      ui.offset((state) => {
        const { scale } = measure(state);
        // Declare the held separation to offset itself, so the attachment limiter
        // follows the same edge instead of pulling a shorter card toward its target.
        let mainAxis = gap / (across ? scale.y : scale.x);
        if (spot && across) {
          const top =
            measure(state).line - state.rects.reference.y + heldTop(state, spot);
          mainAxis =
            side === "top"
              ? -top - state.rects.floating.height
              : top - state.rects.reference.height;
        }
        return {
          mainAxis,
          crossAxis: across ? 0 : (row - COMMENT_GAP - box.top) / scale.y - cardLine(),
        };
      }),
      holding,
      spot && sizing,
      ui.shift((state) => ({
        ...shiftBoundary(state),
        mainAxis: true,
        crossAxis: true,
        limiter: {
          ...attachment,
          fn(state: Parameters<typeof attachment.fn>[0]) {
            // shift first keeps the card inside the visible boundary. Limit that
            // correction to keep it attached: beside the target, its vertical
            // interval must overlap the target's first-to-last row; above/below,
            // Floating UI limits separation from the reference box. Only current
            // geometry decides, so reversing a scroll retraces the same positions.
            const limited = across
              ? attachment.fn(state)
              : {
                  x: state.x,
                  y: clamp(
                    state.y,
                    measure(state).first - state.rects.floating.height,
                    measure(state).last,
                  ),
                };
            // A surface the user carried counts the spot they put it at as attached
            // too, so it stands there and still leaves with what it is about.
            if (moved)
              for (const axis of AXES) {
                const own = state.middlewareData.hold.spot[axis];
                limited[axis] = clamp(
                  state[axis],
                  Math.min(limited[axis], own),
                  Math.max(limited[axis], own),
                );
              }
            heldIn = Math.abs(limited.y - state.y) < 0.5;
            return limited;
          },
        },
      })),
      { name: "pin", fn: () => ({ data: { active: heldIn ? activePin : null } }) },
      !spot && sizing,
      // The columns the answer stands across, and the room the chrome leaves it there
      // (`chrome`).
      {
        name: "chrome",
        fn: () => {
          // `shift`, which every answer runs, has read them (`overflow`).
          const across = columns!;
          const { top, bottom } = chromeRoom(across, boundary.covers);
          return { data: { columns: across, top, bottom } satisfies Chrome };
        },
      },
    ].filter((middleware) => !!middleware);
    return {
      reference: box,
      placement: `${side}-start`,
      middleware,
      plane: ({ middlewareData }) => {
        const shift = middlewareData.shift?.y ?? 0;
        if (!heldIn || Math.abs(shift) < 0.5) return "page";
        // Held in, it stands in the plane of the box whose edge holds it, which the
        // room it stood in names, and in the window's where the window or the chrome
        // bounds the room there (`commentBoundary`).
        return shown.holders[shift > 0 ? "top" : "bottom"] ?? "window";
      },
    };
  }

  return {
    // Mechanical handoff between the editor's frame and its sent card.
    capture() {
      return { side, boundary: input?.boundary ?? null, moved, holds };
    },
    adopt(frame: AdoptedFrame) {
      forget();
      pending = frame;
    },
    forget,
    scrolled() {
      input = null;
      asked = true;
    },
    choose({
      clear,
      extent = clear,
      room = NO_ROOM,
      boundary,
      row = clear.top,
      column = null,
      scroller,
      element,
      contextNode = element,
      coarse = false,
    }: {
      clear: Extent;
      extent?: Extent | undefined;
      room?: MarkRoom | undefined;
      boundary: Boundary;
      row?: number | undefined;
      column?: number | null | undefined;
      scroller: Element;
      element: Element;
      contextNode?: Node | null | undefined;
      coarse?: boolean;
    }) {
      const key = { boundary: boundary.key, width: extent.right - extent.left };
      const frame = pending;
      pending = null;
      const adopted =
        frame?.placement.boundary &&
        sameBoundary(boundary.key, frame.placement.boundary);
      if (adopted) {
        // A draft can have lost its visible attachment before Send. Its card still
        // starts at that frame, then follows the card's attachment from this choice.
        // The card holds the edge the frame held, where it stood, the left one where
        // the user carried the frame.
        ({ side, moved, holds } = frame!.placement);
        if (moved) holds = "left";
        carriedInline =
          (holds === "right" ? frame!.box.right : frame!.box.left) -
          (column ?? extent.left);
        const line =
          column !== null
            ? row
            : side === "bottom"
              ? clear.bottom
              : side === "top"
                ? clear.top
                : row;
        const top = frame!.box.top - line;
        initialHold = { top, height: frame!.box.height, under: 0 };
      } else if (
        input &&
        (!sameBoundary(key.boundary, input.boundary) ||
          (chrome && chromeMoved(chrome)) ||
          Math.abs(key.width - input.width) > 0.5 ||
          ((side === "left" || side === "right") &&
            !besideFits(side, { clear, room, boundary, width: cardMinimum() })))
      ) {
        forget();
      } else if (!input && opened) {
        // The scroll the surface asked for (`scrolled`) is no landing of the input's.
        opened.starts = startsUnder(contextNode ?? element, scroller);
      }
      input = key;
      // A choice is fresh where it picks the side. The surface is opening until it
      // first lands: a placement a newer one supersedes before it fits never opened it,
      // so only `opening` says it has yet to make room clear of its target. A choice
      // after the first keeps what that one began, such as the transcript's reading,
      // until the landing of the input that opened it, as a walk's, takes its subject
      // somewhere else, and it opens there once more (`size-page-still`).
      const fresh = side === null;
      if (
        opened &&
        opened.input === inputCount() &&
        startsUnder(contextNode ?? element, scroller) > opened.starts
      ) {
        opened = null;
        reopened = true;
        asked = false;
        held = null;
        pin = null;
      }
      const opening = !asked && ((held === null && initialHold === null) || reopened);
      side ??= commentSide({
        clear,
        extent,
        room,
        boundary,
        width: cardMinimum(),
        scroller,
        element,
        coarse,
      });
      if (fresh)
        opened = {
          input: inputCount(),
          starts: startsUnder(contextNode ?? element, scroller),
        };
      const elementLine =
        side === "bottom" ? clear.bottom : side === "top" ? clear.top : extent.top;
      const hasPassage = column !== null;
      if (origin && origin.passage !== hasPassage) {
        const sx = hasPassage ? -(column - extent.left) : origin.dx;
        const sy = hasPassage ? -(row - elementLine) : origin.dy;
        if (carriedInline !== null) carriedInline += sx;
        const spot = held ?? initialHold;
        if (spot) spot.top += sy;
      }
      origin = hasPassage
        ? { passage: true, dx: column - extent.left, dy: row - elementLine }
        : { passage: false, dx: 0, dy: 0 };
      return {
        side,
        fresh,
        opening,
        adopted: initialHold !== null,
        cramped: clearHeight(boundary, extent, room, side) < LEAST_CAPPED_HEIGHT,
        options: options.bind(null, side),
      };
    },
    landed({ x, y, middlewareData }: Position) {
      initialHold = null;
      reopened = false;
      chrome = middlewareData.chrome;
      const { scale, attachmentInline, line }: ScaledData = middlewareData.scaled;
      const { width }: { width: number } = middlewareData.held;
      // A surface keeps the edge it is held by as far from its words as it landed, on
      // every side, so a sideways scroll carries it with them and a change of its room
      // moves its other edge, never the one it is held by.
      carriedInline ??=
        ((holds === "right" ? x + width : x) - attachmentInline) * scale.x;
      const shiftY = middlewareData.shift?.y ?? 0;
      const pinned: EdgePin | null = middlewareData.pin?.active ?? null;
      const top = (y - shiftY - line) * scale.y;
      const height = middlewareData.held.height * scale.y;
      const under = underLine?.() ?? 0;
      const last = tallest && Math.abs(tallest.line - line) < 0.5 ? tallest : null;
      tallest = {
        whole: Math.max(last?.whole ?? 0, height),
        over: Math.max(last?.over ?? 0, height - under),
        line,
        clamped: Boolean(last?.clamped || (!pinned && Math.abs(shiftY) >= 0.5)),
      };
      // Over its subject, a surface whose foot stands below its attachment line covers
      // the words it is about.
      const covers = side === "top" && (y - line) * scale.y + height > 0.5;
      pin = pinned;
      held = { top, height, under, covers };
      return { scale };
    },
  };
}
