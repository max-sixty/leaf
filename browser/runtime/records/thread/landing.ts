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
import {
  THREAD,
  drawnThreadId,
  messageWithId,
  threadPart,
  wholeThread,
} from "./selectors.js";
import { pageScope } from "../../dom/keyboard/register.js";
import { TEXT_ENTRY } from "../../dom/keyboard/text-entry.js";
import { beginReplyAt, dismissReplyAt, replyDraftContext } from "./replies.js";
import { restoresDiscardIn } from "../draft-delivery.js";
import { getService } from "../../base/document-context.js";
import { Notifications } from "../../transport/notifications.js";
import { closestAcross, under } from "../../lib/shadow-tree.js";
import {
  selectionAtom,
  selectionCollapsed,
  userCaret,
} from "../../dom/native-selection.js";
import { threadCollectionAtom, threadStateAtom } from "./state.js";
import {
  focusedThreadTarget,
  focusThread,
  heldThread,
  threadIn,
  threadReplyInput,
} from "./focus.js";
import { readAtom } from "../../base/state-atom.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import type { Command } from "../../dom/keyboard/bindings.js";
import { keyLocation } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { changesUnder, declareKeys } from "../../dom/keyboard/outside-keys.js";
import { rowsNow, runRow } from "../../dom/keyboard/unported-keys.js";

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
// arrival but a `return`, which previews nothing (annotations/preview.js). A thread too tall to show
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

// The thread whose card the user is on.
const cardThread = (get: AtomRead) => focusedThreadTarget(get);
// Settlement belongs to the thread, wherever its view places that control.
const resolutionControl = (thread: Element | null) =>
  thread ? threadPart(thread, "settlement") : null;
const resolveControl = (thread: Element | null) => {
  const control = resolutionControl(thread);
  return control?.matches(".lf-resolve") ? control : null;
};
const reopenControl = (thread: Element | null) => {
  const control = resolutionControl(thread);
  return control?.matches(".lf-reopen") ? control : null;
};
// So does the press that moves it between its card and the floating panel.
const movingControl = (thread: Element | null) =>
  thread ? threadPart(thread, "move") : null;

// The message the user is in, by focus or by the caret a click on its words leaves
// (`userCaret`), else the one `otherwise` picks. The messages stand in the whole of
// the thread (selectors.js, `wholeThread`), apart from controls a view draws on its
// own lines, as the panel's view draws Resolve on its head.
const messageAt = (node: Element | null) => closestAcross(node, ".lf-msg");
// The message the caret is in, as the browser has the caret now.
const caretMessage = (get: AtomRead) => {
  get(selectionAtom);
  return messageAt(userCaret()?.element ?? null);
};
function messageIn(
  get: AtomRead,
  thread: Element | null,
  otherwise: (whole: Element) => Element | null | undefined,
) {
  if (!thread) return null;
  const whole = wholeThread(thread);
  const caret = caretMessage(get);
  return (
    messageAt(focused(get)) ?? (under(caret, whole) ? caret : null) ?? otherwise(whole)
  );
}
// A message's copy control of `kind` (messages.js): `copy` or `link`.
function messageControl(message: Element | null | undefined, kind: "copy" | "link") {
  return (
    message?.querySelector<HTMLButtonElement>(
      `:scope > .lf-msg-head .lf-msg-${kind}`,
    ) ?? null
  );
}
// The Copy of the message the user is in, else of the thread's latest message.
const messageCopy = (get: AtomRead, thread: Element | null) =>
  messageControl(
    messageIn(get, thread, (whole) => [...whole.querySelectorAll(".lf-msg")].at(-1)),
    "copy",
  );
// The Copy link of the message the user is in, else of the thread's opening message,
// whose link is the thread's.
const messageLinkCopy = (get: AtomRead, thread: Element | null) =>
  messageControl(
    messageIn(get, thread, (whole) =>
      whole.querySelector(messageWithId(drawnThreadId(whole) ?? "")),
    ),
    "link",
  );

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

/** Declare a thread's own keys, given the reading of the thread the user is at
 * (destination.js, `threadHere`).
 *
 * The keys are live wherever the user is at a thread: in it, on the card, the message a
 * click on its words focuses, the quote, a link in a reply; and on the element whose
 * thread a card shows beside it, which is one place with it, as `c` there continues that
 * thread. `r` resolves an open thread and `R` (`Shift+r`) reopens a resolved one, so a
 * reflexive `r` on a resolved thread never reopens it and instead notices "Already
 * resolved" with a Reopen press; `p` moves it between its card and the floating panel,
 * since a control, a widget, or a text box that owns a letter
 * is walked first. Enter replies only from the card, where no
 * control inside has an Enter of its own to lose; where a resolved thread draws no reply
 * box, as a resolved card doesn't, it reopens the thread into the box instead. The
 * platform's copy key with nothing selected presses Copy on the message the user is in,
 * else on the thread's latest, the keyboard's route to what Copy gives a pointer; with
 * words selected it keeps the browser's copy. `y` presses Copy link on the message the
 * user is in, else on the thread's opening message, so on the thread it copies the
 * thread's link. Absent a thread, the reference describes the open state users first
 * meet. */
export function declareThreadKeys(threadHere: (get: AtomRead) => Element | null) {
  // On a resolved thread, `r` runs ahead of the main thread scope so it never silently
  // fails or reopens; its notice offers Reopen (`R`) while the thread stays resolved.
  pageScope("thread", {
    title: "In a thread",
    root: (get) => focused(get),
    when: (get) => Boolean(reopenControl(threadHere(get))),
    at: (get) => Boolean(reopenControl(threadHere(get))),
    rows: [
      {
        id: "thread.resolution.already-resolved",
        touch: false,
        keys: ["r"],
        title: "resolve",
        runFromCommandReference: false,
        commandReferenceWhen: () => false,
        run: () => sayAlreadyResolved(threadHere),
      },
    ],
  });
  const rows: Command[] = [
    {
      id: "thread.primary",
      touch: false,
      keys: ["Enter"],
      title: (get) =>
        !threadInput(cardThread(get)) &&
        resolutionControl(cardThread(get))?.matches(".lf-reopen")
          ? "reopen"
          : "reply",
      when: (get) =>
        Boolean(threadInput(cardThread(get))) ||
        Boolean(
          resolutionControl(cardThread(get))?.matches(
            '.lf-reopen:not(:disabled, [aria-disabled="true"])',
          ),
        ),
      // Find the thread's own compose row rather than a widget editor inside it.
      run: () => {
        const thread = cardThread(readAtom);
        const box = threadInput(thread);
        if (box) landInThread(box);
        else resolutionControl(thread)?.click();
      },
    },
    // `r` presses Resolve on an open thread and `Shift+r` (`R`) presses Reopen on a
    // resolved one, so each button's preview and `aria-keyshortcuts` name its own key
    // (control-keys.js).
    {
      id: "thread.resolution.resolve",
      touch: false,
      keys: ["r"],
      title: "resolve",
      control: (get) => resolveControl(threadHere(get)),
    },
    {
      id: "thread.resolution.reopen",
      touch: false,
      keys: ["Shift+r"],
      title: "reopen",
      control: (get) => reopenControl(threadHere(get)),
    },
    // `p` presses the thread's press that moves it to Leaf's other place for it, a
    // card's Open in panel or the panel's Show on page, each of which also chooses
    // where the threads after it open (threads-in-panel.js), whose notice offers `p`
    // to take the choice back.
    {
      id: "thread.move",
      touch: false,
      keys: ["p"],
      travels: true,
      title: (get) =>
        (
          movingControl(threadHere(get))?.getAttribute("aria-label") ?? "Open in panel"
        ).toLowerCase(),
      control: (get) => movingControl(threadHere(get)),
    },
    {
      id: "message.copy",
      touch: false,
      keys: ["Mod+c"],
      title: "copy message as Markdown",
      when: (get) => selectionCollapsed(get),
      control: (get) => messageCopy(get, threadHere(get)),
    },
    {
      id: "message.link",
      touch: false,
      keys: ["y"],
      title: "copy link",
      control: (get) => messageLinkCopy(get, threadHere(get)),
    },
  ];
  pageScope("thread", {
    title: "In a thread",
    root: (get) => focused(get),
    when: (get) => get(threadCollectionAtom).threads.length > 0,
    at: (get) => Boolean(threadHere(get)),
    rows,
  });
  // The thread open in the panel offers its own replies and Resolve (panel/panel-view.ts).
  // These three press a control another owner drew, the panel's head and the thread's
  // transcript, so what moves them is the panel drawing.
  const drawnRows = rows.filter(({ id }) =>
    ["thread.move", "message.copy", "message.link"].includes(id),
  );
  const drawing = new WeakMap<Element, Atom.Atom<number>>();
  const drawn = (get: AtomRead, panel: Element) => {
    const changes = drawing.get(panel) ?? changesUnder(panel);
    drawing.set(panel, changes);
    get(changes);
  };
  declareKeys(
    Atom.make((get): readonly KeyScope[] => {
      const thread = get(inPanelThread) ? threadHere(get) : null;
      const panel = closestAcross(thread, "leaf-floating-panel");
      if (!thread || !panel) return [];
      drawn(get, panel);
      return [
        {
          scope: PANEL_CONTROLS_SCOPE,
          of: drawnThreadId(thread) ?? undefined,
          title: "In a thread",
          stands: "around",
          rows: rowsNow(get, drawnRows),
        },
      ];
    }).pipe(Atom.withEquality(Equal.equals)),
    ({ command }, _scope, binding) => runRow(drawnRows, command, binding),
  );
}
/** The thread open in the panel, as its view and its head name it to the keyboard, the
 *  panel's own commands for it ahead of the controls other owners draw in it. */
export const PANEL_THREAD_SCOPE = "panel.thread";
const PANEL_CONTROLS_SCOPE = "panel.thread.controls";
export const PANEL_THREAD_SCOPES = `${PANEL_THREAD_SCOPE} ${PANEL_CONTROLS_SCOPE}`;
const inPanelThread = Atom.make((get) => {
  const { on, around } = get(keyLocation);
  return (
    on.includes(PANEL_THREAD_SCOPE) ||
    around.some((at) => "scope" in at && at.scope === PANEL_THREAD_SCOPE)
  );
});

/** Say that the thread at `threadHere` is settled already, and offer Reopen. */
export function sayAlreadyResolved(threadHere: (get: AtomRead) => Element | null) {
  const reopen = reopenControl(threadHere(readAtom));
  if (!reopen) return;
  const stands = (get: AtomRead) => {
    get(threadStateAtom);
    return Boolean(reopen.isConnected && reopenControl(threadHere(get)) === reopen);
  };
  getService(Notifications).notice("Already resolved", {
    stands,
    press: { action: "reopen", command: "thread.resolution.reopen", stands },
  });
}
