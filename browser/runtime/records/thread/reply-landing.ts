/* Where a thread lands in the scroller that shows it: the geometry every route into a
   thread shares, whichever surface draws it.

   A thread that fits lands whole. A longer one lands its reply area, Send and Resolve
   with it, or the focused control alone where the editor is too tall for both. A reply
   row pinned to its scroller's foot (the panel card's) reads as
   shown wherever the transcript stands, so a landing on it lands the thread's end
   instead. The margin card's reply stands outside its transcript scroll and a reply
   landing reveals that transcript's end directly. The row is not declared a cover of
   the transcript: the caret lives in it, and the browser's own
   caret reveal would scroll the transcript on every keystroke to clear it. A thread too
   tall to show, landed as a whole, lands its reply row where one fits, and otherwise
   stays where it is while any of it is in front of the user (dom/geometry.js, `seenRect`):
   the nearest edge of a box taller than its room is a jump to its top, which a landing
   that takes the user somewhere makes (`readings/landing-scroll.js`, `alreadyShown`) and one
   that follows them into a thread they see doesn't.

   A send moves the box it was sent from, once the user saw it, by no more than the turn
   it adds above it, and no lower than the line typing keeps it within, even once the
   user is outside the box; a box out of view lands the turn around it
   (`readSendFoot`, `landSend`). The answer to that send comes into view too, while the
   send is still the last thing the user did (`awaitAnswer`, `landAnswer`). A box growing under the user's keystrokes keeps its
   controls in the band and the words just above it beside it. Growth reveals the
   writing area alone; earlier turns the reader has passed stay out of view. Every box a thread or a
   seat holds answers both, whichever owner built it. The climbs cross shadow roots,
   since a widget may draw a thread inside its own tree and still be scrolled by the
   page, and the box that scrolls a thread is the reading region's (`scrollerFor`). A
   thread in a surface fixed over the page, the margin card, is shown by bringing that
   surface back first (`readings/off-flow.js`). These landings serve thread navigation,
   sending, and editor growth. Merely entering a reply reveals its writing area
   instead (`landing.js`): a visible pinned row or a separate transcript keeps
   the turn the user was reading, even when it is not the latest one. A thread opened
   for reading, on a card or in the panel's view, shows its first unread turn, else
   its latest (`showReturnTurn`). */
import { Schema } from "/vendor/effect-ui.js";
import { setScroll } from "../../dom/arrivals.js";
import { seenRect, showsContents, slotTop, stuckBox } from "../../dom/geometry.js";
import { userScrollport } from "../../shared/scroll-range.js";
import { clamp } from "../../lib/rect.js";
import { scrollerFor } from "../../readings/reading-regions.js";
import { edgeAt, returnTo } from "../../readings/scroll-containers.js";
import { isWithin } from "../../lib/composed-tree.js";
import { bringBackSurfaceOf } from "../../readings/off-flow.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { standsAt } from "../../readings/user-place.js";
import {
  alreadyShown,
  fitsRun,
  fitsWhole,
  keepInBand,
  scrollIntoView,
} from "../../readings/landing-scroll.js";
import { moveScrollerBy, scrollToEnd } from "../../dom/scrolling.js";
import {
  SAY_BOX,
  SAY_ROW,
  THREAD,
  THREAD_SAY_ROW,
  drawnParts,
  ownSayRow,
  wholeThread,
} from "./selectors.js";
import type { ThreadReading } from "../../base/saved-position.js";
import { drawingWidget } from "../../base/widget-roots.js";
import type { ThreadRecord } from "./thread-card.js";
import { firstUnreadIn } from "../../state/thread/model.js";

// The reply row standing in thread `held`, the one `control` is in where it is in one,
// found from the control's ancestors, as a keystroke in the row asks.
const replyRowOf = (held: Element, control: Element) => {
  if (control === held) return held.querySelector(THREAD_SAY_ROW);
  const row = control.closest(SAY_ROW);
  return row && ownSayRow(held, row) ? row : null;
};
// A reply row pinned to its scroller's foot (a panel card's) stands in the band
// while the thread's end lies below it, so aiming a scroll at it moves nothing: its place
// in the transcript is the thread's end. Pinned is the row itself stuck, which includes
// the row standing on its foot line at the thread's very end (dom/geometry.js, `stuckBox`).
export const pinnedReply = (reply: Element | null | undefined) =>
  reply != null && stuckBox(reply) === reply ? reply : null;
// The common transcript is a separate reading region only when its container bounds it.
// This asks the transcript the test `regionScrollBehavior` asks a region's body rather than
// asking `regionScrollBehavior`: the transcript is a registered region only in a floating
// card, and elsewhere that reading would answer for the threads list around it.
const separateTranscript = (held: Element) => {
  const transcript = held.querySelector(
    ":scope > .lf-thread-view > .lf-thread-transcript",
  );
  return transcript && userScrollport(getComputedStyle(transcript).overflowY)
    ? transcript
    : null;
};

// Keep a whole thread in view when it fits. A long thread reveals its reply
// area, including Send and Resolve; an oversized editor reveals only its control.
// scrollIntoView(nearest) on a card spanning both edges otherwise moves nothing, and
// so does one aimed at a pinned reply row, so a long thread with one lands its end.
// A control inside the thread that the user already sees stays where it is, as a
// summary's Show or Hide does: bringing the rest of the thread into view would carry
// it from under their aim (browser/AGENTS.md, "The page holds still under the user's aim"). A reply row pinned to its
// scroller's foot stays put whatever lands, so its landing still shows the thread's end.
const landingTarget = (
  held: Element,
  control: Element,
): { node: Element | null; block?: ScrollLogicalPosition } => {
  const reply = replyRowOf(held, control);
  if (control !== held && !pinnedReply(reply) && alreadyShown(control))
    return { node: null };
  if (fitsWhole(held)) return { node: held };
  // The thread itself, landed as a whole, is not a way into its pinned reply.
  if (pinnedReply(reply))
    return control === held ? { node: null } : { node: held, block: "end" };
  if (reply && fitsWhole(reply)) return { node: reply };
  if (control === held && seenRect(held, new Map())) return { node: null };
  return { node: control };
};

// Whether the user has scrolled a reply row away: none of it in front of them
// (dom/geometry.js, `seenRect`).
const onScreen = (node: Element) => seenRect(node, new Map()) !== null;

// Start at the unread destination, else the last visible turn. A closed summary
// hides the message behind its checkpoint, which stands before the messages it covers
// (transcript.js), so the user starts at that summary, and Next unread or `g u` opens
// it. Rejected: opening the summary on arrival, which would undo the fold the agent
// wrote for every reader who comes back.
const returnTurn = (transcript: Element, unread: string | null) => {
  const turns = [
    ...transcript.querySelectorAll(":scope > :is(.lf-msg, .lf-thread-checkpoint)"),
  ];
  let start = unread
    ? (turns.find((node) => node.getAttribute("data-lf-message") === unread) ?? null)
    : null;
  while (start && !showsContents(start)) start = start.previousElementSibling;
  return start ?? turns.findLast((node) => showsContents(node)) ?? null;
};

// Where a box scrolling a transcript starts showing its turns: where its first turn's
// head stands at rest, below the focus-ring room the box keeps over them. A turn
// landed in that room would start where read tracking sees nothing of it
// (dom/geometry.js, `seenRect`), and never read.
const headLine = (scroller: Element) =>
  scroller.getBoundingClientRect().top + scroller.clientTop + slotTop(scroller);

// Where the user has read a thread's view to: the turn standing at the top of the box
// scrolling its transcript (`headLine`), a message by the message it draws or a
// summary's fold by its summary, of the turns the transcript shows, and how far below
// that line it starts. A message a closed fold holds is no turn the user read to.
// `showReading` stands that turn there again in a new drawing of the thread, so its
// lines come back where they stood though turns above them grew, folded or arrived
// since. History keeps it for each entry (records/history.js). A card holding its
// transcript through one placement keeps the offset it reads and writes within that fit
// instead (margin-card.js), since the drawing it measures stays the same.
export function readingIn(held: Element): ThreadReading | null {
  const transcript = held.querySelector(".lf-thread-transcript");
  if (!transcript) return null;
  const line = headLine(scrollerFor(transcript));
  const turns = transcript.querySelectorAll(
    ":scope > :is(.lf-msg[data-lf-message], .lf-thread-checkpoint[data-lf-summary-id])",
  );
  for (const turn of turns) {
    if (!showsContents(turn)) continue;
    const { top, bottom } = turn.getBoundingClientRect();
    if (bottom <= line) continue;
    const message = turn.getAttribute("data-lf-message");
    const summary = turn.getAttribute("data-lf-summary-id");
    if (message) return { message, offset: top - line };
    if (summary) return { summary, offset: top - line };
  }
  return null;
}
export function showReading(held: Element, reading: ThreadReading) {
  const transcript = held.querySelector(".lf-thread-transcript");
  const turn = transcript?.querySelector(
    "message" in reading
      ? `:scope > .lf-msg[data-lf-message="${CSS.escape(reading.message)}"]`
      : `:scope > .lf-thread-checkpoint[data-lf-summary-id="${CSS.escape(reading.summary)}"]`,
  );
  const { offset } = reading;
  if (!transcript || !turn || !showsContents(turn)) return;
  const scroller = scrollerFor(transcript);
  moveScrollerBy(
    scroller,
    turn.getBoundingClientRect().top - headLine(scroller) - offset,
  );
}

/** The turn a user opening the thread `held` draws comes back for (`returnTurn`). */
export function returnTurnIn(held: Element, thread: ThreadRecord) {
  const transcript = held.querySelector(".lf-thread-transcript");
  return transcript && returnTurn(transcript, firstUnreadIn(thread)?.id ?? null);
}

// A thread opened for reading shows the turn the user comes back for: the end of the
// box scrolling its transcript where that turn is still in view there, or else that
// turn's head at the box's top. The box is the transcript itself on a card and the
// view around it in the panel. The turn carries its own head, so it is measured from
// the box's top.
export function showReturnTurn(transcript: Element, thread: ThreadRecord) {
  const scroller = scrollerFor(transcript);
  scrollToEnd(scroller);
  const turn = returnTurn(transcript, firstUnreadIn(thread)?.id ?? null);
  if (!turn) return;
  const over = headLine(scroller) - turn.getBoundingClientRect().top;
  // A turn only a little taller than its room still shows its head at the end.
  // Keep its trailing reference and metadata there; align to the head only when
  // scrolling to the end would hide that head altogether.
  const headHeight = turn.firstElementChild?.getBoundingClientRect().height ?? 0;
  if (over > headHeight) moveScrollerBy(scroller, -over);
}

function landThread(held: Element, control: Element, block: ScrollLogicalPosition) {
  const transcript = separateTranscript(held);
  const ownReply = transcript && control !== held && replyRowOf(held, control);
  if (!ownReply || !onScreen(control)) bringBackSurfaceOf(held);
  if (ownReply) {
    scrollToEnd(transcript);
    return;
  }
  if (transcript?.contains(control)) {
    scrollIntoView(control, { block });
    return;
  }
  const target = landingTarget(held, control);
  scrollIntoView(target.node, { block: target.block ?? block });
}

// A geometry owner can fit a thread after its landing has already scrolled. Keep the
// destination through those fits under the original gesture's authority: focus alone
// cannot authorize moving a reader who has since scrolled elsewhere. Weak ownership
// follows the thread's node lifetime, and a replay never captures fresh user intent.
const landings: WeakMap<
  Element,
  {
    control: Element;
    block: ScrollLogicalPosition;
    mayLand: ReturnType<typeof retainUserIntent>;
  }
> = new WeakMap();
export function keepThreadLanding(held: Element | null) {
  if (!held) return;
  const landing = landings.get(held);
  if (!landing) return;
  if (!landing.mayLand()) {
    landings.delete(held);
    return;
  }
  landThread(held, landing.control, landing.block);
}

export const endThreadLanding = (held: Element) => landings.delete(held);

export function scrollThreadIntoView(
  held: Element,
  control: Element,
  block: ScrollLogicalPosition = "nearest",
) {
  const mayLand = retainUserIntent({
    available: () => held.isConnected && control.isConnected && isWithin(control, held),
  });
  landings.set(held, { control, block, mayLand });
  landThread(held, control, block);
}

// Where the box the user sends from stands, read as they send, before the send draws
// anything, for the landing the surface takes once it has drawn the sent turn
// (`landSend`). Each surface that draws a reply box lands the sends it draws: the
// thread's card in the run that draws the sent turn (card.ts, `CardWork`), the floating
// panel's view as its card draws it (panel/thread.js, `drawn`), and a
// package's reader's reply part once the reader's view has laid out the sent turn
// (primary-reader.js, `LandsSend`). The box the user sent from
// was under their aim, and Send and the caret stood at its foot. In flow,
// its new turn grows the thread just above it, so the box goes down by what the turn
// adds, less what the emptied box gives back, as an append region lets it
// (`browser/AGENTS.md`, "The page holds still under the user's aim"), until its foot
// meets the band's foot, the line typing keeps it within (`revealWritingArea`); a foot
// already past that line stays where it stood. Null for a box that didn't stand shown
// in flow.
// Rejected: landing the thread around the box, which aimed at the thread's foot and its
// focus ring's room while the thread fitted and at the row's foot once it did not, so
// the box stepped by the line between them; and holding the box where it stood, which
// carried every turn above it up by the new one even with room below. A row pinned to
// its scroller's foot, or below a separate transcript, stands still by itself and its
// turn lands at the transcript's end; a box out of view lands the thread around it.
// Nothing lands once a newer gesture has taken the user away from where the send left
// them, and a box the send removed has handed the user on already.
// The sent turn lands without animation: fitting can change the transcript's room in
// the next update, and an in-flight pixel destination would outlive the room it named.
// The geometry owner then preserves the landed end while it fits that room. The
// sent turn's `unfoldBlock` and any reply-row shrink present the send on one clock, so
// the landing stays one instant scroll.
export const SendFootSchema = Schema.NullOr(
  Schema.Struct({ foot: Schema.Number, within: Schema.Number }),
);
export type SendFoot = NonNullable<typeof SendFootSchema.Type>;
// What draws the thread that `held` draws, from its beginning, in the box that scrolls
// `held`: itself, or, for a part of it that a package's reader draws (primary-reader.js),
// each of its parts. The reader's reply part is one, standing after the messages.
const drawingsBeside = (held: Element): readonly Element[] => {
  const part = held.closest("[data-lf-part-of]");
  const key = part?.getAttribute("data-lf-part-of");
  if (!part || key == null) return [held];
  const scroller = scrollerFor(part);
  return drawnParts(drawingWidget(part) ?? document, key).filter(
    (one) => scrollerFor(one) === scroller,
  );
};
// The row's foot on screen, and below where the thread it grows in begins.
const footOf = (held: Element, row: Element): SendFoot => {
  const [start = held] = drawingsBeside(held);
  return {
    foot: edgeAt(row, "bottom"),
    within: row.getBoundingClientRect().bottom - start.getBoundingClientRect().top,
  };
};
export function readSendFoot(input: Element): SendFoot | null {
  const held = input.closest(THREAD);
  const reply = held && replyRowOf(held, input);
  return held &&
    reply &&
    !pinnedReply(reply) &&
    !separateTranscript(held) &&
    alreadyShown(reply)
    ? footOf(held, reply)
    : null;
}
/** Land the send from the reply box of the thread `held` draws, which stood at `stood`
 *  as it sent (`readSendFoot`), once the surface has drawn the sent turn. */
export function landSend(held: Element, stood: SendFoot | null) {
  const input = held.querySelector(SAY_BOX);
  if (!input) return;
  const reply = stood && replyRowOf(held, input);
  if (!stood || !reply) return scrollThreadIntoView(held, input);
  // Where the send's own growth takes the foot, whatever scrolled meanwhile.
  returnTo(reply, "bottom", stood.foot + footOf(held, reply).within - stood.within);
  revealWritingArea(held, input, reply);
  if (edgeAt(reply, "bottom") < stood.foot) returnTo(reply, "bottom", stood.foot);
}

// The threads a send left the user on (landing.ts, `landSent`), each while that send is
// the last thing they did.
const awaiting: WeakMap<Element, ReturnType<typeof retainUserIntent>> = new WeakMap();
/** The user stands on `held` as their send left them, so its answer comes into view. */
export const awaitAnswer = (held: Element) => {
  awaiting.set(held, retainUserIntent());
};
/** The thread `held`, in the page's flow or the panel's view, has drawn `answer`, the
 *  first reply to the user's last message. In flow its growth takes the reply row down,
 *  perhaps under the toolbar, so the page scrolls by the least that shows the row, or,
 *  where the answer and the row are taller than their room, the answer from its beginning.
 *  The panel's reply stands outside its view, which scrolls to the answer the same way. */
export function landAnswer(held: Element, answer: Element | null) {
  if (!answer || !awaiting.get(wholeThread(held))?.()) return;
  const reply = replyRowOf(held, held);
  scrollIntoView(reply && fitsRun(answer, reply) ? reply : answer, {
    block: "nearest",
  });
}

// A box growing or shrinking under the user's own keystrokes keeps two things: its
// controls in the band, and the words just above it where they were beside it. A row in
// flow grows downward, so the words above stay put and only its foot can leave the band,
// which the landing brings back. A pinned row keeps its foot and grows upward: into the
// room between it and the words above it first (the panel card's, standing at the list's
// foot), then over those words, so the transcript moves by the part of the growth that
// now covers them. A row that shrinks uncovers words and moves none. The cover is read now
// and the row's growth from its height, since only the user's words change a row's
// height: a scroll or a reply arriving between keystrokes moves the cover and must not be
// paid for.
const rowHeights = new WeakMap<Element, number>();
// How far the box `input` writes in grew under its own edit, against its height before
// the edit (`readBoxPlace`), which it then keeps for the next.
const growth = (input: Element, box: Element) => {
  const height = box.getBoundingClientRect().height;
  const grew = height - (rowHeights.get(input) ?? height);
  rowHeights.set(input, height);
  return grew;
};
const covered = (reply: Element) =>
  (reply.previousElementSibling?.getBoundingClientRect().bottom ?? -Infinity) -
  reply.getBoundingClientRect().top;
// Editing reveals only the writing area. Revealing the whole thread here would pull
// earlier turns back into view on the first keystroke in an already-visible reply. It
// follows the area's foot into the band rather than asking whether the area is already
// shown (readings/landing-scroll.js, `keepInBand`).
const revealWritingArea = (held: Element, input: Element, reply: Element | null) => {
  bringBackSurfaceOf(held);
  keepInBand(reply && fitsWhole(reply) ? reply : input);
};
// A rewrite keeps its message in view whole, from its head with Discard and Save to the
// field's frame under the words, where the message fits the band. A taller one shows
// `caretLine`, the line its caret stands on, where the next key types. Opening the
// rewrite lands it (`revealEditor`), and each key that grows it keeps the message's
// foot in the band, as a reply row's is kept (`followBoxGrowth`); there a taller
// rewrite leaves its caret to the field, which keeps it in view itself. A box stuck at
// the scroller's foot covers what stands behind it, so the landing clears it too: a
// pinned reply row, or New reply over an answer waiting below.
function showRewrite(
  message: Element,
  caretLine: Element | null,
  land: (target: Element) => unknown,
) {
  const held = message.closest(THREAD);
  if (!held) return;
  bringBackSurfaceOf(held);
  const target = fitsWhole(message) ? message : caretLine;
  if (!target) return;
  land(target);
  const foot =
    pinnedReply(replyRowOf(held, held)) ??
    pinnedReply(held.querySelector(".lf-awaited"));
  if (!foot) return;
  const margin = parseFloat(getComputedStyle(message).scrollMarginBlockEnd) || 0;
  const over =
    target.getBoundingClientRect().bottom + margin - foot.getBoundingClientRect().top;
  if (over > 0) moveScrollerBy(scrollerFor(foot), over);
}
// What the user is using in `box`, which scrolls a thread's messages: its message, where
// that fits, as one being edited does with its Save, or the control alone, a field too
// tall to show whole by its caret.
export const inUse = (box: Element) => {
  const control = box.querySelector(":focus");
  const message = control?.closest(".lf-msg");
  if (message && fitsWhole(message)) return message;
  return control?.matches("leaf-text") && !fitsWhole(control)
    ? (control as HTMLElementTagNameMap["leaf-text"]).caret
    : control;
};
export const revealEditor = (message: Element, caretLine: Element) =>
  showRewrite(message, caretLine, (target) =>
    scrollIntoView(target, { block: "nearest" }),
  );
export function followBoxGrowth(input: Element) {
  const held = input.closest(THREAD);
  if (!held) return;
  const reply = replyRowOf(held, input);
  // A box standing in the transcript rather than its reply row, as a rewrite stands in
  // its message, grows downward with the message, so a key that grows it keeps the
  // message whole in view while it fits, and otherwise only its caret: a landing aimed
  // at a box taller than the band would pull its top into view on every key. A key that
  // adds no line leaves the transcript where the user scrolled it.
  if (!reply) {
    const message = input.closest(".lf-msg");
    if (message && growth(input, message) > 0) showRewrite(message, null, keepInBand);
    return;
  }
  // A separate transcript gives up height rather than being covered by the editor, and
  // keeps the words at its end beside the box itself (dom/scrolling.js, `followEnd`).
  if (separateTranscript(held)) {
    if (!onScreen(reply)) revealWritingArea(held, input, reply);
    return;
  }
  if (!pinnedReply(reply)) return revealWritingArea(held, input, reply);
  const by = clamp(growth(input, reply), 0, covered(reply));
  if (by) {
    const box = scrollerFor(reply);
    setScroll(box, { top: box.scrollTop + by });
  }
  // A row pins only at its scroller's foot, so one the user scrolled past is brought back.
  if (!onScreen(reply)) revealWritingArea(held, input, reply);
}
// The editor's place before its own edit: the height of the box the edit grows, its
// reply row or the message a rewrite stands in. Arrival also reads its initial place.
export function readBoxPlace(input: Element) {
  const held = input.closest(THREAD);
  const box = held && (replyRowOf(held, input) ?? input.closest(".lf-msg"));
  // The edit may be the one that takes a natural row to its sticky floor.
  if (box) rowHeights.set(input, box.getBoundingClientRect().height);
}

// A user on a thread whose reply box holds something to send, as Escape leaves a draft
// there, is still at that draft: the box and its Send stay as an answer joins, and what
// stands above them moves up. Once it is sent, nothing above the answer moves (the user's
// choice, deferred-updates.js), so a user on a reader's reply part, below the thread's
// messages, stands at the last of them, which an answer joins below.
standsAt(THREAD, (thread) => {
  const box = thread.querySelector(SAY_BOX);
  if (!box) return null;
  const send = box.closest(".lf-compose-seat")?.querySelector(".lf-compose-submit");
  if (send && !send.hasAttribute("data-lf-empty")) return box;
  const above = drawingsBeside(thread).filter((one) => !isWithin(thread, one));
  return above.findLast(onScreen) ?? null;
});
