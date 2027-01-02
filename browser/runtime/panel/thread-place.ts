/* Where a thread in the panel stands on a phone: at the end of the window its subject
   isn't in, reaching no further than the subject, so the words being answered stay in
   view while the user reads and writes about them. The place holds for the opening, so
   the page's scrolling and the thread's messages move the thread nowhere. It is taken
   again once a route opening or locating the thread has landed, since only some routes
   move the page, and each lands the subject by the room the thread leaves it. And it is
   taken again as the window's height changes: a keyboard up for words typed in the
   panel leaves about half of it, and so does a phone turned on its side. While the user
   edits a message under a keyboard, the thread takes all available height over the
   subject until the keyboard goes. In a window too short for both, such as a laptop's
   at 200%, the messages come before the subject (`--lf-thread-read-min`, base.css).
   When a keyboard leaves less room clear of the subject than CSS's minimum thread
   height (`--lf-thread-min`, floating-panel.css), CSS already overlaps the subject, so
   the thread stands at the foot with full height instead of clamping or flipping ends.
   Expanding the thread (`panel.expanded`) clears placement so the panel stands at the
   foot with full viewport headroom. floating-panel.css gives the panel its edge and its
   room (`data-lf-flipped`, `--lf-thread-reach`). A wider window opens a thread beside
   its words, and one the user chose to read in the panel there stands at the window's
   foot. */
import { Atom, Option } from "/vendor/effect.js";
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

/** The least distance from an edge to the subject that still leaves the panel at least
 *  the floor CSS names `least` plus its clearance (`--lf-fp-clear`, floating-panel.css). */
function clearRoomFor(least: "--lf-thread-min" | "--lf-thread-read-min") {
  const root = getComputedStyle(document.documentElement);
  const min = Number.parseFloat(root.getPropertyValue(least)) || 0;
  const foot = Number.parseFloat(root.getPropertyValue("--lf-landing-foot")) || 0;
  const gap = Number.parseFloat(root.getPropertyValue("--lf-floating-gap")) || 0;
  return min + foot + gap;
}

type ThreadPlace = {
  readonly opening: string;
  /** The height of the window it was taken for. */
  readonly height: number;
  /** Whether a route opening or locating the thread had yet to land. */
  readonly landing: boolean;
  /** Whether it was taken for a message being edited under a keyboard. */
  readonly editing: boolean;
  /** Whether a keyboard was up for words typed in the panel. */
  readonly keyboard: boolean;
  /** Whether the thread stands at the window's top. */
  readonly atTop: boolean;
  /** The line, down from the window's top, that the thread reaches to from its end. */
  readonly reach: string;
};

/** The end a thread about `subject` stands at, and its reach, in the `height` that shows
 *  of the window from `start`: before the route opening or locating it has landed
 *  (`landing`) or after, while editing under a keyboard (`editing`), and with a keyboard
 *  up (`keyboard`). Lengths count down from the top of the window the page is laid out
 *  in, as those of what is fixed there do. */
function placeFor(
  subject: Element | Range,
  start: number,
  height: number,
  landing: boolean,
  editing: boolean,
  keyboard: boolean,
) {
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
  if (editing) return { atTop, reach: layoutPx(atTop ? start + height : start) };
  const edge = above ? middle : atTop ? top : bottom;
  const foot = start + height;
  // Under a keyboard, when clearing the subject leaves less than CSS's `--lf-thread-min`
  // floor (floating-panel.css), CSS already overlaps the subject; stay at the foot at
  // full height instead of clamping to `--lf-thread-min` or flipping ends over it.
  if (keyboard) {
    const clearSpace = atTop ? edge - start : foot - edge;
    if (clearSpace < clearRoomFor("--lf-thread-min"))
      return { atTop: false, reach: layoutPx(start) };
    return { atTop, reach: layoutPx(edge) };
  }
  const least = clearRoomFor("--lf-thread-read-min");
  const reach = atTop ? Math.max(edge, start + least) : Math.min(edge, foot - least);
  return { atTop, reach: layoutPx(reach) };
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
    // A keyboard covers part of the window, or shortens it while the user types in the
    // panel, as in Fleet, whose frame ends above the keyboard.
    const keyboardUp =
      above !== null ||
      (inside &&
        get(typingAtom) &&
        kept !== null &&
        (height < kept.height || (height === kept.height && kept.keyboard)));
    const editing = get(editingAtom) && keyboardUp;
    // A press moves focus before its click, which has to find the thread where it was.
    if (
      kept &&
      (clickOwed(get) ||
        (kept.height === height &&
          (landing || !kept.landing) &&
          kept.editing === editing &&
          kept.keyboard === keyboardUp))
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
      editing,
      keyboard: keyboardUp,
      ...placeFor(subject, start, height, landing, editing, keyboardUp),
    };
  });
};
