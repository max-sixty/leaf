/* Where a phone's thread stands in the window, so that it doesn't hide what it is about:
   a trial of four arrangements (trial-switch.ts).

   - A: at the end of the window its subject isn't in.
   - B: at the top.
   - C: at the foot, its head line saying what it is about (`headSubject`).
   - D: at the end the user last dragged its head line to, the foot at first.

   All four keep the subject in view by one rule (`fit`), as far as the page can scroll.
   The thread grows no further than its subject, and where that leaves it less than half
   the window, the page scrolls by what is missing. The page goes back as the thread
   closes, unless the user has scrolled it. The rule runs as the thread opens, as the
   window changes size and as a scroll of Leaf's ends, and never for a message or a
   send. */
import { windowHoldsCard } from "../readings/content-layout.js";
import { passageBoxes, targetElement } from "../readings/resolved-target.js";
import { placedThread } from "../records/thread/placement.js";
import { anchorLabelWith, threadPassage } from "../records/thread/messages.js";
import type { AtomRead } from "../base/state-atom.js";
import { glideTo, setScroll, watchScrollEnds } from "../dom/arrivals.js";
import { layoutWindow, shownWindow, visualViewport } from "../dom/geometry.js";
import { motionPlays, playMotion } from "../dom/motion.js";
import { scrollStarts } from "../dom/scrolling.js";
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
  // it, whether the user has scrolled the page since, where `fit` last sent the page, and
  // how many scrolls Leaf had started by then.
  let stands: {
    opening: string;
    id: string;
    at: End;
    from: number;
    scrolled: boolean;
    to: number;
    starts: number;
  } | null = null;

  const subject = (id: string) => {
    const placed = placedThread(read, id);
    if (!placed) return null;
    const words = passageBoxes(placed);
    const element = placed.point ?? targetElement(placed) ?? placed.place;
    return words.length ? union(words) : (element?.getBoundingClientRect() ?? null);
  };
  const shown = () => shownWindow({ viewport: "layout", item: host });
  const scrollPage = (top: number) => {
    if (motionPlays()) glideTo(page, top);
    else setScroll(page, { top });
  };

  function fit() {
    if (!stands) return;
    host.dataset.lfThreadPlace = stands.at;
    const { top, bottom, height } = shown();
    // The foot the panel stands at, over an iPhone's home bar or the keyboard.
    const foot =
      layoutWindow().bottom - Number.parseFloat(getComputedStyle(host).bottom);
    const [near, far] =
      stands.at === "top" ? [top + EDGE, bottom - EDGE] : [foot, top + EDGE];
    const wanted = Math.max(height / 2, LEAST);
    let room = Math.abs(far - near);
    const box = subject(stands.id);
    if (box) {
      // The subject as it stood before the thread moved the page.
      const back = stands.scrolled ? 0 : page.scrollTop - stands.from;
      const at = { top: box.top + back, bottom: box.bottom + back };
      // The band beside a thread as tall as is wanted. A subject taller than it stays
      // where the user was reading it.
      const [first, last] =
        stands.at === "top"
          ? [near + wanted + GAP, bottom - GAP]
          : [top + GAP, near - wanted - GAP];
      const tall = at.bottom - at.top > last - first;
      let by = 0;
      if (!stands.scrolled) {
        const move = tall
          ? 0
          : Math.min(at.top - first, 0) || Math.max(at.bottom - last, 0);
        const [start, end] = scrollRange(page).top;
        const to = Math.min(Math.max(stands.from + move, start), end);
        by = to - stands.from;
        stands.to = to;
        if (Math.abs(to - page.scrollTop) >= 1) scrollPage(to);
      }
      if (tall) room = wanted;
      else if (at.bottom - by > top && at.top - by < bottom)
        room = Math.min(
          room,
          stands.at === "top"
            ? at.top - by - GAP - near
            : near - (at.bottom - by + GAP),
        );
    }
    stands.starts = scrollStarts(page);
    // How far Safari has moved the window behind a keyboard, which a fixed box is placed
    // by (dom/geometry.ts, `visibleWindow`).
    host.style.setProperty(
      "--lf-thread-pan",
      `${windowHeight() < layoutWindow().bottom ? visualViewport.offsetTop : 0}px`,
    );
    host.style.setProperty("--lf-thread-room", `${Math.max(room, LEAST)}px`);
  }

  // Where the page stands for a thread that opens: `from`, or, for a subject out of the
  // window there, where anchor travel brings it, the window's middle as far as the page
  // goes (features/anchor-travel.ts).
  const landing = (id: string, from: number) => {
    const { top, bottom, height } = shown();
    const box = subject(id);
    const back = page.scrollTop - from;
    if (!box || (box.top + back < bottom && box.bottom + back > top)) return from;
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
    if (!stands.scrolled && page.scrollTop !== stands.from) scrollPage(stands.from);
    stands = null;
    delete host.dataset.lfThreadPlace;
    host.style.removeProperty("--lf-thread-pan");
    host.style.removeProperty("--lf-thread-room");
  }

  // The keyboard coming or going, and Safari moving the window behind it.
  let frame = 0;
  const refit = () => {
    if (stands) frame ||= nextRender(() => ((frame = 0), fit()));
  };
  addEventListener("resize", refit, { signal });
  visualViewport.addEventListener("resize", refit, { signal });
  visualViewport.addEventListener("scroll", refit, { signal });
  // A scroll that ends elsewhere is anchor travel's, which `fit` answers, or the user's.
  const unwatch = watchScrollEnds((box) => {
    if (box !== page || !stands || frame) return;
    if (Math.abs(page.scrollTop - stands.to) < 1) return;
    if (scrollStarts(page) === stands.starts) stands.scrolled = true;
    else refit();
  });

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
      setTimeout(() => window.removeEventListener("click", swallow, true));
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
          const from = landing(
            thread.id,
            stands && !stands.scrolled ? stands.from : page.scrollTop,
          );
          stands = {
            opening,
            id: thread.id,
            at: endFor(thread.id, from),
            from,
            scrolled: false,
            to: from,
            starts: 0,
          };
          fit();
        } else stands.id = thread.id;
      }
      host.toggleAttribute(
        "data-lf-thread-drags",
        Boolean(stands) && arrangement === "D",
      );
      host.toggleAttribute(
        "data-lf-thread-says",
        Boolean(stands) && arrangement === "C",
      );
      return was !== (stands?.at ?? "foot");
    },
    atTop: () => stands?.at === "top",
    release() {
      listening.abort();
      unwatch();
      if (frame) cancelRender(frame);
      leave();
    },
  };
}
