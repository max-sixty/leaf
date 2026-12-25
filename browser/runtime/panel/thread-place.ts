/* Where a thread in the panel stands on a phone: at the end of the window its subject
   isn't in, reaching no further than the subject, so the words being answered stay in
   view while the user reads and writes about them. The place holds for the opening, so
   the page's scrolling and the thread's messages move the thread nowhere. A keyboard up
   for words typed in the panel leaves about half the window, so the thread takes its
   place again in what is left as one rises, and in the whole window as it goes.
   floating-panel.css gives the panel its edge and its room (`data-lf-flipped`,
   `--lf-thread-reach`). A wider window opens a thread beside its words, and one the user
   chose to read in the panel there stands at the window's foot. */
import { Atom, Option } from "/vendor/effect-ui.js";
import { readAtom } from "../base/state-atom.js";
import {
  clippedPlace,
  layoutWindow,
  placeBox,
  visualViewport,
} from "../dom/geometry.js";
import { aboveKeyboardAtom } from "../dom/on-screen-keyboard.js";
import { reachable } from "../dom/scrolling.js";
import { layoutPx } from "../lib/keeps.js";
import { windowHoldsCardWith } from "../readings/content-layout.js";
import { leafSurface } from "../readings/passages.js";
import { threadDestination } from "../records/thread/placement.js";
import { panelAnchoredAtom } from "./leaf-icon.js";
import { inPanel } from "./panel-nodes.js";
import { panelAtom, panelThread } from "./panel-state.js";

type ThreadPlace = {
  readonly opening: string;
  /** The height a keyboard left above it for words typed in the panel, or null. */
  readonly above: number | null;
  /** Whether the thread stands at the window's top. */
  readonly atTop: boolean;
  /** The line, down from the window's top, that the thread reaches to from its end. */
  readonly reach: string;
};

/** The place for a thread about `subject`, as it `opens` or later, in the whole window or
 *  the `above` pixels a keyboard leaves. Lengths count down from the top of the
 *  window the page is laid out in, as those of what is fixed there do. */
function placeFor(subject: Element | Range, above: number | null, opens: boolean) {
  const box = placeBox(subject);
  const { offsetTop, pageTop } = visualViewport;
  // Safari counts boxes from the corner of what shows of that window (dom/geometry.ts,
  // `visibleWindow`).
  const corner = offsetTop - Math.max(0, pageTop - scrollY);
  const top = box.top + corner;
  const bottom = box.bottom + corner;
  const half = (above ?? layoutWindow().bottom) / 2;
  const middle = (above === null ? 0 : offsetTop) + half;
  // One too tall to leave the thread half the window counts by its start, where its pin
  // stands.
  const tall = box.height > half;
  const at = tall ? top : (top + bottom) / 2;
  // The route opening the thread brings in a subject the window doesn't show, as far as
  // the page scrolls. Nothing brings in one the keyboard hides, so its thread takes the
  // room that is left.
  const comes = opens && !clippedPlace(subject, new Map());
  const root = document.scrollingElement!;
  const atTop = (comes ? at - reachable(root, at - middle) : at) > middle;
  const edge = comes || (tall && !atTop) ? middle : atTop ? top : bottom;
  return { atTop, reach: layoutPx(edge) };
}

const openingAtom = Atom.make((get) => get(panelAtom).opening);

export const threadPlaceAtom = Atom.make((get): ThreadPlace | null => {
  const opening = get(openingAtom);
  const keyboard = get(aboveKeyboardAtom);
  if (windowHoldsCardWith(get) || get(panelAnchoredAtom)) return null;
  const last = Option.getOrNull(get.self<ThreadPlace | null>());
  const opens = last?.opening !== opening;
  const above = inPanel() ? keyboard : null;
  if (!opens && above === last.above) return last;
  const thread = panelThread(readAtom);
  const subject = thread && threadDestination(thread.id);
  // What a message in the panel shows is nothing the panel covers.
  if (
    !subject ||
    leafSurface(subject instanceof Range ? subject.startContainer : subject)
  )
    return null;
  return { opening, above, ...placeFor(subject, above, opens) };
});
