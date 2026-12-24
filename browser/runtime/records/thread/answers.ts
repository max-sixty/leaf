/* What a thread whose transcript a box scrolls does with the answer to the user's last
   turn and with each turn that arrives (`threadAnswers`), for the cards a box scrolls
   (card.ts): a margin card's own transcript, and the floating panel's view.

   - An answer arriving after the user's turn is the thread's to place, once the box
     that scrolls it stands at its size (`settled`): where it fits below the turn with
     the box at its end, the box follows it there; otherwise the turn stays in sight. So
     is each reply that comes after it while the turn's head still stands in sight and
     the box has shown every reply since (`kept`).
   - New reply stands at the box's foot only while the first words of the reply placed so
     stand out of sight below it. A press on it shows them (`showAnswer`), and whatever
     else brings them into sight takes it away (`reached`): a scroll of the user's or of
     Leaf's, more room for the box, or a change in what the box holds. So does the user's
     next turn, sent from any surface (`answerWaitAtom`). A reply that runs on past the
     foot from words in sight has the jump to the thread's end there instead
     (thread-view.ts, `jump`).
   - A box following its end asks `placesEnd` as the end moves: the thread places that
     end while an answer is its to place, and keeps the turn in sight as a reply the box
     has shown grows, as a picture in it loads.
   - A single turn arriving at the transcript's tail unfolds from collapsed height where
     the box doesn't scroll, as the card refits around it (`unfoldBlock`); a reply row
     the send emptied shrinks with it, or at once where the turn doesn't unfold.

   The owner calls `drawing` with each reading it draws, before its draw commits, or
   after it where it called `measure` as the draw began. New reply's wait is the
   thread's (`answerWaitAtom`), so the thread drawn on another surface that scrolls it
   still says it. A card no box scrolls, as a seat, places no answer and ends no wait, since
   drawing an answer below what the reader sees is no sign they reached it. The owner
   draws New reply as the wait says,
   `redraw` asks it to draw again, and it calls `awaitedDrawn` once its committed draw
   shows New reply. */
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
  // The user's last turn, once the box has shown every reply to it so far.
  let kept: string | null = null;
  // The answer waiting past the box's foot behind New reply (`wait`), set here until the
  // frame that draws New reply (`fit`), and the box this thread watches for it
  // (`reached`).
  let pending: AnswerWait | null = null;
  const waiting = () => pending ?? registry.get(wait);
  let watched: { scroller: HTMLElement; stop: () => void } | null = null;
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
  // The box has shown the answer `stood` waited for.
  const gotTo = (stood: AnswerWait) => {
    stopWaiting();
    kept = stood.turn;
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

  // New reply goes once the words it stands for are in sight, whatever brought them
  // there. Focusing New reply can scroll the box to reveal it, which must not take the
  // focused press away before its Enter.
  function reached() {
    const stood = waiting();
    const scroller = box();
    if (!stood || !scroller || !inSight(stood.message, scroller)) return;
    const at = focused(readAtom);
    if (at?.matches(".lf-new-reply") && node().contains(at)) return;
    gotTo(stood);
  }

  // How far the box can scroll `turn` up toward its top edge: to that edge's padding, but
  // no further than back to the box's start, since a first message pulls its band into
  // that padding (surfaces.css) and stands in sight there. Negative where the turn's head
  // stands above that edge.
  function headroom(turn: HTMLElement, scroller: HTMLElement) {
    const pad = Number.parseFloat(getComputedStyle(scroller).paddingTop);
    return Math.max(
      turn.getBoundingClientRect().top - scroller.getBoundingClientRect().top - pad,
      -scroller.scrollTop,
    );
  }
  const fitsFrom = (turn: HTMLElement, scroller: HTMLElement) =>
    scroller.scrollHeight - scroller.scrollTop - headroom(turn, scroller) <=
    scroller.clientHeight;

  // The turn `kept` names, until the user scrolls its head out of sight: they have left
  // it behind, and the box follows its end again.
  function keptTurn(scroller: HTMLElement) {
    const turn = kept === null ? null : transcriptMessage(transcript(), kept);
    return turn && headroom(turn, scroller) >= -SCROLL_SLACK ? turn : null;
  }

  // The first reply to `turn` that `model` draws and `prior` didn't.
  function nextReply(prior: ChangeReading, model: ChangeReading, turn: string) {
    const drew = new Set(prior.messages.map(({ key }) => key));
    const since = model.messages.slice(
      model.messages.findIndex(({ key }) => key === turn) + 1,
    );
    const reply = since.find(({ key, progress }) => !progress && !drew.has(key));
    return reply ? { turn, reply: reply.key } : null;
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
    // it takes over a New message the work left waiting.
    if (!was && scroller.scrollHeight <= before.extent + 0.5) {
      kept = answer.turn;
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
    if (!was && atEnd && fitsFrom(turn, scroller)) {
      scrollToEnd(scroller);
      kept = answer.turn;
      return;
    }
    if (was?.message === message) return;
    // The box stays with the turn, so a send's landing at the thread's end is over.
    endThreadLanding(node());
    if (inSight(message, scroller)) {
      if (was) stopWaiting();
      kept = answer.turn;
      return;
    }
    const next: AnswerWait = {
      message,
      label: answer.reply ? "New reply" : "New message",
      turn: answer.turn,
    };
    pending = next;
    watch(scroller);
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
              Math.min(Math.max(below, 0), headroom(turn, scroller)) / scale,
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
      if (kept !== null && lastTurn(model) !== kept) kept = null;
      const answer =
        change?.answers ??
        (change && prior && scroller && kept !== null && keptTurn(scroller)
          ? nextReply(prior, model, kept)
          : null);
      if (answer && scroller)
        unfitted = {
          answer,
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
      const turn = keptTurn(scroller);
      return Boolean(turn && !fitsFrom(turn, scroller));
    },
    /** Shows the answer waiting past the box's foot: its start comes into sight. The
     *  press that took New reply away leaves the user on the thread, as showing a
     *  thread's held news does. */
    showAnswer() {
      const stood = waiting();
      if (!stood) return;
      focusDestination(wholeThread(node()), "move");
      gotTo(stood);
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
      stopWatching();
      revealTurn = null;
      pendingUnfold = null;
      unfold?.cancel();
      unfold = null;
    },
  };
}
