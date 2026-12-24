/* How a card whose transcript scrolls in a box, the margin card's own or the floating
   panel's view, shows the replies to the user's last turn and each turn that arrives
   (`threadAnswers`, for card.ts).

   - The thread places the replies to the user's last turn as they arrive, once the box
     stands at its size (`settled`). Where a box at its end has room for the new replies
     and the message above them, it follows its end. Otherwise it keeps that message in
     sight. Once that message's head is out of sight above (`headInSight`), as when the
     user has read to the end of a long reply, the box follows its end; the first reply is
     placed even then.
   - New reply stands at the box's foot while the first line of the reply it names is out
     of sight below, as New message does for work under way. A press on it brings the
     reply's start into sight (`showAnswer`). It goes once anything else brings that line
     into sight (`reached`), such as a scroll or more room for the box, or once the user
     sends another turn from any surface (`answerWaitAtom`). A reply whose first line is
     in sight gets no New reply however far it runs on; the jump to the thread's end
     stands there (thread-view.ts, `jump`). The line's place is read in script because
     `fit` needs it before the frame that would show New reply, and an
     IntersectionObserver answers after it.
   - A box that follows its end asks `placesEnd` whenever content moves that end. The
     thread keeps the box where it is while a reply waits, or where following the end
     would take the message above the last one out of sight, as when a picture in a reply
     loads (`aboveLast`).
   - A single turn arriving at the transcript's tail unfolds from collapsed height where
     the box doesn't scroll, as the card refits around it (`unfoldBlock`); a reply row
     the send emptied shrinks with it, or at once where the turn doesn't unfold.

   The owner calls `drawing` with each reading it draws, before its draw commits, or
   after it where it called `measure` as the draw began. The wait behind New reply
   belongs to the thread (`answerWaitAtom`), so another box that takes the thread up
   shows New reply too. A card no box scrolls, as a seat, places no reply and ends no
   wait, since drawing a reply below what the reader sees is no sign they reached it. The
   owner draws New reply as the wait says and calls `awaitedDrawn` once that draw has
   committed. A wait whose words are already drawn brings no draw, so `redraw` has the
   owner call it at once. */
import { Atom, type AtomRegistry } from "/vendor/effect-ui.js";
import { nextRender } from "../../lib/frame-pass.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import { keeps } from "../../lib/keeps.js";
import {
  stepTo,
  SCROLL_SLACK,
  scrollLimit,
  scrollToEnd,
  watchHeld,
} from "../../dom/scrolling.js";
import { readerScrolls, setScroll } from "../../dom/arrivals.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { scrollAxes } from "../../dom/element-axes.js";
import { renderedOrder } from "../../lib/shadow-tree.js";
import { carried, showsContents } from "../../dom/geometry.js";
import { motionPlays, unfoldBlock, type HeightTransition } from "../../dom/motion.js";
import { MESSAGE_BODY } from "../../base/ui-marks.js";
import { wholeThread } from "./selectors.js";
import { endThreadLanding } from "./reply-landing.js";
import { threadReadingAtom } from "./thread-card.js";
import { threadChange, transcriptMessage, type ChangeReading } from "./held-news.js";
import { transcriptRowKey, transcriptRows, type TranscriptRow } from "./transcript.js";

type Extent = { extent: number; limit: number };

// A step's face (transcript.js), the working message among them, standing for the work
// under way where a thread reads the answer to the user's turn (`fit`); and the key
// each is drawn under there.
const WORKING = ".lf-thread-working";
const FACE = "face:";
const WORKING_WORDS = ".lf-thread-working-words";

/** The answer waiting past the foot of the box that scrolls a thread behind New reply, by
 *  its first message or the face of the step that stands for it, New reply's words, and
 *  the user's turn it answers. */
export type AnswerWait = Readonly<{ message: string; label: string; turn: string }>;
const waitValue = Atom.family((_key: string) =>
  Atom.make<AnswerWait | null>(null).pipe(Atom.keepAlive),
);

// The user's last turn in a thread, by its key, as threadChange reads it (held-news.js).
const lastTurn = (model: ChangeReading) =>
  model.messages.findLast((message) => message.author === "user" && !message.progress)
    ?.key;
// The last message of a thread, by its key, work under way aside.
const lastMessage = (model: ChangeReading) =>
  model.messages.findLast((message) => !message.progress)?.key;
// The message above the last thing a thread draws since the user's last turn, a reply or
// the work under way, by its key: none where the turn is the last.
function aboveLast(model: ChangeReading) {
  const said = model.messages.filter(({ progress }) => !progress);
  const turn = said.findLastIndex(({ author }) => author === "user");
  const works = model.working || model.messages.at(-1)?.progress;
  return turn < 0 ? undefined : said.slice(turn).at(works ? -1 : -2)?.key;
}
// The replies to the user's `turn` that `model` draws and `prior` didn't, by their keys:
// none where `prior` didn't draw the turn.
function newReplies(prior: ChangeReading, model: ChangeReading, turn: string) {
  const drew = new Set(prior.messages.map(({ key }) => key));
  if (!drew.has(turn)) return [];
  return model.messages
    .slice(model.messages.findIndex(({ key }) => key === turn) + 1)
    .filter(({ key, progress }) => !progress && !drew.has(key))
    .map(({ key }) => key);
}

/** New reply's wait in the thread `key` names, which reads as none once the thread has
 *  left the page or the turn it answers is no longer the user's last. */
export const answerWaitAtom = Atom.family((key: string) =>
  Atom.writable(
    (get): AnswerWait | null => {
      const wait = get(waitValue(key));
      const reading = wait && get(threadReadingAtom(key));
      return reading && lastTurn(reading) === wait.turn ? wait : null;
    },
    (ctx, wait: AnswerWait | null) => ctx.set(waitValue(key), wait),
  ),
);

/** The answers of the thread drawn in `node`, its transcript `transcript()` scrolled by
 *  `box()`. `redraw` has the owner call `awaitedDrawn` where New reply's words already
 *  stand. `shrink()` is its reply row's shrink (reply-box.js, `replyShrink`), which plays
 *  with an unfolding turn. `wait` is the thread's New reply wait (`answerWaitAtom`) in
 *  `registry`. */
export function threadAnswers({
  node,
  transcript,
  box,
  redraw,
  shrink,
  wait,
  registry,
}: {
  node: () => HTMLElement;
  transcript: () => HTMLElement;
  box: () => HTMLElement | null;
  redraw: () => void;
  shrink: () => HeightTransition | null;
  wait: Atom.Writable<AnswerWait | null>;
  registry: AtomRegistry.AtomRegistry;
}) {
  let drawn: ChangeReading | null = null;
  let priorRows: readonly TranscriptRow[] = [];
  let pendingUnfold: {
    kind: "message" | "face";
    key: string;
    priorSize: number | null;
  } | null = null;
  let unfold: Animation | null = null;
  // The replies to the user's last turn drawn since the box last stood at its size, none
  // where only work has arrived, with the message above them and how far the box scrolled
  // before them (`fit`).
  let unfitted: {
    turn: string;
    above: string;
    replies: readonly string[];
    limit: number;
  } | null = null;
  // The answer waiting past the box's foot behind New reply (`wait`), set here until the
  // frame that draws New reply (`fit`), and the box this thread watches for it
  // (`reached`).
  let pending: AnswerWait | null = null;
  const waiting = () => pending ?? registry.get(wait);
  let watched: { scroller: HTMLElement; stop: () => void } | null = null;
  // How the box and the transcript stood as the latest draw began (`measure`): the box's
  // offset, and the last message then drawn with where it stood in the transcript.
  type Measured = {
    limit: number;
    height: number;
    top: number;
    last: HTMLElement | null;
    lastTop: number;
  };
  let measured: Measured | null = null;
  // The placement that brings the message above into sight over New reply once the draw
  // showing New reply has committed (`awaitedDrawn`).
  let revealAbove: (() => void) | null = null;

  const answerNode = (key: string) =>
    key.startsWith(FACE)
      ? transcript().querySelector(
          `${WORKING}[data-lf-face="${CSS.escape(key.slice(FACE.length))}"]`,
        )
      : transcriptMessage(transcript(), key);

  const stopWatching = () => {
    watched?.stop();
    watched = null;
  };
  const watch = (scroller: HTMLElement) => {
    if (watched?.scroller === scroller) return;
    stopWatching();
    scroller.addEventListener("scroll", reached, { passive: true });
    const stopSizes = watchHeld(scroller, reached);
    watched = {
      scroller,
      stop: () => {
        scroller.removeEventListener("scroll", reached);
        stopSizes();
      },
    };
  };
  const stopWaiting = () => {
    pending = null;
    stopWatching();
    registry.set(wait, null);
  };

  // Whether the first line of the words of `message` stands above the foot of the box
  // `scroller`, or above New reply where that covers the foot.
  function inSight(message: string, scroller: HTMLElement) {
    const words = answerNode(message)?.querySelector(
      `${MESSAGE_BODY}, ${WORKING_WORDS}`,
    );
    if (!words) return false;
    const line = Number.parseFloat(getComputedStyle(words).lineHeight);
    const awaited = node().querySelector(".lf-awaited")?.getBoundingClientRect();
    const foot = awaited?.top ?? scroller.getBoundingClientRect().bottom;
    return words.getBoundingClientRect().top + line <= foot;
  }

  // Focusing New reply can scroll the box to reveal it. That scroll must not take the
  // focused press away before its Enter.
  function reached() {
    const stood = waiting();
    const scroller = box();
    if (!stood || !scroller || !inSight(stood.message, scroller)) return;
    const at = focused(readAtom);
    if (at?.matches(".lf-new-reply") && node().contains(at)) return;
    stopWaiting();
  }

  // How far the box can scroll `message` up toward its top edge: to that edge's padding,
  // but no further than back to the box's start, since a first message pulls its band into
  // that padding (surfaces.css) and stands in sight there. Negative where the message's
  // head stands above that edge.
  function headroom(message: HTMLElement, scroller: HTMLElement) {
    const pad = Number.parseFloat(getComputedStyle(scroller).paddingTop);
    return Math.max(
      message.getBoundingClientRect().top - scroller.getBoundingClientRect().top - pad,
      -scroller.scrollTop,
    );
  }
  const fitsFrom = (message: HTMLElement, scroller: HTMLElement) =>
    scroller.scrollHeight - scroller.scrollTop - headroom(message, scroller) <=
    scroller.clientHeight;

  // The message `key` names, unless its head has gone out of sight above.
  function headInSight(key: string | undefined, scroller: HTMLElement) {
    const message = key && transcriptMessage(transcript(), key);
    return message && headroom(message, scroller) >= -SCROLL_SLACK ? message : null;
  }

  // Read where the box stands at its size, after layout and before the frame is shown.
  function fit() {
    const stood = unfitted;
    unfitted = null;
    const scroller = box();
    if (!stood || !scroller) return;
    const list = transcript();
    const above = transcriptMessage(list, stood.above);
    if (!above) return;
    // The thread places the box now, so a send's landing at its end is over.
    endThreadLanding(node());
    const was = waiting();
    // A reader whose wheel, finger or key has the box scrolling stands where it takes
    // them, though the box hasn't moved yet: the browser applies that scroll a frame
    // or more after the input, and a write of the box meanwhile cancels it. The delayed
    // write below asks again, for an input made since, and stands back where the box no
    // longer stands where this read it: the browser can apply a wheel's scroll before the
    // page hears the wheel or the scroll, as it does for macOS's precise wheels.
    const top = scroller.scrollTop;
    const atEnd = !readerScrolls(scroller) && stood.limit - top <= SCROLL_SLACK;
    if (!was && atEnd && fitsFrom(above, scroller)) {
      scrollToEnd(scroller);
      return;
    }
    const working: NodeListOf<HTMLElement> = list.querySelectorAll(WORKING);
    const work = [...working].find((each) => renderedOrder(above, each) < 0);
    const reply = stood.replies.length > 0;
    const arrived = reply ? stood.replies : work ? [FACE + work.dataset.lfFace] : [];
    if (!arrived.length) return;
    const message = arrived.find((each) => !inSight(each, scroller));
    if (!message) {
      if (was) stopWaiting();
      return;
    }
    if (was?.message === message) return;
    const next: AnswerWait = {
      message,
      label: reply ? "New reply" : "New message",
      turn: stood.turn,
    };
    pending = next;
    watch(scroller);
    // New reply joins the box, whose children other observers watch, so it is drawn in
    // the next frame, after the transcript is drawn.
    nextRender(() => {
      if (pending !== next) return;
      pending = null;
      registry.set(wait, next);
      // Check for a reader scroll before the draw, then place the message above once
      // New reply has its final size.
      const place =
        !was &&
        atEnd &&
        above.isConnected &&
        !readerScrolls(scroller) &&
        scroller.scrollTop === top;
      revealAbove = place
        ? () => {
            if (waiting() !== next || !above.isConnected) return;
            // Show the message above New reply, its head first if it cannot fit.
            const scale = scrollAxes(scroller).y.y;
            const foot = node().querySelector(".lf-awaited")?.getBoundingClientRect();
            if (!scale || !foot) return;
            const below = above.getBoundingClientRect().bottom - foot.top;
            const by = carried(
              above,
              scroller,
              Math.min(Math.max(below, 0), headroom(above, scroller)) / scale,
            );
            if (by) stepTo(scroller, scroller.scrollTop + by);
          }
        : null;
      redraw();
    });
  }

  // WebKit can lay the thread out halfway through a draw, once the rows it takes away are
  // gone and before those it adds are in, which pulls back a box standing near its end.
  // The box goes back where it stood, less the height that left above the last message,
  // which scroll anchoring has already taken off.
  function standAgain(scroller: HTMLElement, { top, last, lastTop }: Measured) {
    if (readerScrolls(scroller)) return;
    const stood = top + Math.min(0, (last?.offsetTop ?? 0) - lastTop);
    if (scroller.scrollTop < stood) setScroll(scroller, { top: stood });
  }

  function trackUnfold(rows: readonly TranscriptRow[], unfolds: boolean) {
    if (!unfolds) pendingUnfold = null;
    const hadFace = priorRows.some((row) => row.kind === "face");
    const list = transcript();
    const facePriorSize =
      unfolds && hadFace && motionPlays() && list.isConnected
        ? (measured?.height ?? list.getBoundingClientRect().height)
        : null;
    const prevKeys = new Set(priorRows.map(transcriptRowKey));
    const added = rows.filter((row) => !prevKeys.has(transcriptRowKey(row)));
    const tail = rows.at(-1);
    if (added.length) {
      unfold?.cancel();
      unfold = null;
      if (unfolds && tail && added.length === 1 && added[0] === tail) {
        if (tail.kind === "message")
          pendingUnfold = {
            kind: "message",
            key: tail.message.key,
            priorSize: facePriorSize,
          };
        else if (tail.kind === "face")
          pendingUnfold = { kind: "face", key: tail.id, priorSize: null };
        else pendingUnfold = null;
      } else pendingUnfold = null;
    }
    priorRows = rows;
  }

  function unfoldArrival() {
    const pending = pendingUnfold;
    pendingUnfold = null;
    if (!pending) return;
    const list = transcript();
    const arrived =
      pending.kind === "message"
        ? transcriptMessage(list, pending.key)
        : list.querySelector<HTMLElement>(
            `:scope > [data-lf-face="${CSS.escape(pending.key)}"]`,
          );
    if (!arrived || !showsContents(arrived)) return;
    const played = unfoldBlock(
      arrived,
      pending.priorSize !== null
        ? { container: list, priorSize: pending.priorSize }
        : null,
    );
    if (!played) return;
    unfold = played;
    if (pending.kind === "message") keeps(arrived, "data-lf-append-tail", "");
    const release = () => {
      if (unfold === played) unfold = null;
      if (pending.kind === "message") keeps(arrived, "data-lf-append-tail", null);
    };
    played.finished.then(release, release);
  }

  return {
    /** The owner's committed draw shows New reply as `awaited` says: the message above
     *  the reply comes into sight over it where its placement asked. */
    awaitedDrawn() {
      const start = revealAbove;
      revealAbove = null;
      start?.();
    },
    /** Whether an answer to the user's turn is this box's to place: one not yet
     *  fitted, or one New reply stands for; never where no box scrolls the thread. */
    answering: () => Boolean(box() && (unfitted || waiting())),
    /** Reads how the box and the transcript stand, as a draw begins, for the `drawing`
     *  call that follows its commit. */
    measure() {
      const scroller = box();
      const key = drawn && lastMessage(drawn);
      const last = key ? transcriptMessage(transcript(), key) : null;
      measured = scroller
        ? {
            limit: scrollLimit(scroller),
            height: transcript().getBoundingClientRect().height,
            top: scroller.scrollTop,
            last,
            lastTop: last?.offsetTop ?? 0,
          }
        : null;
    },
    /** The thread draws `model`, unfolding a turn that arrives at its tail where
     *  `unfolds`: reads what changed since the reading it last drew. */
    drawing(model: ChangeReading, unfolds: boolean) {
      const prior = drawn;
      drawn = model;
      const scroller = box();
      if (scroller && measured) standAgain(scroller, measured);
      const turn = lastTurn(model);
      const above = unfitted?.above ?? (prior && lastMessage(prior));
      const replies = prior && turn ? newReplies(prior, model, turn) : [];
      const answers = prior && scroller && threadChange(prior, model)?.answers;
      if (
        turn &&
        above &&
        scroller &&
        (answers || (replies.length && !waiting() && headInSight(above, scroller)))
      )
        unfitted = {
          turn,
          above,
          replies: [...(unfitted?.replies ?? []), ...replies],
          limit: unfitted?.limit ?? measured?.limit ?? scrollLimit(scroller),
        };
      trackUnfold(
        transcriptRows(model.messages, model.summaries, model.working),
        unfolds && Boolean(scroller) && prior !== null,
      );
      measured = null;
    },
    /** The container has stood the thread where it draws it: its box at its size. Fits
     *  the answer, and unfolds an arriving turn where the box doesn't scroll, or drops
     *  the unfold where it does. */
    settled() {
      fit();
      const scroller = box();
      const stood = waiting();
      // A wait ends where what it waits for is gone, as a step's face is once its answer
      // came while no box drew the thread.
      if (stood && !answerNode(stood.message)) stopWaiting();
      else if (stood && scroller) {
        watch(scroller);
        reached();
      }
      if (scroller && !waiting() && scrollLimit(scroller) <= 0.5) {
        unfoldArrival();
        shrink()?.play({ durationToken: "--lf-motion-fold" });
      } else {
        pendingUnfold = null;
        shrink()?.cancel();
      }
    },
    /** A box following its end asks this as the end moves, with how the box stood
     *  before the move: whether the thread places that end itself (the header). A move
     *  that only changes the box's room, as a reply being typed does, is the box's. */
    placesEnd(before: Extent) {
      if (unfitted || waiting()) return true;
      const scroller = box();
      if (!scroller || scroller.scrollHeight <= before.extent + 0.5) return false;
      const above = headInSight(drawn ? aboveLast(drawn) : undefined, scroller);
      return Boolean(above && !fitsFrom(above, scroller));
    },
    /** Shows the answer waiting past the box's foot: its start comes into sight. The
     *  press that took New reply away leaves the user on the thread, as showing a
     *  thread's held news does. */
    showAnswer() {
      const stood = waiting();
      if (!stood) return;
      focusDestination(wholeThread(node()), "move");
      stopWaiting();
      const answer = answerNode(stood.message);
      if (answer) scrollIntoView(answer, { block: "start" });
    },
    /** The box scrolls to the messages' start or end, the user on the thread. */
    jump(to: "start" | "end") {
      const scroller = box();
      if (!scroller) return;
      focusDestination(wholeThread(node()), "move");
      stepTo(scroller, to === "end" ? scrollLimit(scroller) : 0);
    },
    /** Stops hearing the box and the arriving turn's unfold, as the thread's view ends;
     *  New reply's wait stays the thread's. */
    stop() {
      pending = null;
      stopWatching();
      revealAbove = null;
      pendingUnfold = null;
      unfold?.cancel();
      unfold = null;
    },
  };
}
