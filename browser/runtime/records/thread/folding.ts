/* Resolution command continuations. Thread views own every generated control.

   A resolution's landing is the surface's own: `prepareLanding` returns the step that
   carries the user where the gesture leaves them, which may be away from the thread.
   The press starts the gesture (`changeResolution`), which keeps that step by the
   gesture's attempt, and the view that took the press lands it from its update for the
   press's result (`landResolution`), so the landing runs once the draw showing the
   gesture has committed, as a close hands the user on (records/dialog-opening.js,
   `handOn`). That draw comes before any answer can, so the landing follows it, and the
   answer then decides the rest. The log refusing the gesture takes the way back to the
   thread, while the user has not acted since: the refusal is the application's state
   as it settles, so the route to the thread reads it open again and opens it where every
   route opens it, by the user's choice of where threads open (records/undo.js,
   `returnToThread`). A landing the view never asks for, as where the card or the panel
   went before its draw, ends with the answer, which still takes the way back on a
   refusal. records/undo.js notes the resolution for ⌘Z and the notice's Undo
   (`retainGesture`).

   A sent resolution says what it did in the panel's line, since its landing may carry the
   user on to another thread, and offers the press that matters most next (`nextStep`).
   Folded, the panel's Leaf icon leaves that unsaid, since the user saw the thread close where
   they resolved it (panel/field-controller.ts, `SHOWN_FOLDED`). After a Resolve that is the
   next open thread, `t`'s press, while one stands open, which the field shows only
   while `t` would take the user to it (panel/field-controller.ts, `noticeRuns`), so
   not once a Resolve has moved them on to the last; after a Reopen, or a Resolve
   that left none open, it is ⌘Z's Undo, while ⌘Z would take the resolution back
   (records/undo.js, `offerUndo`). The user chose Next thread over Undo there; ⌘Z and the
   menu's Undo still take the Resolve back. The notice goes when the log refuses the
   resolution or it is taken back, so its press never acts for a resolution that no
   longer stands. It names the thread by its name, as ⌘Z does and every surface that
   names a thread (`threadName`): "Resolved the thread" would stand under the next
   thread a panel's Resolve moves the user on to, and read as that thread's (the user's
   choice). Rejected: the words the thread is about, while ⌘Z names it by its name. A
   Resolve that leaves no thread open says that instead, "All threads resolved": with
   none left there is no next thread for the words to be read as, ⌘Z still names the
   thread it takes back, and the user asked for the field to mark the moment. The words
   are Threads' own: "All done" would speak for On Me and the agent's list too, which
   may still hold something, and Done is what an On list and a task call what left them
   (glossary.md, "Reader-facing words"). */
import { inputCount } from "../../dom/user-inputs.js";
import { randomId } from "../../base/ids.js";
import { getService } from "../../base/document-context.js";
import { Notifications, type NoticePress } from "../../transport/notifications.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { inlineWords } from "../../base/voice.js";
import { joinInline, quotedInline } from "../../lib/inline.js";
import { threadName } from "./messages.js";
import { anyOpenThread, threadNamed, threadStateAtom } from "./state.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { createThreadActions } from "./actions.js";
import type { createUndo } from "../undo.js";
import type { Event } from "../../../types/domain.js";

// What the notice calls the thread, cut as records/undo.js cuts the names its notices quote,
// so a long name leaves the press beside it in view.
const NAMED = 48;

// The press a resolution's notice offers (the header's second paragraph): `t`'s next
// open thread after a Resolve while one stands open, standing no longer than the
// Resolve does, else the resolution's undo.
const nextStep = (resolving: boolean, undo: NoticePress): NoticePress =>
  resolving && anyOpenThread(readAtom)
    ? {
        action: "next-thread",
        command: "thread.next",
        stands: (get) => undo.stands(get) && anyOpenThread(get),
      }
    : undo;

export type Landing = () => boolean | void | Promise<boolean | void>;
// A landing step, which says whether it landed; one that throws lands nothing, and
// what failed reports itself.
const step = async (work: (() => unknown) | null | undefined) => {
  try {
    return Boolean(await work?.());
  } catch {
    return false;
  }
};
// What a resolution's landing holds until the view that took the press asks for it
// (`landResolution`), or its answer ends it: the surface's step (`land`), the send's
// answer, whether the gesture is still on its way, and the way back on a refusal.
type Owed = {
  land: Landing | null | undefined;
  answer: Promise<Event | null>;
  pending: () => boolean;
  refused: () => unknown;
};
const owed = new Map<string, Owed>();

/** Resolves or reopens the thread `key` names, as a press of its resolution means, and
 *  says the gesture's attempt, by which its view lands it (`landResolution`), else null
 *  where it sent nothing. */
export function changeResolution({
  parent,
  key,
  resolved,
  prepareLanding,
  pendingEntries,
  actions,
  undo,
}: {
  parent: () => string;
  key: string;
  resolved: boolean;
  prepareLanding?: (() => Landing | null) | null;
  pendingEntries: (get: AtomRead) => readonly { event: { attempt: string } }[];
  actions: Pick<ReturnType<typeof createThreadActions>, "setResolved">;
  undo: Pick<
    ReturnType<typeof createUndo>,
    "offerUndo" | "retainGesture" | "returnToThread"
  >;
}) {
  const land = prepareLanding?.();
  const since = inputCount();
  const attempt = randomId();
  const thread = threadNamed(key, readAtom(threadStateAtom));
  const named = thread ? quotedInline(threadName(thread), NAMED) : "the thread";
  const answer = actions.setResolved(key, !resolved, { attempt });
  if (!answer) return null;
  undo.retainGesture(attempt, { resolution: true });
  const said = resolved
    ? inlineWords(joinInline(["Reopened ", named], ""))
    : anyOpenThread(readAtom)
      ? inlineWords(joinInline(["Resolved ", named], ""))
      : "All threads resolved";
  getService(Notifications).notice(said, {
    about: "resolution",
    press: nextStep(!resolved, undo.offerUndo(attempt)),
  });
  const landing: Owed = {
    land,
    answer,
    pending: () =>
      pendingEntries(readAtom).some((entry) => entry.event.attempt === attempt),
    // The landing has moved focus, so the return is the user's while no input has
    // come since the gesture, wherever focus now stands.
    refused: () => undo.returnToThread(parent(), retainUserIntent({ since })),
  };
  owed.set(attempt, landing);
  // A landing no view has asked for by the answer ends with it, taking the way back on
  // a refusal.
  void answer.then((accepted) => {
    if (owed.get(attempt) !== landing) return;
    owed.delete(attempt);
    if (!accepted && land) void step(landing.refused);
  });
  return attempt;
}

/** Carries the user where the resolution sent under `attempt` leaves them, and back if
 *  the log refuses it, once the view that took its press has drawn the gesture: the
 *  surface's landing, where the gesture is still on its way, else once the log has
 *  accepted it; and the way back where the log refuses it. */
export async function landResolution(attempt: string) {
  const landing = owed.get(attempt);
  if (!landing) return;
  owed.delete(attempt);
  const { land, answer, pending, refused } = landing;
  const landed = pending() ? await step(land) : false;
  const accepted = await answer;
  if (!accepted) return land && step(refused);
  if (!landed) return step(land);
}
