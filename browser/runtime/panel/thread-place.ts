/* Where a thread in the panel stands on a phone: at the end of the window its subject
   isn't in, reaching no further than the subject, so the words being answered stay in
   view while the user reads and writes about them. The place holds for the opening, so
   the page's scrolling and the thread's messages move the thread nowhere. It is taken
   again once the route opening the thread has landed, since only some routes move the
   page, and each lands the subject by the room the thread leaves it. And it is taken
   again as the window's height changes: a keyboard up for words typed in the panel
   leaves about half of it, and so does a phone turned on its side. floating-panel.css
   gives the panel its edge and its room (`data-lf-flipped`, `--lf-thread-reach`). A wider
   window opens a thread beside its words, and one the user chose to read in the panel
   there stands at the window's foot. */
import { Atom, Option } from "/vendor/effect-ui.js";
import { eventInvalidation, readAtom } from "../base/state-atom.js";
import { layoutWindow, placeBox, visualViewport } from "../dom/geometry.js";
import { aboveKeyboardAtom } from "../dom/on-screen-keyboard.js";
import { layoutPx } from "../lib/keeps.js";
import { windowHoldsCardWith } from "../readings/content-layout.js";
import { leafSurface } from "../readings/passages.js";
import { travelling } from "../records/thread/destination.js";
import { threadDestination } from "../records/thread/placement.js";
import { panelAnchoredAtom } from "./leaf-icon.js";
import { inPanel } from "./panel-nodes.js";
import { panelAtom, panelThread } from "./panel-state.js";

type ThreadPlace = {
  readonly opening: string;
  /** The height of the window it was taken for. */
  readonly height: number;
  /** Whether the route opening the thread had yet to land. */
  readonly landing: boolean;
  /** Whether the thread stands at the window's top. */
  readonly atTop: boolean;
  /** The line, down from the window's top, that the thread reaches to from its end. */
  readonly reach: string;
};

/** The end a thread about `subject` stands at, and its reach, in the `height` that shows
 *  of the window from `start`, before the route opening it has landed (`landing`) or
 *  after. Lengths count down from the top of the window the page is laid out in, as those
 *  of what is fixed there do. */
function placeFor(
  subject: Element | Range,
  start: number,
  height: number,
  landing: boolean,
) {
  const box = placeBox(subject);
  const { offsetTop, pageTop } = visualViewport;
  // Safari counts boxes from the corner of what shows of that window (dom/geometry.ts,
  // `visibleWindow`).
  const corner = offsetTop - Math.max(0, pageTop - scrollY);
  const top = box.top + corner;
  const bottom = box.bottom + corner;
  const middle = start + height / 2;
  // One too tall to leave the thread half the window counts by its start, where its pin
  // stands.
  const tall = box.height > height / 2;
  // The route brings a subject whose start is out of view in above a thread at the foot,
  // so the thread leaves it half the window to land in.
  const comes = landing && (top < start || top >= start + height);
  const atTop = !comes && (tall ? top : (top + bottom) / 2) > middle;
  const edge = comes || (tall && !atTop) ? middle : atTop ? top : bottom;
  return { atTop, reach: layoutPx(edge) };
}

const openingAtom = Atom.make((get) => get(panelAtom).opening);
const resized = eventInvalidation(window, "resize");

export const threadPlaceAtom = Atom.make((get): ThreadPlace | null => {
  const opening = get(openingAtom);
  const keyboard = get(aboveKeyboardAtom);
  get(resized);
  if (windowHoldsCardWith(get) || get(panelAnchoredAtom)) return null;
  const above = inPanel() ? keyboard : null;
  const height = above ?? layoutWindow().bottom;
  const last = Option.getOrNull(get.self<ThreadPlace | null>());
  const landing = travelling(get);
  if (last?.opening === opening && last.height === height && (landing || !last.landing))
    return last;
  const thread = panelThread(readAtom);
  const subject = thread && threadDestination(thread.id);
  // What a message in the panel shows is nothing the panel covers.
  if (
    !subject ||
    leafSurface(subject instanceof Range ? subject.startContainer : subject)
  )
    return null;
  const start = above === null ? 0 : visualViewport.offsetTop;
  return { opening, height, landing, ...placeFor(subject, start, height, landing) };
});
