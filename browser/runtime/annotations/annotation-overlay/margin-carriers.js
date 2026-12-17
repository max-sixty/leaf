/* Compiled from margin-carriers.ts by build/typescript.mjs; edit that file. */ /* CSS-anchor carriers, lanes and cut frames for margin rows.

   Rows follow scrolled content as every such box does (dom/css-anchors.js): the root lane is
   a zero-size box in the chrome's root, so the page's scroll carries its rows; a row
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
   writes new values, which makes an engine that misplaced a carrier after a scroll
   inside a scaled box resolve its anchor again (`scrollMisplacesAnchors`).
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
  anchorReading,
  carriedAnchor,
  cutFrameStyle,
  headerLevels,
  nameAnchor,
  scrollsWith,
} from "../../dom/css-anchors.js";
import {
  clippedRect,
  scrollsContent,
  shownBand,
  shownParts,
} from "../../dom/geometry.js";
import { clippingAxes } from "../../lib/rect.js";
import { pageScroller } from "../../dom/scrolling.js";
import { layoutPx } from "../../lib/keeps.js";
import { isText, renderedParent } from "../../lib/shadow-tree.js";






// The rail's root lane, drawn as its toolbar, and a lane for each bounded region, keyed
// by its scroller (`lanes`).
export const ROOT_LANE = "root";












/* Where each row stands, which the rail draws (margin-rail.js): the root lane, then each
   region's lane, each a chain of frames cut where its region is cut, outermost first,
   holding its rows, its carriers and its runs of header frames in document order. Each
   frame, run and carrier keeps its key from pass to pass, so the rail keeps its box. The
   rail draws the boxes; the layout writes where each stands, as it measures it each pass,
   on the box the rail draws for its key (`standHome`), so a scroll that moves no row to
   another home redraws nothing. */
// Each home names its rows by `R`: the layout by their elements, the rail by their keys.
























// The style each frame and carrier stands at, as the last pass measured it, and the box
// the rail draws for each, which takes it as the rail draws it and as each pass writes it.
const homeStyles = new Map                                          ();
const homeBoxes = new Map                     ();
function writeHomeStyle(key        ) {
  const box = homeBoxes.get(key);
  const style = homeStyles.get(key);
  if (!box || !style) return;
  for (const [property, value] of Object.entries(style))
    if (box.style.getPropertyValue(property) !== value)
      box.style.setProperty(property, value);
}
/** Stands `box` as the frame or carrier `key` names, until the release it returns. */
export function standHome(key        , box             ) {
  homeBoxes.set(key, box);
  writeHomeStyle(key);
  return () => {
    if (homeBoxes.get(key) === box) homeBoxes.delete(key);
  };
}
const setHomeStyle = (key        , style                                    ) => {
  homeStyles.set(
    key,
    Object.fromEntries(
      Object.entries(style).flatMap(([property, value]) =>
        value
          ? [[property.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), value]]
          : [],
      ),
    ),
  );
  writeHomeStyle(key);
};






























export const targetBox = (target         ) => shownParts(target)[0] ?? target;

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
let made = 0;
const carriers = new Map                                                    (); // holder → anchor → its carriers by axes
const carrierDirections                          = ["xy", "y"];
const carrierAxes = new Map                    ();
function carrierFor(holder        , anchor        , axes            , run        ) {
  let byAnchor = carriers.get(holder);
  if (!byAnchor) carriers.set(holder, (byAnchor = new Map()));
  let held = byAnchor.get(anchor);
  if (!held) byAnchor.set(anchor, (held = { xy: [], y: [] }));
  let carrier = held[axes][run];
  if (!carrier) {
    carrier = `carrier-${++made}`;
    carrierAxes.set(carrier, axes);
    held[axes][run] = carrier;
  }
  return carrier;
}

// Each run of rows the same headers cut stands in one chain of frames cut where those
// headers stand (`headerLevels`), keyed by the lane and the cuts, its innermost frame
// holding the run's carriers.
const idOf = objectIds();
const cutRunsByKey = new Map                  (); // lane + cut key → each run's innermost frame
const chains = new Map                           (); // a run's or lane's frames, outermost first
// The frames cut at `levels`, outermost first, the innermost keyed `key`: an outer
// frame's key counts out from it, so the innermost keeps its box as the levels around it
// come and go.
const frameChain = (key        , levels                     ) =>
  levels.map((level, i) => {
    const frame = i === levels.length - 1 ? key : `${key}.${levels.length - 1 - i}`;
    setHomeStyle(frame, cutFrameStyle(level));
    return frame;
  });
function cutRun(
  lane        ,
  read                                                           ,
  run        ,
) {
  const key = `${lane}|${read.cutKey}`;
  let held = cutRunsByKey.get(key);
  if (!held) cutRunsByKey.set(key, (held = []));
  const inner = (held[run] ??= `cut-${++made}`);
  chains.set(inner, frameChain(inner, read.cuts));
  return inner;
}

// A bounded region's lane is the innermost of the frames its region is cut by, each a
// lane box too, so the lane holding the pointer or focus rises through every frame
// around it (annotation-chrome.css).
function laneFor(scroller         , layer       ) {
  if (scroller === pageScroller) return ROOT_LANE;
  let lane = layer.lanes.get(scroller);
  if (!lane) {
    lane = `lane-${idOf(scroller)}`;
    layer.lanes.set(scroller, lane);
  }
  return lane;
}

// Where each row stood after the last pass: its lane, the run of frames or lane holding
// it, and its carrier or that same box. A withheld row keeps it.
const stood = new WeakMap


 ();
export const stoodAt = (row             ) => stood.get(row) ?? null;

// Every actual scrollport, including an inner table and a shadow root's scroller.
// Reading-region identity decides the clip lane, not which ancestors can move words.
function scrollSources(node      ) {
  const sources            = [];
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
// it stood. Painting and the user's presses are right either way, so what the root
// lane buys is a row scripts, Playwright's actions and probes find where it is drawn.
// Rejected: a carrier anchored to every passage's words, which in
// Chromium and WebKit also carried a row through a transform moving its words while the
// transform ran. A row in the root lane trails such a transform, as a row on an element
// does, and both are placed again once a CSS transition or animation ends. A Web
// Animations motion (`element.animate`) fires no end event, so rows on what it moves
// wait for the next pass its owner brings.
const stuckOrFixed = (node      ) => {
  let at              = isText(node) ? renderedParent(node) : node;
  for (; at instanceof Element; at = renderedParent(at))
    if (/^(sticky|fixed)$/.test(getComputedStyle(at).position)) return true;
  return false;
};
function carrierAnchor(subject                , scroller         )                {
  const inner =
    scrollSources(subject)[0] ?? (scroller === pageScroller ? null : scroller);
  const own = () =>
    isText(subject) ? anchorFor(subject) : anchorElement(targetBox(subject));
  if (!inner) return stuckOrFixed(subject) ? own() : null;
  if (isText(subject) || !scrollsWith(subject, inner)) return own();
  return carriedAnchor(inner) ?? own();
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
  reads                        ,
  keeping                                   ,
  {
    bands,
    shell,
    stands,
  }



   ,
) {
  const carrierNames = new Map                                          ();
  const cutClips            = new Map();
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
    read.lane = read.scroller === pageScroller ? ROOT_LANE : null;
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
  const regions = new Map                       ();
  const ring = 6;
  for (const read of reads)
    if (
      read.scroller &&
      read.scroller !== pageScroller &&
      !regions.has(read.scroller)
    ) {
      const holders = [read.scroller, ...scrollSources(read.scroller)];
      const rail =
        stands &&
        reads.some(
          (other) => other.scroller === read.scroller && other.place === "rail",
        );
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
      regions.set(read.scroller, levels);
    }
  return regions;
}

// Where each row stands this pass (`LaneHome`), from `reads` in the rows' order: each
// lane's frames, and its rows, carriers and runs of header frames in document order.
// Carriers, runs and lanes no row stands in any more are forgotten.
export function arrangeLanesAndCarriers(
  layer       ,
  reads                        ,
  regions                                    ,
)             {
  for (const read of reads)
    if (read.target) read.lane ??= laneFor(read.scroller, layer);
  // Each region's lane frames, which a withheld lane keeps from the pass that drew them.
  for (const [scroller, lane] of layer.lanes) {
    const levels = regions.get(scroller);
    const hidden = { left: 0, top: 0, right: 0, bottom: 0 };
    const [first, ...more] = (levels ?? []).map((level) => ({
      ...level,
      band: level.band ?? hidden,
    }));
    if (first) chains.set(lane, frameChain(lane, [first, ...more]));
  }
  // The root lane, then each region's lane in the order of its first row.
  const lanes = new Map                       ([[ROOT_LANE, []]]);
  for (const read of reads) {
    if (!read.lane || (read.lane !== ROOT_LANE && !chains.has(read.lane))) continue;
    let members = lanes.get(read.lane);
    if (!members) lanes.set(read.lane, (members = []));
    members.push(read);
  }
  const used = new Set        ();
  const homes = [...lanes].map(([lane, members])           => ({
    key: lane,
    frames: lane === ROOT_LANE ? [] : chains.get(lane) ,
    items: arrangeLaneMembers(lane, members, used),
  }));
  forgetUnused(layer, used, new Set(lanes.keys()));
  return homes;
}

function arrangeLaneMembers(
  lane        ,
  members                        ,
  used             ,
) {
  const items                    = [];
  const carriersHere = new Map                     ();
  const cutsHere = new Map                 ();
  // A withheld row keeps its carrier and frames where they stand. A shown row starting a
  // run keeps the frame and carrier it stood in, unless a withheld row keeps them or an
  // earlier row took them this pass, and otherwise takes the first one left free. Frames
  // of one key draw alike and seating puts them in document order, so a row that took
  // another one, as when a withheld row before it leaves, would move boxes only to draw
  // what already stood.
  const taken = new Set        (
    members
      .filter((read) => !read.target)
      .flatMap(({ home, container }) => [home, container])
      .filter((key)                => Boolean(key)),
  );
  const freeRun = (held                   , own               ) => {
    if (own && held.includes(own) && !taken.has(own)) return held.indexOf(own);
    const free = held.findIndex((key) => !taken.has(key));
    return free < 0 ? held.length : free;
  };
  const previous





    = {
    cutKey: null,
    carrier: null,
    axes: undefined,
    container: lane,
    home: lane,
  };
  for (const read of members) {
    const { row } = read;
    if (read.target) {
      // Where the row stood after the last pass: its carrier, if any, and its frame.
      const was = stood.get(row);
      const [firstCut, ...moreCuts] = read.cuts;
      if (!firstCut) read.container = lane;
      else if (previous.cutKey === read.cutKey && previous.container !== lane)
        read.container = previous.container;
      else {
        const held = cutRunsByKey.get(`${lane}|${read.cutKey}`) ?? [];
        read.container = cutRun(
          lane,
          { cutKey: read.cutKey, cuts: [firstCut, ...moreCuts] },
          freeRun(held, was?.container ?? null),
        );
        taken.add(read.container);
      }
      const container = read.container;
      // A line's pin at a code block's right edge stands there through a sideways
      // scroll of the block's lines, as a rail row stands in the rail: it follows its
      // line down the block only. So a sideways scroll of a box around the block,
      // such as a table that scrolls sideways, leaves the pin where the window holds
      // it until the next pass, an accepted cost.
      const axes             =
        read.place === "rail" || (read.preformatted && read.words) ? "y" : "xy";
      if (!read.carrier) read.home = container;
      else if (
        previous.carrier === read.carrier &&
        previous.axes === axes &&
        previous.container === read.container
      )
        read.home = previous.home;
      else {
        const held = carriers.get(container)?.get(read.carrier)?.[axes] ?? [];
        read.home = carrierFor(
          container,
          read.carrier,
          axes,
          freeRun(held, was?.home ?? null),
        );
        taken.add(read.home);
      }
      read.axes = axes;
    }
    const container = read.container ?? lane;
    const home = read.home ?? container;
    Object.assign(previous, {
      cutKey: read.cutKey,
      carrier: read.carrier,
      axes: read.axes,
      container,
      home,
    });
    used.add(container).add(home);
    stood.set(row, { lane, container, home });
    // Each box takes its place where its first row comes; a later row in it joins it.
    let holder                                      = items;
    if (container !== lane) {
      let cut = cutsHere.get(container);
      if (!cut) {
        cut = {
          kind: "cut",
          key: container,
          frames: chains.get(container) ?? [container],
          items: [],
        };
        cutsHere.set(container, cut);
        items.push(cut);
      }
      holder = cut.items;
    }
    if (home === container) {
      holder.push({ kind: "row", row });
      continue;
    }
    let carrier = carriersHere.get(home);
    if (!carrier) {
      carrier = { kind: "carrier", key: home, rows: [] };
      carriersHere.set(home, carrier);
      holder.push(carrier);
    }
    carrier.rows.push(row);
    if (read.target && read.carrierStand)
      read.carrierPaint = {
        key: home,
        box: read.carrierStand.box,
        reading: read.carrierStand.reading,
      };
  }
  return items;
}

function forgetUnused(
  layer       ,
  used                     ,
  lanes                     ,
) {
  for (const [holder, byAnchor] of carriers) {
    for (const [anchor, held] of byAnchor) {
      for (const axes of carrierDirections)
        held[axes] = held[axes].filter((carrier) => {
          if (used.has(carrier)) return true;
          carrierAxes.delete(carrier);
          homeStyles.delete(carrier);
          return false;
        });
      if (!held.xy.length && !held.y.length) byAnchor.delete(anchor);
    }
    if (!byAnchor.size) carriers.delete(holder);
  }
  for (const [key, held] of cutRunsByKey) {
    const kept = held.filter((inner) => used.has(inner));
    for (const inner of held) if (!kept.includes(inner)) forgetChain(inner);
    if (kept.length) cutRunsByKey.set(key, kept);
    else cutRunsByKey.delete(key);
  }
  for (const [scroller, lane] of layer.lanes)
    if (!lanes.has(lane)) {
      layer.lanes.delete(scroller);
      forgetChain(lane);
    }
}
function forgetChain(key        ) {
  for (const frame of chains.get(key) ?? []) homeStyles.delete(frame);
  chains.delete(key);
}

// Writes CSS anchor placement for one carrier box (`position-anchor`, `top`, `left`).
export function paintCarrier(carrierPaint              ) {
  // The carrier stands at the window's origin as this pass measured its anchor,
  // so the row's spot is its client coordinates.
  const { key, box: carrierBox, reading } = carrierPaint;
  const from = (side                , at        ) =>
    `calc(anchor(${side}, -9999px) - ${layoutPx(at)})`;
  if (reading.write) {
    nameAnchor(reading);
    delete reading.write;
  }
  setHomeStyle(key, {
    positionAnchor: reading.name,
    top: from("top", carrierBox.top),
    left: carrierAxes.get(key) === "xy" ? from("left", carrierBox.left) : "0px",
  });
}
