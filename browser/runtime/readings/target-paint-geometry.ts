/* Where paint Leaf stands beside the page's targets stands: the design legend and its
 * label, key chips, margin bars, drawing ink, and the comparison's
 * bars and change card. Marks round a box are drawn by the box itself (surfaces.css).
 *
 * A stand says nothing to assistive technology of its own: each painter hides what
 * only the eye reads, as the key chips' layers do beside the live region that speaks
 * them, and leaves readable what is read, as a change's card is.
 *
 * Each box stands in a set, in the planes of what carries its target (`paintHomes`); a
 * set keeps which of its targets stand near enough to be shown. A view draws its set's
 * stands, frames and boxes itself and has host code only measure and position them, as
 * the margin's rail draws its rows' homes; both write what they measure through one
 * writer (`standStore`). */

import {
  anchorBox,
  anchorElement,
  anchorReaches,
  anchorReading,
  anchorStyle,
  cutFrameStyle,
  nameAnchor,
  scrollsWith,
  stuckOrFixed,
} from "../dom/css-anchors.js";
import {
  headerCuts,
  nearObserver,
  nearWindow,
  paintClips,
  scrollsContent,
  shownBox,
} from "../dom/geometry.js";
import { hasArea, union } from "../lib/rect.js";
import { contains, intersect } from "../shared/rect.js";
import { pageScroller } from "../dom/scrolling.js";
import { objectIds } from "../base/ids.js";
import { afterScript } from "../base/rendering.js";
import { createStateAtom, invalidation } from "../base/state-atom.js";
import { layoutPx } from "../lib/dom-diff.js";
import { cancelRender, nextRender, sizeObserver } from "../lib/frame-pass.js";
import {
  Atom,
  AtomRegistry,
  Component,
  Effect,
  Equal,
  Mount,
  Schema,
  Stream,
  type Html,
} from "/vendor/effect.js";
import type { View } from "effect/ui";
import type { Box } from "../base/box.js";
import type { ClipCache } from "../dom/geometry.js";
import type { Anchor, AnchorReading } from "../dom/css-anchors.js";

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
type Point = { x: number; y: number };
/** Layout moved what the page's paint and floating chrome stand on
 *  (annotations/page-geometry.js, `pageShifted`). */
export const pageLaidOut = invalidation();
/** The margin has laid out its rows (annotation-overlay/margin-layout.js), as it does
 *  after any change to the page that may have moved what they stand by. */
export const marginLaidOut = invalidation();
/** Where a box stands, in client coordinates: its corner, and its far edges where it
 *  takes a width or a height of the set's measuring rather than its own. */
export type StandRect = { left: number; top: number; right?: number; bottom?: number };
/** A box of a set over its target (`paintHomes`), named by its key (`node`). */
type PaintItem = {
  node: string;
  held?: boolean;
  anchor?: Anchor | null;
  plane?: string;
  cut?: boolean | "block";
  overhangs?: boolean;
  style?: Readonly<Record<string, string>>;
} & (
  | { target?: null; rect: StandRect }
  | { target: Element; rect?: StandRect | ((placed: Placement) => StandRect) }
);
/** What `Place` keeps placed: the set's boxes, which `items` measures as each pass
 *  begins, and the elements whose size moves them. */
export type SetPaint = Readonly<{
  items: () => readonly PaintItem[];
  watches: readonly Element[];
}>;
type ReadPaint = { node: string; target: Element | null } & (
  | { placed: null }
  | {
      placed: SetPlacement;
      rect: StandRect;
      plane: string;
      framed: boolean;
      key: string;
      page: Point | null;
      anchor: Anchor | null;
      at: Box | null;
    }
);
// A stand holds paint boxes over their targets in the planes of what carries the
// targets, through the anchored cut frames every box that follows scrolled content
// stands in (dom/css-anchors.js). Each box that cuts a target's paint (`placement`) gets
// a frame cut to its band, inside the frame of the box holding it; the boxes stand in a
// carrier in the innermost. The window's cuts, a header stuck over the page's top and, for
// paint stacked above them, the chrome's views, stand in the window's plane, as a frame
// fixed where the window holds it. Each other frame is anchored to the scroller whose
// band it cuts, and each box to its own target, so it follows that target through
// layout, a transform or a sticky offset as well: a scroll anywhere around a target
// moves its box and every cut over it with it, and placing it again after the scroll
// writes nothing. Boxes the same frames cut share a stand.
//
// A box that the page's own scroll alone carries takes no anchor. It stands in the
// document (`onPage`), as the margin's root lane does (margin-carriers.js), since in
// WebKit an anchored box trails its target through a scroll (browser/browser-support.md,
// "A fixed box anchored to what scrolls, in WebKit"). Layout moves the target without the
// box, so the set places it again as layout moves the page (`Place`).
//
// Where an anchor cannot position the stand (`anchoredBy`), as for a target in a native
// layer the stand is not in or a box in the chrome after the stand, every frame and box
// stands where the window holds it as measured, and the pass a scroll brings places them
// again. The stand, not the box, carries the paint's stacking (`data-lf-paint-plane`),
// since the frames it holds stack what they hold.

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

// Each of `levels` with the anchor that carries its holder's frame for a stand at
// `root` (`anchoredBy`), null where it has no holder or the anchor cannot carry it, where
// that anchor stands (`at`, `anchorBox`) and its name (`reading`, `anchorReading`). Read
// before any write, since each reads style or layout.
/** @param anchors holder → its reading, shared by a pass's levels */
function anchorLevels(
  levels: Level[],
  root: Element,
  anchors: Map<Element, AnchorLevel>,
): (Level & AnchorLevel)[] {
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
// holder can be, else where the window holds them, or the document where `page` gives its
// corner, written from `origin`, the client point the carrier's corner stands at
// (`boxStyle`); and the levels its frames cut at,
// each anchored as its boxes are. It reads neither style nor layout, so a pass can stand
// many stands after its writes begin.
function standing(
  levels: (Level & AnchorLevel)[],
  anchored: boolean,
  page: Point | null,
) {
  anchored &&= levels.every(({ holder, anchor }) => !holder || anchor !== null);
  const band = levels.at(-1)?.band;
  const stood: Stood = anchored
    ? { anchored: true, origin: null }
    : { anchored: false, origin: page ?? { x: band?.left ?? 0, y: band?.top ?? 0 } };
  const cuts = levels.map(({ anchor, at, reading, band, axes }) => ({
    anchor: anchored ? anchor : null,
    at: anchored ? at : null,
    reading: anchored ? reading : null,
    band,
    axes,
  }));
  return { stood, cuts };
}

// The page's own boxes, which a box in the document lengthens the page by passing. It takes
// the root and the body, since a Layout holds the root to the window's height and its body
// runs on past it (layouts.css), and reads their boxes rather than the scroll extent,
// which a box already in the document can lengthen.
export const pageExtent = () =>
  union([pageScroller.getBoundingClientRect(), document.body.getBoundingClientRect()])!;

// Whether a box over `target`, at `box`, cut by `levels`, stands in the document: nothing
// but the page's scroll moves the target, and the box lies inside `page`, the page's
// extent.
const onPage = (target: Element, box: StandRect, levels: Level[], page: Box) =>
  !levels.length &&
  contains(page, { right: Infinity, bottom: Infinity, ...box }) &&
  !stuckOrFixed(target);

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
  page: Point | null,
) =>
  !surface || page
    ? `${plane}|${page ? "page" : "window"}`
    : [
        plane,
        framed ? "cut" : "open",
        anchor ? "anchored" : "window",
        ...levels.map(({ holder, band, from, axes }) => {
          const edges = [from.left, from.top, from.left + band.right - band.left];
          return `${holder ? idOf(holder) : "window"}:${[...edges, from.top + band.bottom - band.top]}:${axes.x}${axes.y}`;
        }),
      ].join("|");

// Where each of `items` stands for a set drawn in `root`, as `paintHomes` describes, every
// box's geometry and anchor read before any write, each holder's once. Watches each
// target's nearness through `near`, and stops watching those no item names.
function readItems(
  items: readonly PaintItem[],
  root: HTMLElement,
  near: ReturnType<typeof nearTargets>,
  clips: ClipCache,
): ReadPaint[] {
  const holders = new Map<Element, DOMRect>();
  const holderAnchors = new Map<Element, AnchorLevel>();
  const targets = new Set<Element>();
  // A set with nothing to place lays nothing out.
  if (!items.length) {
    near.keep(targets);
    return [];
  }
  const pageBox = pageExtent();
  // The corner a box in the document stands from: that of the box holding `root`.
  const { x, y } = (root.offsetParent ?? pageScroller).getBoundingClientRect();
  const read = items.map((item): ReadPaint => {
    const { node, held = false, anchor, plane = "page" } = item;
    const { cut = true } = item;
    const framed = cut !== false;
    if (!item.target) {
      const placed = { surface: null, levels: [] };
      return {
        node,
        target: null,
        placed,
        rect: item.rect,
        plane,
        framed,
        page: null,
        anchor: null,
        at: null,
        key: keyOf(placed, null, plane, framed, null),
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
    else if (cut === "block")
      placed = {
        ...placed,
        levels: placed.levels
          .filter(({ axes }) => axes.y)
          .map((level) => ({ ...level, axes: { x: false, y: true } })),
      };
    const page =
      framed && !item.overhangs && onPage(target, box, placed.levels, pageBox)
        ? { x, y }
        : null;
    const carriedBy = page
      ? null
      : anchor === undefined
        ? anchoredBy(target, root)
        : anchor && anchorReaches(anchor, root)
          ? anchor
          : null;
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
      page,
      anchor: carriedBy,
      at: carriedBy && anchorBox(carriedBy),
      key: keyOf(placedLevels, carriedBy, plane, framed, page),
    };
  });
  near.keep(targets);
  return read;
}
// How a stand's boxes stand, which hides a box not cut once its target is scrolled out
// of sight (`paintHomes`).
const visibilityOf = (framed: boolean) =>
  framed ? "always" : "var(--lf-anchor-visible)";

/** A stand of a set a view draws (`paintHomes`): its key, the plane it stacks in
 *  (`data-lf-paint-plane`), whether it stands in the document (`onPage`), the keys of the frames that cut it, outermost first, and the
 *  boxes standing in it, by their keys, in paint order. */
type PaintHome = Readonly<{
  key: string;
  plane: string;
  onPage: boolean;
  frames: readonly string[];
  boxes: readonly string[];
}>;

const PaintAtom = Schema.declare((u): u is Atom.Atom<SetPaint> => Atom.isAtom(u));

/** A set of paint boxes, each over a target and standing in the frames that cut it
 *  (`placement`), in the document where the page's scroll alone carries it (`onPage`), or
 *  else anchored to its target where the anchor reaches (`anchoredBy`), the boxes the
 *  same frames cut sharing a stand, so no scroll writes any of them. A view draws the
 *  set: each stand as `div.lf-paint-stand` (its plane in `data-lf-paint-plane`),
 *  holding its frames as nested `div.lf-paint-frame`s, outermost first, the innermost
 *  holding a `div.lf-paint-carrier` with the stand's boxes, from where the last pass
 *  stood each box (`atom`, `PaintHome`, drawn by `drawStands`). A box whose node
 *  must outlive a move between stands, for its scroll or its focus, is a child its view
 *  binds once, as the margin's rail binds its rows (margin-rail.js). The set only
 *  measures and positions: it writes the style the last pass measured on each frame and
 *  box the view drew, by its key, as the view draws it (`Stand`, on each) and as each
 *  pass measures it (`standStore`), and never inserts, moves or removes a node. `node`
 *  answers the node the view drew for a key, for a pass that measures a box the view
 *  drew before it places it, as the key chips' passes do.
 *
 *  `Place`, a Mount on the element the view draws the stands in, keeps the set where the
 *  atom it is handed (`SetPaint`) says: it places every box in the next rendering pass
 *  each time the atom publishes, refreshes the atom as an element it watches changes
 *  size, and places them again as layout moves the page (`pageLaidOut`,
 *  `marginLaidOut`). So the atom follows through `get` whatever else moves its boxes. A
 *  set placed by more than that, as the key chips and the aim's label are, calls `place` itself.
 *
 *  `place(root, items)` takes every box of the set, in paint order, `root` being the
 *  element the view draws the stands in, each `{ node, target, rect }`, named by its key
 *  (`node`): `rect` in client coordinates, a point for a box that keeps its own size, or
 *  a function of the target's placement, which is the default. `held` places paint over
 *  what the target holds, cut by its own band too, `anchor` names what carries the box
 *  where that is not the target's own anchor, `plane` the stacking its stand takes, the
 *  page's unless it says otherwise, and `cut: false` that no frame cuts it: a box not
 *  cut, as a chip hung off its target's corner wherever the room around it seats it, or
 *  ink still being drawn past its target's edge, is cut by no scroller's edge where it is
 *  anchored, and hides once its target is scrolled out of sight (`position-visibility:
 *  var(--lf-anchor-visible)`, tokens.css); it still passes under the sticky headers
 *  declared over its target (dom/geometry.js, `headerCuts`), as every box following
 *  scrolled content does. `cut: "block"` is for a box standing off its target's side, as a
 *  margin bar does: the frames cut it above and below alone, so a table that scrolls
 *  sideways leaves the bar beside it. `overhangs` keeps the box out of the document,
 *  which a box reaching past its target could lengthen, and on its anchor, which carries
 *  it where a style moves the target with no mutation a pass could hear, as the legend's
 *  boxes need. A box with no target stands where the window holds it. An
 *  item's `style` is the rest of what the pass read for its box, written with where it
 *  stands, as a mark's turn or the corners it rounds. It reads every box's geometry and
 *  anchor before it writes any, and the names those anchors need before it gives any,
 *  since reading an author's name after a write forces the style that write
 *  invalidated, and answers each box's placement, null where it stands nowhere. Only a
 *  box whose target is near (dom/geometry.js, `nearWindow`) stands in a home, and a
 *  stand holding none is left out. */
export function paintHomes(name: string) {
  const homes = createStateAtom<readonly PaintHome[]>([], { equals: Equal.equals });
  const { styles, set, node, stand } = standStore();
  const Stand = standMount(name, stand);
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
    for (const { key, rect, stood, anchor, at, style } of coming)
      set(key, { ...boxStyle(rect, stood, anchor, at), ...style });
    const held = Map.groupBy(shown, ({ stand }) => stand);
    homes.set(
      stands.flatMap((stand) => {
        const boxes = held.get(stand.key);
        return boxes ? [{ ...stand, boxes: boxes.map(({ key }) => key) }] : [];
      }),
    );
  }

  function place(
    root: HTMLElement,
    items: readonly PaintItem[],
    clips: ClipCache = new Map(),
  ) {
    const read = readItems(items, root, near, clips);
    styles.clear();
    const stood = new Map<string, Stood>();
    stands = [];
    boxes = [];
    for (const [index, item] of read.entries()) {
      if (!item.placed) continue;
      const { key, anchor, plane, framed, page } = item;
      let how = stood.get(key);
      if (!how) {
        const { stood: standsAs, cuts } = standing(
          item.placed.levels,
          Boolean(anchor),
          page,
        );
        how = { ...standsAs, visibility: visibilityOf(framed) };
        stood.set(key, how);
        const frames = cuts.map((cut, i) => {
          const frame = `${key}#${i}`;
          set(frame, cutFrameStyle(cut));
          return frame;
        });
        stands.push({ key, plane, onPage: page !== null, frames });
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

  const Place = Mount.make(
    `${name}.place`,
    { args: { paint: PaintAtom } },
    (root: HTMLElement, { paint: first }, changes) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        let followed = first;
        let paint: SetPaint = { items: () => [], watches: [] };
        let frame = 0;
        const pass = () => {
          cancelRender(frame);
          frame = 0;
          place(root, paint.items());
        };
        // Layout moves a target without its box in the document, so the set is placed
        // again before that layout paints. The margin hears moves that change no size.
        const unfollow = [
          registry.subscribe(pageLaidOut, () => afterScript(pass)),
          registry.subscribe(marginLaidOut, () => {
            if (stands.some(({ onPage }) => onPage)) afterScript(pass);
          }),
        ];
        const sizes = sizeObserver(() => registry.refresh(followed));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const end of unfollow) end();
            paint = { items: () => [], watches: [] };
            cancelRender(frame);
            sizes.disconnect();
            place(root, []);
          }),
        );
        yield* changes.pipe(
          Stream.switchMap((next) => Atom.toStream((followed = next.paint))),
          Stream.runForEach((next) =>
            Effect.sync(() => {
              const watched = new Set(paint.watches);
              const watches = new Set(next.watches);
              for (const gone of watched.difference(watches)) sizes.unobserve(gone);
              for (const come of watches.difference(watched)) sizes.observe(come);
              paint = next;
              if (stands.length || paint.watches.length) frame ||= nextRender(pass);
            }),
          ),
          Effect.forkScoped,
        );
        return Component.noop;
      }),
  );

  return { atom: homes.atom, place, node, Stand, Place };
}

/** The one writer through which host code puts what it measures onto the nodes a view
 *  draws, by key, for a set of paint (`paintHomes`) and for the margin's homes
 *  (margin-carriers.js), so the view keeps every node and the host writes only styles.
 *  `set` gives a key the style its pass measured and writes it on the key's node now, or
 *  as the view draws it; `styles` holds each key's style until its pass takes the key
 *  away. `stand` takes a frame or box the view draws as its key's, until the release it
 *  returns, and writes its style; `node` answers the node the view drew for a key. */
export function standStore() {
  const styles = new Map<string, Readonly<Record<string, string>>>();
  const drawn = new Map<string, PaintNode>();
  const write = (key: string) => {
    const node = drawn.get(key);
    const style = styles.get(key);
    if (node && style) Object.assign(node.style, style);
  };
  // Stands `node` as the frame or box `key` names, until the release it returns.
  const stand = (key: string, node: PaintNode) => {
    drawn.set(key, node);
    write(key);
    return () => {
      if (drawn.get(key) === node) drawn.delete(key);
    };
  };
  return {
    styles,
    set(key: string, style: Readonly<Record<string, string>>) {
      styles.set(key, style);
      write(key);
    },
    node: (key: string) => drawn.get(key) ?? null,
    stand,
  };
}

/** A Mount, named after `name`, that stands the frame or box a view draws as its key's
 *  through `stand` before the draw commits, so a new box first shows where it stands, and
 *  releases it as the box goes. A Mount that runs before the commit may require no
 *  service, a Scope included, so it waits out its element's life rather than acquiring
 *  the node in a Scope. */
export const standMount = (
  name: string,
  stand: (key: string, node: PaintNode) => (() => void) | undefined,
) =>
  Mount.make(
    `${name}.stand`,
    { args: { key: Schema.String }, beforeCommit: true },
    (node: PaintNode, { key }) => {
      const release = stand(key, node);
      return Effect.never.pipe(Effect.ensuring(Effect.sync(() => release?.())));
    },
  );

/** The stands a view draws for a set's `homes` (`paintHomes`): each stand, its frames,
 *  outermost first, each standing as its key's through the set's `Stand`, and its
 *  carrier holding the boxes `box` draws by their keys. */
export const drawStands = <Msg, R = never>(
  h: Html.H<Msg>,
  homes: readonly PaintHome[],
  box: (key: string) => View.Content<Msg, R> | null,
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
      .style({ position: home.onPage ? "absolute" : "fixed" })
      .children(inner);
  });

// Where a paint box stands over `surface`, and what cuts it, for paint stacked
// `aboveSurfaces` (`data-lf-paint-plane`) or under them: `rect` is the surface's box, and
// `shown` the part of it no cut hides, null where the cuts hide all of it. `levels` are
// the frames that cut the paint, outermost first, each with the box `holder` whose band it
// is, none for the window's. A box cuts paint only along an axis it can take the surface
// out of sight on, so a drawing's second ring stays where the user drew it, off the figure
// or card its first is on. Any other box's edge is taken off `rect` instead. `clips` is
// the clip walk's cache, shared by a pass that places many. Paint over what `surface`
// holds (`held`), as words standing in it, is cut by its own band as well.
export function placement(
  surface: Element,
  aboveSurfaces: boolean,
  clips: ClipCache = new Map(),
  held: boolean = false,
) {
  const { left, top, right, bottom } = shownBox(surface);
  let rect: Box = { left, top, right, bottom };
  const cuts = paintClips(surface, rect, clips, aboveSurfaces, held);
  const levels: Level[] = [];
  let shown: Box = rect;
  if (cuts.window) {
    levels.push({ band: cuts.window, axes: { x: true, y: true }, holder: null });
    shown = intersect(shown, cuts.window);
  }
  for (const { box: holder, band, axes, hides } of cuts.bands) {
    shown = intersect(shown, band, axes);
    if (hides.x || hides.y) levels.push({ band, axes: hides, holder });
    else rect = intersect(rect, band, axes);
  }
  return {
    rect,
    shown: hasArea(shown) ? shown : null,
    levels,
    surface,
    plane: cuts.plane,
  };
}
