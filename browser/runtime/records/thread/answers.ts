/* What a thread whose transcript a box scrolls does with the answer to the user's last
   turn and with each turn that arrives (`threadAnswers`), for the cards a box scrolls
   (card.ts): a margin card's own transcript, and the floating panel's view.

   - An answer arriving after the user's turn is the thread's to place, once the box
     that scrolls it stands at its size (`settled`): where it fits below the turn with
     the box at its end, the box follows it there; otherwise New reply waits at the
     box's foot, the turn stays in sight, and a press on New reply, or a scroll bringing
     the answer's start above it, shows the answer (`showAnswer`). A user's next turn,
     sent from any surface, takes New reply away (`answerWaitAtom`).
   - A box following its end asks `placesEnd` as the end moves: the thread places that
     end while an answer is its to place, and again once an answer the end followed into
     sight grows, as a picture in it loads.
   - A single turn arriving at the transcript's tail unfolds from collapsed height where
     the box doesn't scroll, as the card refits around it (`unfoldBlock`); a reply row
     the send emptied shrinks with it, or at once where the turn doesn't unfold.

   The owner calls `drawing` with each reading it draws, before its draw commits, or
   after it where it called `measure` as the draw began. New reply's wait is the
   thread's (`answerWaitAtom`), so the thread drawn on another surface that scrolls it
   still says it: a box that takes it up ends it where the answer already stands in sight
   there (`settled`), and a box's own scroll to the answer or a press of New reply ends
   it too. A card no box scrolls, as a seat, places no answer and ends no wait, since
   drawing an answer below what the reader sees is no sign they reached it. The owner
   draws New reply as the wait says,
   `redraw` asks it to draw again, and it calls `awaitedDrawn` once its committed draw
   shows New reply. */
import { Atom, type AtomRegistry } from "/vendor/effect-ui.js";
import { nextRender } from "../../lib/frame-pass.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import { keeps } from "../../lib/keeps.js";
import { stepTo, SCROLL_SLACK, scrollLimit, scrollToEnd } from "../../dom/scrolling.js";
import { browserScrolls, readerScrolls, setScroll } from "../../dom/arrivals.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { scrollAxes } from "../../dom/element-axes.js";
import { renderedOrder } from "../../lib/shadow-tree.js";
import { carried, showsContents } from "../../dom/geometry.js";
import { motionPlays, unfoldBlock, type HeightTransition } from "../../dom/motion.js";
import { wholeThread } from "./selectors.js";
import { threadReadingAtom } from "./thread-card.js";
import {
  threadChange,
  transcriptMessage,
  type ChangeReading,
  type ThreadChange,
} from "./held-news.js";
import { transcriptRowKey, transcriptRows, type TranscriptRow } from "./transcript.js";

type Answer = NonNullable<ThreadChange["answers"]>;
type Extent = { extent: number; limit: number };

// A step's face (transcript.js), the working message among them, standing for the work
// under way where a thread reads the answer to the user's turn (`fit`); and the key
// each is drawn under there.
const WORKING = ".lf-thread-working";
const FACE = "face:";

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
 *  `box()`, drawn again by `redraw`; `shrink()` is its reply row's shrink
 *  (reply-box.js, `replyShrink`), which plays with an unfolding turn. `wait` is the thread's New reply wait (`answerWaitAtom`) in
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
  // The answer to the user's last turn drawn since the box last stood at its size, and
  // how the box stood before (`fit`).
  let unfitted: { answer: Answer; before: Extent } | null = null;
  // The answer the box's end last followed into sight, while it answers the user's last
  // turn (`placesEnd`).
  let followed: Answer | null = null;
  // The answer waiting past the box's foot behind New reply (`wait`), set here until the
  // frame that draws New reply (`fit`), and the box whose scrolls this thread hears for
  // it (`sawAnswer`).
  let pending: AnswerWait | null = null;
  const waiting = () => pending ?? registry.get(wait);
  let listening: HTMLElement | null = null;
  // The wait this box last stood holding: one it placed, or one the thread brought from
  // another surface, which it reads as it first stands holding it (`settled`).
  let heard: AnswerWait | null = null;
  // How the box and the transcript stood as the latest draw began (`measure`): the box's
  // offset, and the last message then drawn with where it stood in the transcript.
  type Measured = Extent & {
    height: number;
    top: number;
    last: HTMLElement | null;
    lastTop: number;
  };
  let measured: Measured | null = null;
  // The placement that brings the user's turn into sight above New reply once the draw
  // showing New reply has committed (`awaitedDrawn`).
  let revealTurn: (() => void) | null = null;

  const answerNode = (key: string) =>
    key.startsWith(FACE)
      ? transcript().querySelector(
          `${WORKING}[data-lf-face="${CSS.escape(key.slice(FACE.length))}"]`,
        )
      : transcriptMessage(transcript(), key);

  const stopListening = () => {
    listening?.removeEventListener("scroll", sawAnswer);
    listening = null;
  };
  const listen = (scroller: HTMLElement) => {
    if (listening === scroller) return;
    stopListening();
    listening = scroller;
    scroller.addEventListener("scroll", sawAnswer, { passive: true });
  };
  const stopWaiting = () => {
    pending = null;
    stopListening();
    registry.set(wait, null);
  };

  // Whether the answer `stood` waits for stands in sight in the box `scroller`: its start
  // above New reply's foot, or within the box where New reply isn't drawn yet.
  function inSight(stood: AnswerWait, scroller: HTMLElement) {
    const answer = answerNode(stood.message);
    if (!answer) return false;
    const start = answer.firstElementChild ?? answer;
    const press = node().querySelector(".lf-new-reply");
    const foot = press
      ? (press.parentElement ?? press).getBoundingClientRect().top
      : scroller.getBoundingClientRect().bottom;
    return start.getBoundingClientRect().top < foot;
  }

  // Scrolling the answer's start into sight above New reply takes New reply away, the
  // box keeping its height. A scroll Leaf makes, as keeping the box's foot beside a
  // growing field (dom/scrolling.js, `keepFoot`), is not the user going there.
  function sawAnswer() {
    const stood = waiting();
    if (!stood || !listening || !browserScrolls(listening)) return;
    const press = node().querySelector(".lf-new-reply");
    // Focusing New reply can scroll this box to reveal the press. That scroll must not
    // remove the focused press before its Enter can activate it.
    if (!press || press === focused(readAtom) || !inSight(stood, listening)) return;
    stopWaiting();
    redraw();
  }

  // Read where the box stands at its size, after layout and before the frame is shown.
  function fit() {
    const stood = unfitted;
    unfitted = null;
    const scroller = box();
    if (!stood || !scroller) return;
    const { answer, before } = stood;
    const list = transcript();
    const turn = transcriptMessage(list, answer.turn);
    if (!turn) return;
    const working: NodeListOf<HTMLElement> = list.querySelectorAll(WORKING);
    const work = [...working].find((each) => renderedOrder(turn, each) < 0);
    const message = answer.reply ?? (work ? FACE + work.dataset.lfFace : null);
    if (!message) return;
    const was = waiting();
    // An answer folding the work before it into less room moves nothing either, though
    // it takes over a New message the work left waiting. Its later growth is placed again
    // too, as a followed answer's is (`placesEnd`).
    if (!was && scroller.scrollHeight <= before.extent + 0.5) {
      followed = answer;
      return;
    }
    // A reader whose wheel, finger or key has the box scrolling stands where it takes
    // them (header), though the box hasn't moved yet: the browser applies that scroll a frame
    // or more after the input, and a write of the box meanwhile cancels it. The delayed
    // write below asks again, for an input made since, and stands back where the box no
    // longer stands where this read it: the browser can apply a wheel's scroll before the
    // page hears the wheel or the scroll, as it does for macOS's precise wheels.
    const top = scroller.scrollTop;
    const atEnd = !readerScrolls(scroller) && before.limit - top <= SCROLL_SLACK;
    // How far the box can scroll the turn up toward its top edge: to that edge's
    // padding, but no further than back to the box's start, since a first message pulls
    // its band into that padding (surfaces.css) and stands in sight there.
    const pad = Number.parseFloat(getComputedStyle(scroller).paddingTop);
    const from = () =>
      Math.max(
        turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top - pad,
        -scroller.scrollTop,
      );
    if (
      !was &&
      atEnd &&
      scroller.scrollHeight - scroller.scrollTop - from() <= scroller.clientHeight
    ) {
      scrollToEnd(scroller);
      followed = answer;
      return;
    }
    if (was?.message === message) return;
    const next: AnswerWait = {
      message,
      label: answer.reply ? "New reply" : "New message",
      turn: answer.turn,
    };
    pending = next;
    heard = next;
    listen(scroller);
    // New reply joins the box, whose children other observers watch, so it is drawn in
    // the next frame, after the transcript is drawn.
    nextRender(() => {
      if (pending !== next) return;
      pending = null;
      registry.set(wait, next);
      // Check for a reader scroll before the draw, then place the turn once
      // New reply has its final size.
      const place =
        !was &&
        atEnd &&
        turn.isConnected &&
        !readerScrolls(scroller) &&
        scroller.scrollTop === top;
      revealTurn = place
        ? () => {
            if (waiting() !== next || !turn.isConnected) return;
            // Show the turn above New reply, its head first if it cannot fit.
            const scale = scrollAxes(scroller).y.y;
            const foot = node().querySelector(".lf-awaited")?.getBoundingClientRect();
            if (!scale || !foot) return;
            const below = turn.getBoundingClientRect().bottom - foot.top;
            const by = carried(
              turn,
              scroller,
              Math.min(Math.max(below, 0), from()) / scale,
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
    /** The owner's committed draw shows New reply as `awaited` says: the user's turn
     *  comes into sight above it where its placement asked. */
    awaitedDrawn() {
      const start = revealTurn;
      revealTurn = null;
      start?.();
    },
    /** Whether an answer to the user's turn is this box's to place: one not yet
     *  fitted, or one New reply stands for; never where no box scrolls the thread. */
    answering: () => Boolean(box() && (unfitted || waiting())),
    /** Reads how the box and the transcript stand, as a draw begins, for the `drawing`
     *  call that follows its commit. */
    measure() {
      const scroller = box();
      const key = drawn?.messages.findLast((message) => !message.progress)?.key;
      const last = key ? transcriptMessage(transcript(), key) : null;
      measured = scroller
        ? {
            extent: scroller.scrollHeight,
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
      const change = prior && scroller ? threadChange(prior, model) : null;
      if (followed && lastTurn(model) !== followed.turn) followed = null;
      if (change?.answers && scroller)
        unfitted = {
          answer: change.answers,
          before: unfitted?.before ?? {
            extent: measured?.extent ?? scroller.scrollHeight,
            limit: measured?.limit ?? scrollLimit(scroller),
          },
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
      // A wait the thread brought from another surface is heard in this one's box. It
      // ends where the answer it waits for already stands in sight here, read as the box
      // first stands holding it, as the user scrolling it there ends one (`sawAnswer`);
      // and any wait ends where what it waits for is gone, as a step's face is once its
      // answer came while no box drew the thread.
      const stood = waiting();
      const carried = stood !== heard;
      heard = stood;
      if (
        stood &&
        (!answerNode(stood.message) ||
          (carried && scroller && inSight(stood, scroller)))
      )
        stopWaiting();
      else if (scroller && stood) listen(scroller);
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
      const answer = followed;
      const scroller = box();
      if (!answer || !scroller || scroller.scrollHeight <= before.extent + 0.5)
        return false;
      followed = null;
      unfitted = { answer, before };
      fit();
      return true;
    },
    /** Shows the answer waiting past the box's foot: its start comes into sight. The
     *  press that took New reply away leaves the user on the thread, as showing a
     *  thread's held news does. */
    showAnswer() {
      const stood = waiting();
      if (!stood) return;
      focusDestination(wholeThread(node()), "move");
      stopWaiting();
      redraw();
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
      stopListening();
      revealTurn = null;
      pendingUnfold = null;
      unfold?.cancel();
      unfold = null;
    },
  };
}
