/* What the render-check tests, in tests/e2e/browser/check/ and
   tests/journeys/test_render_check.py, do inside the page. */
import { readViewChecks } from "/probes/view.js";
import {
  attachApplicationPresentation,
  capturePlace,
  focused,
  placeNode,
  readAtom,
  readingRegions,
  SAY_BOX,
  seenRect,
  THREAD,
  validationWidgetStates,
  widgetRegion,
} from "/runtime/check-api.js";
import { closestAcross, drawnElements } from "/runtime/lib/shadow-tree.js";
import { afterPresentation, frameFor } from "/runtime/widget-api.js";
import { layoutChanged, nextPass } from "../../dev/leaf_dev/in_page/layout_passes.js";
import { availableCommands } from "./keyboard.js";

const scrollers = () =>
  new Set([
    document.scrollingElement ?? document.documentElement,
    ...readingRegions().map((region) => region.body),
  ]);

/** Scroll the page and every reading region to its start. */
export function scrollToStart(): void {
  for (const box of scrollers()) box.scrollTo({ left: 0, top: 0, behavior: "instant" });
}

/** Where the page (`$page`) and each reading region, by its id, stand scrolled, as
 *  `[left, top]`. */
export function scrollPositions(): Record<string, [number, number]> {
  const position = (box: Element): [number, number] => [box.scrollLeft, box.scrollTop];
  return Object.fromEntries([
    ["$page", position(document.scrollingElement ?? document.documentElement)],
    ...readingRegions().map((region) => [region.id, position(region.body)]),
  ]);
}

let place: Node | null = null;

/** Note the node the page's place stands at now, the words at its landing edge
 *  (readings/reading-place.ts), for `placeShown` and `placeWords`; false where the page
 *  holds no place. */
export function notePlace(): boolean {
  const captured = capturePlace();
  place = captured && placeNode(captured);
  return place !== null;
}

/** Whether the node `notePlace` noted shows in the window. */
export function placeShown(): boolean {
  if (!place) throw new Error("no place was noted");
  const range = document.createRange();
  range.selectNode(place);
  const { top, bottom } = range.getBoundingClientRect();
  return bottom > 0 && top < innerHeight;
}

/** The first words of the node `notePlace` noted. */
export function placeWords(): string {
  if (!place) throw new Error("no place was noted");
  return (place.textContent ?? "").trim().slice(0, 60);
}

/** What the reading of the user's view (`readViewChecks`, probes/view.js) says of the
 *  page: each box that arranges its own items, by its opening tag, a selector that finds
 *  it and its rows; how far the page runs past its scrollport and the regions that run
 *  past theirs; and the size under which a label counts as shrunk, with each drawing
 *  holding one, its shrunk labels, and the smallest of them by size and words. `unchanged`
 *  says whether the reading left the page alone: its markup, focus, selection and
 *  scroll, with no write even to the same value. */
export function viewReading(): {
  arrangements: { at: string; path: string; rows: string }[];
  overflow: number;
  overflowingRegions: string[];
  threshold: number;
  drawings: {
    at: string;
    labels: number;
    drawn: number | null;
    words: string | null;
  }[];
  unchanged: boolean;
} {
  const scroller = document.scrollingElement ?? document.documentElement;
  const standing = () => [
    document.documentElement.outerHTML,
    document.activeElement,
    getSelection()?.toString(),
    scroller.scrollLeft,
    scroller.scrollTop,
  ];
  const before = standing();
  const observer = new MutationObserver(() => {});
  observer.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  const { layout, checks } = readViewChecks([]);
  const mutations = observer.takeRecords().length;
  observer.disconnect();
  const after = standing();
  return {
    arrangements: layout.arrangement.map(({ at, path, rows }) => ({ at, path, rows })),
    overflow: checks.horizontal_overflow_px,
    overflowingRegions: checks.overflowing_regions.map(({ at }) => at),
    threshold: checks.shrunk_labels.threshold_px,
    drawings: checks.shrunk_labels.drawings.map(({ at, labels, drawn, words }) => ({
      at,
      labels,
      drawn: drawn ?? null,
      words: words ?? null,
    })),
    unchanged: mutations === 0 && before.every((was, i) => was === after[i]),
  };
}

/** What the reading of the user's view (`readViewChecks`, probes/view.js) and the walk
 *  of what the page draws (`drawnElements`, lib/shadow-tree.ts) ask the browser of
 *  content it skips: whether each box `boxes` names skips drawing what it holds, the
 *  ids of those the reading asks about anything below their children, and how many of
 *  `flat`'s children the walk asks about. */
export function askedOfSkipped(
  boxes: string[],
  flat: string,
): { skipped: boolean; inside: string[]; flat: number } {
  const byId = (id: string) => {
    const box = document.getElementById(id);
    if (!box) throw new Error(`no #${id}`);
    return box;
  };
  const held = boxes.map(byId);
  const skipped = held.every((box) => {
    const words = box.querySelector("p");
    if (!words) throw new Error(`#${box.id} holds no paragraph to skip`);
    return !words.checkVisibility({ contentVisibilityAuto: true });
  });
  const asked = new Set<Element>();
  const element = Element.prototype;
  const { checkVisibility, getBoundingClientRect, getClientRects } = element;
  const computed = window.getComputedStyle;
  element.checkVisibility = function (this: Element, options) {
    asked.add(this);
    return checkVisibility.call(this, options);
  };
  element.getBoundingClientRect = function (this: Element) {
    asked.add(this);
    return getBoundingClientRect.call(this);
  };
  element.getClientRects = function (this: Element) {
    asked.add(this);
    return getClientRects.call(this);
  };
  window.getComputedStyle = (subject, pseudo) => {
    asked.add(subject);
    return computed.call(window, subject, pseudo);
  };
  try {
    readViewChecks([]);
    const inside = held
      .filter((box) =>
        [...box.querySelectorAll(":scope > * *")].some((el) => asked.has(el)),
      )
      .map((box) => box.id);
    asked.clear();
    drawnElements(document.body);
    return {
      skipped,
      inside,
      flat: [...byId(flat).children].filter((el) => asked.has(el)).length,
    };
  } finally {
    Object.assign(element, { checkVisibility, getBoundingClientRect, getClientRects });
    window.getComputedStyle = computed;
  }
}

let arrive: (() => void) | null = null;

/** Defer work past the page's presentation, as a widget does (`afterPresentation`),
 *  that lands, marking `body` `data-arrived`, only as `arriveOnReadinessRead` lets it. */
export function deferArrival(): void {
  void afterPresentation(
    () =>
      new Promise<void>((resolve) => {
        arrive = () => {
          document.body.setAttribute("data-arrived", "yes");
          resolve();
        };
      }),
  );
}

/** Settle just after a wait outside the page next reads its readiness, the reading the
 *  entry script hands such a wait (`lfReadiness`, leaf.ts), as the entry answers. */
export function readinessAsked(): Promise<void> {
  const entry = document.querySelector("script[data-lf-entry]");
  if (!(entry instanceof HTMLScriptElement) || !entry.lfReadiness)
    throw new Error("the page's entry hands out no readiness");
  const readiness = entry.lfReadiness;
  return new Promise((resolve) => {
    entry.lfReadiness = (...asked) => {
      entry.lfReadiness = readiness;
      resolve();
      return readiness(...asked);
    };
  });
}

/** Land the work `deferArrival` holds just after the next reading of the page's
 *  readiness (`readinessAsked`), so it lands only once a wait outside has asked. */
export function arriveOnReadinessRead(): void {
  void readinessAsked().then(() => {
    if (!arrive) throw new Error("no deferred work waits to land");
    arrive();
  });
}

/** Defer work past presentation that, `delay` ms later, frames a document of `srcdoc`
 *  and lands once that document has loaded. */
export function arriveWithFrame(delay: number, srcdoc: string): void {
  void afterPresentation(
    () =>
      new Promise<void>((resolve) =>
        setTimeout(() => {
          const nested = document.createElement("iframe");
          nested.srcdoc = srcdoc;
          document.body.append(nested);
          nested.addEventListener("load", () => resolve(), { once: true });
        }, delay),
      ),
  );
}

/** Defer `count` pieces of work past presentation, the nth landing `n * step` ms on. */
export function arriveInSteps(count: number, step: number): void {
  for (let n = 1; n <= count; n++)
    void afterPresentation(
      () => new Promise<void>((resolve) => setTimeout(resolve, n * step)),
    );
}

let churn: ReturnType<typeof setInterval> | null = null;

/** Defer work past presentation that never lands, and every `step` ms another piece
 *  that lands a step and a half later, so the work left swings between two pieces and
 *  three until `stopChurn`. */
export function churnArrivals(step: number): void {
  void afterPresentation(() => new Promise<void>(() => undefined));
  churn = setInterval(
    () =>
      void afterPresentation(
        () => new Promise<void>((resolve) => setTimeout(resolve, step * 1.5)),
      ),
    step,
  );
}

/** Stop the work `churnArrivals` adds. */
export function stopChurn(): void {
  if (churn !== null) clearInterval(churn);
  churn = null;
}

/** Ask for a paint of `owner` (`frameFor`) that asks for the next, as a widget whose
 *  paint schedules another does. */
export function paintEndlessly(owner: Element): void {
  const paint: () => void = frameFor(owner, () => paint());
  paint();
}

/** Claim the presentation of the drawing of the widget `id` and never finish it, as a
 *  widget whose drawing never presents. */
export function presentNever(id: string): void {
  attachApplicationPresentation(widgetRegion(id));
}

/** Each widget's recorded decision the runtime hands the gate to replay, as the
 *  widget's id and the decision's action, null for a reading that records none. */
export function handedDecisions(): [string, string | null][] {
  return validationWidgetStates().flatMap(({ id, state }) =>
    Object.values(state).map((current): [string, string | null] => [
      id,
      "action" in current ? current.action : null,
    ]),
  );
}

/** Whether the focus stands inside the page's `main`, at a control where `c` comments
 *  on the item there, by the keyboard's own reading. */
export function commentsOnItemHere(): boolean {
  const at = focused(readAtom);
  if (!at || !closestAcross(at, "main")) return false;
  return availableCommands()["comment.create"]?.includes("c") ?? false;
}

/** Where the focus stands in a thread, by the runtime's own selectors
 *  (records/thread/selectors.ts): "reply" in that thread's reply field, "card" elsewhere
 *  in it, or null outside every thread or where the user sees none of the focused
 *  node. Seeing it takes both what the browser draws, which `checkVisibility` reads
 *  through every ancestor's display, visibility and opacity, and where it is drawn,
 *  which `seenRect` (dom/geometry.ts) holds to the viewport, every clip and the chrome,
 *  as readings/anchor-resolution.ts composes the two for a passage. */
export function focusInThread(): "reply" | "card" | null {
  const at = focused(readAtom);
  const thread = at && closestAcross(at, THREAD);
  const drawn = at?.checkVisibility({
    opacityProperty: true,
    visibilityProperty: true,
  });
  if (!at || !thread || !drawn || !seenRect(at, new Map())) return null;
  return [...thread.querySelectorAll(SAY_BOX)].includes(at) ? "reply" : "card";
}

/** The thread the focus stands in, by its logged id and whether the page or the chrome
 *  draws it, or null outside every thread. */
export function focusedThread(): string | null {
  const at = focused(readAtom);
  const thread = at && closestAcross(at, THREAD);
  if (!thread) return null;
  const by = thread.matches("[data-lf-thread-view]") ? "chrome" : "page";
  return `${thread.getAttribute("data-lf-thread")} in the ${by}`;
}

/** Whether the render driver has marked a rendering turn it asked for presented by the
 *  time an IntersectionObserver that turn delivers to runs (`requestFrame`,
 *  `framePresented`, server/render/render-probes/driver.js). */
export function turnPresentedAtObserver(): Promise<boolean> {
  const driver = globalThis.__leafRenderDriver;
  const turn = driver.requestFrame();
  return new Promise((resolve) => {
    const observer = new IntersectionObserver(() => {
      observer.disconnect();
      resolve(driver.framePresented(turn));
    });
    observer.observe(document.body);
  });
}

/** The id of each part `visual` declares itself (`lfParts.read`), admitted or not. */
export function declaredParts(visual: HTMLElement): string[] {
  const read = visual.lfParts?.read;
  if (!read) throw new Error(`#${visual.id} declares no parts`);
  return [...read()].map((part) => part.id);
}

type Box = { x: number; y: number; width: number; height: number };
let passes: { before: Box[]; after: () => Box[]; mutations: () => number } | null =
  null;

/** Say the page's layout changed five times, each once the margin's pass over the one
 *  before has ended, watching meanwhile where its rows stand and every write of which
 *  of a row's entries stands first, for `passesMade`. */
export async function passFiveTimes(): Promise<void> {
  const rows = [...document.querySelectorAll(".lf-margin-cluster")];
  const boxes = () =>
    rows.map((row) => {
      const { x, y, width, height } = row.getBoundingClientRect();
      return { x, y, width, height };
    });
  // Collected from the callback rather than by `takeRecords` alone: letting a frame
  // settle passes a microtask checkpoint, which delivers the records to the callback
  // and empties the queue a bare `takeRecords` would read.
  const seen: MutationRecord[] = [];
  const observer = new MutationObserver((list) => seen.push(...list));
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-lf-margin-entry-primary"],
  });
  passes = {
    before: boxes(),
    after: boxes,
    mutations: () => {
      const count = seen.length + observer.takeRecords().length;
      observer.disconnect();
      return count;
    },
  };
  for (let i = 0; i < 5; i++) {
    const laidOut = nextPass();
    layoutChanged(document.body);
    await laidOut;
  }
}

/** Where the margin's rows stood before `passFiveTimes` and stand now, and how many
 *  times their first entries were written since, ending the watch. */
export function passesMade(): { before: Box[]; after: Box[]; mutations: number } {
  if (!passes) throw new Error("no passes were made");
  const { before, after, mutations } = passes;
  passes = null;
  return { before, after: after(), mutations: mutations() };
}
