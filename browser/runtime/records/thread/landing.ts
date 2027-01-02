/* Landing the user in a thread: which box a reply lands in, and where focus goes
   coming back out of one.

   `backFrom` and `threadInput` climb the same thread relation, so
   “comment on the thread” going in and “back to thread” coming out name one element. It
   answers for every arrival — a keyboard command, a Tab, a pointer — because a box's way
   out is the thread it belongs to whichever of them put the user in it. A box standing
   in no drawn thread has none to hand back to.

   A key that lands the user in a thread's reply, as `c` and Enter do, or a finger's tap
   on the open thread's field (panel/field.js, `takeWords`), carries the words they
   selected in its messages into the reply as a Markdown quote after the words it holds
   (`quoteSelected`), so the agent reads which words they mean. The reply's text
   says it all: a second passage quoted adds to the first, and ⌘Z takes a quote out.

   Send leaves the box by that same way out, onto its thread (`landSent`), whichever
   box sent and whichever control sent it: a reply's box in a margin card, a seat or
   the floating panel's field, a first comment's box, the panel's, a seat's or a
   passage's, which the send gives up for the thread it starts, and a rewrite's, by
   Save (message-edit.js). The user stands on the thread's card or seat, which wears
   the focus ring, or the panel's view, which wears none (floating-panel.css), never in
   the box and never on the page, so their next key acts there: Escape closes a card,
   `t`, `q`, `j` and `d` walk, `r` resolves, and `c` or Enter opens the box again for a
   follow-up. The user chose this over keeping the caret in the box for a quick
   follow-up: a walk key pressed just after Send is far more common than words typed
   on, and in the box it types a letter instead. A package's reader that `keeps` them,
   as a chat's does, leaves them in the box (destination.js, `keepsWriter`). Returning to
   the page is a separate navigation gesture. */
import { fitsWhole, scrollIntoView } from "../../readings/landing-scroll.js";
import { seenRect } from "../../dom/geometry.js";
import { focusDestination, focused } from "../../dom/focus.js";
import type { AtomRead } from "../../base/state-atom.js";
import { blurFocused } from "../../dom/focus-targets.js";
import { bringBackSurfaceOf } from "../../readings/off-flow.js";
import { holdsRange, pageRange } from "../../dom/native-selection.js";
import { linesFrom } from "../../readings/segment-text.js";
import { holdingElement } from "../../shared/shadow-tree.js";
import { MESSAGE_BODY } from "../../base/ui-marks.js";
import { THREAD, wholeThread } from "./selectors.js";
import { beginReplyAt, dismissReplyAt } from "./replies.js";
import { awaitAnswer } from "./reply-landing.js";
import type { NotificationsService } from "../../transport/notifications.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { focusThread, threadIn, threadReplyInput } from "./focus.js";
import { readAtom } from "../../base/state-atom.js";
import { messageScopes } from "./thread-keys.js";
import { followDrawn, lineSegmentsIn } from "../../readings/passages.js";
import type { InputField } from "../editor-sessions.js";

type ReturnRoute = { target: Element; line: string };

// The reply box of the thread drawn at `node`, read through `get`, which follows what is
// drawn in the thread (readings/passages.js, `followDrawn`), since a thread can hold
// focus before its reply box stands, as the next one a resolve moves the user onto does.
export const threadInput = (get: AtomRead, node: Element | null | undefined) => {
  const thread = threadIn(node);
  if (thread) followDrawn(get, thread);
  return threadReplyInput(thread);
};

// Where a box hands the user back, however they reached it: its thread, whole. The
// climb is `heldThread`'s, the same relation contextual `c` uses when it names a
// thread. A box standing outside any drawn thread falls through to the page's "let go".
function backFrom(box: Element | null): ReturnRoute | null {
  const held = threadIn(box);
  return held ? { target: wholeThread(held), line: "back to thread" } : null;
}
// Put the user where a box hands them back: its thread, or the element a reader
// declares as its whole (selectors.js, `wholeThread`).
function goBack({ target }: ReturnRoute) {
  if (!target.matches(THREAD)) {
    focusDestination(target, "return");
    scrollIntoView(target, { block: "nearest" });
    return;
  }
  returnToThread(target);
}

/** Leave `box`, the box the user types in, for the thread it belongs to, keeping its
 *  words: Escape's way out of every box that stands in a thread (annotations/composing/
 *  records/field-frame.js, `frameScope`), after any nearer step, such as a rewrite's close. */
export function leaveBox(box: Element | null = focused(readAtom)) {
  const back = backFrom(box);
  dismissReplyAt(box);
  blurFocused();
  if (back) goBack(back);
}

// Coming back out of a thread's box onto the thread, by Escape or by a send, is no
// arrival but a `return`. A thread too tall to show
// whole, some of which is in front of the user (dom/geometry.js, `seenRect`), stands around
// the box, and landing its title would take the user away from the turn they were
// answering, so it is left where it is. One that fits, or one the user has scrolled out
// of view since, is brought into view where it is not already shown. While the box the user left still
// stands in front of them, nothing scrolls: it stands beside the gesture, and a landing
// would carry it, by the room the thread's focus ring asks at its foot or by bringing
// back a head they scrolled above the window. A box the send gave up, as a seat's does
// to the thread it starts, leaves nothing there to carry.
function returnToThread(thread: Element) {
  focusThread(thread, "return");
  if (!fitsWhole(thread) && seenRect(thread, new Map())) return;
  const box = threadReplyInput(thread);
  if (!(box && seenRect(box, new Map()))) scrollIntoView(thread, { block: "nearest" });
}

// Send ends text entry and keeps the user in the conversation (the header): from `node`,
// the box sent from or the thread a send started, it hands them back as Escape from the
// box does, keeping the draft's session, which the send's acceptance ends
// (replies.js). Leaving the card belongs to navigation, not Send.
export function landSent(node: Element) {
  const back = backFrom(node);
  if (!back) return;
  goBack(back);
  awaitAnswer(back.target);
}

/** The words selected in the messages of the thread whose reply `box` is, as a Markdown
 *  quote, or "" where none are. Code keeps its marks, which keep Markdown from reading
 *  its characters. Read before the box takes focus, which takes the selection. */
export function quoteSelected(box: Element | null) {
  const selection = getSelection();
  if (!holdsRange(selection)) return "";
  const range = pageRange(selection);
  if (range.collapsed || !box) return "";
  const within = holdingElement(range.commonAncestorContainer);
  const body = within?.closest(MESSAGE_BODY);
  const covered = [...(body ? [body] : (within?.querySelectorAll(MESSAGE_BODY) ?? []))]
    .filter((message) => threadReplyInput(threadIn(message)) === box)
    .map((message) => lineSegmentsIn(range, message));
  let words = covered
    .map((segments) => linesFrom(segments).replace(/^\s*\n|\s+$/g, ""))
    .filter(Boolean)
    .join("\n\n");
  if (!words) return "";
  // The one code element they all stand in, which an engine's range can start or end
  // outside.
  const [code, ...others] = new Set(
    covered
      .flat()
      .filter(({ node, start, end }) => node.data.slice(start, end).trim())
      .map(({ node }) => node.parentElement!.closest("pre, :not(pre) > code")),
  );
  if (code && !others.length)
    words = code.matches("pre") ? `\`\`\`\n${words}\n\`\`\`` : `\`${words}\``;
  return words.replace(/^/gm, "> ");
}

// A box a presentation declares as its thread's reply may stand outside the thread
// (selectors.js, `threadPart`), so landing in one asks for the box alone.
export function landInThread(box: Element | null, quote = quoteSelected(box)) {
  if (!box) return false;
  // Entering a reply is a focus move, not a navigation step to its thread or passage.
  // Reveal only the writing area: a nearest landing leaves a box already shown where
  // the reader put it (readings/landing-scroll.js, `alreadyShown`), the transcript inside a
  // margin card included.
  bringBackSurfaceOf(box);
  focusDestination(box, "move");
  beginReplyAt(box);
  if (quote) {
    const field = box as InputField;
    const words = field.value.trimEnd();
    field.edit(`${words && `${words}\n\n`}${quote}\n\n`);
  }
  scrollIntoView(box, { block: "nearest" });
  return true;
}

/** The thread open in the panel, as its view and its head name it to the keyboard: the
 *  panel's own commands for it (panel/panel-view.ts, `threadScope`), and its messages',
 *  which its transcript reports (thread-keys.ts, `MessageKeys`). */
export const PANEL_THREAD_SCOPE = "panel.thread";
export const PANEL_MESSAGES_SCOPE = "panel.thread.messages";
export const PANEL_THREAD_SCOPES = `${PANEL_THREAD_SCOPE} ${messageScopes(PANEL_MESSAGES_SCOPE)}`;

/** Say that the thread `id` is resolved already, and offer Reopen while it stays so. */
export function sayAlreadyResolved(id: string, notifications: NotificationsService) {
  const stands = (get: AtomRead) =>
    Boolean(threadNamed(id, get(threadStateAtom))?.resolved);
  if (!stands(readAtom)) return;
  notifications.notice("Already resolved", {
    stands,
    press: { action: "reopen", command: "thread.resolution.reopen", stands },
  });
}
