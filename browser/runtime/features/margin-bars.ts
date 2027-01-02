/* Bars in the margin beside a block: where a question waits on the user, where the agent
   is at work, and what changed since the version the page is compared with; and the
   comparison's other paint, the outline round the change the user points at and the open
   change's card.

   A widget's question waiting on the user (its entry's `question` item) wears a bar in
   the user's green, in every layout, while its margin row stands only where the rail has
   room. The user chose the bar beside the row, and beside the focus ring while they are in
   the question. It leaves in the task that answers the question. A question whose widget
   draws its own margin entries, as a suggestion's Accept and Reject, has those instead,
   and a thread waiting on the user has its marker.

   The server says what the agent has in hand: each workflow running on an update the
   user handed over, and each task with a start running on it. The annotation inventory
   places that work on the page, where the update or task is about (a thread's passage,
   the widget a user's action was on, the element a task names), and says of each target
   whether the agent is at work there and not stalled (its entry's `atWork`:
   `progressFace` reads "working", or an own task's start runs). This owner draws that
   reading as an accent bar beside the target, so "on it" reads as a place on the page,
   as a collaborator's cursor does. It claims no more than the server knows. The agent
   is at work on what the user said about this place, which is often a rewrite of it and
   sometimes only an answer; the bar says where the work is, not that the words beside
   it are changing. Work with no place on the page, such as a task on the whole page or
   a turn the agent spends on its own, draws nothing here and stays in the floating
   panel's status. The bar leaves once the work is answered or stalls.

   The version comparison (version.js, `comparisonChanges`) names the changes since its
   base, each a hunk of the block diff, and this owner draws each changed block as a bar
   in the change's muted ink beside the words it holds itself. Every kind of bar stands
   in one lane, clear of the ring and reference contours Leaf draws round the block and
   round the boxes about it (`barLane`), so none of the user's marks there touches a
   bar; where the agent works on a block that has already changed, its bar covers the
   change's until the work ends, and the Change entry still names the change. What waits
   on the user shows over both. The user chose the lane over bars nearer the block,
   which ran into the user's marks and read as one thick line beside them. A change that
   only took blocks out has no block to stand beside, and its bar is the same bar at
   zero blocks' length: a short one in the gap the blocks left, which the user asked for
   so that nothing breaks where a change's new side reaches zero. A change in a closed
   `details` puts its bar beside the disclosure's own line until it opens. A change's
   mark is an annotation, so hiding annotations (`g H`) hides its bar. The bar marks the
   block, not its words: its change's Change entry opens which words went and came. The
   user chose the bar over a wash of the block's own background, which hid whatever the
   block shades itself, an option's card and the chosen option's tint among them, and
   over leaving the Change entry in the right margin as the only mark, which is hard to
   pick out at a glance. A widget names only which of its parts changed (its registry's
   `record`); how the change looks is this owner's, as it is for every annotation, so no
   widget describes its own.

   The change the user points at with its Change entry, under the pointer or focus
   (margin-projection.js, `trace`), wears the trace a comment's entry draws
   round its passage (`[data-lf-traced]`, element-marks.css), as 1.5px open brackets round
   all its blocks, or round its gap and clear of the words either side (`outlineChange`), which
   says how far the change reaches before the press. The user chose the trace over an
   outline of its own, a whole rounded ring further out, so both kinds of entry point
   at what they concern in one face.
   The open change's card (version.js, `changeRedline`) stands over the change, the
   width of its blocks, and reads the change in order: what it took out struck, the words
   a block that kept its id lost and gained, and a new block as inserted. It covers what
   follows the change while it stands, and the page under it moves only as the card opens,
   as far as brings it whole into the window (`ShowCard`); a redline longer than the
   window scrolls inside it. Escape, the entry's press again, or a press
   anywhere but the card, a gap's stand-in or a Change entry (dom/press.js, `onPressAway`)
   closes it. It is read, so assistive technology reaches it as the entry's disclosure,
   where the bars and the outline are empty boxes it passes over.

   A change with blocks puts the keys on its first block (panel/change-walk.js), but a gap
   holds no element to stand on, and the block beside it is unchanged, so each gap has a
   stand-in (control-faces.js, `proxy`) on a details shelf of this view's own, named by
   what the change did, whose press opens the change's card as its entry's does. The
   walk lands on it (`removalProxy`), and the user's place while on it is the element the
   gap stands by (aria-details-host.js). Its focus opens what folds the gap away, brings the
   gap into view and rings it, as a block's focus rings the block, rather than that
   element, which didn't change and may be a `details` the gap stands outside. A comment
   from it is on the blocks taken out, not on that element (`removedTarget`). Each
   stand-in is keyed by its gap, the element it stands by (by its id where it has one)
   and which side of it (`changeKey`), and wears an id from that key, by which the walk
   finds it.

   `MarginBars`, which the chrome draws (document-root.js), draws every box from these
   readings (`paintAtom`), each in the stand the last pass stood it in
   (readings/target-paint-geometry.js, `paintHomes`, `drawStands`). The card, keyed by its
   change, keeps its node, and so its scroll, as it moves between stands. The set's Mount
   places them (`barsPaint`), on layout, a resize and a change in the size of a box they
   are read from, and writes only their styles. Each box is paint over the page, standing
   in the planes that carry its target, so a scroll moves it without a write and the
   target's own borders, shadows and display are left as authored. A widget drawn
   through `display: contents` stands where its parts do, a list item's paint stands
   round the marker the browser draws in its list's inset, and a table cell's bar stands
   at its table's edge rather than in the cell before it. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { sameFields } from "../base/snapshot.js";
import {
  CHANGE_CARD,
  changeRedline,
  changeSince,
  closeChangeCard,
  comparingWith,
  comparisonBaseAtom,
  comparisonChangesAtom,
  toggleChangeCard,
} from "./version.js";
import {
  changeKey,
  elementKey,
  gapHolder,
  ownRange,
  removedAnchor,
} from "./version-comparison.js";
import { annotationInventory } from "./annotation-inventory.js";
import { relatedNote } from "./aria-details-host.js";
import { drawStands, paintHomes } from "../readings/target-paint-geometry.js";
import { reveal } from "../dom/widget-elements.js";
import { buttonAttributes } from "../lib/controls.js";
import { stepping } from "../records/walks.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { leafSurface } from "../readings/passages.js";
import {
  inkedBox,
  landingBand,
  markedBox,
  scrollContainer,
  shownBand,
} from "../dom/geometry.js";
import { scrollerFor } from "../readings/reading-regions.js";
import { pageScroller } from "../dom/scrolling.js";
import { markRoom } from "../readings/mark-room.js";
import { clamp, union } from "../lib/rect.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { onPressAway } from "../dom/press.js";
import { contents, listenEvents } from "../lib/effect-helpers.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import type { Change, Comparing } from "./version.js";
import type {
  Placement,
  SetPaint,
  StandRect,
} from "../readings/target-paint-geometry.js";
import type { Box } from "../base/box.js";
import { builtIn, renderedParent } from "../shared/shadow-tree.js";

// The bar's width, and how far every bar stands clear of the marks Leaf draws round its
// target, in CSS pixels: one lane for every kind, so no ring or bracket touches a bar.
const BAR = 3;
const CLEAR = 6;
// A gap's bar is as tall as the gap it stands in, within these bounds, so it shows
// between blocks set close and stays a mark between blocks set far apart.
const GAP_BAR = { min: 8, max: 20 };
// How far the card's words stand in from its edge.
const CARD_INSET = 13;
// The narrowest card, which a change as short as one figure takes.
const CARD_LEAST = 256;
// The open card's box, named by its change, so another change's card is drawn only once it
// has its own place.
const cardKey = (change: Change) => `card ${changeKey(change)}`;

const outlined = Atom.make<Change | null>(null).pipe(Atom.keepAlive);
/** Outline the change the user points at, or nothing. */
export function outlineChange(change: Change | null) {
  documentRuntime.registry.set(outlined, change);
}

// The id a gap's stand-in wears, by its change's key, which the walk finds it by.
const standInId = (key: string) => `lf-change-gap-${encodeURIComponent(key)}`;

// What a block draws (dom/geometry.js, `inkedBox`), reaching over a list marker beside it,
// as the marks it draws round itself do, so the paint beside an item stands clear of
// its marker; or `rect`, its placement's reading, where no part of it shows.
const inked = (target: Element, rect: Box): Box => inkedBox(target) ?? rect;
const shownAs = (element: Element) => getComputedStyle(element).display;
const wordsBeside = (target: Element, line: Element): boolean =>
  [...line.childNodes].some((node) =>
    node instanceof Element
      ? node !== target && shownAs(node) === "inline" && wordsBeside(target, node)
      : node instanceof Text && node.data.trim() !== "",
  );
// The block whose words share a line with `target`, as a slider's label does.
function wordedLine(target: Element) {
  let line = target.parentElement;
  if (
    !line ||
    !(shownAs(target).startsWith("inline") || shownAs(line).endsWith("flex"))
  )
    return null;
  while (shownAs(line) === "inline" && line.parentElement) line = line.parentElement;
  return wordsBeside(target, line) ? line : null;
}
// The lane a target's bars stand in, which a pin's seat keeps clear of
// (margin-placement.js, `candidatesBy`): `CLEAR` outside the marks round what the
// target draws and round each box about it whose marks reach the lane
// (readings/mark-room.js, `markRoom`), on its start edge, which is its right in
// right-to-left text, and outside its table's marks for a cell or its line's for a
// target among words, so the bar stands in the margin rather than on the cell or word
// before it. The bar stays inside the box the target moves with, the window or a pane
// (`scrollerFor` of its parent), so a block's bar never stands on the pane beside, over
// the block's own edge where there is no room before it, as at a site header beside
// `main`. A target that scrolls itself, such as a workspace's pane, moves with the box
// around it, so its bar stands in that box's room before it rather than on its own
// words, and over the edge of a neighbor that leaves no gap, as in a grid of panes.
export function barLane(target: Element, rect: Box) {
  const box = inked(target, rect);
  const room = markRoom(target, box, CLEAR + BAR);
  const around = target.closest("table") ?? wordedLine(target);
  const edge = (around && markedBox(around)) ?? { left: Infinity, right: -Infinity };
  const pane = shownBand(scrollerFor(renderedParent(target))) ?? box;
  const left = target.matches(":dir(rtl)")
    ? Math.min(Math.max(box.right + room.right, edge.right) + CLEAR, pane.right - BAR)
    : Math.max(Math.min(box.left - room.left, edge.left) - CLEAR - BAR, pane.left);
  return { left, right: left + BAR };
}
// The gap a change that only took blocks out stands in: from the element it stands by to
// the nearest box across the gap, the next shown sibling, else its parent's own edge
// where the parent leaves room, as at the foot of a `details`, else the parent's own
// sibling and so up; no further than a bar's length from a parent's edge. A gap in an
// element is that element's box.
function gapOf({ at, gap }: Change, rect: Box) {
  if (gap === "in")
    return { top: rect.top, bottom: Math.max(rect.bottom, rect.top + GAP_BAR.min) };
  const after = gap === "after";
  const reach = after ? rect.bottom + GAP_BAR.max : rect.top - GAP_BAR.max;
  const across = (edge: number) => (after ? edge > rect.bottom : edge < rect.top);
  let far = reach;
  for (let box = at; box.parentElement && box !== document.body;) {
    let sibling = after ? box.nextElementSibling : box.previousElementSibling;
    while (sibling && (leafSurface(sibling) || !sibling.getClientRects().length))
      sibling = after ? sibling.nextElementSibling : sibling.previousElementSibling;
    if (sibling) {
      const edge = sibling.getBoundingClientRect()[after ? "top" : "bottom"];
      if (across(edge)) far = edge;
      break;
    }
    box = box.parentElement;
    const own = box.getBoundingClientRect()[after ? "bottom" : "top"];
    if (across(own)) {
      far = after ? Math.min(own, reach) : Math.max(own, reach);
      break;
    }
  }
  return after ? { top: rect.bottom, bottom: far } : { top: far, bottom: rect.top };
}
// Where a scroll finds a gap: from the last character before it to the first after it,
// so the gap shows with a line either side, and within the scroller holding it, so that
// scroller is the one that moves; or the element a gap is in. The range holds those two
// characters because Firefox gives a range that holds none no box at all, where
// Chromium gives one at each end, and a landing reads a box of nothing as shown.
function gapRange(change: Change): Element | Range {
  const { at, gap } = change;
  if (gap === "in") return at;
  let within = gapHolder(change);
  while (within !== document.body && !scrollContainer(within) && within.parentElement)
    within = within.parentElement;
  const words = document.createTreeWalker(within, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      /\S/.test(node.nodeValue ?? "") && !leafSurface(node)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  // Where the gap meets `at`: `at` itself for a gap before it, and its last descendant
  // for a gap after it, from which the words either side are found.
  let edge = at as Node;
  if (gap === "after") while (edge.lastChild) edge = edge.lastChild;
  words.currentNode = edge;
  const before =
    gap === "after" && edge instanceof Text && /\S/.test(edge.data)
      ? edge
      : words.previousNode();
  words.currentNode = edge;
  const after = words.nextNode();
  const range = document.createRange();
  if (before instanceof Text) range.setStart(before, before.data.search(/\S\s*$/));
  else range.setStartBefore(at);
  if (after instanceof Text) range.setEnd(after, after.data.search(/\S/) + 1);
  else range.setEndAfter(at);
  return range;
}
// What a change covers on the page: what its blocks draw together, or its gap the width
// of what the block it stands by draws. `rect` is that block's box, as its placement
// read it.
function extentOf(change: Change, rect: Box): Box {
  if (!change.blocks.length) {
    const { left, right } = inked(change.at, rect);
    return { left, right, ...gapOf(change, rect) };
  }
  return union(change.blocks.flatMap((block) => inkedBox(block) ?? [])) ?? rect;
}

// Where a change's trace stands: on the marks its blocks draw round themselves
// (dom/geometry.js, `markedBox`), as each block's own trace would, or round its gap.
const tracedExtent = (change: Change, rect: Box): Box =>
  (change.blocks.length && union(change.blocks.flatMap((b) => markedBox(b) ?? []))) ||
  extentOf(change, rect);

// What an empty box says of itself: its class, the id of what it stands by, and for a
// gap's bar or trace which side of that element the gap stands.
const Face = Schema.Struct({
  key: Schema.String,
  className: Schema.String,
  known: Schema.Boolean,
  for: Schema.NullOr(Schema.String),
  gap: Schema.NullOr(Schema.String),
  traced: Schema.Boolean,
});
type Face = typeof Face.Type;
// What the open change's card reads (version.js, `changeRedline`).
const Redline = Schema.Struct({
  account: Schema.String,
  versions: Schema.String,
  blocks: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["heading", "code", "text"]),
      runs: Schema.Array(
        Schema.Struct({
          kind: Schema.Literals(["same", "delete", "insert"]),
          text: Schema.String,
        }),
      ),
    }),
  ),
});
type Redline = typeof Redline.Type;

// A box over its target: what it draws (`face`, none for the card), where it stands as a
// function of its target's placement, and the elements whose size moves it.
type Item = Readonly<{
  key: string;
  face: Face | null;
  target: Element;
  rect: (placed: Placement) => StandRect;
  watches: readonly Element[];
}>;
type Paint = Readonly<{
  items: readonly Item[];
  card: Readonly<{ key: string; redline: Redline }> | null;
}>;

// Where the agent is at work: each target an entry at work stands by.
const atWorkAtom = Atom.make((get): readonly Element[] => {
  const { entries, targets } = get(annotationInventory.atom);
  const places = new Set<Element>();
  for (const entry of entries) {
    const target = entry.atWork ? targets.get(entry.key) : null;
    if (target?.isConnected) places.add(target);
  }
  return [...places];
}).pipe(Atom.withEquality(sameFields));
// Where a question waits on the user: each target a question's entry stands by.
const waitingAtom = Atom.make((get): readonly Element[] => {
  const { entries, targets } = get(annotationInventory.atom);
  return entries.flatMap((entry) => {
    const target = entry.items.some(({ act }) => act.kind === "question")
      ? targets.get(entry.key)
      : null;
    return target?.isConnected ? [target] : [];
  });
}).pipe(Atom.withEquality(sameFields));
// The open card says the change between the revisions the comparison stands on, so it
// is drawn again as the revision shown is stamped, as the change's entry says it.
const comparingAtom = Atom.make(comparingWith).pipe(Atom.withEquality(sameFields));

const BAR_CLASS = {
  change: "lf-change-bar",
  question: "lf-question-bar",
  work: "lf-at-work-bar",
} as const;
// A bar beside `target`, or beside `words`, the part of it that changed. It is no taller
// than that, though the contours round a paragraph reach past its ends: the user chose this
// over a bar as tall as the contours, which ran into the bar of the paragraph after it.
const bar = (
  kind: "change" | "question" | "work",
  target: Element,
  words: Range | null = null,
): Item => ({
  key: `${kind} ${elementKey(target)}`,
  face: {
    key: `${kind} ${elementKey(target)}`,
    className: BAR_CLASS[kind],
    known: false,
    for: builtIn(target, "id") || null,
    gap: null,
    traced: false,
  },
  target,
  rect: ({ rect }) => {
    const { top, bottom } = words?.getBoundingClientRect() ?? rect;
    return { ...barLane(target, rect), top, bottom };
  },
  watches: [target],
});
// The bar beside a closed disclosure's own line, for the changes it holds out of sight.
const foldBar = (line: Element): Item => {
  const own = bar("change", line);
  const key = `fold ${elementKey(line)}`;
  const fold = line.parentElement as HTMLDetailsElement;
  return {
    ...own,
    key,
    face: { ...own.face!, key },
    rect: (placed) => {
      const rect = own.rect(placed);
      return fold.open ? { ...rect, bottom: rect.top } : rect;
    },
    watches: [fold],
  };
};
// A bar for a change the user had on screen before, where others are new to them.
const asKnown = (item: Item): Item => ({
  ...item,
  face: { ...item.face!, known: true },
});
// The line of each disclosure holding `change`.
function foldLines(change: Change) {
  const lines: Element[] = [];
  for (let at: Element | null = change.blocks[0] ?? gapHolder(change); at;) {
    const fold: Element | null = at.closest("details");
    const line = fold?.querySelector(":scope > summary");
    if (line && !line.contains(at)) lines.push(line);
    at = fold?.parentElement ?? null;
  }
  return lines;
}
// The bar standing in a gap, centered in it.
const gapBar = (change: Change): Item => ({
  key: `gap ${changeKey(change)}`,
  face: {
    key: `gap ${changeKey(change)}`,
    className: "lf-change-bar",
    known: false,
    for: builtIn(change.at, "id") || null,
    gap: change.gap ?? "",
    traced: false,
  },
  target: change.at,
  rect: ({ rect }) => {
    const { top, bottom } = gapOf(change, rect);
    const tall = clamp(bottom - top, GAP_BAR.min, GAP_BAR.max);
    const middle = (top + bottom) / 2;
    return {
      ...barLane(change.at, rect),
      top: middle - tall / 2,
      bottom: middle + tall / 2,
    };
  },
  watches: [change.at],
});
// A contour round a change: the outline the user points at, and the ring round a gap
// whose stand-in holds focus.
const round = (key: "outline" | "ring", change: Change): Item => ({
  key,
  face: {
    key,
    className:
      key === "ring" ? "lf-change-outline lf-change-ring" : "lf-change-outline",
    known: false,
    for: null,
    gap: key === "outline" && !change.blocks.length ? "" : null,
    traced: key === "outline",
  },
  target: change.at,
  rect: ({ rect }) => (key === "ring" ? extentOf : tracedExtent)(change, rect),
  watches: [change.at, ...change.blocks],
});

// What the view draws over the page, in paint order: the change's bars, the gaps' bars,
// the work's bars over them in their shared lane, then the waiting questions' bars, the
// outline, the ring round the gap `ringed` names (which gives way to its change's card,
// as the outline does, margin-projection.js), and the card over every bar.
const paintAtom = Atom.family((ringed: string | null) =>
  Atom.make((get): Paint => {
    const changes = get(comparisonChangesAtom);
    const comparing: Comparing = get(comparingAtom);
    const pointed = get(outlined);
    const opened = comparing.opened;
    const redline = opened && changeRedline(opened, comparing);
    const card = opened && redline ? { change: opened, redline } : null;
    const gaps = changes.filter((change) => !change.blocks.length);
    const ringedChange = gaps.find((change) => changeKey(change) === ringed) ?? null;
    const fresh = changes.filter(({ since }) => since);
    const shade = (isKnown: boolean) =>
      isKnown && fresh.length ? asKnown : (item: Item) => item;
    const freshFolds = new Set(fresh.flatMap(foldLines));
    const items: Item[] = [
      ...changes.flatMap((change) =>
        change.blocks
          .map((block) => bar("change", block, ownRange(block)))
          .map(shade(!change.since)),
      ),
      ...gaps.map((change) => shade(!change.since)(gapBar(change))),
      ...[...new Set(changes.flatMap(foldLines))].map((line) =>
        shade(!freshFolds.has(line))(foldBar(line)),
      ),
      ...get(atWorkAtom).map((target) => bar("work", target)),
      ...get(waitingAtom).map((target) => bar("question", target)),
      ...(pointed ? [round("outline", pointed)] : []),
      ...(ringedChange && ringedChange !== card?.change
        ? [round("ring", ringedChange)]
        : []),
    ];
    if (card) {
      const { change } = card;
      items.push({
        key: cardKey(change),
        face: null,
        target: change.at,
        // The card keeps the height its words give it, at its blocks' width, over the
        // change's blocks, or hung from its gap over what follows.
        rect: ({ rect }) => {
          const box = extentOf(change, rect);
          const top = change.blocks.length ? box.top - CARD_INSET : box.top;
          const left = box.left - CARD_INSET;
          const right = Math.max(box.right + CARD_INSET, left + CARD_LEAST);
          // A card wider than its change stays inside the window.
          const over = Math.max(
            0,
            right - Math.max(box.right + CARD_INSET, pageScroller.clientWidth - CLEAR),
          );
          return { left: left - over, top, right: right - over };
        },
        watches: [change.at, ...change.blocks],
      });
    }
    return {
      items,
      card: card && { key: cardKey(card.change), redline: card.redline },
    };
  }),
);

// Each gap's stand-in: its key, what it says, and whether the card it opens stands open.
const gapsAtom = Atom.make((get) => {
  const comparing: Comparing = get(comparingAtom);
  return get(comparisonChangesAtom)
    .filter((change) => !change.blocks.length)
    .map((change) => ({
      key: changeKey(change),
      change,
      label: changeSince(change, comparing),
      open: comparing.opened === change,
    }));
});
// The element each stand-in stands by, which names it as its details.
const gapElements = Atom.make(
  (get) => new Map(get(gapsAtom).map(({ key, change }) => [key, change.at])),
);

// The paint's stands and boxes (readings/target-paint-geometry.js, `paintHomes`).
const bars = paintHomes("MarginBars");

/** Where the keys stand for a change that only took blocks out: its gap's stand-in. */
export const removalProxy = (change: Change) =>
  document.getElementById(standInId(changeKey(change)));

/** Whether the comparison Change card currently stands open for `place`. */
export const changeCardOpenAt = (get: AtomRead, place: Element) =>
  get(comparingAtom).opened?.at === place;

/** What a comment is on from a gap's stand-in, or from the margin beside a gap whose card
 *  stands open: the blocks the change took out, as the base version holds them. */
export const removedTarget = (get: AtomRead, node: Element, place: Element) => {
  const gap = get(gapsAtom).find(
    ({ key, change, open }) =>
      node.id === standInId(key) || (open && node !== place && change.at === place),
  );
  return gap
    ? {
        element: gap.change.at,
        anchor: removedAnchor(gap.change),
        label: gap.label,
        revision: get(comparisonBaseAtom)!.revision,
      }
    : null;
};

// A stand-in, which the element it stands by names as its details, for as long as it
// stands.
const NameStandIn = relatedNote("MarginBars.gap", gapElements, { presents: false });

// Where the boxes stand that the view draws (`paintAtom`, for the gap `ringed` names),
// each watching the boxes it reads, whose size a revision rewording a block changes.
const barsPaint = Atom.family((ringed: string | null) =>
  Atom.make((get): SetPaint => {
    const { items } = get(paintAtom(ringed));
    return {
      items: () =>
        items.map(({ key, face, target, rect }) => ({
          node: key,
          target,
          rect,
          // The card reaches past its pane, as a thread's card does.
          cut: face === null ? false : "block",
        })),
      watches: items.flatMap(({ watches }) => watches),
    };
  }),
);

// Opening the card brings it whole into the window, clear of the floating panel: the page
// scrolls to it, and where the page ends first, since the card adds nothing to its length,
// the card stands higher by what is left.
const ShowCard = Mount.make("MarginBars.showCard", {}, (head: HTMLElement) =>
  Effect.sync(() => {
    const card = head.parentElement!;
    scrollIntoView(card, { block: "nearest" });
    const box = card.getBoundingClientRect();
    const band = landingBand(pageScroller, box);
    const under = band ? box.bottom - band.bottom : 0;
    if (under > 0) card.style.translate = `0 ${-under}px`;
    return Component.noop;
  }),
);

// The open change's card: a head saying what the change did between which revisions,
// then one line a block.
const ChangeCard = Html.component({
  name: "MarginBars.card",
  props: Schema.Struct({ place: Schema.String, redline: Redline }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { account, versions, blocks } = h.props.redline;
    return h.div
      .attrs({
        id: CHANGE_CARD,
        class: "lf-ui lf-change-card lf-redline",
        role: "group",
        "aria-label": account,
      })
      .onMount(bars.Stand({ key: h.props.place }))
      .children(
        h.p
          .class("lf-change-card-head")
          .onMount(ShowCard({}))
          .children(`${account} · ${versions}`),
        blocks.map((block) =>
          h.p
            .attrs({ class: "lf-change-card-block", "data-lf-kind": block.kind })
            .children(
              block.runs.map((run) =>
                run.kind === "same"
                  ? run.text
                  : (run.kind === "delete" ? h.del : h.ins).children(run.text),
              ),
            ),
        ),
      );
  },
});

// The card is a step Escape takes back (dom/keyboard/AGENTS.md, "Escape"), at its place
// in the keyboard's one order of what closes next.
const CARD_KEYS: KeyScope = {
  scope: "change-card",
  stands: "page",
  title: null,
  rows: [
    {
      command: "change.card.close",
      keys: ["Escape"],
      title: "close change details",
      does: "runs",
    },
  ],
};
const CloseCard = Command.make("MarginBars.closeCard", { args: {} }, () =>
  Effect.sync(() => {
    closeChangeCard();
    return Component.noop;
  }),
);
const StandsMessage = UiSchema.TaggedEnum({ ClosedCard: {} });
// A press anywhere but the card, a gap's stand-in or a Change entry, each of which
// presses its own way, puts the card away.
const pressAway = Subscription.make("MarginBars.pressAway", null, () =>
  listenEvents<typeof StandsMessage.Type>((send) =>
    onPressAway(
      (path) =>
        !path.some(
          (node) =>
            node instanceof Element &&
            node.matches(`#${CHANGE_CARD}, .lf-change-gap, [data-lf-kinds~="change"]`),
        ),
      () => send(StandsMessage.ClosedCard()),
    ),
  ),
);

const Homes = UiAtom.share(bars.atom, { name: "MarginBars.homes" });

// The layer: each stand the last pass placed, its frames, outermost first, and its
// carrier holding its boxes. The card is bound once, so one that moves between stands
// keeps its node.
const Stands = Html.component({
  name: "MarginBars.stands",
  props: Schema.Struct({
    faces: Schema.Array(Face),
    card: Schema.NullOr(Schema.Struct({ key: Schema.String, redline: Redline })),
    ringed: Schema.NullOr(Schema.String),
  }),
  model: Schema.Null,
  message: StandsMessage,
  reads: { homes: Homes },
  children: ({ props: { card } }) => ({
    // Keyed by its change, so another change's card opens at its own start.
    card:
      card &&
      Component.child(ChangeCard, {
        key: card.key,
        props: { place: card.key, redline: card.redline },
      }),
  }),
}).make({
  init: () => null,
  update: { ClosedCard: ($) => $.run(CloseCard.make({})) },
  subscriptions: ({ props }) => (props.card ? [pressAway] : []),
  view: (h) => {
    const faces = new Map(h.props.faces.map((face) => [face.key, face]));
    const box = (key: string) => {
      const face = faces.get(key);
      return face
        ? h.span
            .key(key)
            .attrs({
              class: face.className,
              "data-lf-for": face.for ?? undefined,
              "data-lf-known": face.known ? "" : undefined,
              "data-lf-gap": face.gap ?? undefined,
              "data-lf-traced": face.traced ? "" : undefined,
            })
            .onMount(bars.Stand({ key }))
        : key === h.props.card?.key
          ? h.children.card()
          : null;
    };
    const stands = drawStands(h, h.reads.homes, box, bars.Stand);
    return h.div
      .class("lf-ui lf-margin-bars")
      .onMount(bars.Place({ paint: barsPaint(h.props.ringed) }))
      .children(
        stands,
        h.props.card
          ? KeyScopeRows(h, {
              key: "card-keys",
              props: { scope: CARD_KEYS },
              onEmit: { Pressed: () => StandsMessage.ClosedCard() },
            })
          : null,
      );
  },
});

// What a gap's stand-in does for the gap its key names, as the comparison now reads it:
// focus on it shows the gap, what folds it away opened and the gap in view; its press
// opens its change's card as its entry's does.
const ActOnGap = Command.make(
  "MarginBars.actOnGap",
  { args: { key: Schema.String, act: Schema.Literals(["show", "press"]) } },
  ({ key, act }) =>
    Effect.sync(() => {
      const change = readAtom(gapsAtom).find((gap) => gap.key === key)?.change;
      if (change && act === "press") toggleChangeCard(change);
      else if (change) {
        reveal(gapHolder(change), retainUserIntent());
        scrollIntoView(gapRange(change), {
          block: "nearest",
          walk: stepping(),
        });
      }
      return Component.noop;
    }),
);

const BarsMessage = UiSchema.TaggedEnum({
  Entered: { key: Schema.String },
  Left: { key: Schema.String },
  Pressed: { key: Schema.String },
  Regapped: {},
});
const PaintShare = UiAtom.family(paintAtom, { name: "MarginBars.paint" });
const GapsShare = UiAtom.share(gapsAtom, { name: "MarginBars.gaps" });

/** The margin's bars, the comparison's outline, ring and card, and the gaps' stand-ins,
 *  which the chrome draws for as long as it stands (document-root.js). Its Model is the
 *  gap whose stand-in holds focus, which its ring rounds. */
export const MarginBars = Html.component({
  name: "leaf/MarginBars",
  model: Schema.Struct({ ringed: Schema.NullOr(Schema.String) }),
  message: BarsMessage,
  reads: {
    paint: { provider: PaintShare, select: (model) => model.ringed },
    gaps: { provider: GapsShare, onChange: () => BarsMessage.Regapped() },
  },
}).make({
  init: () => ({ ringed: null }),
  update: {
    Entered: ($, { key }) =>
      $.evolve({ ringed: key }).run(ActOnGap.make({ key, act: "show" })),
    Left: ($, { key }) =>
      $.model.ringed === key ? $.evolve({ ringed: null }) : $.model,
    Pressed: ($, { key }) => $.run(ActOnGap.make({ key, act: "press" })),
    // A stand-in a draw took away while it held focus rings nothing: Firefox fires no
    // focusout for a removed node.
    Regapped: ($) =>
      $.model.ringed && !$.reads.gaps.some(({ key }) => key === $.model.ringed)
        ? $.evolve({ ringed: null })
        : $.model,
  },
  view: (h, { ringed }) => {
    const { items, card } = h.reads.paint;
    return contents(h, [
      Stands(h, {
        key: "stands",
        props: {
          faces: items.flatMap(({ face }) => (face ? [face] : [])),
          card,
          ringed,
        },
      }),
      h.reads.gaps.length
        ? h.div.attrs({ class: "lf-aria-details-host" }).children(
            h.reads.gaps.map(({ key, label, open }) =>
              h.button
                .key(key)
                .attrs({
                  ...buttonAttributes("proxy", "lf-change-gap"),
                  id: standInId(key),
                  tabindex: "-1",
                  "aria-controls": CHANGE_CARD,
                  "aria-expanded": open ? "true" : "false",
                })
                .on("focusin", BarsMessage.Entered({ key }))
                .on("focusout", BarsMessage.Left({ key }))
                .on("click", BarsMessage.Pressed({ key }))
                .onMount(NameStandIn({ key }))
                .children(label),
            ),
          )
        : null,
    ]);
  },
});
