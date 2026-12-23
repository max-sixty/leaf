/* Where a phone's thread stands in the window, so that it doesn't hide what it is about:
   a trial of four arrangements (trial-switch.ts).

   - A: at the end of the window its subject isn't in.
   - B: at the top.
   - C: at the foot, its head line saying what it is about (`headSubject`).
   - D: at the end the user last dragged its head line to, the foot at first.

   All four keep the subject in view by one rule (`fit`). The thread grows no further
   than its subject, and where that leaves it less than half the window, the page scrolls
   by what is missing, as far as it can. The page goes back as the thread closes, unless
   the user has scrolled it. The rule runs as the thread opens and as an on-screen
   keyboard changes the window, and never for a message or a send. */
import { windowHoldsCard } from "../readings/content-layout.js";
import { passageBoxes, targetElement } from "../readings/resolved-target.js";
import { placedThread } from "../records/thread/placement.js";
import { anchorLabelWith, threadPassage } from "../records/thread/messages.js";
import type { AtomRead } from "../base/state-atom.js";
import { layoutWindow, visualViewport } from "../dom/geometry.js";
import { playMotion, reducedMotion } from "../dom/motion.js";
import { motionEasing, motionTime } from "../lib/motion-timing.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { union } from "../lib/rect.js";
import { scrollRange, windowHeight } from "../lib/scroll-range.js";
import { inlineText } from "../lib/inline.js";
import { arrangementAtom } from "./trial-switch.js";
import { panelNow, panelThread } from "./panel-state.js";
import type { PanelNodes } from "./panel-nodes.js";

type End = "top" | "foot";
// The thread's distance from the window's edge and from its subject, and the least
// height it keeps: its head line, its reply box and a few lines of its messages.
const EDGE = 14;
const GAP = 8;
const LEAST = 208;

// The end the user last dragged a thread to (D).
let dragged: End = "foot";

/** What C's head line says the thread is about: its words, or its part's name. */
export function headSubject(get: AtomRead, thread: ReturnType<typeof panelThread>) {
  if (!thread?.anchor || get(arrangementAtom) !== "C" || windowHoldsCard()) return null;
  const about = threadPassage(thread);
  return about?.quote
    ? `“${about.quote}”`
    : inlineText(anchorLabelWith(get, about, thread.root.about));
}

export function standThread({ host, card, head }: PanelNodes, read: AtomRead) {
  const listening = new AbortController();
  const { signal } = listening;
  const page = document.scrollingElement!;
  // The thread standing: which opening it is of, its end, where the page stood before
  // it, and whether the user has scrolled the page since.
  let stands: {
    opening: string;
    id: string;
    at: End;
    from: number;
    scrolled: boolean;
  } | null = null;

  const subject = (id: string) => {
    const placed = placedThread(read, id);
    if (!placed) return null;
    const words = passageBoxes(placed);
    const element = placed.point ?? targetElement(placed) ?? placed.place;
    return words.length ? union(words) : (element?.getBoundingClientRect() ?? null);
  };
  // What the user sees of the window above an on-screen keyboard drawn over it, in the
  // coordinates boxes are read in, and how far Safari has moved the window behind it
  // (`pan`), which a fixed box is placed by (dom/geometry.ts, `visibleWindow`).
  const shown = () => {
    const height = windowHeight();
    const drawnOver = height < layoutWindow().bottom;
    const top = drawnOver ? Math.round(visualViewport.pageTop - scrollY) : 0;
    const pan = drawnOver ? visualViewport.offsetTop : 0;
    return { top, bottom: top + height, height, pan };
  };
  const scrollPage = (top: number) => {
    if (Math.abs(top - page.scrollTop) >= 1)
      page.scrollTo({ top, behavior: reducedMotion() ? "instant" : "smooth" });
  };

  function fit() {
    if (!stands) return;
    const { top, bottom, height, pan } = shown();
    const box = subject(stands.id);
    const wanted = height / 2;
    let room = height - 2 * EDGE;
    if (box) {
      // The subject as it stood before the thread moved the page.
      const back = stands.scrolled ? 0 : page.scrollTop - stands.from;
      const at = { top: box.top + back, bottom: box.bottom + back };
      const move = stands.scrolled
        ? 0
        : stands.at === "top"
          ? Math.max(
              Math.min(0, at.top - (top + EDGE + wanted + GAP)),
              at.bottom - (bottom - GAP),
            )
          : Math.min(
              Math.max(0, at.bottom - (bottom - EDGE - wanted - GAP)),
              at.top - (top + GAP),
            );
      const [first, last] = scrollRange(page).top;
      const to = Math.min(
        Math.max(stands.scrolled ? page.scrollTop : stands.from + move, first),
        last,
      );
      const by = stands.scrolled ? 0 : to - stands.from;
      if (at.bottom - by > top && at.top - by < bottom)
        room = Math.min(
          room,
          stands.at === "top"
            ? at.top - by - GAP - (top + EDGE)
            : bottom - EDGE - (at.bottom - by + GAP),
        );
      if (!stands.scrolled) scrollPage(to);
    }
    host.dataset.lfThreadPlace = stands.at;
    host.style.setProperty("--lf-thread-pan", `${pan}px`);
    host.style.setProperty("--lf-thread-room", `${Math.max(room, LEAST)}px`);
  }

  // Where the page stands for a thread that opens: where it is, or, for a subject out of
  // the window, where anchor travel brings it, the window's middle as far as the page
  // goes (features/anchor-travel.ts).
  const landing = (id: string) => {
    const { top, bottom, height } = shown();
    const box = subject(id);
    if (!box || (box.top < bottom && box.bottom > top)) return page.scrollTop;
    const [first, last] = scrollRange(page).top;
    const middle = page.scrollTop + (box.top + box.bottom) / 2 - (top + height / 2);
    return Math.min(Math.max(middle, first), last);
  };
  const endFor = (id: string, from: number): End => {
    const arrangement = read(arrangementAtom);
    if (arrangement === "B") return "top";
    if (arrangement === "D") return dragged;
    if (arrangement === "C") return "foot";
    const { top, height } = shown();
    const box = subject(id);
    if (!box) return "foot";
    const middle = (box.top + box.bottom) / 2 + page.scrollTop - from;
    return middle > top + height / 2 + 1 ? "top" : "foot";
  };

  function leave() {
    if (!stands) return;
    if (!stands.scrolled) scrollPage(stands.from);
    stands = null;
    delete host.dataset.lfThreadPlace;
    host.style.removeProperty("--lf-thread-pan");
    host.style.removeProperty("--lf-thread-room");
  }

  // The keyboard coming or going, Safari moving the window behind it, and anchor travel
  // ending somewhere else than `landing` foresaw.
  let frame = 0;
  const refit = () => {
    if (stands) frame ||= nextRender(() => ((frame = 0), fit()));
  };
  addEventListener("resize", refit, { signal });
  visualViewport.addEventListener("resize", refit, { signal });
  visualViewport.addEventListener("scroll", refit, { signal });
  document.addEventListener("scrollend", refit, { signal });
  const scrolls = (event: Event) => {
    if (stands && !event.composedPath().includes(host)) stands.scrolled = true;
  };
  for (const type of ["touchmove", "wheel"])
    document.addEventListener(type, scrolls, { signal, passive: true, capture: true });

  // D's drag. A press that moves less than a tap wobbles stays the press it was, so
  // the head line's own controls still press.
  let drag: { pointer: number; y: number; by: number } | null = null;
  head.addEventListener(
    "pointerdown",
    (event) => {
      if (stands && read(arrangementAtom) === "D" && event.isPrimary)
        drag = { pointer: event.pointerId, y: event.clientY, by: 0 };
    },
    { signal },
  );
  head.addEventListener(
    "pointermove",
    (event) => {
      if (!drag || event.pointerId !== drag.pointer) return;
      const by = event.clientY - drag.y;
      if (!drag.by && Math.abs(by) < 8) return;
      if (!drag.by) head.setPointerCapture(event.pointerId);
      drag.by = by;
      card.style.translate = `0 ${by}px`;
    },
    { signal },
  );
  const drop = (event: PointerEvent) => {
    const { by = 0 } = drag ?? {};
    drag = null;
    if (!by || !stands) return;
    const stood = card.getBoundingClientRect();
    card.style.removeProperty("translate");
    if (event.type === "pointerup") {
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true));
      // A drag a quarter of the window long carries it to the other end.
      if (Math.abs(by) > shown().height / 4) dragged = by < 0 ? "top" : "foot";
      if (stands.at !== dragged) {
        stands.at = dragged;
        fit();
      }
    }
    const { top } = card.getBoundingClientRect();
    playMotion(card, [{ translate: `0 ${stood.top - top}px` }, { translate: "0 0" }], {
      duration: motionTime("--lf-motion-box-resize", host),
      easing: motionEasing("--lf-motion-ease", host),
    });
  };
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  head.addEventListener("pointerup", drop, { signal });
  head.addEventListener("pointercancel", drop, { signal });

  return {
    /** Before a draw writes: stands the thread the draw is about to show, and says
     *  whether the box changes its end, which no motion of its height can play. */
    before(): boolean {
      const was = stands?.at ?? "foot";
      const thread = panelThread(read);
      const arrangement = read(arrangementAtom);
      if (!thread || arrangement === "today" || windowHoldsCard()) leave();
      else {
        const opening = `${arrangement} ${panelNow().opening}`;
        if (stands?.opening !== opening) {
          leave();
          const from = landing(thread.id);
          stands = {
            opening,
            id: thread.id,
            at: endFor(thread.id, from),
            from,
            scrolled: false,
          };
          fit();
        } else stands.id = thread.id;
      }
      host.toggleAttribute("data-lf-thread-drags", Boolean(stands) && arrangement === "D");
      host.toggleAttribute("data-lf-thread-says", Boolean(stands) && arrangement === "C");
      return was !== (stands?.at ?? "foot");
    },
    atTop: () => stands?.at === "top",
    release() {
      listening.abort();
      if (frame) cancelRender(frame);
      leave();
    },
  };
}
