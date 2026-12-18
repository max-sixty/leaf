/* What tests/browser/navigation/test_reading_place.py does inside the page: readings
   of the reader's place (readings/reading-place.ts), the landings that bring a target
   clear of what covers it (readings/landing-scroll.ts), and the history entries a
   navigation leaves. A reading taken in the same task as the change it follows is one
   function here, since a frame between them is what the test rules out. */
import {
  alreadyShown,
  blocksOnScreen,
  capturePlace,
  effectiveScroller,
  fitsWhole,
  holdUserPlace,
  landingBand,
  pageRange,
  readingBlock,
  readingRegionFor,
  regionScrollBehavior,
  registerReadingRegion,
  reloadAt,
  replaceEntry,
  restorePlace,
  scrollAxes,
  scrollersOf,
  seenRect,
  shownBox,
  unconcealedReadingRegions,
} from "/runtime/check-api.js";
import { scrollIntoView, shownWindow } from "/runtime/widget-api.js";
import { landOn, band as pageBand } from "./landing.js";

type Region = NonNullable<ReturnType<typeof readingRegionFor>>;
type Place = NonNullable<ReturnType<typeof capturePlace>>;

const find = <T extends Element = HTMLElement>(selector: string): T => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`nothing on the page matches ${selector}`);
  return element;
};
const bandOf = (box: Element) => {
  const band = landingBand(box);
  if (!band) throw new Error("the box has no landing band");
  return { top: band.top, bottom: band.bottom };
};
const seenHeight = (target: Element) => {
  const seen = seenRect(target, new Map());
  return seen ? Math.round(seen.bottom - seen.top) : 0;
};

/** The reading region `within` stands in, or the page's with none given. */
const regionOf = (within?: Element): Region | null => {
  if (!within) return null;
  const region = readingRegionFor(within);
  if (!region) throw new Error("the element stands in no reading region");
  return region;
};

/** The id of the block the reader is on, in the region `within` stands in or the
 *  page's; null where the reading finds none, "" for one with no id. */
export function blockRead(within?: Element): string | null {
  return readingBlock(regionOf(within))?.id ?? null;
}

/** The id of each block a reading of the screen finds, in the region `within` stands
 *  in or the page's. */
export function blocksOnScreenRead(within?: Element): string[] {
  return [...blocksOnScreen(regionOf(within))].map(([block]) => block.id);
}

/** The reader's place in the region `within` stands in or the page's: the block it is
 *  on and the words it quotes, null where it names none. */
export function placeRead(within?: Element): {
  block: string | null;
  quote: string | null;
} {
  const region = regionOf(within);
  return {
    block: readingBlock(region)?.id ?? null,
    quote: capturePlace(region)?.quote ?? null,
  };
}

/** Jump the page to `target` and read the reader's place in the same task, before the
 *  browser lays the page out again. */
export function jumpThenRead(target: Element): {
  block: string | null;
  quote: string | null;
} {
  scrollTo({ top: target.getBoundingClientRect().top + scrollY, behavior: "instant" });
  return placeRead();
}

/** Move `moved` by `transform`, tell the page from the box holding it that the layout
 *  there changed with no size changing (`lf-layout`), and read the blocks on screen in
 *  the same task. */
export function relayoutThenRead(moved: HTMLElement, transform: string): string[] {
  moved.style.transform = transform;
  const area = moved.parentElement;
  if (!area) throw new Error("the moved element stands in no box");
  area.dispatchEvent(new CustomEvent("lf-layout", { bubbles: true, composed: true }));
  return blocksOnScreenRead();
}

let noted: Place | null = null;

/** Note the reader's place on the page, as a checkpoint does: the datum it names, the
 *  words it quotes, and the top of the datum's element in the window, each null where
 *  it has none. */
export function notePlace(): {
  datum: string | null;
  quote: string | null;
  datumTop: number | null;
} {
  const place = capturePlace();
  noted = place;
  const datum = place?.datum ?? null;
  return {
    datum,
    quote: place?.quote ?? null,
    datumTop: datum
      ? (document.getElementById(datum)?.getBoundingClientRect().top ?? null)
      : null,
  };
}

/** Restore the place `notePlace` noted, as a checkpoint read back from storage does:
 *  serialized, so no live node stands in for what it names. */
export function restoreNotedPlace(): void {
  if (!noted) throw new Error("no place was noted");
  restorePlace(JSON.parse(JSON.stringify(noted)) as Place);
}

let away: { box: HTMLElement; place: Place | null; region: Region } | null = null;

/** Note the reader's place in `box`'s reading region, then scroll `box` to its end. */
export function scrollAwayFrom(box: HTMLElement): void {
  const region = regionOf(box);
  if (!region) throw new Error("the box stands in no reading region");
  away = { box, place: capturePlace(region), region };
  box.scrollTop = box.scrollHeight;
}

/** Restore the place `scrollAwayFrom` noted as its box next resizes, in the resize's
 *  own delivery, after its native scroll, and read in that microtask where the box
 *  stands and whether it says more lies below it (`data-lf-more-below`). */
export function restoreAsTheBoxResizes(): Promise<{ top: number; more: boolean }> {
  if (!away) throw new Error("no box was scrolled away from");
  const { box, place, region } = away;
  return new Promise((resolve) => {
    let started = false;
    const observer = new ResizeObserver(() => {
      if (!started) {
        requestAnimationFrame(() => {
          started = true;
          box.style.height = "220px";
        });
        return;
      }
      restorePlace(place, region);
      queueMicrotask(() => {
        observer.disconnect();
        resolve({ top: box.scrollTop, more: box.hasAttribute("data-lf-more-below") });
      });
    });
    observer.observe(box);
  });
}

/** How the reading regions read `body`: whether it scrolls on its own ("bounded") or
 *  with the page ("flow"), which box scrolls it, and whether the regions a reading of
 *  the screen samples list it. */
export function regionReading(body: Element): {
  behavior: "bounded" | "flow";
  scroller: "body" | "page";
  listed: boolean;
} {
  return {
    behavior: regionScrollBehavior(body),
    scroller: effectiveScroller(body) === body ? "body" : "page",
    listed: unconcealedReadingRegions().some((region) => region.body === body),
  };
}

/** Bring line `line` of the text document `pre` holds to the top of `pre`'s landing
 *  band, and say whether the browser draws the document's first line. */
export function lineToTop(pre: Element, line: number): boolean {
  const rows = pre.querySelectorAll(".lf-text-document-run > div");
  const row = rows[line];
  if (!row) throw new Error(`the document draws no line ${line}`);
  pre.scrollTop += row.getBoundingClientRect().top - bandOf(pre).top;
  return Boolean(rows[0]?.checkVisibility({ contentVisibilityAuto: true }));
}

/** Restore a checkpoint naming `section` and, with `quote`, its `words`, then conceal
 *  the section by `conceal` ("display" or "visibility") and restore it again from
 *  800px down: where the landmark stood after the first (`visible`), the band's top it
 *  should stand at, and the page's scroll before and after the second. */
export function restoreConcealed(
  section: HTMLElement,
  words: string,
  conceal: "display" | "visibility",
  quote: boolean,
): { visible: number; band: number; before: number; after: number } {
  // A checkpoint holding only the fields a restore reads.
  const place = (quote
    ? { element: section.id, elementTop: 0, quote: words, quoteTop: 0 }
    : { element: section.id, elementTop: 0 }) satisfies Partial<Place> as Place;
  restorePlace(place);
  const range = document.createRange();
  const first = section.firstElementChild;
  if (!first) throw new Error(`#${section.id} holds nothing`);
  range.selectNodeContents(first);
  const visible = quote ? range.getBoundingClientRect().top : shownBox(section).top;
  const band = pageBand().top;
  if (conceal === "display") section.style.display = "none";
  else section.style.visibility = "hidden";
  scrollTo({ top: 800, behavior: "instant" });
  const before = scrollY;
  restorePlace(place);
  return { visible, band, before, after: scrollY };
}

/** Whether the opening of `target` clears the landing band of `scroller`, or the
 *  page's with none: at the band's top less its scroll margin with `exact`, or within
 *  that margin of it. */
export function aligned(
  target: string,
  scroller: string | null,
  exact: boolean,
): boolean {
  const item = find(target);
  const box = scroller ? find(scroller) : document.scrollingElement;
  if (!box) throw new Error("the page has no scroller");
  const offset = shownBox(item).top - bandOf(box).top;
  const margin = Number.parseFloat(getComputedStyle(item).scrollMarginTop) || 0;
  return exact ? Math.abs(offset - margin) < 2 : offset > -2 && offset < margin + 2;
}

// The cases of `test_a_nearest_landing_asks_whether_its_box_is_already_shown`: each
// lands one box of its page nearest, from where the window shows the box, and reads
// in the task that lands it.

/** From 100px down, land `#fixed`, a box fixed in the window: where the page stands. */
export function landFixed(): number {
  scrollTo({ top: 100, behavior: "instant" });
  landOn(find("#fixed"));
  return scrollY;
}

/** From the page's top, land `#carried`, fixed against a transformed box the page
 *  carries: its top before, its foot and the page's scroll after, whether the user then
 *  sees it, and the foot of the page's band. */
export function landCarried() {
  scrollTo({ top: 0, behavior: "instant" });
  const carried = find("#carried");
  const before = carried.getBoundingClientRect().top;
  landOn(carried);
  return {
    before,
    bottom: carried.getBoundingClientRect().bottom,
    y: scrollY,
    seen: seenRect(carried, new Map()) !== null,
    band: pageBand().bottom,
  };
}

/** Bring `#box`, then `#tall`, 30px into the window's foot, reading of each whether it
 *  fits whole and whether it already shows, then land `#tall`: whether it then shows,
 *  its top, and the top of the page's band. */
export function landPartlyShown() {
  const partly = (node: Element): [boolean, boolean] => {
    scrollBy({
      top: node.getBoundingClientRect().top - (shownWindow().bottom - 30),
      behavior: "instant",
    });
    return [fitsWhole(node), alreadyShown(node)];
  };
  const tall = find("#tall");
  const readings = [partly(find("#box")), partly(tall)];
  landOn(tall);
  return {
    readings,
    landed: alreadyShown(tall),
    top: tall.getBoundingClientRect().top,
    band: pageBand().top,
  };
}

/** With `#pane` 200px above the window's foot, land `#whole`, which it holds whole:
 *  whether it showed and its foot before, then the same after, and the foot of the
 *  page's band. */
export function landWholeInPane() {
  const pane = find("#pane");
  const box = find("#whole");
  scrollBy({
    top: pane.getBoundingClientRect().top - (innerHeight - 200),
    behavior: "instant",
  });
  const before = {
    shown: alreadyShown(box),
    bottom: box.getBoundingClientRect().bottom,
  };
  landOn(box);
  return {
    before,
    after: alreadyShown(box),
    bottom: box.getBoundingClientRect().bottom,
    band: pageBand().bottom,
  };
}

/** With `#short-pane` 100px above the band's top, land `#long`, longer than the pane:
 *  whether it showed, how much of it the user saw and its top before, then the pane's
 *  scroll, what the user sees, its top and whether it shows after. */
export function landLongerThanPane() {
  const pane = find("#short-pane");
  const box = find("#long");
  scrollBy({
    top: pane.getBoundingClientRect().top - (pageBand().top - 100),
    behavior: "instant",
  });
  const before = {
    shown: alreadyShown(box),
    seen: seenHeight(box),
    top: Math.round(box.getBoundingClientRect().top),
  };
  landOn(box);
  return {
    before,
    pane: pane.scrollTop,
    seen: seenHeight(box),
    top: Math.round(box.getBoundingClientRect().top),
    after: alreadyShown(box),
  };
}

/** Stand `#edge` 4px from the window's right edge, which no scroll reaches, and
 *  focus it: that gap, the room its ring keeps (`scroll-margin-right`), how far the
 *  page scrolls across, and whether it shows. */
export function ringAtUnreachableEdge() {
  const edge = find("#edge");
  const root = document.documentElement;
  scrollBy({ top: edge.getBoundingClientRect().top - 300, behavior: "instant" });
  edge.style.left = `${root.clientWidth - 4 - edge.getBoundingClientRect().right}px`;
  edge.focus();
  return {
    gap: root.clientWidth - edge.getBoundingClientRect().right,
    room: Number.parseFloat(getComputedStyle(edge).scrollMarginRight),
    across: root.scrollWidth - root.clientWidth,
    shown: alreadyShown(edge),
  };
}

/** Widen the page past the window and focus `#pinned`, fixed 4px from its right
 *  edge: that gap, how far the page scrolls across, and whether it shows. */
export function ringPastFixedBox() {
  const pinned = find("#pinned");
  const root = document.documentElement;
  const wide = document.createElement("div");
  wide.style.cssText = "width:calc(100vw + 200px);height:1px";
  document.body.append(wide);
  pinned.focus();
  const reading = {
    gap: root.clientWidth - pinned.getBoundingClientRect().right,
    across: root.scrollWidth - root.clientWidth,
    shown: alreadyShown(pinned),
  };
  pinned.blur();
  wide.remove();
  return reading;
}

/** Focus a box with a negative scroll margin whose foot stands 2px past the foot of
 *  the page's band, beside the panel, and land it: the margin, the band's foot, the
 *  window's height, the box's foot, whether the user sees it whole, whether it shows,
 *  and how far the landing moved the page. */
export function landBesideThePanel() {
  const band = pageBand();
  const stuck = document.createElement("button");
  stuck.textContent = "Stuck";
  stuck.style.cssText =
    "position:absolute;left:20px;width:80px;height:30px;margin:0;scroll-margin-top:-12px";
  document.body.append(stuck);
  stuck.style.top = `${scrollY + band.bottom + 2 - 30}px`;
  stuck.focus({ preventScroll: true });
  const box = stuck.getBoundingClientRect();
  const seen = seenRect(stuck, new Map());
  const margin = Number.parseFloat(getComputedStyle(stuck).scrollMarginTop);
  const y = scrollY;
  const shown = alreadyShown(stuck);
  landOn(stuck);
  const moved = scrollY - y;
  stuck.remove();
  return {
    margin,
    band: band.bottom,
    vh: innerHeight,
    bottom: box.bottom,
    whole: seen !== null && seen.top <= box.top && seen.bottom >= box.bottom,
    shown,
    moved,
  };
}

/** Focus `#row`, the first row of a clipping group standing 4px below the band's top,
 *  and land it: the room its ring keeps, whether it shows, and how far the landing
 *  moved the page. */
export function landInClippingGroup() {
  const group = find("#group");
  const row = find("#row");
  row.focus({ preventScroll: true });
  const band = pageBand();
  scrollBy({
    top: group.getBoundingClientRect().top - (band.top + 4),
    behavior: "instant",
  });
  const y = scrollY;
  const shown = alreadyShown(row);
  landOn(row);
  return {
    room: Number.parseFloat(getComputedStyle(row).scrollMarginTop),
    shown,
    moved: scrollY - y,
  };
}

/** Focus `#mirrored`, 4px inside the edge of a mirrored pane it can scroll toward,
 *  and land it: its gap and whether it showed before, then its gap, the pane's
 *  scroll, whether it shows, and the room its ring keeps. */
export function landInMirroredPane() {
  const pane = find("#mirror");
  const button = find("#mirrored");
  scrollBy({ top: pane.getBoundingClientRect().top - 300, behavior: "instant" });
  button.focus({ preventScroll: true });
  const gap = () =>
    button.getBoundingClientRect().left - pane.getBoundingClientRect().left;
  const before = { gap: gap(), shown: alreadyShown(button) };
  landOn(button);
  return {
    before,
    gap: gap(),
    scrolled: pane.scrollLeft,
    shown: alreadyShown(button),
    room: Number.parseFloat(getComputedStyle(button).scrollMarginRight),
  };
}

/** Land the closing edge of `target` (`block: "end"`) through each box around it:
 *  its foot and height, and the landing band and scroll of each box `boxes` names,
 *  then the page's band. */
export function landEnd(target: Element, boxes: readonly string[]) {
  scrollIntoView(target, { block: "end", behavior: "instant" });
  const { bottom, height } = target.getBoundingClientRect();
  const around = boxes.map((selector) => find(selector));
  return {
    ending: bottom,
    height,
    bands: [...around.map(bandOf), pageBand()],
    offsets: around.map((box) => box.scrollTop),
  };
}

const ownScrollers = (target: Element) =>
  [...scrollersOf(target)].filter((box) => box !== document.scrollingElement);
const entry = () => [
  history.length,
  navigation.currentEntry?.key ?? null,
  location.href,
];

/** Scroll each box around `target` but the page 13px across and focus it without a
 *  scroll: its top, the window's height, how each box's vertical axis moves the
 *  window's, each box's scroll, and the history entry. */
export function scrollAcrossAndFocus(target: HTMLElement) {
  const boxes = ownScrollers(target);
  for (const box of boxes) box.scrollLeft = 13;
  target.focus({ preventScroll: true });
  return {
    top: target.getBoundingClientRect().top,
    height: innerHeight,
    axes: boxes.map((box) => scrollAxes(box).y.y),
    offsets: boxes.map((box) => [box.scrollLeft, box.scrollTop]),
    history: entry(),
  };
}

/** Land `target` by `block`, as Leaf lands a destination. */
export function landBy(target: Element, block: ScrollLogicalPosition): void {
  scrollIntoView(target, { block, behavior: "instant" });
}

/** Where `target` stands and the page's band, each box around `target` but the page's
 *  scroll, and the history entry. */
export function landingRead(target: Element) {
  const { top, bottom } = target.getBoundingClientRect();
  return {
    rect: { top, bottom },
    band: pageBand(),
    offsets: ownScrollers(target).map((box) => [box.scrollLeft, box.scrollTop]),
    history: entry(),
  };
}

/** The words the page's own reading of the selection finds (`pageRange`), or null
 *  with nothing selected. */
export function selectedWords(): string | null {
  const selection = getSelection();
  return selection?.rangeCount ? (pageRange(selection)?.toString() ?? null) : null;
}

/** Whether the page's reading of the selection finds `words`. */
export function selects(words: string): boolean {
  return selectedWords() === words;
}

/** Start a navigation to `#slow` that never ends, ask for a rename to `#renamed`
 *  meanwhile, then navigate to `#other`, and wait for both navigations to end. */
export async function renameDuringNavigation(): Promise<void> {
  navigation.addEventListener("navigate", (event) => {
    if (event.destination.url.endsWith("#slow"))
      event.intercept({ handler: () => new Promise(() => {}) });
  });
  const slow = navigation.navigate("#slow");
  replaceEntry(new URL("#renamed", location.href));
  // The rename waits on the slow navigation, which the next one aborts before it
  // finishes.
  await navigation.navigate("#other").finished;
  await slow.finished.catch(() => {});
}

/** Start a push navigation that never ends, then, in a later task, reload at the
 *  page's address marked as revision `revision`, as a revision's reload does. */
export function reloadDuringNavigation(revision: string): void {
  navigation.addEventListener("navigate", (event) => {
    if (event.navigationType === "push")
      event.intercept({ handler: () => new Promise(() => {}) });
  });
  navigation.navigate("#slow").finished.catch(() => {});
  const url = new URL(location.href);
  url.searchParams.set("_leaf-revision", revision);
  setTimeout(() => reloadAt(url));
}

/** Scroll a box to 200px, take it off the page, grow what it holds while it is away,
 *  and put it back with focus inside it, as a reading region Leaf holds the user's
 *  place in; then scroll it to 260px, as the reader's first scroll there, and let the
 *  hold go: where the box then stands. */
export async function putBoxBack(): Promise<number> {
  const box = document.createElement("div");
  box.style.cssText = "height: 90px; width: 150px; overflow: auto";
  box.innerHTML = '<p style="height: 1000px; margin: 0"><button>Reader</button></p>';
  find("section").append(box);
  const scrolled = (top: number) => {
    const ended = new Promise((resolve) =>
      box.addEventListener("scrollend", resolve, { once: true }),
    );
    box.scrollTop = top;
    return ended;
  };
  await scrolled(200);
  box.remove();
  await Promise.resolve();
  const words = box.querySelector("p");
  const reader = box.querySelector("button");
  if (!words || !reader) throw new Error("the box lost what it holds");
  words.style.height = "1500px";
  find("aside").append(box);
  reader.focus({ preventScroll: true });
  const stop = registerReadingRegion({ id: "returned-box", body: box, host: box });
  const release = holdUserPlace();
  await scrolled(260);
  release();
  const top = box.scrollTop;
  stop();
  return top;
}
