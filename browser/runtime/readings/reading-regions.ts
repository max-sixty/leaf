/* Reading regions are stable semantic places whose current scroll container may change.

   A region binds one stable id to a host and body. The host makes focus in a pane's
   header or footer select that pane; the body is the region's scroller whenever the
   stylesheet makes it scroll, which is the only reading of scroll behavior there is: a
   bounded region's body scrolls, and a flowing one's is carried by the region
   containing it or by the page. CSS decides that from the space a workspace has
   (layouts.css, the workspace Layout), so nothing here chooses a scroll behavior.

   Every box a view of Leaf's draws to scroll vertically is a region, so every question
   that names the box scrolling a node (`scrollerFor`, and `scrollersOf` for the boxes
   around it) gets that box rather than the page: a pane's body, the Threads list, a
   compound widget's parts, and a block a view draws bounded with `bound` or data-bound,
   which `bounds.js` holds. A box that page CSS makes scroll is not a region, and
   neither is a box that a `data-lf-bound` no view draws bounds in CSS alone: nothing
   here searches the DOM for scrollers. Such a box scrolls as on any page. The browser's
   scroll anchoring keeps the user's line in it through a revision that updates the page
   in place, and a reload starts it at its top. The reading keys and the wheel find the
   box through CSS (`scrollChainOf`, scroll-containers.js), and a landing in it brings
   its target into view.
   Containment follows the rendered tree, including assigned slots: a native message
   laid out by a package's shadow reader belongs to that reader's region.

   A view states a region where it draws the box, with `asReadingRegion`. It draws the
   box's `data-lf-scroll` (reach's mark with the region's name), which CSS reads and which
   holds the box as a scroll surface whose edges reach paints (dom/reach.js), and mounts
   `ReadingRegion`, which makes the box a region's body, under the name its args give,
   for as long as the box stands. A box that scrolls without being a region takes an
   empty name, which draws the mark alone and mounts nothing. A bounded box takes its
   `bound`, which the Mount holds as `bounds.js` says.
   `data-lf-scroll-host="<name>"` on a box around it makes that box the host. A box that
   carries a mount of its own holds its region through the `ReadingRegions` part, which
   applies the same combinator from a layer of its own. An imperative owner no view
   draws registers its region under an id it composes (`registerReadingRegion`).

   A region's id has to name it in the next document too, since that is where a revision
   restores its place, so it is composed from the id of an element that holds the region
   and the region's name (`regionId`).

   A region's scroller can change without any gesture: a window crossing the workspace
   threshold, a tab showing, a panel opening. A region whose width changes keeps its
   scroller but rewraps, which moves its words under the reader just the same. Each
   region's host is watched for size, and a region whose scroller is no longer the one
   last seen, or whose width is not, is announced to watchers as a `shift`, after the new
   geometry exists. A window that changes only its height, as Safari does under a finger
   when its bar folds, rewraps no words, so it shifts only a region holding focus whose
   control a shorter window can cut off, and not while a scroll takes it somewhere. The
   page is watched the same way and shifts with no region: its width, and the top of its
   landing band, which the chrome moves when the window's width gives it another row.
   Continuity owners record the user's place continuously and restore it on a shift;
   this module stores no landmarks or scroll offsets. `preserveReadingRegions` brackets
   a composition change with the same
   watchers, as `before` and `after`, retaining only scrollers inside that composition
   when regions become hidden or visible. Hidden connected regions remain registered and
   return null bounds. A region whose body is a closed `<details>` or whose host stands
   inside a closed `<dialog>` is concealed: none of what it holds shows, so there is no
   place in it to read.
   Cleanup removes live DOM bindings, so a replacement can reclaim an id.

   The reach pass paints continuation at the body's scroll edges.

   A region can show one subject of several in turn, as a trace's saved tree shows one
   checkpoint's elements at a time. Its view passes the subject to `ReadingRegion`,
   which announces it (`showReadingSubject`) once the draw that shows the new subject's
   contents has committed, so a continuity owner keeps the reader's recorded place in
   the leaving subject and returns them to theirs in the new one.

   `onReadingInput` tells a reader where the user explicitly clicked. It includes
   unfocusable words, which update the reading region without a focus arrival, and a
   control already holding focus, where the browser announces none. A step by Tab is
   an arrival, which a reader hears from `onCurrentLocation` (dom/focus.js) as it hears
   every other. Mechanical returns, programmatic arrivals and scrolling are not
   choices of another passage. Each consumer interprets that target in its own
   domain. */
import { Component, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { browserScrolls, stageOf } from "../dom/arrivals.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { landingBand, nearObserver, shownRect } from "../dom/geometry.js";
import { userScrollport } from "../lib/scroll-range.js";
import {
  closestAcross,
  isElement,
  eachRenderedElement,
  openRoot,
  skipped,
  under,
  renderedUnder,
  renderedParent,
} from "../lib/shadow-tree.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { pageScroller, stopBrowserScroll } from "../dom/scrolling.js";
import { holdReach, reachReadingScroller } from "../dom/reach.js";
import { holdBound } from "./bounds.js";
import { marks } from "../state/kernel-facts.js";
import { authoredScope, focusInPage, inPage, pageDocument } from "./passages.js";
import { deepFocus } from "../dom/focus-targets.js";
import { onCurrentLocation } from "../dom/focus.js";
import { onLanding, onLetGo } from "../dom/focus-layers.js";
import { pressing } from "../dom/press.js";

export type ReadingRegion = {
  id: string;
  host: Element & Partial<Pick<HTMLElement, "offsetWidth">>;
  body: Element;
  subject: string | null;
};
type RegionRegistration = ReadingRegion & {
  scroller: Element | null;
  width: number | null | undefined;
  away: boolean;
};
type RegionTarget = string | ReadingRegion | Element | null | undefined;
export type RegionShift =
  | { region: ReadingRegion; from: Element; to: Element; returned: boolean }
  | { region: null; band: number };
type CompositionTransition = { owner: Element; regions: ReadingRegion[] };
export type ReadingTransition =
  | { phase: "subject"; region: ReadingRegion; previous: string | null }
  | { phase: "shift"; shifted: RegionShift[] }
  | (CompositionTransition &
      (
        | { phase: "before"; retained: boolean }
        | { phase: "after"; cancelled: boolean }
      ));
const regions = new Map<string, RegionRegistration>();
const transitionWatchers: Set<(transition: ReadingTransition) => void> = new Set();

const depthOf = (node: Node) => {
  let depth = 0;
  for (
    let current = node instanceof Element ? node : node.parentElement;
    current;
    current = renderedParent(current)
  )
    depth += 1;
  return depth;
};

const live = <T extends ReadingRegion>(region: T | undefined): region is T =>
  Boolean(region?.host.isConnected && region.body.isConnected);
// The regions each host holds and each body shows, in the order they registered, so a
// question about the regions around a node climbs from it rather than asking each one.
const byHost = new WeakMap<Element, RegionRegistration[]>();
const byBody = new WeakMap<Element, RegionRegistration[]>();
const current = (region: RegionRegistration) =>
  regions.get(region.id) === region && live(region);
function* regionsAround(
  node: Node | null | undefined,
  index: WeakMap<Element, RegionRegistration[]>,
) {
  for (let at = node; at; at = renderedParent(at))
    if (isElement(at))
      for (const region of index.get(at) ?? []) if (current(region)) yield region;
}

// Three questions about a region's visibility, each asked where its cost and answer fit:
// `concealed` reads the page's own attributes alone, so the inventory decides what to
// sample without asking any geometry; `shown` (below) asks whether the browser draws
// the host at all, which a region scrolled out of the window still is; `hidden` asks
// whether the region has bounds to give now, concealed or clipped away entirely.
const CLOSED_DIALOG = "dialog:not([open]):not(:popover-open)";
const concealed = (region: ReadingRegion) =>
  region.host.closest(`[hidden], [aria-hidden='true'], ${CLOSED_DIALOG}`) !== null ||
  region.body.matches("details:not([open])");

const hidden = (region: ReadingRegion) =>
  !live(region) || concealed(region) || shownRect(region.host, new Map()) === null;

const regionRecord = (region: ReadingRegion): ReadingRegion => ({
  id: region.id,
  host: region.host,
  body: region.body,
  subject: region.subject,
});

// The id of the region `name` that `owner` names, whose body is `box` (the header says
// what an id is for). An element with an id names its regions in the page's own
// document for good. A box no such element names, or one in a message's markup, whose
// ids repeat the page's, takes a fresh id that names its region in this document
// alone: the region answers every geometry question and keeps its place while it
// stands, and a replacement document starts it afresh rather than guess which region
// it was.
const THIS_DOCUMENT = `lf-region:${performance.timeOrigin}`;
let unnamed = 0;
const regionId = (owner: Element | null, name: string, box: Element) =>
  owner?.id && authoredScope(box) === pageDocument()
    ? `lf-region:${owner.id}:${name}`
    : `${THIS_DOCUMENT}:${(unnamed += 1)}`;

export function registerReadingRegion({
  id,
  host,
  body,
}: {
  id: string;
  host: Element;
  body: Element;
}) {
  if (typeof id !== "string" || !id)
    throw new Error("leaf: a reading region needs an id");
  if (live(regions.get(id)))
    throw new Error(`leaf: reading region ${id} is already live`);
  const region: RegionRegistration = {
    id,
    host,
    body,
    subject: null,
    scroller: null,
    width: null,
    away: false,
  };
  region.away = concealed(region);
  regions.set(id, region);
  byHost.set(host, [...(byHost.get(host) ?? []), region]);
  byBody.set(body, [...(byBody.get(body) ?? []), region]);
  sizes.observe(host);
  near.observe(body);
  reachReadingScroller(body, true);
  return () => {
    if (regions.get(id) === region) regions.delete(id);
    const onHost = (byHost.get(host) ?? []).filter((other) => other !== region);
    byHost.set(host, onHost);
    if (!onHost.length) sizes.unobserve(host);
    const onBody = (byBody.get(body) ?? []).filter((other) => other !== region);
    byBody.set(body, onBody);
    if (!onBody.length) {
      near.unobserve(body);
      nearby.delete(body);
      reachReadingScroller(body, false);
    }
  };
}

// Announce that a region now shows `subject` (see the header). A region already on
// `subject` does nothing.
function showReadingSubject(region: RegionRegistration, subject: string | null) {
  if (region.subject === subject) return;
  const previous = region.subject;
  region.subject = subject;
  notify({ phase: "subject", region: regionRecord(region), previous });
}

export const readingRegion = (id: string | null | undefined) => {
  const region = id == null ? undefined : regions.get(id);
  return live(region) ? regionRecord(region) : undefined;
};

// The region whose body is `box`, as a box that scrolls names the region it scrolls.
export const readingRegionOfBody = (box: Element | null | undefined) => {
  const region = box ? byBody.get(box)?.find(current) : undefined;
  return region && regionRecord(region);
};

export const readingRegions = () =>
  [...regions.values()].filter(live).map(regionRecord);

// Keep a region in the inventory while an authored disclosure or tab conceals it,
// but never ask its geometry merely to decide whether to sample it.
export const unconcealedReadingRegions = () =>
  [...regions.values()]
    .filter((region) => live(region) && !concealed(region) && !skipped(region.body))
    .map(regionRecord);

// Take the page and every region a landing may move from a scroll the browser drives
// (dom/scrolling.js, `stopBrowserScroll`), before the landing reads where things stand.
export const stopReadingScrolls = () =>
  stopBrowserScroll(
    new Set([pageScroller, ...unconcealedReadingRegions().map(({ body }) => body)]),
  );

// The region whose host is nearest around `node`: the first its climb meets.
const regionAt = (node: Node | null | undefined) =>
  regionsAround(node, byHost).next().value ?? undefined;

export const readingRegionFor = (node: Node | null | undefined) => {
  const region = regionAt(node);
  return region && regionRecord(region);
};

// The region the user is reading in, which the reading keys scroll and continuity
// restores first. Focus answers where it stands on the page or in a region; otherwise
// the user's last press, wheel, touch or arrival does, which is the platform's own rule
// for Space and PageDown: with nothing focused, Chrome scrolls from the node last
// pressed. A click on a pane's words focuses nothing, so without this a pane the user had
// just clicked into was no answer at all, and `d` scrolled a page a full-height workspace keeps
// still. Anything on the page outside every region names the page, which is `undefined`
// here as it is for `readingRegionFor`, and so does the body, where a let-go
// (`releaseFocus`) or a press on nothing puts the user. Anything in the chrome names
// nothing new, so opening a menu leaves the pane the user was reading as the answer.
// A key press is not among them: its target is where focus already stands, which
// arrived as a change where the user is (dom/focus.js, `onCurrentLocation`), or the body,
// which is where a click on words leaves it.
//
// The page's own answer is kept apart from a surface's. A region in the chrome, such as
// the Threads list, answers while it shows; once it has closed, the user is back in the
// page region they acted in last (`pageReadingRegion`), which a surface opened on top of
// it never replaced. A landing in the document asks the page's answer alone, since a
// surface is no part of the document it lands in.
let recentRegionId: string | null = null;
let pageRegionId: string | null = null;
// Chrome can focus body between pointerdown on unfocusable words and pointerup.
// That focus belongs to the same press while it is down (dom/press.js, `pressing`);
// pointerdown has already named its place.
const readingInputReaders: Set<(node: Node) => void> = new Set();
export const onReadingInput = (read: (node: Node) => void) => {
  readingInputReaders.add(read);
  return () => readingInputReaders.delete(read);
};
const readingInput = (node: Node) => {
  for (const read of readingInputReaders) read(node);
};
// The region the reading keys chose, until the user next acts anywhere
// (`chooseReadingRegion`).
let chosenRegionId: string | null = null;
// The element the user last acted on, by the same rule: no region names a box page CSS
// makes scroll, so this says which one they read. A let-go lands on a block they see,
// which may stand outside the box, so it names what they let go of instead.
let actedOn: WeakRef<Element> | null = null;
onLetGo((from) => {
  actedOn = new WeakRef(from);
});
const actedAt = (at: Element, arriving: boolean) => {
  chosenRegionId = null;
  const region = readingRegionFor(at);
  if (region) {
    recentRegionId = region.id;
    if (inPage(region.host)) pageRegionId = region.id;
  } else if (
    inPage(at) &&
    !(arriving && at === document.body && pressing()?.released === false)
  )
    recentRegionId = pageRegionId = null;
  else return;
  actedOn = new WeakRef(at);
};
for (const type of ["pointerdown", "wheel", "touchstart", "click"])
  addEventListener(
    type,
    (event) => {
      const at = event.composedPath()[0];
      if (!(at instanceof Element)) return;
      if (type !== "click") actedAt(at, false);
      else if (event.isTrusted && event instanceof MouseEvent && event.button === 0)
        readingInput(at);
    },
    { capture: true, passive: true },
  );
// An arrival, by whatever route, a move inside a widget's shadow tree included.
onCurrentLocation((node) => {
  if (node) actedAt(node, true);
});
// A landing in the document, which leaves the user at nothing (dom/focus-layers.js,
// `landAtReading`), puts them back in the region of the block it lands on.
onLanding((at) => actedAt(at, true));
export const recentReadingRegion = () => readingRegion(recentRegionId);
// A region hidden from layout — a closed panel's list or a pane in a tab not shown —
// and a closing dialog, though it still draws as it fades, are not where the user reads.
// One scrolled out of the window still is.
const shown = (region: ReadingRegion | undefined) =>
  region?.host.checkVisibility() && !region.host.closest(CLOSED_DIALOG)
    ? region
    : undefined;
// A region the reading keys chose for the user (panel/reading-steps.js, `regionForStep`) is
// the one they acted in, as a wheel there makes it, so a walk goes on from it. It stays the
// keys' choice rather than the user's until the user next acts, which the keys read to
// keep the page ahead of it.
export const chooseReadingRegion = (region: ReadingRegion) => {
  actedAt(region.host, false);
  chosenRegionId = region.id;
  actedOn = null;
};
export const chosenReadingRegion = () => shown(readingRegion(chosenRegionId));
export const pageReadingRegion = () => {
  const at = deepFocus();
  if (focusInPage(at)) return readingRegionFor(at);
  return shown(readingRegion(pageRegionId));
};
export const userReadingRegion = () => {
  const at = deepFocus();
  const region = readingRegionFor(at);
  if (region || focusInPage(at)) return region;
  return shown(recentReadingRegion()) ?? pageReadingRegion();
};

// The element the reading keys start from: the one holding focus, or while the user is at
// nothing the one they last acted on.
export const readingNode = () => {
  const at = deepFocus();
  return at && at !== document.body ? at : (actedOn?.deref() ?? null);
};

// The deepest region whose body actually contains this node. A region's host includes
// its frame furniture so focus there can still select the region for reading commands;
// geometry that must contain the node itself instead walks outward to the body it lives
// in. Keep that containment walk shared with scrollerFor so placement and travel cannot
// disagree about which reading box holds a control.
export const containingReadingRegionFor = (node: Node | null | undefined) => {
  let region = regionAt(node);
  while (region) {
    if (renderedUnder(node, region.body)) return regionRecord(region);
    region = regionAt(renderedParent(region.host));
  }
  return undefined;
};

const asRegion = (regionOrNode: RegionTarget) => {
  if (typeof regionOrNode === "string") return regions.get(regionOrNode);
  if (!regionOrNode) return undefined;
  const named = regions.get(regionOrNode.id);
  if (named || !(regionOrNode instanceof Element)) return named;
  const containing = readingRegionFor(regionOrNode);
  return containing ? regions.get(containing.id) : undefined;
};

const scrolls = (box: Element) => userScrollport(getComputedStyle(box).overflowY);

// "bounded" when the region's own body scrolls, "flow" when something outside it does.
export const regionScrollBehavior = (regionOrNode: RegionTarget) => {
  const region = asRegion(regionOrNode);
  return region &&
    live(region) &&
    !concealed(region) &&
    !skipped(region.body) &&
    scrolls(region.body)
    ? "bounded"
    : "flow";
};

export function effectiveScroller(regionOrNode: RegionTarget): Element {
  const region = asRegion(regionOrNode);
  if (!region) return pageScroller;
  if (regionScrollBehavior(region) === "bounded") return region.body;
  const containing = [...regionsAround(region.host, byBody)]
    .filter((candidate) => candidate !== region)
    .sort((a, b) => depthOf(b.host) - depthOf(a.host))[0];
  return containing ? effectiveScroller(containing) : pageScroller;
}

// Which box scrolls a given element, for anything that has to name its scroller rather
// than search for one. The document's for everything the document holds — and the
// panel's own list for a widget an agent put in a reply, which is scrolled by that and
// by nothing else. A drag naming the wrong one sits at the edge waiting for a scroll
// that never comes. The list answers here as any region does: the panel's view holds
// its own region (`PresentView`, `panel/panel-view.ts`).
export const scrollerFor = (el: Node | null | undefined) => {
  const region = containingReadingRegionFor(el);
  return region ? effectiveScroller(region) : pageScroller;
};

export function shownRegionBounds(regionOrNode: RegionTarget) {
  const region = asRegion(regionOrNode);
  if (!region || hidden(region)) return null;
  return shownRect(region.body, new Map());
}

export function watchReadingRegionTransitions(
  listener: (transition: ReadingTransition) => void,
) {
  transitionWatchers.add(listener);
  return () => transitionWatchers.delete(listener);
}

const notify = (detail: ReadingTransition) => {
  for (const listener of transitionWatchers) listener(detail);
};

const compositionTransitions = new Map<Element, CompositionTransition>();

export async function preserveReadingRegions(owner: Element, change: () => unknown) {
  const transition = {
    owner,
    regions: readingRegions().filter((region) => under(region.host, owner)),
  };
  // A second choice can supersede an unfinished layout. Its intermediate geometry
  // must not overwrite the reading captured before the first choice.
  notify({
    ...transition,
    phase: "before",
    retained: compositionTransitions.has(owner),
  });
  compositionTransitions.set(owner, transition);
  const releaseReach = holdReach(owner);
  let completed = false;
  try {
    await change();
    completed = true;
  } finally {
    if (compositionTransitions.get(owner) === transition) {
      compositionTransitions.delete(owner);
      notify({
        ...transition,
        phase: "after",
        cancelled: !completed || !owner.isConnected,
      });
      releaseReach();
    }
  }
}

// Whether a region is scrolled by the box last seen for it, at the width last seen.
const asSeen = (
  region: RegionRegistration,
  scroller: Element,
  width: number | undefined,
) => region.scroller === scroller && region.width === width;
let viewportHeight = innerHeight;

// The page's width and the top of its landing band as last seen, or null before the
// first delivery. The page needs no registration: the root is always there, and its
// size changes only with the window's.
let pageSeen: ReturnType<typeof pageGeometry> | null = null;
const pageGeometry = () => ({
  width: pageScroller.clientWidth,
  band: landingBand(pageScroller)?.top ?? 0,
});
// A band that moves with the window's width shifts the page. One that moves without
// it, as a page tab strip arriving does (`--lf-root-headers`, dom/root-headers.js), comes with
// the content that moved it, whose owner keeps the reader's place across it, so it is
// taken as seen wherever it is read: no size need change with it, and left unseen it
// would read as unsettled, recording nothing, until the window next changed.
const pageMoved = (now = pageGeometry()) => {
  if (pageSeen === null) return false;
  if (now.width !== pageSeen.width) return true;
  pageSeen = now;
  return false;
};

// Whether the page and every region near the window stand as last seen. A layout that
// has handed a region to another scroller or rewrapped it or the page, before the
// observer below has announced it, is not a place to record the user's position in: the
// words have already moved under the reader (a flow page clamps as its content leaves),
// and the restore the announcement brings would return them to that moved place. A
// region hidden from layout shows no words to move, and measuring one in skipped content
// would lay out what it skips. A region more than a screen from the window
// (`nearObserver`, dom/geometry.js) is left out too: changing below the window it moves
// no word on screen, and above it scroll anchoring holds them still, so the place reads
// the same before the announcement as after, and the question costs what the window
// shows rather than what the page holds. The observer watches each region's body, where
// its words stand.
//
// The observer hears a jump a frame late, so the regions around each node in `at` are
// asked too: those whose body holds the node, and the nearest whose host does, as a
// pane's does its header. A record names the box it reads and the place the user stands,
// which a jump may have brought from far away as it changed.
//
// A region that stands otherwise than last seen with no size change to announce it, as a
// body whose overflow a class turns off, is read again before the next frame paints,
// which announces it, so a record waits for that rather than for some box to resize.
const nearby = new Set<Element>();
// An entry can arrive for a body whose last region has let go of it, as Firefox and
// WebKit deliver one queued before the body was unobserved.
const near = nearObserver((entries) => {
  for (const { target, isIntersecting } of entries)
    if (isIntersecting && byBody.get(target)?.length) nearby.add(target);
    else nearby.delete(target);
});
const unannounced = new Set<RegionRegistration>();
let announcing = 0;
export function regionsSettled(at: Iterable<Node | null | undefined> = []) {
  if (viewportHeight !== innerHeight || pageMoved()) return false;
  const asked = new Set<RegionRegistration | undefined>();
  const moved = (region: RegionRegistration | undefined) => {
    if (asked.has(region)) return false;
    asked.add(region);
    if (
      !region ||
      !current(region) ||
      !region.scroller ||
      !shown(region) ||
      asSeen(region, effectiveScroller(region), region.host.offsetWidth)
    )
      return false;
    unannounced.add(region);
    announcing ||= nextRender(() => {
      announcing = 0;
      const owed = [...unannounced];
      unannounced.clear();
      measureRegions(owed);
    });
    return true;
  };
  const around = [...at].flatMap((node) => [
    ...regionsAround(node, byBody),
    regionAt(node),
  ]);
  const shownNear = [...nearby].flatMap((body) => byBody.get(body) ?? []);
  return [...shownNear, ...around].filter(moved).length === 0;
}

// Each shown region's scroller and width as last seen, and the page's geometry, so a
// size change that hands a region to a different scroller, or rewraps it or the page, is
// announced once, after layout has produced it. A delivery reads again the regions whose
// hosts it names and those near the window, so a change near the window that resized no
// host, as a pane's overflow turning off at a breakpoint, is announced with the layout
// that came with it. A region that changed scroller has every region its body draws read
// with it, since those take their scroller from it, and one handoff is announced as one
// shift. Every shown region is read again where the window's height changed, which can
// hand one over too. A hidden region keeps what was last seen of it and is compared again
// once it shows. Read on the observer's delivery, which follows layout; nothing here
// writes a box it observes.
function measureRegions(asked: readonly RegionRegistration[] | null) {
  const viewportChanged = viewportHeight !== innerHeight;
  const focus = innerHeight < viewportHeight ? deepFocus() : null;
  viewportHeight = innerHeight;
  const shifted: RegionShift[] = [];
  const read = new Set<RegionRegistration>();
  // Reads `region` again, and says whether it changed scroller.
  const measure = (region: RegionRegistration) => {
    if (read.has(region) || !current(region) || !shown(region)) return false;
    read.add(region);
    const scroller = effectiveScroller(region);
    const width = region.host.offsetWidth;
    // A region concealed when last measured, as a closed disclosure's, returns: its
    // words stood in no scroller meanwhile, though one carried its box. One concealed
    // when it registered returns too, where it scrolls: it may have a place to take.
    const away = concealed(region);
    const handed = region.scroller !== null && region.scroller !== scroller;
    if (
      region.scroller
        ? !asSeen(region, scroller, width) ||
          (focus && renderedUnder(focus, region.body) && !browserScrolls(scroller))
        : region.away && !away && scroller === region.body
    )
      shifted.push({
        region: regionRecord(region),
        from: region.scroller ?? scroller,
        to: scroller,
        returned: Boolean(region.away) && !away,
      });
    region.scroller = scroller;
    region.width = width;
    region.away = away;
    return handed;
  };
  // The regions whose bodies `body` draws, slotted ones and those in stages included, as
  // `effectiveScroller` climbs to it. A box this delivery has walked already, as the body
  // of a handoff inside this one, is not walked again.
  const walked = new Set<Element>();
  const inside = (body: Element) => {
    const found: RegionRegistration[] = [];
    const visit = (node: Element) => {
      walked.add(node);
      eachRenderedElement(
        node,
        (child) => {
          if (walked.has(child)) return;
          found.push(...(byBody.get(child) ?? []));
          visit(child);
        },
        stagedRoot,
      );
    };
    visit(body);
    return found;
  };
  if (viewportChanged || !asked) for (const region of regions.values()) measure(region);
  else {
    // A region `measure` read already answers that it changed nothing, so a region a
    // walk found is not walked from again.
    for (const region of [
      ...asked,
      ...[...nearby].flatMap((body) => byBody.get(body) ?? []),
    ])
      if (measure(region)) for (const inner of inside(region.body)) measure(inner);
  }
  const now = pageGeometry();
  const previousPage = pageSeen;
  if (pageMoved(now) && previousPage)
    shifted.push({ region: null, band: now.band - previousPage.band });
  pageSeen = now;
  if (shifted.length) notify({ phase: "shift", shifted });
}
const stagedRoot = (host: Element) => stageOf(host) ?? openRoot(host);
const sizes = sizeObserver((entries) =>
  measureRegions(entries.flatMap(({ target }) => byHost.get(target) ?? [])),
);
sizes.observe(pageScroller);
// A flowing region need not resize when only the window's height changes.
// Share the observer's comparison so one reflow produces one shift reading.
addEventListener("resize", () => nextRender(() => measureRegions(null)), {
  passive: true,
});

// A region a view draws (the header), held from where its box stands as the Mount
// starts, and again whenever its name changes. The view draws each region's mark
// (`asReadingRegion`), so a box's climb meets the marks of the regions around it
// whichever of their mounts starts first:
//
// - The host is the nearest box around the body that names the region, or the body
//   where none does. The climb stops at a box that is another region's body: a region's
//   host stands inside the region that holds it, so a host further out names some other
//   widget's region of the same name.
// - The region is named after the nearest element with an id, the host itself or one
//   around it, so a pane's region keeps its id whichever body the pane holds, and a
//   widget's regions are named after the widget wherever it stands, a shadow tree
//   included.
// - A name a standing box already holds under that element is no refusal: the later
//   box is a region under an id of this document alone, and keeps that id while it
//   stands. Each answers for what it scrolls, and only the earlier one's place is found
//   again in a replacement document.
// - A box with no name scrolls without being a region: reach paints its edges and CSS
//   reads its mark.
const BODY = PAGE_PAINT_ATTRIBUTE.scrollSurface;
const HOST = PAGE_PAINT_ATTRIBUTE.scrollHost;
const BOUND = marks.bound.attribute;
// The id of the region `name` that `owner` names, or one of this document alone where a
// standing box already holds that one.
const freeRegionId = (owner: Element | null, name: string, body: Element) => {
  const named = regionId(owner, name, body);
  return live(regions.get(named)) ? regionId(null, name, body) : named;
};
function holdRegion(body: Element, name: string) {
  if (!name) return null;
  let host = body;
  for (let at = renderedParent(body); at; at = renderedParent(at)) {
    if (at.getAttribute(HOST) === name) host = at;
    if (host === at || at.getAttribute(BODY)) break;
  }
  const id = freeRegionId(closestAcross(host, "[id]"), name, body);
  const stop = registerReadingRegion({ id, host, body });
  return { region: regions.get(id)!, stop };
}

type RegionArgs = Parameters<typeof ReadingRegion>[0];

/** Holds the box `asReadingRegion` marks as a reading region under a name, and
 *  announces the subject the region shows, no subject where the view names none. It
 *  holds a box its view bounds as bounds.js says. It needs no service, so it starts as
 *  the box is drawn (`beforeCommit`), before the page paints it, rather than waiting for
 *  a provider above the view to be built: a log bounded at its end then never shows its
 *  first entries before its newest. */
export const ReadingRegion = Mount.make(
  "leaf/ReadingRegion",
  {
    args: {
      name: Schema.String,
      subject: Schema.optional(Schema.NullOr(Schema.String)),
      bound: Schema.optional(Schema.String),
    },
    beforeCommit: true,
  },
  // Any element: the `ReadingRegions` part puts it on the host-neutral builder, whose
  // node is `unknown`.
  (node: unknown, _initial, changes) => {
    const body = node as Element;
    let held: { name: string; hold: ReturnType<typeof holdRegion> } | null = null;
    // A box its view bounds is the region `bound`, held afresh as its bound changes.
    // Each hold takes an id no standing region holds, and keeps it whichever box
    // scrolls the bound while it lasts.
    let bounded: { bound: string; stop: () => void } | null = null;
    const boundRegion = () => {
      const id = freeRegionId(body, "bound", body);
      return (box: Element) => registerReadingRegion({ id, host: body, body: box });
    };
    return Stream.runForEach(changes, ({ name, subject, bound }) =>
      Effect.sync(() => {
        if (held?.name !== name) {
          held?.hold?.stop();
          held = { name, hold: holdRegion(body, name) };
        }
        if (held.hold) showReadingSubject(held.hold.region, subject ?? null);
        if (bounded?.bound !== bound) {
          bounded?.stop();
          bounded =
            bound === undefined
              ? null
              : { bound, stop: holdBound(body, bound, boundRegion()) };
        }
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          held?.hold?.stop();
          bounded?.stop();
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);

/** The region an element's drawn attributes state, as a tree that draws authored
 *  elements passes it to `ReadingRegion`: the name its `data-lf-scroll` gives it and
 *  the bound it has, or none where they neither name a region nor bound it. */
export const regionArgs = (
  attrs: Readonly<Record<string, string>>,
): RegionArgs | undefined => {
  const name = attrs[BODY];
  const bound = attrs[BOUND];
  if (bound !== undefined) return { name: name ?? "", bound };
  return name ? { name } : undefined;
};

/** Makes a box scroll a reading region named `name` for as long as it stands (the
 *  header): Leaf keeps the reader's place in it across revisions, lands in it, and
 *  paints its edges. An empty `name` marks a box that scrolls without being a region:
 *  Leaf paints its edges alone, and without a `bound` the box takes no Mount for it.
 *  `subject` names what the region shows, once the draw that shows it has committed.
 *  `bound`, `start` or `end`, bounds the box as the registry's `bound` does a widget.
 *  Apply it as `h.div.pipe(asReadingRegion({ name }))`; a box that carries a mount of
 *  its own holds its region through `ReadingRegions`. */
export const asReadingRegion =
  (args: RegionArgs) =>
  <B extends View.ElementBuilder<any, any, any, any, any>>(box: B) =>
    args.name || args.bound !== undefined
      ? box.attr(BODY, args.name).attr(BOUND, args.bound).onMount(ReadingRegion(args))
      : box.attr(BODY, "");

/** `asReadingRegion` for a box that carries a mount of its own: the `region` part
 *  holds the region from a layer of the box this component owns, so the region comes
 *  and goes with the part while the box's own mount runs on. */
export const ReadingRegions = Html.component({
  name: "leaf/ReadingRegions",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  parts: (p) => ({
    region: p.part((box, args: RegionArgs) => box.pipe(asReadingRegion(args))),
  }),
});
