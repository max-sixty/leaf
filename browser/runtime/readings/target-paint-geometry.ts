/* Where paint Leaf stands beside the page's targets stands: the design legend and its
 * label, key chips, margin bars, drawing ink, and the comparison's
 * bars and change card. Marks round a box are drawn by the box itself (surfaces.css).
 *
 * A stand says nothing to assistive technology of its own: each painter hides what
 * only the eye reads, as the key chips' layers do beside the live region that speaks
 * them, and leaves readable what is read, as a change's card is.
 *
 * Stand each box in the planes of what carries its target (`paintStand`), alone or in a
 * set; a set keeps which of its targets stand near enough to be shown. A view draws its
 * set's stands, frames and boxes itself and has host code only measure and position
 * them (`paintHomes`), as the margin's rail draws its rows' homes; an imperative owner
 * hands the set its nodes, which the set inserts, moves and removes (`paintSet`). */

import {
  anchorBox,
  anchorElement,
  anchorReaches,
  anchorReading,
  anchorStyle,
  cutFrames,
  cutFrameStyle,
  nameAnchor,
  scrollsWith,
} from "../dom/css-anchors.js";
import {
  headerCuts,
  nearObserver,
  nearWindow,
  paintClips,
  scrollsContent,
  shownBox,
} from "../dom/geometry.js";
import { hasArea, intersect } from "../lib/rect.js";
import { move } from "../dom/dom-move.js";
import { objectIds } from "../base/ids.js";
import { createStateAtom } from "../base/state-atom.js";
import { keeps, layoutPx } from "../lib/keeps.js";
import {
  Component,
  Effect,
  Equal,
  Mount,
  Schema,
  type Html,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import type { Box } from "../base/box.js";
import type { ClipCache } from "../dom/geometry.js";
import type { Anchor, AnchorReading, CutLevel } from "../dom/css-anchors.js";

type Level = {
  holder: Element | null;
  band: Box;
  axes: { x: boolean; y: boolean };
};
export type Placement = ReturnType<typeof placement>;
type Stood = (
  | { anchored: true; origin: null }
  | { anchored: false; origin: { x: number; y: number } }
) & { visibility?: string };
type PaintNode = Element & ElementCSSInlineStyle;
type AnchorLevel = {
  anchor: Anchor | null;
  at: Box | null;
  reading: AnchorReading | null;
};
type PlacedLevel = Level & AnchorLevel & { from: { left: number; top: number } };
type SetPlacement = { surface: Element | null; levels: PlacedLevel[] };
/** Where a box stands, in client coordinates: its corner, and its far edges where it
 *  takes a width or a height of the set's measuring rather than its own. */
export type StandRect = { left: number; top: number; right?: number; bottom?: number };
/** A box of a set over its target (`paintSet`, `paintHomes`), named by `node`. */
type PaintItem<N> = {
  node: N;
  held?: boolean;
  anchor?: Anchor | null;
  plane?: string;
  cut?: boolean;
  style?: Readonly<Record<string, string>>;
} & (
  | { target?: null; rect: StandRect }
  | { target: Element; rect?: StandRect | ((placed: Placement) => StandRect) }
);
type GroupStand = PaintStand & { members: PaintMember[] };
type PaintEntry = {
  stand: GroupStand;
  stood: Stood;
  rect: StandRect;
  anchor: Anchor | null;
  at: Box | null;
};
type PaintMember = {
  node: PaintNode;
  target: Element | null;
  entry: PaintEntry;
};
type ReadPaint<N> = { node: N; target: Element | null } & (
  | { placed: null }
  | {
      placed: SetPlacement;
      rect: StandRect;
      plane: string;
      framed: boolean;
      key: string;
      anchor: Anchor | null;
      at: Box | null;
    }
);
export type PaintStand = {
  root: HTMLDivElement;
  carrier: HTMLDivElement;
  frames: { level: CutLevel; frame: HTMLElement }[];
};

// A stand holds paint boxes over their targets in the planes of what carries the
// targets, through the anchored cut frames every box that follows scrolled content
// stands in (dom/css-anchors.js). Each box that clips a target (`paintClips`) gets a frame
// cut to its band, inside the frame of the box holding it; the boxes stand in a carrier
// in the innermost. The window's cuts, a header stuck over the page's top and, for paint
// stacked above them, the chrome's views, stand in the window's plane, as a frame
// fixed where the window holds it. Each other frame is anchored to the scroller whose
// band it cuts, and each box to its own target, so it follows that target through
// layout, a transform or a sticky offset as well: a scroll anywhere around a target
// moves its box and every cut over it in the frame that scrolls, and placing it again
// after the scroll writes nothing. Boxes the same frames cut share a stand (`standIn`,
// then `standBox` for each).
//
// Where an anchor cannot position the stand (`anchoredBy`), as for a target in a native
// layer the stand is not in or a box in the chrome after the stand, every frame and box
// stands where the window holds it as measured, and the pass a scroll brings places them
// again. The stand, not the box, carries the paint's stacking (`data-lf-paint-plane`),
// since the frames it holds stack what they hold.
export function paintStand(): PaintStand {
  const root = document.createElement("div");
  root.className = "lf-ui lf-target-paint lf-paint-stand";
  root.style.position = "fixed";
  const carrier = document.createElement("div");
  carrier.className = "lf-paint-carrier";
  root.append(carrier);
  return { root, carrier, frames: [] };
}

// The box an anchor carries `el` by for a stand at `root`: its anchor box
// (dom/css-anchors.js), where every scroll that moves `el` moves that box with it
// (`scrollsWith`), or that box's own parts where `el` draws none. Null where the anchor
// cannot position a box at `root` (`anchorReaches`).
function anchoredBy(el: Element, root: Element) {
  const anchor = anchorElement(el);
  if (!anchorReaches(anchor, root)) return null;
  return anchor === el ||
    (scrollsWith(el, anchor) && !scrollsContent(anchor)) ||
    scrollsWith(anchor, el)
    ? anchor
    : null;
}

const makeFrame = () => {
  const frame = document.createElement("div");
  frame.className = "lf-paint-frame";
  return frame;
};

// Each of `levels` with the anchor that carries its holder's frame for a stand at
// `root` (`anchoredBy`), null where it has no holder or the anchor cannot carry it, where
// that anchor stands (`at`, `anchorBox`) and its name (`reading`, `anchorReading`). Read
// before any write, since each reads style or layout.
/** @param anchors holder → its reading, shared by a pass's levels */
function anchorLevels<L extends Level>(
  levels: L[],
  root: Element,
  anchors: Map<Element, AnchorLevel> = new Map(),
): (L & AnchorLevel)[] {
  return levels.map((level) => {
    const { holder } = level;
    if (!holder) return { ...level, anchor: null, at: null, reading: null };
    let reading = anchors.get(holder);
    if (!reading) {
      const anchor = anchoredBy(holder, root);
      reading = {
        anchor,
        at: anchor && anchorBox(anchor),
        reading: anchor && anchorReading(anchor),
      };
      anchors.set(holder, reading);
    }
    return { ...level, ...reading };
  });
}

// How the boxes of a stand over `levels`, whose levels carry their holders' anchors
// (`anchorLevels`), stand: anchored where `anchored` says they will be and every frame's
// holder can be, else where the window holds them, written from `origin`, the client
// point the carrier's corner stands at (`standBox`); and the levels its frames cut at,
// each anchored as its boxes are. It reads neither style nor layout, so a pass can stand
// many stands after its writes begin.
function standing(levels: (Level & AnchorLevel)[], anchored: boolean) {
  anchored &&= levels.every(({ holder, anchor }) => !holder || anchor !== null);
  const band = levels.at(-1)?.band;
  const stood: Stood = anchored
    ? { anchored: true, origin: null }
    : { anchored: false, origin: { x: band?.left ?? 0, y: band?.top ?? 0 } };
  const cuts = levels.map(({ anchor, at, reading, band, axes }) => ({
    anchor: anchored ? anchor : null,
    at: anchored ? at : null,
    reading: anchored ? reading : null,
    band,
    axes,
  }));
  return { stood, cuts };
}

// Stands `stand`'s frames over `placed` (`standing`), and answers how its boxes stand.
function standIn(
  stand: PaintStand,
  placed: { levels: (Level & AnchorLevel)[] },
  anchored: boolean,
): Stood {
  const { stood, cuts } = standing(placed.levels, anchored);
  stand.frames = cutFrames(
    cuts,
    stand.frames.map(({ frame }) => frame),
    makeFrame,
  );
  const outer = stand.frames[0]?.frame;
  if (outer && outer.parentNode !== stand.root) move(stand.root, outer, null);
  const inner = stand.frames.at(-1)?.frame ?? stand.root;
  if (stand.carrier.parentNode !== inner) move(inner, stand.carrier, null);
  return stood;
}

// The style that stands a box over `rect` in a stand `stood` answered: anchored to
// `anchor`, read at `at` as `rect` was, or from `stood.origin`, the client point its
// containing frame's corner stands at. Without far edges, `rect` is a point, the box's
// corner, and the box keeps its own size; with only a right edge, it keeps its own
// height.
function boxStyle(
  rect: StandRect,
  stood: Stood,
  anchor: Anchor | null,
  at: Box | null,
): Readonly<Record<string, string>> {
  const corner = { left: rect.left, top: rect.top };
  return {
    ...(stood.anchored
      ? anchorStyle(anchor, corner, at, stood.visibility ?? "always")
      : {
          position: "",
          positionAnchor: "",
          positionVisibility: "",
          left: layoutPx(rect.left - stood.origin.x),
          top: layoutPx(rect.top - stood.origin.y),
        }),
    ...(rect.right === undefined ? {} : { width: layoutPx(rect.right - rect.left) }),
    ...(rect.bottom === undefined ? {} : { height: layoutPx(rect.bottom - rect.top) }),
  };
}

// Stands `box` over `rect` in a stand `stood` answered (`boxStyle`).
export function standBox(
  box: Pick<ElementCSSInlineStyle, "style">,
  rect: StandRect,
  stood: Stood,
  anchor: Anchor | null = null,
  at: Box | null = anchor && anchorBox(anchor),
) {
  Object.assign(box.style, boxStyle(rect, stood, anchor, at));
}

// Stands `stand`'s frames over `placed`, anchored to its surface where the anchor
// reaches, and answers how a box in it stands (`standBox`) with the anchor and where it
// was read.
export function standAt(stand: PaintStand, placed: Placement) {
  const anchor = anchoredBy(placed.surface, stand.root);
  const at = anchor && anchorBox(anchor);
  const levels = anchorLevels(placed.levels, stand.root);
  return { ...standIn(stand, { levels }, Boolean(anchor)), anchor, at };
}

// Which of a set's targets stand near enough to be shown (dom/geometry.js,
// `nearWindow`). Each target is watched through the box it anchors by, which a target
// with no box of its own has in its first shown part (`anchorElement`). `moved` hears the
// targets whose nearness changed.
function nearTargets(moved: (targets: ReadonlySet<Element | null>) => void) {
  const near = new Set<Element>(); // targets
  const watched = new Map<Element, Element>(); // target → the box watched for it
  const watching = new Map<Element, Set<Element>>(); // box → the targets it is watched for
  let view: IntersectionObserver | null = null;
  const observer = () =>
    (view ??= nearObserver((records) => {
      const changed = new Set<Element | null>();
      for (const { target: box, isIntersecting } of records)
        for (const target of watching.get(box) ?? []) {
          if (isIntersecting) near.add(target);
          else near.delete(target);
          changed.add(target);
        }
      moved(changed);
    }));
  return {
    near: (target: Element | null) => !target || near.has(target),
    // Until the observer's first answer, near is read off the box itself, so a set's
    // first paint draws what it shows.
    watch(target: Element, clips: ClipCache) {
      if (watched.has(target)) return;
      const box = anchorElement(target);
      watched.set(target, box);
      let observed = watching.get(box);
      if (!observed) {
        observed = new Set();
        watching.set(box, observed);
        observer().observe(box);
      }
      observed.add(target);
      if (nearWindow(target, clips)) near.add(target);
    },
    // Stops watching every target but `targets`.
    keep(targets: ReadonlySet<Element>) {
      for (const [target, box] of watched)
        if (!targets.has(target)) {
          watched.delete(target);
          near.delete(target);
          const observed = watching.get(box);
          observed?.delete(target);
          if (observed?.size) continue;
          watching.delete(box);
          view?.unobserve(box);
        }
    },
    clear() {
      near.clear();
      watched.clear();
      watching.clear();
      view?.disconnect();
      view = null;
    },
  };
}

// A stand's key: the frames that cut it, each band from its holder's corner, which no
// scroll moves, whether they are anchored, and the plane it stands in.
const idOf = objectIds();
const keyOf = (
  { surface, levels }: SetPlacement,
  anchor: Anchor | null,
  plane: string,
  framed: boolean,
) =>
  !surface
    ? `${plane}|window`
    : [
        plane,
        framed ? "cut" : "open",
        anchor ? "anchored" : "window",
        ...levels.map(({ holder, band, from, axes }) => {
          const edges = [from.left, from.top, from.left + band.right - band.left];
          return `${holder ? idOf(holder) : "window"}:${[...edges, from.top + band.bottom - band.top]}:${axes.x}${axes.y}`;
        }),
      ].join("|");

// Where each of `items` stands for a set drawn in `root`, as `paintSet` describes, every
// box's geometry and anchor read before any write, each holder's once. Watches each
// target's nearness through `near`, and stops watching those no item names.
function readItems<N>(
  items: readonly PaintItem<N>[],
  root: Element,
  near: ReturnType<typeof nearTargets>,
  clips: ClipCache,
): ReadPaint<N>[] {
  const holders = new Map<Element, DOMRect>();
  const holderAnchors = new Map<Element, AnchorLevel>();
  const targets = new Set<Element>();
  const read = items.map((item): ReadPaint<N> => {
    const { node, held = false, anchor, plane = "page" } = item;
    const { cut: framed = true } = item;
    if (!item.target) {
      const placed = { surface: null, levels: [] };
      return {
        node,
        target: null,
        placed,
        rect: item.rect,
        plane,
        framed,
        anchor: null,
        at: null,
        key: keyOf(placed, null, plane, framed),
      };
    }
    const target = item.target;
    const rect = item.rect;
    targets.add(target);
    // A target with no box of its own stands where its parts do (`shownBox`).
    let placed = placement(target, false, clips, held);
    const { left, top, right, bottom } = placed.rect;
    if (!(right > left && bottom > top)) return { node, target, placed: null };
    const box = typeof rect === "function" ? rect(placed) : (rect ?? placed.rect);
    near.watch(target, clips);
    const carriedBy =
      anchor === undefined
        ? anchoredBy(target, root)
        : anchor && anchorReaches(anchor, root)
          ? anchor
          : null;
    // A box no scroller's edge cuts is carried by its anchor alone, under the frames
    // its target's headers cut.
    if (!framed)
      placed = {
        ...placed,
        levels: headerCuts(target, clips).map(({ box, band }) => ({
          holder: box === box.ownerDocument.scrollingElement ? null : box,
          band: band ?? { left: 0, top: 0, right: 0, bottom: 0 },
          axes: { x: false, y: true },
        })),
      };
    // Capture each holder's reading, and the anchor carrying its frame, with the
    // level it positions, each read once a pass.
    const levels = anchorLevels(placed.levels, root, holderAnchors).map((level) => {
      let at;
      if (level.holder) {
        at = holders.get(level.holder);
        if (!at) {
          at = level.holder.getBoundingClientRect();
          holders.set(level.holder, at);
        }
      } else at = { left: 0, top: 0 };
      return {
        ...level,
        from: { left: level.band.left - at.left, top: level.band.top - at.top },
      };
    });
    const placedLevels = { ...placed, levels };
    return {
      node,
      target,
      placed: placedLevels,
      rect: box,
      plane,
      framed,
      anchor: carriedBy,
      at: carriedBy && anchorBox(carriedBy),
      key: keyOf(placedLevels, carriedBy, plane, framed),
    };
  });
  near.keep(targets);
  return read;
}
// How a stand's boxes stand, which hides a box not cut once its target is scrolled out
// of sight (`paintSet`).
const visibilityOf = (framed: boolean) =>
  framed ? "always" : "var(--lf-anchor-visible)";

// A set of paint boxes, each over a target and standing in the frames that cut it
// (`placement`), anchored to it where the anchor reaches (`anchoredBy`), the boxes the
// same frames cut sharing a stand, so no scroll writes any of them. A box not `cut`, as
// a chip hung off its target's corner wherever the room around it seats it, or ink
// still being drawn past its target's edge, is cut by no scroller's edge where it is
// anchored, and hides once its target is scrolled out of sight (`position-visibility:
// var(--lf-anchor-visible)`, tokens.css); it still passes under the sticky headers declared over its target
// (dom/geometry.js, `headerCuts`), as every box following scrolled content does. A box
// with no target stands where the window holds it.
//
// Only a box whose target is near (dom/geometry.js, `nearWindow`) is in the document.
// `onNear` hears where that changed, once the boxes come near are seated.
//
// `place` takes every box of the set, in paint order, each `{ node, target, rect }`:
// `rect` in client coordinates, a point for a box that keeps its own size, or a
// function of the target's placement, which is the default. `held` places paint over
// what the target holds, cut by its own band too, `anchor` names what carries the box
// where that is not the target's own anchor, `plane` the stacking its stand takes
// (`data-lf-paint-plane`), the page's unless it says otherwise, and `cut: false` that
// no frame cuts it. It reads every box's geometry and
// anchor before it writes any, and the names those anchors need before it gives any,
// since reading an author's name after a write forces the style that write
// invalidated. It answers each box's placement, null where it stands nowhere.
export function paintSet(
  root: Element,
  { onNear = () => {} }: { onNear?: () => void } = {},
) {
  const stands = new Map<string, GroupStand>(); // key → stand
  const entries = new Map<PaintNode, PaintEntry | null>(); // node → how it stands
  const near = nearTargets((moved) => {
    for (const stand of stands.values())
      if (stand.members.some(({ target }) => moved.has(target))) seat(stand);
    onNear();
  });

  // A stand's boxes in its carrier in order, those whose target is near, the rest out of
  // the document. Each box seated here, every near one for a pass, is written.
  function seat(stand: GroupStand, all: boolean = false) {
    const { carrier, members } = stand;
    const seating = new Set(
      members.filter(
        ({ node, target }) =>
          near.near(target) && (all || node.parentElement !== carrier),
      ),
    );
    const readings = [...seating].flatMap(({ entry }) =>
      entry.anchor ? [anchorReading(entry.anchor)] : [],
    );
    for (const reading of readings) nameAnchor(reading);
    let cursor = carrier.firstElementChild;
    for (const member of members) {
      const { node, target, entry } = member;
      if (!near.near(target)) {
        if (node.parentElement !== carrier) continue;
        if (cursor === node) cursor = node.nextElementSibling;
        node.remove();
        continue;
      }
      if (cursor === node) cursor = node.nextElementSibling;
      else move(carrier, node, cursor);
      if (seating.has(member))
        standBox(node, entry.rect, entry.stood, entry.anchor, entry.at);
    }
  }

  function place(items: readonly PaintItem<PaintNode>[], clips: ClipCache = new Map()) {
    const read = readItems(items, root, near, clips);
    // The writes: each stand's frames, in the order its first box comes, then each box
    // in its stand.
    const stood: Map<string, { stand: GroupStand; how: Stood }> = new Map();
    let previous: GroupStand | null = null;
    for (const item of read) {
      if (!item.placed) continue;
      const { placed, key, anchor, plane, framed } = item;
      if (stood.has(key)) continue;
      const stand = stands.get(key) ?? { ...paintStand(), members: [] };
      stands.set(key, stand);
      keeps(stand.root, "data-lf-paint-plane", plane);
      const next = previous ? previous.root.nextElementSibling : root.firstElementChild;
      if (next !== stand.root) move(root, stand.root, next);
      const how = standIn(stand, placed, Boolean(anchor));
      stood.set(key, { stand, how: { ...how, visibility: visibilityOf(framed) } });
      previous = stand;
    }
    for (const [key, stand] of stands)
      if (!stood.has(key)) {
        dropStand(stand);
        stands.delete(key);
      }
    for (const stand of stands.values()) stand.members = [];
    const placing = new Set();
    for (const item of read) {
      const { node, target } = item;
      placing.add(node);
      const standing = item.placed ? stood.get(item.key) : null;
      if (!item.placed || !standing) {
        node.remove();
        entries.set(node, null);
        continue;
      }
      const { stand, how } = standing;
      const { rect, anchor, at } = item;
      if (entries.get(node)?.stand !== stand) node.remove();
      const entry = { stand, stood: how, rect, anchor, at };
      entries.set(node, entry);
      stand.members.push({ node, target, entry });
    }
    for (const node of entries.keys())
      if (!placing.has(node)) {
        node.remove();
        entries.delete(node);
      }
    for (const stand of stands.values()) seat(stand, true);
    return read.map(({ placed }) => placed);
  }

  function clear() {
    for (const stand of stands.values()) dropStand(stand);
    for (const node of entries.keys()) node.remove();
    stands.clear();
    entries.clear();
    near.clear();
  }

  return {
    place,
    clear,
    // Whether `target`'s boxes stand in the document, near enough to be shown.
    near: near.near,
    // Whether `node` stands in the set, near or not.
    stands: (node: PaintNode) => Boolean(entries.get(node)?.stand),
  };
}

/** A stand of a set a view draws (`paintHomes`): its key, the plane it stacks in
 *  (`data-lf-paint-plane`), the keys of the frames that cut it, outermost first, and the
 *  boxes standing in it, by their keys, in paint order. */
export type PaintHome = Readonly<{
  key: string;
  plane: string;
  frames: readonly string[];
  boxes: readonly string[];
}>;

/** The set of paint boxes `paintSet` describes, which a view draws: each stand as
 *  `div.lf-paint-stand` (fixed, its plane in `data-lf-paint-plane`), holding its frames
 *  as nested `div.lf-paint-frame`s, outermost first, the innermost holding a
 *  `div.lf-paint-carrier` with the stand's boxes, from where the last pass stood each box
 *  (`atom`, `PaintHome`, drawn by `drawStands`). The view binds each box once and places
 *  it in its home, as the margin's rail places its rows (margin-rail.js), so a box moving
 *  between stands keeps its node. The set only measures and positions: it writes the
 *  style the last pass measured on each frame and box the view drew, by its key, as the
 *  view draws it (`Stand`, a Mount named after `name`, on each) and as each pass measures
 *  it, and never inserts, moves or removes a node.
 *
 *  `place(root, items)` takes the set's boxes as `paintSet`'s `place` does, each named
 *  by its key, `root` being the element the view draws the stands in, and answers each
 *  box's placement. An item's `style` is the rest of what the pass read for its box,
 *  written with where it stands, as a mark's turn or the corners it rounds. Only a box
 *  whose target is near stands in a home, and a stand holding none is left out. */
export function paintHomes(name: string) {
  const homes = createStateAtom<readonly PaintHome[]>([], { equals: Equal.equals });
  // The style of each frame and box, as the last pass measured it, by its key, and the
  // node the view drew for each, which takes it as the view draws it and as each pass
  // writes it.
  let styles = new Map<string, Readonly<Record<string, string>>>();
  const drawn = new Map<string, PaintNode>();
  const write = (key: string) => {
    const node = drawn.get(key);
    const style = styles.get(key);
    if (node && style) Object.assign(node.style, style);
  };
  type Placed = {
    key: string;
    target: Element | null;
    stand: string;
    rect: StandRect;
    stood: Stood;
    anchor: Anchor | null;
    at: Box | null;
    style: Readonly<Record<string, string>> | undefined;
  };
  let stands: Omit<PaintHome, "boxes">[] = [];
  let boxes: Placed[] = [];
  const near = nearTargets((moved) => {
    if (boxes.some(({ target }) => moved.has(target))) publish();
  });

  // The homes of the boxes whose targets are near, each box measured this pass written
  // as it first comes near, the names their anchors need read before any is given.
  function publish() {
    const shown = boxes.filter(({ target }) => near.near(target));
    const coming = shown.filter(({ key }) => !styles.has(key));
    const readings = coming.flatMap(({ anchor }) =>
      anchor ? [anchorReading(anchor)] : [],
    );
    for (const reading of readings) nameAnchor(reading);
    for (const { key, rect, stood, anchor, at, style } of coming) {
      styles.set(key, { ...boxStyle(rect, stood, anchor, at), ...style });
      write(key);
    }
    const held = Map.groupBy(shown, ({ stand }) => stand);
    homes.set(
      stands.flatMap((stand) => {
        const boxes = held.get(stand.key);
        return boxes ? [{ ...stand, boxes: boxes.map(({ key }) => key) }] : [];
      }),
    );
  }

  function place(
    root: Element,
    items: readonly PaintItem<string>[],
    clips: ClipCache = new Map(),
  ) {
    const read = readItems(items, root, near, clips);
    styles = new Map();
    const stood = new Map<string, Stood>();
    stands = [];
    boxes = [];
    for (const [index, item] of read.entries()) {
      if (!item.placed) continue;
      const { key, anchor, plane, framed } = item;
      let how = stood.get(key);
      if (!how) {
        const { stood: standsAs, cuts } = standing(item.placed.levels, Boolean(anchor));
        how = { ...standsAs, visibility: visibilityOf(framed) };
        stood.set(key, how);
        const frames = cuts.map((cut, i) => {
          const frame = `${key}#${i}`;
          styles.set(frame, cutFrameStyle(cut));
          write(frame);
          return frame;
        });
        stands.push({ key, plane, frames });
      }
      boxes.push({
        key: item.node,
        target: item.target,
        stand: key,
        rect: item.rect,
        stood: how,
        anchor,
        at: item.at,
        style: items[index]?.style,
      });
    }
    publish();
    return read.map(({ placed }) => placed);
  }

  // Stands `node` as the frame or box `key` names, until the release it returns.
  const stand = (key: string, node: PaintNode) => {
    drawn.set(key, node);
    write(key);
    return () => {
      if (drawn.get(key) === node) drawn.delete(key);
    };
  };
  return {
    atom: homes.atom,
    place,
    stand,
    /** A frame or box the view draws, standing as its key's, whose style the set writes
     *  before the draw commits. */
    Stand: Mount.make(
      `${name}.stand`,
      { args: { key: Schema.String }, beforeCommit: true },
      (node: PaintNode, { key }) =>
        Effect.never.pipe(
          Effect.ensuring(Effect.sync(stand(key, node))),
          Effect.as(Component.noop),
        ),
    ),
  };
}

/** The stands a view draws for a set's `homes` (`paintHomes`): each stand, its frames,
 *  outermost first, each standing as its key's through the set's `Stand`, and its
 *  carrier holding the boxes `box` draws by their keys. */
export const drawStands = <Msg>(
  h: Html.H<Msg>,
  homes: readonly PaintHome[],
  box: (key: string) => View.Child<Msg> | null,
  Stand: ReturnType<typeof paintHomes>["Stand"],
) =>
  homes.map((home) => {
    let inner = h.div
      .key("carrier")
      .class("lf-paint-carrier")
      .children(home.boxes.map(box));
    for (const frame of home.frames.toReversed())
      inner = h.div
        .key(frame)
        .class("lf-paint-frame")
        .onMount(Stand({ key: frame }))
        .children(inner);
    return h.div
      .key(home.key)
      .attrs({
        class: "lf-ui lf-target-paint lf-paint-stand",
        "data-lf-paint-plane": home.plane,
      })
      .style({ position: "fixed" })
      .children(inner);
  });

// A stand whose box is put away keeps no frames, which would hold the scrollers they are
// anchored to after a revision removed them.
function dropStand(stand: PaintStand) {
  stand.frames = cutFrames(
    [],
    stand.frames.map(({ frame }) => frame),
    makeFrame,
  );
  stand.root.remove();
}

// Where a paint box stands over `surface`, and what cuts it, for paint stacked
// `aboveSurfaces` (`data-lf-paint-plane`) or under them: `rect` is the surface's box,
// and `shown` the part of it no cut hides, null where the cuts hide all of it. `levels`
// are the frames that cut it, outermost first, each with the box `holder` whose band it
// is, none for the window's. `clips` is the clip walk's cache, shared by a pass that
// places many. Paint over what `surface` holds (`held`), as words standing in it, is cut
// by its own band as well.
export function placement(
  surface: Element,
  aboveSurfaces: boolean,
  clips: ClipCache = new Map(),
  held: boolean = false,
) {
  const { left, top, right, bottom } = shownBox(surface);
  const rect = { left, top, right, bottom };
  const cuts = paintClips(surface, rect, clips, aboveSurfaces, held);
  const levels: Level[] = [];
  if (cuts.window)
    levels.push({ band: cuts.window, axes: { x: true, y: true }, holder: null });
  for (const { box: holder, band, axes } of cuts.bands)
    levels.push({ band, axes, holder });
  let shown = rect;
  for (const { band, axes } of levels) shown = intersect(shown, band, axes);
  return {
    rect,
    shown: hasArea(shown) ? shown : null,
    levels,
    surface,
    plane: cuts.plane,
  };
}
