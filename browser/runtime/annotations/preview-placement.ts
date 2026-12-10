/* Where a preview stands and how much of its drawn face fits in that room
   (annotations/preview.js): anchor geometry, side selection, clear-room hit-testing
   against other controls and ranges, and face line-fitting (annotations/preview-face.js).

   Where it stands is one decision (`placePreview`), made again whenever what it rests on
   may have changed, and drawn by the browser from that decision alone, with no fallback
   of its own to disagree with it. Its anchor is an element: the target or the declared
   element, a range's line by the element holding the range, and a declared box by the
   declaring element, each box held at its offsets inside its element, so the browser
   carries the preview with the element through every scroll and resize (`anchor()`,
   chrome.css). Its edges stand at offsets from that element's
   (`--lf-preview-{top,bottom,left,right}`), its top or its bottom and its left or its
   right, or, centred, at the left the window gives it, as its side says (`data-lf-y`,
   `data-lf-x`).

   Its side's room is the room it holds clear, inside the part of the window the user
   sees, of every other control, tested every `REACH` px across the box it would draw
   (`clearRoom`), and of what the preview is about (the box it stands by and the
   declaration's `about`); a box around the target is a control there only where a press
   acts on it, as a card a press opens around a chart is and a scrolling box or a widget
   drawing its own content isn't. Another thread's passage mark is such a control, though
   it is a range with no element of its own, which its owner finds for the test
   (`declareRanges`), on the paragraph's other lines too, so a mark's preview doesn't
   stand over the mark on the next line, where the press the pointer goes on to make only
   puts the preview away. For a finger, whose hand hides what lies below the touch, below
   holds none.

   Where it stands now comes first, its top corner on the edge it stands by at the same
   offsets from the box it stands by, and it stays there while that room holds a whole
   line, held to it and its words fitted to it as to any room (`fit`), so words that grow
   never move it under the user's aim (browser/AGENTS.md, "The page holds still under the
   user's aim") nor cover anything. A new aim inside the element it stands for
   (`lf-preview` with `aim`), as a chart's next point, keeps its side by the new box,
   standing by the edge that side stands by, its bottom above the box and its top below
   or beside it, where that side's room holds the new reading whole, so the preview rides
   along the drawing on one side as the pointer sweeps it, and a longer reading grows
   away from its point or stands afresh. Afresh, as for a new target or a corner whose
   room no longer holds a line, it takes the first side whose room holds it whole, in
   order: below, then above, from the box's start edge and then its end edge, so a
   right-to-left target's starts at its right edge, each slid in along that edge until
   the window holds it, still across the box; beside, toward the nearer window edge
   first; then centred across the window, a finger's and a point's trying above first.
   Else it takes the side whose room holds the most whole lines, held there, so it cuts
   lines only where no side holds them all. Only where no side's room holds a line does it
   stand over what it covers, on the side the window gives the most room, over the target
   itself where no side holds a line at all, and take no pointer, so the pointer reaches
   what it covers (`data-lf-covers`); where even that holds none, it shows nothing. Each
   length is compared at the precision layout keeps, so a room and the line it is asked
   to hold, read off two boxes at one edge, are one length. A target thinner than the
   grid's step can stand under it unseen, and some of Leaf's own are thinner, as the
   trace timeline's marks are, which declare their lane as what they are about so their
   previews keep clear of it. No sampling proves a target absent, so that is the grid's
   stated limit, as the holder's own box, which it doesn't test, is its bound on cost.

   It stands `GAP` clear of a range's line, and of the marks round a box, which a focus
   ring, the aim or a comment's mark draws there, on each side as far as they reach, as a
   thread's card does (readings/mark-room.js, `markRoom`), and of any edge of a delegated
   focus box (`--lf-focus-box`, dom/focus-paint.js `focusBox`) that a preview would
   otherwise cross or crowd; further clear of a box a finger holds, which covers what is
   under it.

   Decisions: a preview says its words whole, wrapping where they run long. It finds its
   neighbours by a few hit tests in the room it would take.
   Rejected: a label that cuts a margin entry's question to one line; measuring every
   entry on the page to stand clear of them, a page-wide read on every hover; naming the
   target as an anchor, which writes its style, so the margin laid out again the first
   time each paragraph previewed; insets measured from the box that scrolls the target,
   which lost the target as it moved inside that box and stood by the layout viewport; a
   box in the chrome copied onto a range's line or a declared box, which kept still as
   the box scrolling the target moved; `position-try-fallbacks` behind the side test,
   which drew another box than the one tested; a preview that scrolls, whose detail no
   key reached and a pointer passed through where it covered a target; keeping the
   preview inside the box around its target, which only a script measuring that box
   could do, where the window's edge serves; placing it afresh at each new aim inside
   its element, which flipped a chart's preview between above and below its points four
   times in one sweep along a chart at the window's top; and keeping its top corner for
   a new aim, which held a three-line reading above a point to the one line between that
   corner and the point. */
import { countOf } from "./preview-face.js";
import type { Fit } from "./preview-face.js";
import { climb, CONTROL, mayPreview } from "./preview-reading.js";
import type { Reading, Target } from "./preview-reading.js";
import { anchorBox } from "../dom/css-anchors.js";
import { WORKS } from "../dom/control-selectors.js";
import {
  clippedContents,
  clippedRect,
  lined,
  markedBox,
  shownBox,
  shownParts,
  shownWindow,
  userScrollport,
} from "../dom/geometry.js";
import { focusBox } from "../dom/focus-paint.js";
import { holds } from "../lib/rect.js";
import { aimableAt } from "../dom/widget-elements.js";
import { atLayoutPrecision, keeps, layoutPx } from "../lib/keeps.js";
import {
  innermostAt,
  isElement,
  isHTML,
  renderedParent,
  renderedUnder,
} from "../lib/shadow-tree.js";
import { markRoom } from "../readings/mark-room.js";
import type { Box } from "../base/box.js";
import type { Route } from "../base/preview-declaration.js";

type Anchor = {
  source: HTMLElement;
  box: Box;
  subject?: Element;
};

type AnchorHost = {
  target: Target;
  holder: Element;
  at: { x: number; y: number } | undefined;
  line?: number;
  within?: Box | null;
};

type Placement = {
  y: "below" | "above" | "top";
  x: "left" | "right" | "after" | "before" | "center";
  from: number;
  room: number;
  box: Box;
};

/** The element the standing preview stands by, the side it stands on, the edge across it
 * stands by, left or right, and its top corner on that edge as offsets from the box it
 * stands by, which the next decision standing by that element tries first, whichever
 * target's reading it draws. What stands around it is tested afresh every time, since
 * the page may have changed there whatever the target did. */
export type Placed = {
  source: HTMLElement;
  side: { y: Placement["y"]; x: Placement["x"] };
  x: "left" | "right";
  corner: { x: number; y: number };
};

type PlaceResult =
  | {
      stood: true;
      sourceSize: { width: number; height: number };
      placed: Placed;
      fit: Fit;
    }
  | {
      stood: false;
      sourceSize: { width: number; height: number };
    };

type RangesAt = (x: number, y: number, under: Element) => Box | null;

const EDGE = 8;
const GAP = { line: 6, box: 6, hold: 22 };
const REACH = 23;
const EMBEDS = "iframe, embed, object";

// Each reading is drawn held as the last was, so words that come back the same draw
// nothing new, as on a preview shown again for what it last showed, and the fit that
// follows changes only what the new words change. The fit measures the face's lines
// whatever it is held to (`faceLines`).
export function heldFit(reading: Reading, held: Fit): Fit {
  const blocks =
    (reading.name || reading.keys.length ? 1 : 0) +
    reading.detail.length +
    (reading.list?.items.length ?? 0);
  return fitted(reading, blocks, held.kept, held.clamp, held.cut);
}

// The fit that keeps `kept` of a reading's `blocks`, and its list's count for the rest.
function fitted(
  reading: Reading,
  blocks: number,
  kept: number,
  clamp: Fit["clamp"],
  cut: number | null,
): Fit {
  const hidden = Math.max(0, blocks - kept);
  const { list } = reading;
  return {
    kept,
    clamp,
    cut,
    more: list ? countOf(list, Math.min(hidden || Infinity, list.items.length)) : null,
    counts: hidden > 0,
  };
}

// A preview longer than the room it stands in shows the lines that fit: the block the room
// ends in keeps the lines the browser wraps it to that fit there, its last ending in an
// ellipsis (`data-lf-clamp`, a line clamp), and the blocks after it stay laid out, unseen
// and unheard (`visibility: hidden`), so what it shows changes nothing about its size.
// Where the room ends between two blocks, the one before keeps every line it has, clamped
// to them, and ends in the clamp's ellipsis too, which a line of no height after its
// words gives it reason to draw (`data-lf-cut`, chrome.css): an ellipsis written after
// the words would wrap a line that nearly fills the face onto one the room doesn't hold,
// and would change the lines the next fit reads. A list's items go whole, and its
// count, at the foot in their place, says how many more there are in the words its
// declaration gives. No preview scrolls: what pressing its target opens says the rest.
// The room alone decides it, measured from the face's top, never from where a past fit
// left the face's foot, and the lines a past fit clamped are read as they lay out whole
// (`faceLines`). The fit is the face's to draw (`PreviewFace`).
function fit(body: HTMLElement, reading: Reading, room: number): Fit {
  const { blocks, counted } = faceLines(body, reading);
  const { list } = reading;
  // Where the room it is held to ends for its lines, measured from its top, a list's
  // count under them.
  const end = wholeHeight(body) > room ? room - counted : Infinity;
  const over = blocks.findIndex((at) => at.top + at.lines * at.line > end);
  // The block the room ends in, cut by line where it holds words, not a list's item.
  let clamp: Fit["clamp"] = null;
  const block = blocks[over];
  if (block && !block.item) {
    let fits = 0;
    while (fits < block.lines && block.top + (fits + 1) * block.line <= end) fits += 1;
    if (fits < block.lines && (fits >= 1 || over === 0))
      clamp = { at: over, lines: Math.max(1, fits) };
  }
  const kept = over < 0 ? blocks.length : clamp ? over + 1 : Math.max(1, over);
  // The room ends between two blocks: the last kept says there is more.
  const last = blocks[kept - 1];
  const cut = !list && !clamp && kept < blocks.length && last ? kept - 1 : null;
  if (cut !== null && last) clamp = { at: cut, lines: last.lines };
  return fitted(reading, blocks.length, kept, clamp, cut);
}

// The block a past fit clamped to the lines that fit, if any.
const clampedNow = (body: HTMLElement) =>
  body.querySelector<HTMLElement>("[data-lf-clamp]");

// The face's whole height, laid out unclamped and unheld, whatever room it was last held
// to: its drawn height where it is whole, which is fractional where scrollHeight rounds,
// and what a past fit's clamp holds back added in.
function wholeHeight(body: HTMLElement) {
  const was = clampedNow(body);
  if (was) return body.scrollHeight + was.scrollHeight - was.clientHeight;
  return body.scrollHeight > body.clientHeight + 1
    ? body.scrollHeight
    : body.getBoundingClientRect().height;
}

// The face's lines as it lays out whole, read from layout whatever room a past fit held
// it to, so the fit and the decision count a line alike: each block, the element its
// lines wrap in (a name's words, else the block), the offset of its top from the face's
// top, its line's height as laid out and its lines, what a past fit's clamp holds back
// added in; and the room each whole line needs from the face's top, the face's foot
// padding included. A list's lines short of all of them need room for its count under
// them too. A block's lines shown are read off its box, never off the count a past
// clamp was given: the block may since hold another reading's words, which the face
// draws into the same elements, and a clamp holds back nothing of a part the browser
// lays out as a grid, such as a table's, so its box stands whole.
function faceLines(
  body: HTMLElement,
  reading: Reading,
): {
  blocks: {
    block: HTMLElement;
    el: HTMLElement;
    item: boolean;
    top: number;
    line: number;
    lines: number;
  }[];
  rooms: number[];
  padEnd: number;
  counted: number;
} {
  const faceTop = body.getBoundingClientRect().top;
  const padEnd = parseFloat(getComputedStyle(body).paddingBlockEnd);
  // The count line, which a reading drawn whole says for all the items (`whole`).
  const more = body.querySelector<HTMLElement>(":scope > .lf-preview-more");
  const counted = reading.list && more ? more.getBoundingClientRect().height : padEnd;
  let held = 0;
  const blocks = (
    [
      ...body.querySelectorAll(
        ":scope > .lf-preview-name, :scope > .lf-preview-detail",
      ),
    ] as HTMLElement[]
  ).map((block) => {
    const el = (block.querySelector(":scope > .lf-preview-word") ??
      block) as HTMLElement;
    const box = el.getBoundingClientRect();
    const shown = Math.max(
      1,
      Math.round(box.height / parseFloat(getComputedStyle(el).lineHeight)),
    );
    const line = box.height / shown;
    const lines = Math.max(shown, Math.round(el.scrollHeight / line));
    const top = box.top - faceTop + held;
    held += (lines - shown) * line;
    return {
      block,
      el,
      item: block.classList.contains("lf-preview-item"),
      top,
      line,
      lines,
    };
  });
  const bottoms: number[] = [];
  for (const { top, line, lines } of blocks)
    for (let n = 1; n <= lines; n += 1) bottoms.push(top + n * line);
  const rooms = bottoms.map((bottom, at) =>
    atLayoutPrecision(bottom + (at < bottoms.length - 1 ? counted : padEnd)),
  );
  // A name's key chips stand on its first line and may stand taller than its words.
  const keys = body.querySelector(":scope > .lf-preview-name > .lf-preview-keys");
  if (keys && rooms.length) {
    const chips = atLayoutPrecision(
      keys.getBoundingClientRect().bottom - faceTop + padEnd,
    );
    if (chips > (rooms[0] ?? 0) && (blocks[0]?.lines ?? 0) === 1) rooms[0] = chips;
  }
  return { blocks, rooms, padEnd, counted };
}

// The nearest HTML element with a box of its own at or around `el`: a `display:
// contents` element's first shown part, and a shape in a drawing's HTML host.
function boxed(el: Element): HTMLElement | null {
  for (let at = el as Element | null; at; at = renderedParent(at)) {
    if (!isHTML(at)) continue;
    const [part] = shownParts(at);
    if (isHTML(part)) return part as HTMLElement;
  }
  return null;
}

// A declared box as offsets inside the element the preview stands by, taken as each
// reading is, since a widget may change one box in place, and carried by that element
// from then on, so a decision made again as the page moves reads it where it stands.
export function withinBox(holder: Element, declared: Element | Box | null): Box | null {
  const source = declared && !isElement(declared) ? boxed(holder) : null;
  if (!declared || isElement(declared) || !source) return null;
  const by = source.getBoundingClientRect();
  return {
    top: declared.top - by.top,
    right: by.right - declared.right,
    bottom: by.bottom - declared.bottom,
    left: declared.left - by.left,
  };
}

// What the preview stands by: its anchor element and the box inside it, in client
// coordinates; for an element, the box it shows as (dom/geometry.js, `shownBox`), every
// part of an element drawn through `display: contents` included, and the element,
// whose marks the preview stands clear of too (`placePreview`).
export function anchorOf(record: AnchorHost, reading: Reading): Anchor | null {
  const { target, holder, at } = record;
  if (target instanceof Range) {
    const lines = [...target.getClientRects()];
    // The line pointed at as it showed, which it stands by as the page moves after.
    record.line ??= Math.max(
      0,
      lines.findIndex((box) => at && holds(box, at.x, at.y)),
    );
    const line = lines[record.line] ?? lines[0];
    const common = target.commonAncestorContainer;
    const around = isElement(common) ? common : common.parentElement;
    const source = around && boxed(around);
    return line && source ? { source, box: line } : null;
  }
  const declared = reading.at;
  if (declared && !isElement(declared)) {
    const source = boxed(holder);
    const { within } = record;
    if (!source || !within) return null;
    const by = source.getBoundingClientRect();
    return {
      source,
      box: {
        top: by.top + within.top,
        right: by.right - within.right,
        bottom: by.bottom - within.bottom,
        left: by.left + within.left,
      },
    };
  }
  const el = !reading.surface && declared?.isConnected ? declared : holder;
  const source = boxed(el);
  if (!source) return null;
  return { source, box: shownBox(el), subject: el };
}

// Whether what the preview stands for shows past every box that clips it, the window's
// included, and, for a box inside the element it stands by, that element's too. The
// platform hides a preview whose anchor element is clipped away (`position-visibility`,
// chrome.css), but a chart's point scrolls out of a box while the chart still shows
// around it. None of it reads the face, so it is known before the face draws a reading.
export function anchorVisible(
  record: AnchorHost,
  reading: Reading,
  anchor: Anchor,
): boolean {
  const point = Boolean(reading.at) && !isElement(reading.at);
  const clips = record.target instanceof Range || point ? clippedContents : clippedRect;
  return Boolean(clips(anchor.box, anchor.source, new Map()));
}

const previewGap = (target: Target, route: Route) =>
  target instanceof Range ? GAP.line : route === "hold" ? GAP.hold : GAP.box;

// The box and band width of an enclosing focus ring delegated by `subject` (`--lf-focus-box`),
// or null when `subject` wears its own ring. A preview standing beside `subject` clears any
// edge of that ring it would otherwise cross or crowd, without pushing across an open space
// inside a large focus carrier such as an expanded fold.
function focusRing(subject: Element | undefined): { box: Box; band: number } | null {
  const carrier = subject ? focusBox(subject) : null;
  const box = carrier ? markedBox(carrier) : null;
  if (!carrier || !box) return null;
  const style = getComputedStyle(carrier);
  const band = Math.max(
    0,
    parseFloat(style.getPropertyValue("--lf-band-w")) ||
      parseFloat(style.getPropertyValue("--lf-focus-ring-w")) ||
      0,
  );
  return { box, band };
}

// What the preview keeps clear of: the anchor box, as far out as the marks round it
// reach, and its gap past that.
export function clearBox(anchor: Anchor, target: Target, route: Route): Box {
  const { box, subject } = anchor;
  const gap = previewGap(target, route);
  const marks = subject ? markRoom(subject, box, gap) : null;
  const past = (side: "left" | "top" | "right" | "bottom") =>
    Math.max(0, marks?.[side] ?? 0) + gap;
  return {
    top: box.top - past("top"),
    right: box.right + past("right"),
    bottom: box.bottom + past("bottom"),
    left: box.left - past("left"),
  };
}

// Decide where the open preview `tip` stands by `anchor`, write its anchor offsets,
// side attributes and room cap, and compute how much of `reading` fits there.
export function placePreview(options: {
  tip: HTMLElement;
  body: HTMLElement;
  anchor: Anchor;
  clear: Box;
  target: Target;
  holder: Element;
  route: Route;
  reading: Reading;
  rtl: boolean;
  standing: boolean;
  aim: boolean;
  placed: Placed | null;
}): PlaceResult {
  const {
    tip,
    body,
    anchor,
    clear,
    target,
    holder,
    route,
    reading,
    rtl,
    standing,
    aim,
    placed,
  } = options;
  const { source, box } = anchor;
  const declared = reading.at;
  const point = Boolean(declared) && !isElement(declared);
  // The part of the window the user sees, which a pinch or an on-screen keyboard makes
  // smaller than the layout viewport, and which nothing the chrome covers takes from,
  // since the preview stands over all of it; its width bounds the preview's.
  const room = shownWindow({ gap: EDGE, item: tip });
  tip.style.setProperty("--lf-preview-span", layoutPx(room.width));
  // Its edges stand at offsets from the box `anchor()` reads its source at, which in
  // Firefox leaves out the source's transforms (dom/css-anchors.js, `anchorBox`).
  const by = anchorBox(source);
  // The size this decision read, which the observer of what it stands by compares.
  const { width: sourceWidth, height: sourceHeight } = source.getBoundingClientRect();
  const sourceSize = { width: sourceWidth, height: sourceHeight };
  const width = tip.getBoundingClientRect().width;
  const height = atLayoutPrecision(wholeHeight(body));
  const { rooms } = faceLines(body, reading);
  const least = Math.min(...rooms, height);
  // When `anchor.subject` delegates its focus ring to an enclosing box (`--lf-focus-box`),
  // clear any edge of that ring the preview would cross or crowd, and keep placements
  // inside a tall carrier off its ring strips (`towardSubject`).
  const gap = previewGap(target, route);
  const ring = focusRing(anchor.subject);
  const cleared: Box = !ring
    ? clear
    : {
        top:
          clear.top > ring.box.top - gap && clear.top - least < ring.box.top + ring.band
            ? ring.box.top - gap
            : clear.top,
        bottom:
          clear.bottom < ring.box.bottom + gap &&
          clear.bottom + least > ring.box.bottom - ring.band
            ? ring.box.bottom + gap
            : clear.bottom,
        left:
          clear.left > ring.box.left - gap &&
          clear.left - width < ring.box.left + ring.band
            ? ring.box.left - gap
            : clear.left,
        right:
          clear.right < ring.box.right + gap &&
          clear.right + width > ring.box.right - ring.band
            ? ring.box.right + gap
            : clear.right,
      };
  const ringStrips: readonly Box[] =
    ring && ring.band > 0
      ? [
          {
            left: ring.box.left,
            right: ring.box.right,
            top: ring.box.top,
            bottom: ring.box.top + ring.band,
          },
          {
            left: ring.box.left,
            right: ring.box.right,
            top: ring.box.bottom - ring.band,
            bottom: ring.box.bottom,
          },
          {
            left: ring.box.left,
            right: ring.box.left + ring.band,
            top: ring.box.top,
            bottom: ring.box.bottom,
          },
          {
            left: ring.box.right - ring.band,
            right: ring.box.right,
            top: ring.box.top,
            bottom: ring.box.bottom,
          },
        ]
      : [];
  // What it is about stays in view: the box it stands by, and what its declaration
  // names (`about`), as a margin entry's passage or a time's message.
  const about = reading.about?.isConnected
    ? reading.about.getBoundingClientRect()
    : null;
  const inside = (at: Placement) =>
    at.box.left >= room.left - 0.5 &&
    at.box.right <= room.right + 0.5 &&
    at.box.top >= room.top - 0.5;
  const rowRoom = (y: Placement["y"]) =>
    y === "below"
      ? room.bottom - cleared.bottom
      : y === "above"
        ? cleared.top - room.top
        : room.bottom - box.top;
  // By the box's start or end edge, slid in along it until the window holds it, still
  // across the box, so the same side builds the same place from the same geometry.
  // Centred, it stands as near the window's middle as it can while it still stands across
  // its target, so it never reads as standing for something else far off.
  const slid = (left: number) =>
    Math.min(Math.max(left, room.left), room.right - width);
  const leftOf = (x: Placement["x"]) =>
    x === "left"
      ? slid(box.left)
      : x === "right"
        ? slid(box.right - width)
        : x === "after"
          ? cleared.right
          : x === "before"
            ? cleared.left - width
            : Math.min(
                Math.max(room.left + (room.width - width) / 2, box.left - width + 1),
                box.right - 1,
              );
  // A place on a side, from the edge it grows from: the top where it stands below or
  // level with the box, which its words grow down from, and the bottom above it, which
  // they grow up from; its box is as much of the preview as the window holds there.
  const placeAt = (
    y: Placement["y"],
    x: Placement["x"],
    from: number,
    space: number,
    left: number,
  ): Placement => {
    const tall = Math.min(height, Math.max(space, 0));
    const top = y === "above" ? from - tall : from;
    return {
      y,
      x,
      from,
      room: space,
      box: { left, top, right: left + width, bottom: top + tall },
    };
  };
  const placement = (y: Placement["y"], x: Placement["x"]) =>
    placeAt(
      y,
      x,
      y === "below" ? cleared.bottom : y === "above" ? cleared.top : box.top,
      rowRoom(y),
      leftOf(x),
    );
  const [start, end] = rtl
    ? (["right", "left"] as const)
    : (["left", "right"] as const);
  // Where it stands now: its top corner on the edge it stands by at the same offsets
  // from the box it stands by, so words that grow keep its first line still. A new aim
  // keeps its side by the new box instead, standing by the edge that side stands by, its
  // bottom above the box and its top below or beside it, so a longer reading grows away
  // from what it reads.
  const was = standing && placed?.source === source ? placed : null;
  const now = !was
    ? null
    : aim
      ? placement(was.side.y, was.side.x)
      : placeAt(
          "top",
          was.x,
          box.top + was.corner.y,
          room.bottom - (box.top + was.corner.y),
          was.x === "right"
            ? box.right - was.corner.x - width
            : box.left + was.corner.x,
        );
  const rows: Placement["y"][] =
    route === "hold" || point ? ["above", "below"] : ["below", "above"];
  const placements: Placement[] = rows.flatMap((y) => [
    placement(y, start),
    placement(y, end),
  ]);
  if (!(target instanceof Range)) {
    const toward =
      box.left + box.right > room.left + room.right
        ? (["after", "before"] as const)
        : (["before", "after"] as const);
    placements.push(...toward.map((x) => placement("top", x)));
  }
  placements.push(...rows.map((y) => placement(y, "center")));
  // How many whole lines a room holds.
  const linesIn = (space: number) =>
    rooms.reduce((most, need, at) => (need <= space ? at + 1 : most), 0);
  // The room a place holds clear of every other control and of what it is about. A
  // finger's hand hides what lies below the touch, so below it holds none.
  const clearHeight = (at: Placement) => {
    if (route === "hold" && at.y === "below") return 0;
    const reach = atLayoutPrecision(
      Math.max(0, Math.min(height, at.room, towardSubject(at))),
    );
    if (reach < least) return reach;
    const clearSpace =
      target instanceof Range
        ? clearRoom(tip, at, reach, holder, null, {
            ...lined(box, target.startContainer),
            left: -Infinity,
            right: Infinity,
          })
        : clearRoom(tip, at, reach, holder, holder.getBoundingClientRect(), null);
    return Math.min(reach, atLayoutPrecision(clearSpace));
  };
  let chosen: Placement | null = null;
  let held = 0;
  // Where it stands now stays while its clear room holds a whole line, held to that
  // room, so words that grow never move it nor cover anything. A new aim's side stays
  // only where its room holds the new reading whole, which is a new reading's to show.
  if (now && inside(now)) {
    const clearOf = clearHeight(now);
    if (aim ? clearOf >= height : linesIn(clearOf) >= 1)
      [chosen, held] = [now, clearOf];
  }
  // Afresh, the first place whose clear room holds it whole; else the one whose clear
  // room holds the most whole lines, held there.
  if (!chosen) {
    let most = 0;
    for (const at of placements) {
      if (!inside(at)) continue;
      const clearOf = clearHeight(at);
      if (clearOf >= height) {
        [chosen, held] = [at, height];
        break;
      }
      const lines = linesIn(clearOf);
      if (lines > most) [chosen, held, most] = [at, clearOf, lines];
    }
  }
  // Where no place's clear room holds even one line, the side the window gives the most
  // room stands over what it covers and lets the pointer through to it, a finger's above
  // its hand where it can; where no side holds a line, it stands over its target itself,
  // and where even that holds none, nothing shows.
  let covering = false;
  if (!chosen) {
    const roomiest = (among: Placement[]) =>
      among.reduce(
        (most, at) => (!most || at.room > most.room ? at : most),
        null as Placement | null,
      );
    const sides = placements.filter(inside);
    const seen = sides.filter((at) => !(route === "hold" && at.y === "below"));
    chosen = roomiest(seen.length ? seen : sides);
    if (!chosen || linesIn(Math.min(height, chosen.room)) < 1) {
      const over = placeAt("top", start, box.top, room.bottom - box.top, leftOf(start));
      chosen = inside(over) && linesIn(Math.min(height, over.room)) >= 1 ? over : null;
    }
    if (!chosen) return { stood: false, sourceSize };
    held = Math.min(height, chosen.room);
    covering = true;
  }
  const tall = Math.min(height, held);
  const top = chosen.y === "above" ? chosen.from - tall : chosen.from;
  const drawn = {
    left: chosen.box.left,
    top,
    right: chosen.box.right,
    bottom: top + tall,
  };
  // Its edges at their offsets from the element it stands by: its top, or, above, its
  // bottom, and its left, or its right where it stands from the box's right edge; centred,
  // its left stands where the window puts it, whatever the element does across.
  const edges = {
    top: drawn.top - by.top,
    bottom: drawn.bottom - by.top,
    left: drawn.left - (chosen.x === "center" ? 0 : by.left),
    right: by.right - drawn.right,
  };
  for (const [edge, length] of Object.entries(edges))
    tip.style.setProperty(`--lf-preview-${edge}`, layoutPx(length));
  const right = chosen.x === "right" || chosen.x === "before";
  const nextPlaced: Placed = {
    source,
    side: was && chosen === now && !aim ? was.side : { y: chosen.y, x: chosen.x },
    x: right ? "right" : "left",
    corner: {
      x: right ? box.right - drawn.right : drawn.left - box.left,
      y: drawn.top - box.top,
    },
  };
  keeps(tip, "data-lf-y", chosen.y);
  keeps(tip, "data-lf-x", chosen.x);
  tip.style.setProperty(
    "--lf-preview-room",
    held >= height ? "none" : layoutPx(Math.max(held, 0)),
  );
  keeps(tip, "data-lf-covers", covering || point ? "" : null);
  return {
    stood: true,
    sourceSize,
    placed: nextPlaced,
    fit: fit(body, reading, held >= height ? Infinity : held),
  };

  // How far a place may grow from its edge before it meets what it is about.
  function towardSubject(at: Placement) {
    let until = Infinity;
    for (const subject of [cleared, about, ...ringStrips]) {
      if (!subject || subject.left >= at.box.right || at.box.left >= subject.right)
        continue;
      if (at.y === "above") {
        if (subject.top >= at.from) continue;
        until = Math.min(until, Math.max(0, at.from - subject.bottom));
      } else {
        if (subject.bottom <= at.from) continue;
        until = Math.min(until, Math.max(0, subject.top - at.from));
      }
    }
    return until;
  }
}

// How far a preview at `at` may run from the edge it grows from before it covers a
// control other than `holder` that must stay reachable, or Infinity where none stands
// within `reach`: hit tests every `REACH` across its width, row by row out from that
// edge, through the preview where it stands now, the first row that finds one ending
// the room at its near edge. A control thinner than `REACH` can stand unseen between
// the points, as the trace timeline's marks can, which declare their lane as what they
// are about so their previews keep clear of it, since no sampling proves a control
// absent, which is the grid's limit. A point inside the holder's own box finds the
// holder or what it holds, which are no other control, so it is not tested, as most of
// a preview standing over a chart is not, which bounds its cost. A range's holder, the
// element holding its words, holds other ranges on its other lines, as a paragraph does
// other threads' marks, so for a range nothing is left untested (`own` is null). Only a
// mark on its own line (`line`), across its leading (dom/geometry.js, `lined`) and its whole
// width, goes untested, since there the mark is the preview's own or one beside it; a
// control there, as a button in a deep leading just below the words, is still tested.
function clearRoom(
  tip: Element,
  at: Placement,
  reach: number,
  holder: Element,
  own: Box | null,
  line: Box | null,
) {
  const around = new Set(climb(holder));
  // The boxes around `holder` a press acts on (`targetAt`).
  const taking = new Set<Element>();
  for (let up = renderedParent(holder); up; up = renderedParent(up)) {
    const takes = aimableAt(up);
    if (!takes) break;
    if (takes.matches(CONTROL)) taking.add(takes);
    up = takes;
  }
  const down = at.y !== "above";
  const across = steps(at.box.left, at.box.right);
  const count = Math.max(1, Math.ceil((reach - 2) / REACH));
  for (let n = 0; n <= count; n++) {
    const off = 1 + (Math.max(reach - 2, 0) * n) / count;
    const y = down ? at.from + off : at.from - off;
    let edge = Infinity;
    for (const x of across) {
      if (own && holds(own, x, y)) continue;
      const marks = !line || !holds(line, x, y);
      const hit = targetAt(tip, x, y, holder, around, taking, marks);
      if (!hit) continue;
      edge = Math.min(edge, down ? hit.top - at.from : at.from - hit.bottom);
    }
    if (edge < Infinity) return Math.max(0, edge);
  }
  return Infinity;
}

// The points `REACH` apart from just inside `from` to just inside `to`.
function steps(from: number, to: number) {
  const count = Math.max(1, Math.ceil((to - from - 2) / REACH));
  return Array.from(
    { length: count + 1 },
    (_, n) => from + 1 + ((to - from - 2) * n) / count,
  );
}

// What a preview must leave reachable where it can: everything whose access the user
// must keep, whichever owner routes a gesture there, so the question is what the user
// reaches, not what Leaf's gestures take. That is what the page works
// (dom/control-selectors.js, `WORKS`); anything focusable, as a stop Leaf lends code that
// overflows or a tab panel, which `WORKS` leaves to its own gestures; anything that
// scrolls; anything embedding a document, whose controls no hit test out here finds;
// and whatever previews, which a pointer reads. It is wider than what takes the
// pointer (`aimableAt`), since a press must still reach a region the pointer only reads.
function keepsAccess(el: Element) {
  if (el.matches(WORKS) || el.matches(EMBEDS) || mayPreview(el)) return true;
  if ("tabIndex" in el && (el as HTMLElement).tabIndex >= 0) return true;
  if (el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)
    return false;
  const { overflowX, overflowY } = getComputedStyle(el);
  return userScrollport(overflowX) || userScrollport(overflowY);
}

// What a point of the page finds beneath the preview, through every shadow tree there.
export function hitAt(tip: Element, x: number, y: number) {
  const hit = document.elementsFromPoint(x, y).find((el) => !tip.contains(el));
  return innermostAt(hit ?? null, x, y);
}

// A range a press acts on, as a thread's passage mark is, has no element of its own for
// a hit test to find, so its owner says where one lies under a point of the page: the
// box of its line there, or null. `under` is the page's element at the point, beneath
// the preview.
const rangeOwners = new Set<RangesAt>();
export function declareRanges(at: RangesAt) {
  rangeOwners.add(at);
  return () => void rangeOwners.delete(at);
}

// The box of what must stay reachable at a point of the page beneath the preview: the
// control other than `holder` and what it holds, the nearest around what the point
// finds, or a range its owner says lies there, which may be in the holder (`declareRanges`).
// A box around `holder` (`around`) stands under the preview wherever it stands, so it is
// no control to keep clear of where it takes nothing (dom/widget-elements.js, `aimableAt`),
// as a scrolling box, a stop Leaf lends code or a tab panel doesn't, nor where it takes
// the pointer only to be read, as a widget drawing its own content or a box that
// previews, whose controls are tested for themselves; and is one where a press acts on
// it (`taking`), as a card a press opens around a chart is. Rejected: counting every
// box around it that takes the pointer, so inside `lf-toc`, drawn across the
// column, no side holds a line and a row's preview stands over the next row.
/** @param marks whether to ask the ranges' owners */
function targetAt(
  tip: Element,
  x: number,
  y: number,
  holder: Element,
  around: Set<Element>,
  taking: Set<Element>,
  marks: boolean,
): Box | null {
  const hit = hitAt(tip, x, y);
  if (!hit) return null;
  for (const at of climb(hit)) {
    if (at === holder) break;
    if (taking.has(at)) return at.getBoundingClientRect();
    if (!around.has(at) && keepsAccess(at))
      return renderedUnder(at, holder) ? null : at.getBoundingClientRect();
  }
  if (!marks) return null;
  for (const owner of rangeOwners) {
    const box = owner(x, y, hit);
    if (box) return box;
  }
  return null;
}
