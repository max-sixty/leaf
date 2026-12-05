/* CSS-anchor carriers, lanes and cut frames for margin rows.

   Rows follow scrolled content as every such box does (dom/css-anchors.js): the root lane is
   a zero-size box at the document origin, so the root scroll carries its rows; a row
   whose target scrolls inside a box short of the document, or stands under a sticky,
   fixed or absolute box, stands in a carrier anchored to what that box's scroll carries
   beside the target, or to the target itself, so the browser carries it through those
   scrolls and offsets too (`carrierFor`); and a bounded region's lane is a frame
   anchored to the region's scroller and cut at its edge, inside one such frame for each
   scroller around it. A row passes under the sticky headers and footers a page declares
   over its target, as the target's words do: its carrier stands in frames cut where
   they stand (dom/css-anchors.js, `headerLevels`), one run of them for each run of rows
   the same headers cut, so a pin whose target scrolls under a stuck toolbar takes none
   of the toolbar's presses.
   Remeasuring after a scroll writes the same insets for a row outside a carrier. A carrier's
   inset and its rows' margins are measured from the window, so a pass after a scroll
   writes new values, and `placeCarriedRows` relies on that write: it makes an engine
   that misplaced a carrier after a scroll inside a scaled box resolve its anchor again.
   No row names a CSS anchor of its own: such dependencies made unrelated editor and
   chrome reads lay out every margin row again, even with unchanged page content. A
   carrier is one anchor for every row its scroller holds. So a change that moves the
   page moves the root lane's rows by the pass's writes, not by carriers anchored to the
   blocks they stand by: Chromium 158 lays out every anchored fixed or absolute box again
   on each layout of the document, whatever changed, so a carrier for each section
   would add its cost to every layout of the page, as each keystroke into a field
   brings. */

import { objectIds } from "../../base/ids.js";
import {
  anchorBox,
  anchorElement,
  anchorFor,
  anchorHolder,
  anchorReading,
  carriedAnchor,
  cutFrames,
  headerLevels,
  nameAnchor,
  scrollMisplacesAnchors,
  scrollsWith,
} from "../../dom/css-anchors.js";
import { move } from "../../dom/dom-move.js";
import {
  clippedRect,
  scrollsContent,
  shownBand,
  shownParts,
} from "../../dom/geometry.js";
import { clippingAxes } from "../../lib/rect.js";
import { pageScroller } from "../../dom/scrolling.js";
import { inlineStyle, layoutPx } from "../../lib/keeps.js";
import { isText, renderedParent, renderedUnder } from "../../lib/shadow-tree.js";

import type { Box } from "../../base/box.js";
import type { Anchor, CutLevel } from "../../dom/css-anchors.js";
import type { ClipCache } from "../../dom/geometry.js";
import type { CompleteUnion } from "../../../types/contract.js";

export type Layer = {
  root: HTMLElement;
  projection: HTMLElement;
  lanes: Map<Element, HTMLElement>;
  sizes: ResizeObserver;
};
export type HeaderLevel = ReturnType<typeof headerLevels>[number];
export type CarrierStand = {
  box: DOMRect;
  reading: ReturnType<typeof anchorReading>;
};
export type CarrierPaint = {
  node: Element;
  box: DOMRect;
  reading: ReturnType<typeof anchorReading>;
};
type RegionLevels = (Omit<CutLevel, "band"> & { band: Box | null })[];

type CarriedTargetRead = {
  row: HTMLElement;
  options: { order: number };
  target: Element;
  point: Element | null;
  words: DOMRect[] | null;
  passageNode: Text | null;
  preformatted: Box | null;
  place: "pin" | "rail";
  scroller: Element;
  lane: HTMLElement | null;
  carrier: Anchor | null;
  cuts: HeaderLevel[];
  cutKey: string;
  carrierStand: CarrierStand | null;
  carrierPaint: CarrierPaint | null;
  home?: Element;
  container?: Element;
  axes?: "xy" | "y";
};
type CarriedHiddenRead = {
  row: HTMLElement;
  options: { order: number };
  lane: HTMLElement;
  target?: never;
  home?: Element;
  container?: Element | null;
};
type CarriedRead = CompleteUnion<CarriedTargetRead | CarriedHiddenRead>;

export const targetBox = (target: Element) => shownParts(target)[0] ?? target;

// A row whose target scrolls inside a box short of the document stands in a carrier: a
// fixed box anchored to an element that box's scroll carries (`carriedAnchor`), so the
// browser moves the row with every scroll around its target, in the frame that scrolls
// it. Where a sticky, fixed or absolute box stands between the target and that scroll,
// or a sticky or fixed box holds a target only the document scrolls, the carrier is
// anchored to the target itself (`carrierAnchor`). Rows share carriers by anchor and
// axis set, never one per row: an anchor every row named made each layout pass revisit
// every target. A rail row moves with the column, not with its region's sideways
// scroll, so its carrier follows its anchor's block axis alone and stands across the
// page where the window holds it. A box follows only its default anchor through a
// scroll, not a second anchor `anchor()` names, so the column cannot carry it across;
// the document scrolls sideways only on a page wider than the window, which the render
// check refuses, and the pass that scroll brings places it again.
// A carrier holds one run of consecutive rows, so rows keep document order across
// carriers; a second run on the same anchor takes a second carrier. Carriers are kept
// by what holds them, a lane or the frames a header cuts, so a row never takes over a
// carrier another holder's withheld row keeps.
const carriers = new Map<
  Element,
  Map<Anchor, { xy: HTMLElement[]; y: HTMLElement[] }>
>(); // holder → anchor → its carriers by axes
const carrierDirections: readonly ("xy" | "y")[] = ["xy", "y"];
const carrierAxes = new WeakMap<Element, "xy" | "y">();
function carrierFor(holder: Element, anchor: Anchor, axes: "xy" | "y", run: number) {
  let byAnchor = carriers.get(holder);
  if (!byAnchor) carriers.set(holder, (byAnchor = new Map()));
  let held = byAnchor.get(anchor);
  if (!held) byAnchor.set(anchor, (held = { xy: [], y: [] }));
  let carrier = held[axes][run];
  if (!carrier) {
    carrier = document.createElement("div");
    carrier.className = "lf-ui lf-margin-carrier";
    carrierAxes.set(carrier, axes);
    held[axes][run] = carrier;
  }
  return carrier;
}
export const isCarrier = (node: Element | null) =>
  node?.classList.contains("lf-margin-carrier");

// Each run of rows the same headers cut stands in one chain of frames cut where those
// headers stand (`headerLevels`), keyed by the lane and the cuts, its innermost frame
// holding the run's carriers.
const idOf = objectIds();
const cutFramesByKey = new Map<string, HTMLElement[]>(); // lane id + cut key → innermost frame of each run
const chains = new WeakMap<HTMLElement, { level: HeaderLevel; frame: HTMLElement }[]>(); // innermost frame → its chain, outermost first
const outerFrame = new WeakMap<Element, HTMLElement>(); // innermost frame → outermost
const makeCutFrame = () => {
  const frame = document.createElement("div");
  frame.className = "lf-margin-cut";
  return frame;
};
function cutRun(
  lane: HTMLElement,
  read: { cutKey: string; cuts: [HeaderLevel, ...HeaderLevel[]] },
  run: number,
) {
  const key = `${idOf(lane)}|${read.cutKey}`;
  let held = cutFramesByKey.get(key);
  if (!held) cutFramesByKey.set(key, (held = []));
  const prior = held[run];
  const chain = cutFrames(
    read.cuts,
    (prior ? (chains.get(prior) ?? []) : []).map(({ frame }) => frame),
    makeCutFrame,
  );
  let inner = chain[0].frame;
  for (const pair of chain) inner = pair.frame;
  if (prior && prior !== inner) chains.delete(prior);
  held[run] = inner;
  chains.set(inner, chain);
  outerFrame.set(inner, chain[0].frame);
  return inner;
}

// A bounded region's lane is the innermost of the frames its region is cut by
// (`cutFrames`), each a lane box too, so the lane holding the pointer or focus rises
// through every frame around it (annotation-chrome.css).
const laneFrames = new Map<
  HTMLElement,
  { root: HTMLElement; frames: { level: CutLevel; frame: HTMLElement }[] }
>(); // lane → its frames, outermost first, itself last
const makeLaneFrame = () => {
  const frame = document.createElement("div");
  frame.className = "lf-margin-lane";
  return frame;
};
function laneFor(scroller: Element, layer: Layer) {
  if (scroller === pageScroller) return layer.root;
  let lane = layer.lanes.get(scroller);
  if (!lane) {
    lane = makeLaneFrame();
    // Keep every materialized lane beside the root margin layer, before the native
    // foreground whose key chips may anchor to these rows.
    layer.root.after(lane);
    layer.lanes.set(scroller, lane);
  }
  return lane;
}

// The lane a box of the margin stands in: itself, or the lane holding its frames.
export const laneOf = (box: Element | null, layer: Layer) => {
  for (let at = box; at; at = at.parentElement) {
    if (at === layer.root) return layer.root;
    for (const lane of layer.lanes.values()) if (at === lane) return lane;
  }
  return layer.root;
};

// Every actual scrollport, including an inner table and a shadow root's scroller.
// Reading-region identity decides the clip lane, not which ancestors can move words.
function scrollSources(node: Node) {
  const sources: Element[] = [];
  for (
    let at = renderedParent(node);
    at && at !== pageScroller;
    at = renderedParent(at)
  ) {
    if (scrollsContent(at)) sources.push(at);
  }
  return sources;
}

// What a row for `subject` stands in a carrier anchored to, or null for a row the root
// lane's document coordinates carry: the subject's own box where something between it
// and its innermost scroller is sticky, fixed or absolute, else what that scroller's
// scroll carries beside it. A row in a bounded region always has a carrier, since its
// lane is a frame the region's scroll does not carry. The document's scroll carries an
// absolute box with everything else, so there only a sticky or fixed one parts a row
// from the root lane. A row quoting a passage follows its words, which a box inside the
// target can scroll, so the words are its subject, and a carrier for them is anchored to
// them (`anchorFor`).
//
// A row takes a carrier only where the root lane can't carry it. Layout moves the root
// lane in the task that scrolls the document, but a carrier only as the next frame
// renders, so until then a script reading the row's box or hit-testing it finds it where
// it stood (`paintedBox`). Painting and the user's presses are right either way, so what the root
// lane buys is a row scripts, Playwright's actions and probes find where it is drawn.
// Rejected: a carrier anchored to every passage's words, which in
// Chromium and WebKit also carried a row through a transform moving its words while the
// transform ran. A row in the root lane trails such a transform, as a row on an element
// does, and both are placed again once a CSS transition or animation ends
// (`subjectMoved`). A Web Animations motion (`element.animate`) fires no end event, so
// rows on what it moves wait for the next pass its owner brings.
const stuckOrFixed = (node: Node) => {
  let at: Node | null = isText(node) ? renderedParent(node) : node;
  for (; at instanceof Element; at = renderedParent(at))
    if (/^(sticky|fixed)$/.test(getComputedStyle(at).position)) return true;
  return false;
};
function carrierAnchor(subject: Element | Text, scroller: Element): Anchor | null {
  const inner =
    scrollSources(subject)[0] ?? (scroller === pageScroller ? null : scroller);
  const own = () =>
    isText(subject) ? anchorFor(subject) : anchorElement(targetBox(subject));
  if (!inner) return stuckOrFixed(subject) ? own() : null;
  if (isText(subject) || !scrollsWith(subject, inner)) return own();
  return carriedAnchor(inner) ?? own();
}

// A scroll inside a scaled box carried the rows whose carriers it moves away from their
// words in some engines (dom/css-anchors.js, `scrollMisplacesAnchors`), so the pass places
// them again once it ends.
export function placeCarriedRows(box: Element, scheduleMarginLayout: () => void) {
  const carries = [...carriers.values()].some((byAnchor) =>
    [...byAnchor.keys()].some((anchor) => renderedUnder(anchorHolder(anchor), box)),
  );
  if (carries && scrollMisplacesAnchors(box)) scheduleMarginLayout();
}

// Whether any live carrier follows its anchor on the vertical axis alone (rail rows and
// code-line pins), which a horizontal document scroll must place again.
export function hasVerticalCarriers() {
  return [...carriers.values()].some((byAnchor) =>
    [...byAnchor.values()].some((held) => held.y.length),
  );
}

// Reads carrier anchors, sticky-header cut levels and bounded-region cut levels for the
// pass before any lane, frame or carrier DOM mutation runs.
export function readCarriersAndRegions(
  reads: readonly CarriedRead[],
  keeping: ReadonlyMap<HTMLElement, unknown>,
  root: HTMLElement,
  {
    bands,
    shell,
    stands,
    railBeside,
  }: {
    bands: ClipCache;
    shell: number;
    stands: boolean;
    railBeside: (scroller: Element) => boolean;
  },
) {
  const carrierNames = new Map<Anchor, ReturnType<typeof anchorReading>>();
  const cutClips: ClipCache = new Map();
  for (const read of reads) {
    if (!read.target || keeping.has(read.row)) continue;
    const subject = read.point ?? read.target;
    read.carrier = carrierAnchor(read.passageNode ?? subject, read.scroller);
    // The headers over the target cut its row, in frames the document's own scroll
    // does not carry, so a row they cut stands in a carrier the document's scroll does.
    read.cuts = headerLevels(subject, cutClips);
    read.cutKey = read.cuts
      .map(({ anchor, band, at }) =>
        anchor
          ? `${idOf(anchor)}:${band.top - at.top}:${band.bottom - at.top}`
          : `window:${band.top}:${band.bottom}`,
      )
      .join("|");
    if (read.cuts.length)
      read.carrier ??= carriedAnchor(pageScroller) ?? anchorElement(targetBox(subject));
    read.lane = read.scroller === pageScroller ? root : null;
    if (read.carrier) {
      const reading = carrierNames.get(read.carrier) ?? anchorReading(read.carrier);
      carrierNames.set(read.carrier, reading);
      read.carrierStand = {
        box: anchorBox(read.carrier),
        reading,
      };
    }
  }
  // The frames each lane's region is cut by: one per scroller around it, outermost
  // first, then the region's own, each cut to what its box shows short of the next
  // scroller out but not by the window, so a pane below the fold is cut where its own
  // edges will be when it arrives. The region's frame reaches a focus ring past its
  // sides, and across to the rail where the rail stands beside it.
  const regions = new Map<Element, RegionLevels>();
  const ring = 6;
  for (const read of reads)
    if (
      read.scroller &&
      read.scroller !== pageScroller &&
      !regions.has(read.scroller)
    ) {
      const holders = [read.scroller, ...scrollSources(read.scroller)];
      const rail = stands && railBeside(read.scroller);
      const levels = holders
        .map((holder, i) => {
          const band = clippedRect(
            shownBand(holder) ?? holder.getBoundingClientRect(),
            holder,
            bands,
            holders[i + 1] ?? pageScroller,
          );
          const anchor = anchorElement(holder);
          const axes = i
            ? clippingAxes(getComputedStyle(holder))
            : { x: true, y: true };
          return {
            anchor,
            reading: anchorReading(anchor),
            at: anchorBox(anchor),
            band: !band
              ? null
              : i
                ? band
                : {
                    ...band,
                    left: band.left - ring,
                    right: (rail ? shell : band.right) + ring,
                  },
            axes: rail && i !== 0 ? { ...axes, x: false } : axes,
          };
        })
        .reverse();
      if (rail) for (const level of levels.slice(-1)) level.axes = { x: true, y: true };
      regions.set(read.scroller, levels);
    }
  return regions;
}

// Mounts and orders lanes, header cut frames, carriers and rows in document order,
// then removes carriers, cut frames and lanes left empty.
export function arrangeLanesAndCarriers(
  layer: Layer,
  reads: readonly CarriedRead[],
  regions: ReadonlyMap<Element, RegionLevels>,
) {
  // Lanes, in the order the rows are given, moving only what is out of place; each lane
  // after the last, so the tab order runs the lanes as the rows run.
  for (const read of reads)
    if (read.target) read.lane ??= laneFor(read.scroller, layer);
  const orderedReads = [...reads].sort((a, b) => a.options.order - b.options.order);
  // Retain each lane's outer frame beside the chain it owns, including a withheld
  // lane whose existing frames this pass leaves in place.
  for (const [scroller, lane] of layer.lanes) {
    const levels = regions.get(scroller);
    const hidden = { left: 0, top: 0, right: 0, bottom: 0 };
    const [first, ...more] = (levels ?? []).map((level) => ({
      ...level,
      band: level.band ?? hidden,
    }));
    if (!first) continue;
    const frames = cutFrames(
      [first, ...more],
      laneFrames.get(lane)?.frames.map(({ frame }) => frame) ?? [lane],
      makeLaneFrame,
    );
    laneFrames.set(lane, { root: frames[0].frame, frames });
  }
  // Each lane's rows in one pass over them, the lanes in the order of their first rows: the
  // root lane, and each pane lane that has frames this pass.
  const roots = new Map<HTMLElement, HTMLElement>([[layer.root, layer.root]]);
  for (const [lane, { root }] of laneFrames) roots.set(lane, root);
  const lanes = new Map<HTMLElement, CarriedRead[]>();
  for (const read of orderedReads) {
    if (!read.lane || !roots.has(read.lane)) continue;
    let members = lanes.get(read.lane);
    if (!members) lanes.set(read.lane, (members = []));
    members.push(read);
  }
  const byLane = [...lanes].map(([lane, members]) => ({
    lane,
    root: roots.get(lane)!,
    members,
  }));
  let lastLane = layer.root;
  for (const { lane, root, members } of byLane) {
    if (lane !== layer.root) {
      if (lastLane.nextElementSibling !== root)
        move(layer.projection, root, lastLane.nextSibling);
      lastLane = root;
    }
    arrangeLaneMembers(lane, members);
  }
  pruneCarriersAndLanes(layer, byLane);
}

function arrangeLaneMembers(lane: HTMLElement, members: readonly CarriedRead[]) {
  // Each home's next place: the lane's own, each run of header frames', which stands
  // in the lane where its run of rows comes, and each carrier's, which stands in the
  // lane or those frames where its run comes.
  const cursors = new Map<Element, Element | null | undefined>([
    [lane, lane.firstElementChild],
  ]);
  // A row can leave this lane for a cut or carrier before we reach the next
  // row in it. Advance its cursor while the departing row still has a sibling.
  const place = (
    holder: Element,
    node: Element,
    before: Element | null | undefined,
  ) => {
    const oldHome = node.parentElement;
    if (oldHome && cursors.get(oldHome) === node)
      cursors.set(oldHome, node.nextElementSibling);
    move(holder, node, before ?? null);
  };
  // A withheld row keeps its carrier and frames where they stand. A shown row starting a
  // run keeps the frame and carrier it stood in, unless a withheld row keeps them or an
  // earlier row took them this pass, and otherwise takes the first one left free. Frames
  // of one key draw alike and seating puts them in document order, so a row that took
  // another one, as when a withheld row before it leaves, would move boxes only to draw
  // what already stood.
  const taken = new Set<Element>(
    members
      .filter((read) => !read.target)
      .flatMap(({ home, container }) => [home, container])
      .filter((node): node is Element => Boolean(node)),
  );
  const freeRun = (held: readonly Element[], own: Element | null) => {
    if (own && held.includes(own) && !taken.has(own)) return held.indexOf(own);
    const free = held.findIndex((node) => !taken.has(node));
    return free < 0 ? held.length : free;
  };
  const previous: {
    cutKey: string | null | undefined;
    carrier: Anchor | null | undefined;
    axes: "xy" | "y" | undefined;
    container: Element;
    home: Element;
  } = {
    cutKey: null,
    carrier: null,
    axes: undefined,
    container: lane,
    home: lane,
  };
  for (const read of members) {
    const { row } = read;
    if (read.target) {
      // Where the row stands from the last pass: its carrier, if any, and its frame.
      const stoodHome = row.parentElement;
      const stoodIn =
        stoodHome && isCarrier(stoodHome) ? stoodHome.parentElement : stoodHome;
      const [firstCut, ...moreCuts] = read.cuts;
      if (!firstCut) read.container = lane;
      else if (previous.cutKey === read.cutKey && previous.container !== lane)
        read.container = previous.container;
      else {
        const held = cutFramesByKey.get(`${idOf(lane)}|${read.cutKey}`) ?? [];
        read.container = cutRun(
          lane,
          { cutKey: read.cutKey, cuts: [firstCut, ...moreCuts] },
          freeRun(held, stoodIn),
        );
        taken.add(read.container);
      }
      const container = read.container;
      // A line's pin at a code block's right edge stands there through a sideways
      // scroll of the block's lines, as a rail row stands in the rail: it follows its
      // line down the block only. So a sideways scroll of a box around the block,
      // such as a table that scrolls sideways, leaves the pin where the window holds
      // it until the next pass, an accepted cost.
      const axes: "y" | "xy" =
        read.place === "rail" || (read.preformatted && read.words) ? "y" : "xy";
      if (!read.carrier) read.home = lane;
      else if (
        previous.carrier === read.carrier &&
        previous.axes === axes &&
        previous.container === read.container
      )
        read.home = previous.home;
      else {
        const held = carriers.get(container)?.get(read.carrier)?.[axes] ?? [];
        read.home = carrierFor(container, read.carrier, axes, freeRun(held, stoodHome));
        taken.add(read.home);
      }
      read.axes = axes;
    }
    const container: Element = read.container ?? lane;
    const home: Element = read.home ?? lane;
    Object.assign(previous, {
      cutKey: read.cutKey,
      carrier: read.carrier,
      axes: read.axes,
      container,
      home,
    });
    if (read.target && read.carrierStand)
      read.carrierPaint = {
        node: home,
        box: read.carrierStand.box,
        reading: read.carrierStand.reading,
      };
    // Each box takes its place in the one holding it at that box's cursor.
    const seat = (holder: Element, box: Element, outer: Element = box) => {
      if (cursors.has(box)) return;
      let at = cursors.get(holder);
      if (at && at.parentElement !== holder) at = null;
      if (at === outer) cursors.set(holder, outer.nextElementSibling);
      else place(holder, outer, at);
      cursors.set(box, box.firstElementChild);
    };
    if (container !== lane) seat(lane, container, outerFrame.get(container));
    if (home !== container) seat(container, home);
    let before = cursors.get(home);
    // A row this pass moved to another home no longer marks a place in this one.
    if (before && before.parentElement !== home) before = null;
    if (before === row) {
      cursors.set(home, row.nextElementSibling);
      continue;
    }
    place(home, row, before);
    cursors.set(home, before);
  }
}

function pruneCarriersAndLanes(layer: Layer, byLane: readonly { lane: HTMLElement }[]) {
  for (const [holder, byAnchor] of carriers) {
    for (const [anchor, held] of byAnchor) {
      for (const axes of carrierDirections)
        held[axes] = held[axes].filter((carrier) => {
          if (carrier.isConnected && carrier.childElementCount) return true;
          carrier.remove();
          return false;
        });
      if (!held.xy.length && !held.y.length) byAnchor.delete(anchor);
    }
    if (!byAnchor.size) carriers.delete(holder);
  }
  for (const [key, held] of cutFramesByKey) {
    const kept = held.filter((inner) => inner.isConnected && inner.childElementCount);
    for (const inner of held)
      if (!kept.includes(inner)) {
        outerFrame.get(inner)?.remove();
        outerFrame.delete(inner);
        chains.delete(inner);
      }
    if (kept.length) cutFramesByKey.set(key, kept);
    else cutFramesByKey.delete(key);
  }
  for (const [lane, { root }] of laneFrames)
    if (!byLane.some((group) => group.lane === lane)) {
      root.remove();
      laneFrames.delete(lane);
      for (const [scroller, owned] of layer.lanes)
        if (owned === lane) layer.lanes.delete(scroller);
    }
}

// Writes CSS anchor placement for one carrier box (`position-anchor`, `top`, `left`).
export function paintCarrier(carrierPaint: CarrierPaint) {
  // The carrier stands at the window's origin as this pass measured its anchor,
  // so the row's spot is its client coordinates.
  const { node: carrier, box: carrierBox, reading } = carrierPaint;
  const from = (side: "top" | "left", at: number) =>
    `calc(anchor(${side}, -9999px) - ${layoutPx(at)})`;
  if (reading.write) {
    nameAnchor(reading);
    delete reading.write;
  }
  const style = inlineStyle(carrier);
  style.setProperty("position-anchor", reading.name);
  style.setProperty("top", from("top", carrierBox.top));
  style.setProperty(
    "left",
    carrierAxes.get(carrier) === "xy" ? from("left", carrierBox.left) : "0px",
  );
}
