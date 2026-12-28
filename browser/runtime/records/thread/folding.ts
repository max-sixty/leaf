/* Resolution command continuations. Thread views own every generated control.

   A Resolve goes on to the next stop of the walk the user is in (records/walks.ts,
   `onward`), which is the same on every surface. Otherwise a resolution's landing is the
   surface's own: `prepareLanding` returns the step that carries the user where the
   gesture leaves them, which may be away from the thread.
   The press starts the gesture and lands at once, before the page draws it
   (`changeResolution`), so the landing measures the thread as the user pressed it: a seat's
   card brings its whole thread into view, and then folds. The answer decides the rest. The
   log refusing the gesture takes the way back to the thread, while the user has not acted
   since: the refusal is the application's state as it settles, so the route to the thread
   reads it open again and opens it where every route opens it, by the user's choice of
   where threads open (records/undo.js, `returnToThread`). All of this runs in the page's
   scope (`scope`), so a card or panel that goes before the answer keeps the way back.
   records/undo.js notes the resolution for ⌘Z and the notice's Undo (`retainGesture`).

   A sent resolution says what it did in the panel's line, since its landing may carry the
   user on to another thread, and offers the press that matters most next.
   Folded, the panel's icon leaves that unsaid, since the user saw the thread close where
   they resolved it (panel/field.ts, `SHOWN_FOLDED`). After a Resolve that goes on in a
   walk, the press is that walk's own, as Next question. After any other it is the next
   open thread, `t`'s press, while one stands open. The field shows either only while its
   key would take the user somewhere (panel/field.ts, `noticeActs`), so not once a Resolve
   has moved them on to the last. After a Reopen, or a Resolve outside a walk that left
   none open, it is ⌘Z's Undo, while ⌘Z would take the resolution back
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
   are Threads' own: "All done" would speak for Questions and Tasks too, which
   may still hold something, and Done is what a work list and a task call what left them
   (glossary.md, "Reader-facing words"). */
import { Effect, type Scope } from "/vendor/effect-ui.js";
import { inputCount } from "../../dom/user-inputs.js";
import { randomId } from "../../base/ids.js";
import { getService } from "../../base/document-context.js";
import { Notifications, type NoticePress } from "../../transport/notifications.js";
import type { Onward } from "../walk-position.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { inlineWords } from "../../base/voice.js";
import { joinInline, quotedInline } from "../../lib/inline.js";
import { threadName } from "./messages.js";
import { anyOpenThread, threadNamed, threadStateAtom } from "./state.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { createThreadActions } from "./actions.js";
import type { createUndo } from "../undo.js";

// What the notice calls the thread, cut as records/undo.js cuts the names its notices quote,
// so a long name leaves the press beside it in view.
const NAMED = 48;

/** `t`'s press, which the thread walk offers too (panel/thread-walk.ts). */
export const NEXT_THREAD = Object.freeze({
  action: "next-thread",
  command: "thread.next",
  tone: "thread" as const,
});

// The press a resolution's notice offers outside a walk (the header): `t`'s next open
// thread after a Resolve while one stands open, standing no longer than the Resolve
// does, else the resolution's undo.
const nextStep = (resolving: boolean, undo: NoticePress): NoticePress =>
  resolving && anyOpenThread(readAtom)
    ? {
        ...NEXT_THREAD,
        stands: (get) => undo.stands(get) && anyOpenThread(get),
      }
    : undo;

export type Landing = () => boolean | void | Promise<boolean | void>;
// A landing step, which says whether it landed; one that throws lands nothing, and
// what failed reports itself.
const step = (work: (() => unknown) | null | undefined) =>
  Effect.tryPromise(async () => Boolean(await work?.())).pipe(
    Effect.orElseSucceed(() => false),
  );

/** Resolves or reopens the thread `key` names, as a press of its resolution means, and
 *  carries the user where it leaves them: the walk's next stop, else the surface's
 *  landing, at once where the gesture is still on its way, else once the log has accepted
 *  it; and the way back where the log refuses it. */
export const changeResolution = Effect.fnUntraced(function* ({
  parent,
  key,
  resolved,
  prepareLanding,
  pendingEntries,
  actions,
  undo,
  onward,
  scope,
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
  onward: Onward;
  scope: Scope.Scope;
}) {
  const ownLanding = prepareLanding?.();
  const goesOn = resolved ? null : onward();
  const since = inputCount();
  const attempt = randomId();
  const thread = threadNamed(key, readAtom(threadStateAtom));
  const named = thread ? quotedInline(threadName(thread), NAMED) : "the thread";
  const answer = actions.setResolved(key, !resolved, { attempt });
  if (!answer) return;
  const next = goesOn?.();
  const land = next?.go ?? ownLanding;
  undo.retainGesture(attempt, { resolution: true });
  const said = resolved
    ? inlineWords(joinInline(["Reopened ", named], ""))
    : anyOpenThread(readAtom)
      ? inlineWords(joinInline(["Resolved ", named], ""))
      : "All threads resolved";
  const back = undo.offerUndo(attempt);
  getService(Notifications).notice(said, {
    about: "resolution",
    stands: back.stands,
    press: next
      ? next.press && { ...next.press, stands: back.stands }
      : nextStep(!resolved, back),
  });
  const pending = () =>
    pendingEntries(readAtom).some((entry) => entry.event.attempt === attempt);
  // The landing has moved focus, so the return is the user's while no input has come
  // since the gesture, wherever focus now stands.
  const refused = () => undo.returnToThread(parent(), retainUserIntent({ since }));
  yield* Effect.gen(function* () {
    const landed = pending() && (yield* step(land));
    const accepted = yield* Effect.promise(() => answer);
    if (!accepted) yield* step(land && refused);
    else if (!landed) yield* step(land);
  }).pipe(Effect.forkIn(scope, { startImmediately: true }));
});
