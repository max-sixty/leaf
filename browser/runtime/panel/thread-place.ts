/* Where a thread in the panel stands on a phone: at the end of the window its subject
   isn't in, reaching no further than the subject, so the words being answered stay in
   view while the user reads and writes about them. The place holds for the opening, so
   the page's scrolling and the thread's messages move the thread nowhere. It is taken
   again once a route opening or locating the thread has landed, since only some routes
   move the page, and each lands the subject by the room the thread leaves it. And it is
   taken again as the window's height changes: a keyboard up for words typed in the panel
   leaves about half of it, and so does a phone turned on its side. While the user edits a
   message under a keyboard, or when a keyboard leaves a short viewport (under 340px, as
   in Fleet's embedded frame), the thread takes all available height over the subject
   (standing at the foot on a short viewport so it never jumps ends while typing) until
   the keyboard goes. Expanding the thread (`panel.expanded`) clears placement so the
   panel stands at the foot with full viewport headroom. floating-panel.css gives the
   panel its edge and its room (`data-lf-flipped`, `--lf-thread-reach`). A wider window
   opens a thread beside its words, and one the user chose to read in the panel there
   stands at the window's foot. */
import { Atom, Option } from "/vendor/effect-ui.js";
import { type AtomRead, eventInvalidation } from "../base/state-atom.js";
import { glideGoal } from "../dom/arrivals.js";
import { carried, layoutWindow, placeBox, visualViewport } from "../dom/geometry.js";
import { focused } from "../dom/focus.js";
import { aboveKeyboardAtom, typingAtom } from "../dom/on-screen-keyboard.js";
import { clickOwed } from "../dom/press.js";
import { layoutPx } from "../lib/dom-diff.js";
import { windowHoldsCardWith } from "../readings/content-layout.js";
import { leafSurface } from "../readings/passages.js";
import { scrollersOf } from "../readings/scroll-containers.js";
import { traveling } from "../records/thread/destination.js";
import { inRewrite } from "../records/thread/message-edit.js";
import { phoneCramped, threadAnchorTarget } from "../records/thread/placement.js";
import { panelAnchoredAtom } from "./icon.js";
import { inPanel } from "./panel-nodes.js";
import type { PanelStoreService } from "./panel-state.js";

const SHORT_KEYBOARD_HEIGHT = 340;

type ThreadPlace = {
  readonly opening: string;
  /** The height of the window it was taken for. */
  readonly height: number;
  /** Whether a route opening or locating the thread had yet to land. */
  readonly landing: boolean;
  /** Whether it took the full window height (editing under a keyboard, or a short
   *  keyboard viewport). */
  readonly full: boolean;
  /** Whether the thread stands at the window's top. */
  readonly atTop: boolean;
  /** The line, down from the window's top, that the thread reaches to from its end. */
  readonly reach: string;
};

/** The end a thread about `subject` stands at, and its reach, in the `height` that shows
 *  of the window from `start`: before the route opening or locating it has landed
 *  (`landing`) or after, while taking full height under a keyboard (`full`), and on a
 *  short keyboard viewport (`shortKeyboard`). Lengths count down from the top of the
 *  window the page is laid out in, as those of what is fixed there do. */
function placeFor(
  subject: Element | Range,
  start: number,
  height: number,
  landing: boolean,
  full: boolean,
  shortKeyboard: boolean,
) {
  if (shortKeyboard) return { atTop: false, reach: layoutPx(start) };
  const box = placeBox(subject);
  // Safari counts boxes from the corner of what shows of that window (dom/geometry.ts,
  // `visibleWindow`). As a keyboard goes, the window comes to stand at that corner.
  const { offsetTop, pageTop } = visualViewport;
  const corner = start && offsetTop - Math.max(0, pageTop - scrollY);
  // A walk's route lands as its glides set off, with the subject still to come.
  let ahead = 0;
  for (const scroller of scrollersOf(subject)) {
    const goal = glideGoal(scroller);
    if (goal !== null) ahead += carried(subject, scroller, goal - scroller.scrollTop);
  }
  const top = box.top + corner - ahead;
  const bottom = box.bottom + corner - ahead;
  const middle = start + height / 2;
  // While landing, a subject leaving neither end `PHONE_ROOM_SHARE` (0.56) or still off
  // screen stands above a foot thread so travel shifts it up; once landed (e.g. under a
  // Safari keyboard or on a short unscrollable page), keep 0.44 so the panel clears it.
  const above =
    phoneCramped(top, bottom, start, height, landing ? undefined : 0.44) ||
    (landing && (top < start || top >= start + height));
  const atTop = !above && (top + bottom) / 2 > middle;
  if (full) return { atTop, reach: layoutPx(atTop ? start + height : start) };
  const edge = above ? middle : atTop ? top : bottom;
  return { atTop, reach: layoutPx(edge) };
}

const resized = eventInvalidation(window, "resize");
const editingAtom = Atom.make((get) => inRewrite(focused(get)));

export const makeThreadPlace = (panel: PanelStoreService, read: AtomRead) => {
  const openingAtom = Atom.make((get) => get(panel.atom).opening);
  return Atom.make((get): ThreadPlace | null => {
    const opening = get(openingAtom);
    const keyboard = get(aboveKeyboardAtom);
    get(resized);
    if (windowHoldsCardWith(get) || get(panelAnchoredAtom) || panel.expanded(get))
      return null;
    const inside = inPanel(get);
    const above = inside ? keyboard : null;
    const height = above?.height ?? layoutWindow().bottom;
    const last = Option.getOrNull(get.self<ThreadPlace | null>());
    const thread = panel.thread(read);
    const landing = Boolean(thread && traveling(get, thread.id));
    const kept = last?.opening === opening ? last : null;
    // A keyboard covers part of the window, or shortens it, as in Fleet, whose frame ends
    // above the keyboard.
    const keyboardUp =
      above !== null ||
      (kept !== null &&
        (height < kept.height || (height === kept.height && kept.full)));
    const shortKeyboard =
      height < SHORT_KEYBOARD_HEIGHT && (keyboardUp || (inside && get(typingAtom)));
    const full = shortKeyboard || (get(editingAtom) && keyboardUp);
    // A press moves focus before its click, which has to find the thread where it was.
    if (
      kept &&
      (clickOwed(get) ||
        (kept.height === height && (landing || !kept.landing) && kept.full === full))
    )
      return landing && !kept.landing ? { ...kept, landing: true } : kept;
    const subject = thread && threadAnchorTarget(thread.id);
    // What a message in the panel shows is nothing the panel covers.
    if (
      !subject ||
      leafSurface(subject instanceof Range ? subject.startContainer : subject)
    )
      return null;
    const start = above?.start ?? 0;
    return {
      opening,
      height,
      landing,
      full,
      ...placeFor(subject, start, height, landing, full, shortKeyboard),
    };
  });
};
