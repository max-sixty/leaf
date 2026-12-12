/* Landing the user in a thread: which box a reply lands in, and where focus goes
   coming back out of one.

   `backFrom` and `currentLocationThread` climb the same thread relation, so
   “comment on the thread” going in and “back to thread” coming out name one element. It
   answers for every arrival — a keyboard command, a Tab, a pointer — because a box's way
   out is the thread it belongs to whichever of them put the user in it. A box standing
   in no drawn thread has none to hand back to.

   Send leaves the box by that same way out, onto its thread (`landSent`), whichever
   box sent and whichever control sent it: a reply's box in a margin card, a seat or
   the floating panel's field, a first comment's box, the panel's, a seat's or a
   passage's, which the send gives up for the thread it starts, and a rewrite's, by
   Save (message-edit.js). The user stands on the thread's card or seat, which wears
   the focus ring, or the panel's view, which wears none (floating-panel.css), never in
   the box and never on the page, so their next key acts there: Escape closes a card,
   `t`, `m`, `j` and `d` walk, `r` resolves, and `c` or Enter opens the box again for a
   follow-up. The user chose this over keeping the caret in the box for a quick
   follow-up: a walk key pressed just after Send is far more common than words typed
   on, and in the box it types a letter instead. Returning to the page is a separate
   navigation gesture. */
import { fitsWhole, scrollIntoView } from "../../readings/landing-scroll.js";
import { seenRect } from "../../dom/geometry.js";
import { focusDestination, focused } from "../../dom/focus.js";
import type { AtomRead } from "../../base/state-atom.js";
import { takesLetters, blurFocused } from "../../dom/focus-targets.js";
import { bringBackSurfaceOf } from "../../readings/off-flow.js";
import { THREAD, wholeThread } from "./selectors.js";
import { pageScope } from "../../dom/keyboard/register.js";
import { TEXT_ENTRY } from "../../dom/keyboard/text-entry.js";
import { beginReplyAt, dismissReplyAt, replyDraftContext } from "./replies.js";
import { restoresDiscardIn } from "../draft-delivery.js";
import { getService } from "../../base/document-context.js";
import { Notifications } from "../../transport/notifications.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { focusThread, heldThread, threadIn, threadReplyInput } from "./focus.js";
import { readAtom } from "../../base/state-atom.js";

type ReturnRoute = { target: Element; line: string };

export const threadInput = (node: Element | null) => threadReplyInput(threadIn(node));

// The thread the user writes in from where they are, whole where it is drawn in
// pieces (selectors.js, `wholeThread`), and its box.
export const currentLocationThread = (get: AtomRead) => {
  const held = heldThread(get);
  const box = threadReplyInput(held);
  return held && box ? { held: wholeThread(held), box } : null;
};

// Where a box hands the user back, however they reached it: its thread, whole. The
// climb is `heldThread`'s, the same relation contextual `c` uses when it names a
// thread. A box standing outside any drawn thread falls through to the page's "let go".
function backFrom(box: Element | null): ReturnRoute | null {
  const held = threadIn(box);
  return held ? { target: wholeThread(held), line: "back to thread" } : null;
}
const backFromBox = (get: AtomRead) => backFrom(focused(get));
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
// Whether the box the user is typing in has somewhere to hand them back: the
// thread it belongs to.
const boxHandsBack = (get: AtomRead) => Boolean(backFromBox(get));
// The box, or the reply's composition row around it, which takes its Send control too.
const inBox = (get: AtomRead) =>
  takesLetters(focused(get)) || replyDraftContext(focused(get)) !== null;
// Whether Escape here leaves a box for the place it hands back to. The page's let-go
// defers to it from the box and from every control in its row; a box with nowhere to
// hand back to is a control the user is on, theirs to let go of.
export const leavesBox = (get: AtomRead) => inBox(get) && boxHandsBack(get);

// A box words are typed into takes character keys and the keys that edit it: Enter,
// deletion, caret movement, Home/End, and page movement, including their modified forms.
// Escape leaves the reply's whole composition row, including its Send control, through
// this declared command, after any nearer interaction has had its own Escape. It is
// the way back out to the thread a reply belongs to, so Esc then Enter round-navigation steps.
// Drafts are kept at every rung.
//
// A control the user is on rather than writing in keeps that rung without this
// scope carrying a second branch for it: the scope claims the keys a box takes and leaves
// every other press — c, the walks, the versions, the reference — to the scopes behind it.
pageScope("text entry", {
  title: "In a text box",
  root: (get) => focused(get),
  at: inBox,
  claims: (binding, get) => {
    const active = focused(get);
    return (
      takesLetters(active) &&
      TEXT_ENTRY(binding) &&
      !(binding === "Mod+z" && restoresDiscardIn(get, active))
    );
  },
  rows: [
    {
      id: "text.leave",
      touch: false,
      keys: ["Escape"],
      description: "Keeps what is typed",
      title: (get) => backFromBox(get)?.line ?? "back",
      // The thread the box belongs to. A page text box that is not in one leaves the
      // row dead and the page's rung in place, which is the honest answer: nothing
      // there to go back to.
      when: leavesBox,
      run: () => leaveBox(),
    },
  ],
});
/** Leave the box the user types in for the thread it belongs to, keeping its words. */
export function leaveBox() {
  const back = backFromBox(readAtom);
  dismissReplyAt(focused(readAtom));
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
  if (back) goBack(back);
}

// A box a presentation declares as its thread's reply may stand outside the thread
// (selectors.js, `threadPart`), so landing in one asks for the box alone.
export function landInThread(box: Element | null) {
  if (!box) return false;
  // Entering a reply is a focus move, not a navigation step to its thread or passage.
  // Reveal only the writing area: a nearest landing leaves a box already shown where
  // the reader put it (readings/landing-scroll.js, `alreadyShown`), the transcript inside a
  // margin card included.
  bringBackSurfaceOf(box);
  focusDestination(box, "move");
  beginReplyAt(box);
  scrollIntoView(box, { block: "nearest", behavior: "instant" });
  return true;
}

/** The thread open in the panel, as its view and its head name it to the keyboard: the
 *  panel's own commands for it (panel/panel-view.ts, `threadScope`), and its messages',
 *  which its transcript reports (thread-keys.ts, `MessageKeys`). */
export const PANEL_THREAD_SCOPE = "panel.thread";
export const PANEL_MESSAGES_SCOPE = "panel.thread.messages";
export const PANEL_THREAD_SCOPES = `${PANEL_THREAD_SCOPE} ${PANEL_MESSAGES_SCOPE}`;

/** Say that the thread `id` is settled already, and offer Reopen while it stays so. */
export function sayAlreadyResolved(id: string) {
  const stands = (get: AtomRead) =>
    Boolean(threadNamed(id, get(threadStateAtom))?.resolved);
  if (!stands(readAtom)) return;
  getService(Notifications).notice("Already resolved", {
    stands,
    press: { action: "reopen", command: "thread.resolution.reopen", stands },
  });
}
