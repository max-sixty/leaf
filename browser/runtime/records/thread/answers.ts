/* How a card whose transcript scrolls in a box, the margin card's own or the floating
   panel's view, shows the messages that arrive in it (`threadAnswers`, for card.ts).

   - New reply stands at the box's foot while the box holds a reply that arrived there
     and the user hasn't got to: it is unread, and its first line has not come into sight
     (`look`). Read tracking says what is unread (host/read-tracking.js), so New reply
     also goes once the user reads the reply on another surface or in another tab. A
     press brings the start of the first such reply into sight (`showAnswer`). New reply
     never stands for work under way, since progress is no news (deferred-updates.ts); for a
     reply whose first line is in sight, however far it runs on, since the jump to the
     thread's end stands there (thread-view.ts, `jump`); or for a reply that was there
     as the box opened, which Next unread leads to (thread-card.ts). It gives way to a
     rewrite it would cover (`giveWay`).
   - A box at its end follows its end as replies and work arrive and grow, but never past
     a start the user has yet to read from. It keeps the start of the message above what
     arrived in sight. Where that start is already out of sight above, as when the user
     has read to the end of a long reply, it keeps the start of what arrived. A box that
     would pass that start stays where it is, and moves only to clear the message above
     of New reply. So does a box in which the mouse rests on a control, such as Copy on
     the last message, which the user may be about to press. While the user rewrites one of
     the messages, or has words selected in them (`selectsIn`), the box stays where it is,
     and the surface holds the height it stands at (panel/box-motion.ts, `followCaret`;
     margin-card.ts, `measureThreadCard`). The answer to the user's own send then comes
     into the panel's view, past those starts (reply-landing.js, `landAnswer`). The thread
     places what arrives once the box stands at its size (`settled`). Later growth, as
     when a picture in the last reply loads, is the box's to follow, and it asks first
     whether the thread holds it back (`placesEnd`).
   - A single turn arriving at the transcript's tail unfolds from collapsed height where
     the box doesn't scroll, as the card refits around it (`unfoldBlock`); a reply row
     the send emptied shrinks with it, or at once where the turn doesn't unfold. The
     words of the user's own reply move from that row to their message instead
     (`settleSent`), where the thread fits before the send as well as after it.

   The owner calls `measure` as each draw begins and `drawing` with the reading it drew
   once that draw has committed. It draws New reply as `awaits` says, and calls
   `awaitedDrawn` once it has. */
import { nextRender } from "../../lib/frame-pass.js";
import { focusDestination, focused, onLocationChange } from "../../dom/focus.js";
import { readAtom } from "../../base/state-atom.js";
import { setAttrIfChanged } from "../../lib/dom-diff.js";
import { stepTo, SCROLL_SLACK, watchHeld } from "../../dom/scrolling.js";
import { scrollLimit } from "../../shared/scroll-range.js";
import { readerScrolls, setScroll } from "../../dom/arrivals.js";
import { selectsIn } from "../../dom/native-selection.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { underPointer } from "../../readings/user-place.js";
import { scrollAxes } from "../../dom/element-axes.js";
import { carried, showsContents, stuckBox } from "../../dom/geometry.js";
import { motion, motionPlays, unfoldBlock } from "../../dom/motion.js";
import { motionTime } from "../../shared/motion-timing.js";
import { isWithin } from "../../lib/composed-tree.js";
import { closestAcross, renderedUnder } from "../../shared/shadow-tree.js";
import { MESSAGE_BODY } from "../../base/ui-marks.js";
import { PRESSES } from "../../dom/control-selectors.js";
import { PRESS_FACE } from "../../dom/focus-box.js";
import { wholeThread } from "./selectors.js";
import { inRewrite } from "./message-edit.js";
import { replyShrink } from "./reply-box.js";
import { endThreadLanding } from "./reply-landing.js";
import { transcriptMessage, type ChangeReading } from "./deferred-updates.js";
import { transcriptRowKey, transcriptRows, type TranscriptRow } from "./transcript.js";

type Extent = { extent: number; limit: number };

/** The id of the first reply to the user's last message in `messages`, else null: what a
 *  send brings into view (reply-landing.js, `landAnswer`). */
export function answerIn(
  messages: readonly Readonly<{ id: string; author: string; progress: boolean }>[],
) {
  const said = messages.filter(({ progress }) => !progress);
  const last = said.findLastIndex(({ author }) => author === "user");
  return said[last + 1]?.id ?? null;
}

/** The last message of a thread, by its id, work under way aside. */
export const lastMessage = (model: Pick<ChangeReading, "messages">) =>
  model.messages.findLast((message) => !message.progress)?.id;
// The messages whose start a box at its end keeps as the last thing drawn grows, by
// their keys: the one above a reply, then the reply, or the one above work under way.
// None where the last is the user's turn.
function startsKept(model: ChangeReading) {
  const said = model.messages.filter(({ progress }) => !progress);
  if (model.working) return said.slice(-1);
  return said.at(-1)?.author === "user" ? [] : said.slice(-2);
}

/** The answers of the thread drawn in `node`, its transcript `transcript()` scrolled by
 *  `box()`. `awaits` hears whether New reply stands, each time that changes. `reply()`
 *  is its reply row, whose shrink (reply-box.js, `replyShrink`) plays with an unfolding
 *  turn. */
export function threadAnswers({
  node,
  transcript,
  box,
  awaits,
  reply,
}: {
  node: () => HTMLElement;
  transcript: () => HTMLElement;
  box: () => HTMLElement | null;
  awaits: (stands: boolean) => void;
  reply: () => Element | null;
}) {
  let drawn: ChangeReading | null = null;
  let priorRows: readonly TranscriptRow[] = [];
  let pendingUnfold:
    | { kind: "message"; key: string; priorSize: number | null; fitted: boolean }
    | { kind: "face"; priorSize: null }
    | null = null;
  // What draws the latest arrival on its way: its unfold, or its words' move from the
  // reply box (`settleSent`).
  let arriving: readonly (Animation | null)[] = [];
  // The message above what arrived since the box last stood at its size, and how far the
  // box scrolled before it (`fit`).
  let unfitted: { above: string; limit: number } | null = null;
  // The replies that arrived in this box and the user hasn't got to, by their keys, in
  // the thread's order (`look`), and whether New reply stands for them.
  let unreached: readonly string[] = [];
  let stands = false;
  const located = () => focused(readAtom);
  // The box watched for what brings those replies into sight.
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
  // The message to bring into sight over New reply once the draw showing New reply has
  // committed, and where the box stood as that was asked (`awaitedDrawn`).
  let reveal: { above: HTMLElement; top: number } | null = null;

  const stopWatching = () => {
    watched?.stop();
    watched = null;
  };
  const watch = (scroller: HTMLElement) => {
    if (watched?.scroller === scroller) return;
    stopWatching();
    scroller.addEventListener("scroll", look, { passive: true });
    const stopMoves = onLocationChange(() => void nextRender(look));
    const stopSizes = watchHeld(scroller, look);
    watched = {
      scroller,
      stop: () => {
        scroller.removeEventListener("scroll", look);
        stopMoves();
        stopSizes();
      },
    };
  };

  // Whether the first line of the words of the message `key` names stands above the foot
  // of the box `scroller`, or above New reply where that covers the foot. One the thread
  // draws no words of, as a message taken back, has none to wait for.
  function inSight(key: string, scroller: HTMLElement) {
    const words = transcriptMessage(transcript(), key)?.querySelector(MESSAGE_BODY);
    if (!words) return true;
    const line = Number.parseFloat(getComputedStyle(words).lineHeight);
    const awaited = node().querySelector(".lf-awaited")?.getBoundingClientRect();
    const end = scroller.getBoundingClientRect().bottom;
    const foot = Math.min(awaited?.top ?? end, end);
    return words.getBoundingClientRect().top + line <= foot;
  }

  // Lets go of each reply the user has got to, and says whether New reply stands for the
  // rest. New reply joins the box, whose children other observers watch, so the owner
  // draws it in the next frame, after the transcript is drawn.
  function look() {
    const scroller = box();
    if (!scroller) return;
    const unread = new Set(
      drawn?.messages.filter((message) => message.unread).map(({ id }) => id),
    );
    const left = unreached.filter((key) => unread.has(key) && !inSight(key, scroller));
    // Focusing New reply can scroll the box to reveal it. That scroll must not take the
    // focused press away before its Enter.
    const at = left.length ? null : located();
    if (at?.matches(".lf-new-reply") && node().contains(at)) return;
    unreached = left;
    if (left.length) watch(scroller);
    else stopWatching();
    giveWay(scroller);
    if (stands === left.length > 0) return;
    stands = !stands;
    nextRender(() => awaits(stands));
  }

  // The box may have no room for New reply beside a message the user is rewriting, as
  // where it holds the height of a one-line comment for them (panel/box-motion.js). New
  // reply then waits in its place after the messages rather than over the words.
  function giveWay(scroller: HTMLElement) {
    const awaited = node().querySelector(".lf-awaited");
    if (!awaited) return;
    const end = scroller.getBoundingClientRect().bottom;
    const foot = end - awaited.getBoundingClientRect().height + SCROLL_SLACK;
    const on = rewritten()?.getBoundingClientRect();
    const covers = on && on.top < end && on.bottom > foot;
    setAttrIfChanged(awaited, "data-lf-gives-way", covers ? "" : null);
  }

  // The message the user is rewriting, whose words the box keeps where they are, whatever
  // arrives under them.
  const rewritten = () => {
    const at = located();
    return inRewrite(at) && renderedUnder(at, transcript())
      ? closestAcross(at, ".lf-msg")
      : null;
  };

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

  // Whether the head of `message` has not gone out of sight above.
  const headInSight = (message: HTMLElement, scroller: HTMLElement) =>
    headroom(message, scroller) >= -SCROLL_SLACK;

  // Whether a scroll of the box would move a control from under the resting pointer.
  const aimedIn = (scroller: HTMLElement) => {
    const control = underPointer();
    return Boolean(
      control?.matches(`${PRESSES}, ${PRESS_FACE}`) &&
      isWithin(control, scroller) &&
      !stuckBox(control, scroller),
    );
  };

  // Places what arrived, where the box stands at its size, after layout and before the
  // frame is shown.
  function fit() {
    const stood = unfitted;
    unfitted = null;
    const scroller = box();
    const above = stood && transcriptMessage(transcript(), stood.above);
    if (!scroller || !above) return look();
    // The thread places the box now, so a send's landing at its end is over.
    endThreadLanding(node());
    // A reader whose wheel, finger or key has the box scrolling stands where it takes
    // them, though the box hasn't moved yet: the browser applies that scroll a frame
    // or more after the input, and a write of the box meanwhile cancels it. The write
    // once New reply is drawn asks again, for an input made since, and stands back where
    // the box no longer stands where this read it: the browser can apply a wheel's scroll
    // before the page hears the wheel or the scroll, as it does for macOS's precise
    // wheels.
    const top = scroller.scrollTop;
    const places =
      !stands &&
      !rewritten() &&
      !selectsIn(transcript()) &&
      !readerScrolls(scroller) &&
      !aimedIn(scroller) &&
      stood.limit - top <= SCROLL_SLACK;
    const next = above.nextElementSibling;
    const from =
      !headInSight(above, scroller) && next instanceof HTMLElement ? next : above;
    if (places && fitsFrom(from, scroller)) stepTo(scroller, scrollLimit(scroller));
    look();
    if (places) reveal = stands ? { above, top } : null;
  }

  // WebKit can lay the thread out halfway through a draw, once the rows it takes away are
  // gone and before those it adds are in, which pulls back a box standing near its end.
  // The box goes back where it stood, less the height that left above the last message,
  // which scroll anchoring has already taken off.
  function restoreScrollTop(scroller: HTMLElement, { top, last, lastTop }: Measured) {
    if (readerScrolls(scroller)) return;
    const stood = top + Math.min(0, (last?.offsetTop ?? 0) - lastTop);
    if (scroller.scrollTop < stood) setScroll(scroller, { top: stood });
  }

  const endArriving = () => {
    for (const part of arriving) part?.cancel();
    arriving = [];
  };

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
      endArriving();
      if (unfolds && tail && added.length === 1 && added[0] === tail) {
        if (tail.kind === "message")
          pendingUnfold = {
            kind: "message",
            key: tail.message.id,
            priorSize: facePriorSize,
            fitted: (measured?.limit ?? 0) <= 0.5,
          };
        else if (tail.kind === "face")
          pendingUnfold = { kind: "face", priorSize: null };
        else pendingUnfold = null;
      } else pendingUnfold = null;
    }
    priorRows = rows;
  }

  // Moves the words of the reply just sent from where they stood in `row` to where `sent`
  // draws them, or answers null where it can't. The message starts over the emptied row,
  // at the height the row had, and grows as the thread comes up off the row, which fades
  // in below it. Words taller than the row was, as those that scrolled in it, arrive as
  // any message does. The body's margin carries the growth, since WebKit animates no size
  // or margin of the message while its tint, a registered property, animates.
  //
  // Experimental: change this freely, or take it out. Without it the words leave the box
  // at once, and the message unfolds above it with a copy of them.
  function settleSent(sent: HTMLElement, row: Element | null) {
    const shrink = replyShrink(row);
    const stood = shrink?.captured() ?? 0;
    const text = sent.querySelector(".lf-msg-text");
    const first = text?.firstElementChild;
    if (!row || !shrink || !first || !motionPlays()) return null;
    if (text.getBoundingClientRect().height > stood) return null;
    const at = sent.getBoundingClientRect();
    const rest = row.getBoundingClientRect();
    const body = sent.querySelector(MESSAGE_BODY)!;
    const typed =
      row.querySelector(".lf-compose-field")!.clientTop +
      Number.parseFloat(getComputedStyle(row.querySelector("leaf-text")!).paddingTop);
    const shift = at.bottom - first.getBoundingClientRect().top + typed - stood;
    const margin = Number.parseFloat(getComputedStyle(body).marginBlockStart);
    const lifted = margin + stood + rest.top - at.bottom - at.height;
    const over = box()!.closest(".lf-fp-opened") ?? transcript();
    const panelRow = row.closest(".lf-fp-row");
    const ms = motionTime("--lf-motion-fold", sent);
    const parts = [
      motion(
        body,
        {
          marginBlockStart: [`${lifted}px`, `${margin}px`],
          translate: [`0 ${shift}px`, "0"],
        },
        ms,
      ),
      motion(over, { marginBlockEnd: [`${at.bottom - rest.bottom}px`, "0px"] }, ms),
      // The name, the box and the panel's line over it wait for the words to clear them.
      motion(
        sent.querySelector(".lf-msg-head")!,
        { opacity: [0, 0, 1], offset: [0, 0.8, 1] },
        ms,
      ),
      motion(row, { opacity: [0, 0, 1], offset: [0, 0.65, 1] }, ms),
      panelRow &&
        motion(panelRow, { backgroundImage: ["none", "none"], offset: [0, 0.8] }, ms),
    ];
    shrink.cancel();
    // What the user does in the box next shows at once, with everything at rest.
    const end = () => parts.forEach((part) => part?.cancel());
    row.addEventListener("focusin", end, { once: true });
    return parts;
  }

  function unfoldArrival() {
    const pending = pendingUnfold;
    pendingUnfold = null;
    if (!pending) return;
    const list = transcript();
    const arrived =
      pending.kind === "message"
        ? transcriptMessage(list, pending.key)
        : list.querySelector<HTMLElement>(":scope > .lf-thread-working");
    if (!arrived || !showsContents(arrived)) return;
    const { priorSize } = pending;
    const fitted = pending.kind === "message" && pending.fitted;
    arriving =
      priorSize === null
        ? ((fitted ? settleSent(arrived, reply()) : null) ?? [unfoldBlock(arrived)])
        : [unfoldBlock(arrived, { container: list, priorSize })];
    const [played] = arriving;
    if (!played || pending.kind !== "message") return;
    setAttrIfChanged(arrived, "data-lf-append-tail", "");
    const release = () => setAttrIfChanged(arrived, "data-lf-append-tail", null);
    played.finished.then(release, release);
  }

  return {
    /** The owner's committed draw shows New reply as `awaits` said: the message above
     *  the replies comes into sight over it, as far as keeps that message's head. */
    awaitedDrawn() {
      const to = reveal;
      reveal = null;
      const scroller = box();
      if (!to?.above.isConnected || !scroller || !stands) return;
      if (readerScrolls(scroller) || scroller.scrollTop !== to.top) return;
      const scale = scrollAxes(scroller).y.y;
      const foot = node().querySelector(".lf-awaited")?.getBoundingClientRect();
      if (!scale || !foot) return;
      const below = Math.max(to.above.getBoundingClientRect().bottom - foot.top, 0);
      const by = headInSight(to.above, scroller)
        ? Math.min(below, headroom(to.above, scroller))
        : below;
      const step = carried(to.above, scroller, by / scale);
      if (step) stepTo(scroller, scroller.scrollTop + step);
    },
    /** Whether where this box stands is the thread's to say: something that arrived is
     *  not yet fitted, or New reply stands; never where no box scrolls the thread. */
    answering: () => Boolean(box() && (unfitted || stands)),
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
      if (scroller && measured) restoreScrollTop(scroller, measured);
      const drew = new Set(prior?.messages.map(({ id }) => id));
      const arrived =
        prior && scroller
          ? model.messages.filter(({ id, unread }) => unread && !drew.has(id))
          : [];
      const rows = transcriptRows(model.messages, model.summaries, model.working);
      const works = rows.at(-1)?.kind === "face" && priorRows.at(-1)?.kind !== "face";
      const above = unfitted?.above ?? (prior && lastMessage(prior));
      if (scroller && above && (arrived.length || works))
        unfitted = {
          above,
          limit: unfitted?.limit ?? measured?.limit ?? scrollLimit(scroller),
        };
      // What arrives waits for the box to stand at its size (`settled`); a reading that
      // only marks a reply read ends New reply now.
      if (arrived.length) unreached = [...unreached, ...arrived.map(({ id }) => id)];
      else look();
      trackUnfold(rows, unfolds && Boolean(scroller) && prior !== null);
      measured = null;
    },
    /** The container has stood the thread where it draws it: its box at its size. Fits
     *  the answer, and unfolds an arriving turn where the box doesn't scroll, or drops
     *  the unfold where it does. */
    settled() {
      fit();
      const scroller = box();
      const shrink = replyShrink(reply());
      if (scroller && !stands && scrollLimit(scroller) <= 0.5) {
        unfoldArrival();
        shrink?.play({ durationToken: "--lf-motion-fold" });
      } else {
        pendingUnfold = null;
        shrink?.cancel();
      }
    },
    /** A box following its end asks this as the end moves, with how the box stood
     *  before the move: whether the thread places that end itself (the header). A move
     *  that only changes the box's room, as a reply being typed does, is the box's. */
    placesEnd(before: Extent) {
      if (unfitted || stands) return true;
      const scroller = box();
      if (!drawn || !scroller || scroller.scrollHeight <= before.extent + 0.5)
        return false;
      if (selectsIn(transcript())) return true;
      const from = startsKept(drawn)
        .map(({ id }) => transcriptMessage(transcript(), id))
        .find((message) => message && headInSight(message, scroller));
      return Boolean(from && !fitsFrom(from, scroller));
    },
    /** Brings into sight the start of the reply New reply names. The press leaves the
     *  user on the thread, as showing a thread's held news does. */
    showAnswer() {
      const [key, ...rest] = unreached;
      if (key === undefined) return;
      focusDestination(wholeThread(node()), "move");
      unreached = rest;
      const reply = transcriptMessage(transcript(), key);
      if (reply) scrollIntoView(reply, { block: "start" });
      look();
    },
    /** The box scrolls to the messages' start or end, the user on the thread. */
    jump(to: "start" | "end") {
      const scroller = box();
      if (!scroller) return;
      focusDestination(wholeThread(node()), "move");
      stepTo(scroller, to === "end" ? scrollLimit(scroller) : 0);
    },
    /** Stops hearing the box and the arriving turn's unfold, as the thread's view
     *  ends. */
    stop() {
      stopWatching();
      reveal = null;
      pendingUnfold = null;
      endArriving();
    },
  };
}
