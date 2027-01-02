/* Undo: the ⌘Z walk and the one door every withdrawal goes through.

   The server's view of the shown revision lists, newest first, the user's gestures this
   document can take back (`browserUndoCandidates` in server/serving/served-page.ts);
   nothing here judges an entry of it again. ⌘Z (Ctrl+Z off a Mac) takes the user's
   newest gesture that still stands (`nextAtom`): the newest this page is still sending,
   else the head of that list, which the server marks `newest`, else, while an undo of
   that head is on its way, the newest before it among the page's own events. A logged
   gesture the list doesn't hold, such as a move a later revision's markup places, ends
   the walk, except a message in words, which the list holds only while it is the newest.
   Where a later version replaced what that gesture set, a press says so in a notice.
   The page also takes back the edit it last discarded (below). A widget's Undo, a
   reaction chip, and a reaction strip each name an exact entry, and a notice's Undo is
   ⌘Z's own press, offered while ⌘Z would take the gesture the notice reports
   (`offerUndo`). Every withdrawal from the log goes through `withdraw`.

   ⌘Z says what it takes and how long ago that was made, in the command reference, the
   floating panel's menu row and the notice its undo leaves ("Undo: resolved “Rollout
   safety” 3d ago", then "Undone: resolved “Rollout safety” 3d ago"), in
   every tab and after a reload. The age follows the words with no separator, so it
   reads as when the gesture was made, not when the undo was; the notice says
   "Undone", Leaf's past participle, never "Undid" with its "I" left out
   (reader-facing-words.md). A thread goes by its name as it stands now, a rewrite
   by the words it replaced, a message by the words it was sent with and a reaction by
   where it stands, all of which the page already holds. An action goes by the words it
   was logged with (`summary`), which its widget gave it or, for a form's, name the
   settings it changed (recorded-settings.ts), else by its verb's own name. The age is
   the gesture's own `ts`, worded by the page's one clock (`ago`).
   Where the agent hears of an undo though it was never told of the gesture, as once the
   widget's data or markup was written since and may hold the gesture already
   (`writtenSince` in `server/records/admission.ts`), the page may not change until the
   agent acts, so the notice says "Undone, and told Claude" before what was taken.
   While the annotations are hidden (`g H`), all of these leave out what was taken: the
   user may be showing the page to other people, and what ⌘Z takes can quote a comment.

   ⌘Z takes the gesture back in the press, as an editor's undo does, and then leaves the
   user at its place: the thread a resolution, a reaction or a reply is in, the message a
   rewrite changed, the element changed on the page or in a message, or the passage a
   comment was on, since taking a comment back may remove its thread.
   If that place was out of view when the user pressed, or the undo moved it out of view,
   as a board's card back to its column, the page shows it once it presents the
   withdrawal, without adding a Back step. A widget can be hidden even
   when its thread is visible or a closed disclosure leaves the widget a layout box.
   Undo reveals the widget itself, opening its message if needed, as Show in message
   does (features/thread-routes.js, `showElement`). Rejected:
   traveling to the element as a link to its fragment does, with a Back step. That
   landing puts the element's start at the window's top even where it already shows, so
   undoing an answer in a deck scrolled the card coming back where it stood up by most
   of a window. ⌘Z's notice says what was taken and how long ago. Visibility decides
   only whether the press travels, never whether it takes, so a reading of it that
   misses costs a scroll and never a press. It is read where each cover and each scroll
   Leaf runs comes to rest, so a press as a panel closes reads the page the closing
   leaves, and a press during the scroll a walk starts reads the page that scroll
   leaves. An exact control, such as a widget's Undo or a reaction chip, is pressed
   where its gesture is drawn, so its withdrawal moves nobody. Should this reading of
   visibility keep needing fixes, a simpler design is open: ⌘Z returns the user to where
   they stood when they made the gesture in this tab (records/history.js, `readPlace`),
   and otherwise moves nobody. That drops travel to a gesture made far from where the
   user stands, which the notice still names.

   Taking at once is the user's decision. Rejected: showing an out-of-view gesture with
   the first press and taking it with a second, so that a press never took what the user
   couldn't see. Its arm had to be cleared by every input, scroll and surface it met,
   and each reading of visibility that missed cost a press that took nothing, as when
   the press followed the Escape closing a panel. The notice and the travel tell the user
   what a press took instead.

   What ⌘Z, or a notice's Undo, took back takes a tint once the page shows the
   withdrawal, after the page has gone there if it was out of view (`tint`). It is the
   tint a message arriving and a revision's changed block take (dom/motion.js,
   `backgroundFlash`), so the page marks every change it shows the same way. It tints
   the message, thread, passage, widget or member of a widget the undo changed, and a
   message the undo took away tints the thread that held it. The undo's notice stands its
   time and then until the user's next input (transport/notifications.js, `showNotice`),
   and goes at once when the user does something else Leaf records, such as picking the
   same answer again, since it then no longer says how things stand. Under reduced motion
   there is no tint, and the held notice says it alone. An exact control's withdrawal
   tints nothing, since the user pressed it where the gesture is drawn. The tint and the
   hold are the user's decision, over keeping a notice that leaves after 4 s, holding it
   in ink, darkening the panel's field, and an outline at twice the focus band's width.
   The user found the tint better to look at, and the band belongs to the marks of
   where the user is and what a gesture addresses (tokens.css). The tint stands where the
   user is already looking, or where the undo took them, and shows what changed rather
   than only naming it. It fades within about a second, since a tint held would lie
   over what the user reads, so the notice is what holds. A dark field is as loud, but
   at the window's foot, away from the change, and gives one notice a face no other
   control wears.

   Every undo is drawn in the press, whether or not the log has its gesture yet: the page
   reads what its undos on their way take back (`undone`, state/semantic-application.js)
   by the server's rule, and so does ⌘Z, whose next press takes the gesture before. A
   thread the log had reopened closes only with the answer, which says who closed it. ⌘Z
   waits only for a held drag.

   A resolution takes the user's view of its thread away, so this page notes that it
   made one (`retainGesture`, `resolution`, records/thread/folding.js), and taking it back returns
   the user to the thread once the page presents the withdrawal, even where its landing
   carried them from the thread. The thread opens where every route opens it
   (records/thread/destination.js), by the user's choice of where threads open. Rejected:
   keeping with the gesture the reader the resolution was made in, a second record of
   where the thread opens beside the user's choice.

   One act of the user's can record many gestures, as Accept all does, one for each
   change. ⌘Z takes back those of them that still stand in one press, by the act's own
   words and how many it takes, whichever of them the agent has written into the page,
   and goes to the first where none is in view; an exact control still takes back
   the one it names. The tab that made the act knows which they are (`act`), and another
   takes them back one at a time.

   A widget's gesture is logged with the words the widget named it by (`summary`), and its
   undo is said in them in every tab, the name its own announcement used: "Fast",
   then "Undone: Fast just now". A resolution's mark, a shared act and the
   draft a widget's action or comment was sent from (below) stay with the tab that made
   the gesture, over a reload, while the gesture can be taken back.

   Taking back what the user wrote puts it to draft rather than discarding it, since no
   redo brings it back (`writtenIn`; records/draft-delivery.js, `giveBackWords`): a
   comment's words, and its drawing, go back to its passage's draft or the page's, or to
   the widget's draft this tab sent them from, a reply's to its thread's reply box, a
   rewrite's to the message's rewrite, and a widget's action's to the widget's draft for
   its verb, or, for a body record, to wait beside it for Resume writing
   (`undoneDraft`), wherever the verb declares the words it records (a body record or
   `words`), so any package's widget gets them back with no code of its own. Where the
   verb declares none, as one with a `detail` of its
   own, the log can't say which field holds words, so the tab gives back the draft it
   sent the action from. From another tab they stay in the log alone. Rejected: a
   declaration of `words` on such a verb, which loses them wherever an author doesn't
   know to make it. Resume writing goes to them, and the undo's notice offers it where no
   box shows them. Words a widget set from a press, as a template's, come back too:
   nothing kept says whether an action's words were typed, and a draft the user can
   discard costs less than typed words dropped. Rejected: giving words back only where a
   box watches the verb's draft at the undo, which dropped them after a revision or in a
   message not shown. A comment whose thread goes
   with it brings the words of that thread's reply box along, after its own, so nothing
   the user wrote is left in a box that no longer stands. If the log refuses the undo
   and the gesture stands, the words leave the box again unless the user has touched
   them. Rejected: leaving the words only in the log, which no reading shows once
   nothing stands on the message (the user's decision); and holding the reply unseen
   with the comment's draft until it is sent again, as a refused comment does
   (`keepRefusedWords`), which carried it under whatever was sent from that box next.

   A box's Discard throws its changed words away (records/draft-delivery.js,
   `discardDraft`), a gesture of the user's that never reaches the log, so this page keeps
   a stack of discarded edits (`keepDiscard`). ⌘Z takes the
   newest discard back while it is the user's newest gesture: while the newest other
   gesture the page can take back was logged by the reading the page held when it was
   made, or was on its way from this page then. So a newer gesture, in this tab or another, takes
   ⌘Z from it until that gesture is taken back, a list that arrives after it, as one does
   between revisions, is ordered the same way, and no clock decides. Inside a freshly
   reopened, untouched editor for that same draft, or one emptied just now by a widget's
   send or by a message's that left the user in it (`keepsWriter`), or the reply box of a
   thread that message started or the user just reopened, ⌘Z is undo's rather than the box's (`untouchedBoxes`), so clicking back into a box whose words just
   vanished and pressing ⌘Z brings them back. Taking it back gives its words
   back to their draft, as taking a message back does, and puts the user in its box where
   Resume writing opens it, which is tinted (`takeDiscard`). Its notice, "Edit
   discarded", offers ⌘Z's press by the rule above (`offerUndo`), and under a finger the
   menu's Undo row takes it. Those are the one way back: after a newer gesture, the user
   takes that one back first (the user's decision). Rejected, by the user: Restore
   discarded edit (`g D`), which took the discard back past any newer gesture, a second
   route to one result with a row of its own under a phone's Navigate; and a timed Undo
   chip after a discard, a target the user cannot learn (transport/notifications.js). */
import { Notifications } from "../transport/notifications.js";
import { applicationState, readApplication } from "../state/semantic-state.js";
import { DocumentConfig, runtimeAtoms } from "../state/context.js";
import {
  annotationsHiddenAtom,
  ownAttempt,
  tabEntry,
  unsentActStore,
} from "../state/storage.js";
import { ServerClient } from "../transport/server-client.js";
import { afterPresentation } from "../readings/presentation.js";
import { MESSAGE_KINDS } from "../state/kernel-facts.js";
import { sourceNodeById } from "../state/widget-output.js";
import {
  Atom,
  AtomRegistry,
  Command,
  Effect,
  Equal,
  FiberSet,
  Html,
  KeyValueStore,
  Layer,
  Option,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect.js";
import {
  KeyScope,
  type KeyRow,
  type KeyScopeAddress,
} from "../dom/keyboard/key-reading.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { askKey, KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { typesText } from "../dom/focus-targets.js";
import { userInputLayer } from "../dom/user-inputs.js";
import { valueDigest } from "../lib/digest.js";
import { contents, nextDraw, registered } from "../lib/effect-helpers.js";
import { registerPageControl } from "../base/page-controls.js";
import { deriveEventId } from "../shared/event-id.js";
import { threadIdNamed, threadNamed, threadStateAtom } from "./thread/state.js";
import { quotedName } from "../readings/addressable-names.js";
import { MESSAGE_BODY } from "../base/ui-marks.js";
import { elementById, elementByIdWith } from "../readings/passages.js";
import { seenAtRest, placeHolder } from "../dom/geometry.js";
import { visibleTargetParts } from "../readings/visible-target-parts.js";
import { anchorLabel, messageWords, threadName } from "./thread/messages.js";
import { threadDestination } from "./thread/placement.js";
import { keepsWriter } from "./thread/destination.js";
import { surfaceFocusTarget } from "./thread/surfaces.js";
import {
  drawnThreadId,
  messageHolding,
  messageWithId,
  THREAD,
} from "./thread/selectors.js";
import { ago, ServerClock } from "../state/clock.js";
import { inlineWords } from "../base/voice.js";
import {
  inlineText,
  joinInline,
  quotedInline as quoted,
  type Inline,
} from "../lib/inline.js";
import { capitalized } from "../lib/text-format.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { Errors, errorsAtom } from "../transport/errors.js";
import { dragHeld } from "../dom/press.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { backgroundFlash } from "../dom/motion.js";
import {
  activeDraft,
  activeDraftRecord,
  clearDraft,
  commentDraft,
  draftAtom,
  Drafts,
  fromDraft,
  PAGE_DRAFT,
  replyContext,
  RESUME_WRITING,
  resumeWritingPlace,
  saveDraft,
  rewriteContext,
  sendingOf,
  SendingSchema,
  startSending,
  takeSending,
  threadDraft,
  undoneDraft,
  undoneDrafts,
  undoneFrom,
  widgetDraft,
} from "./drafts.js";
import { readEditorsForContext, shownIn } from "./draft-editors.js";
import { latinKey } from "../shared/latin-key.js";
import { isQuiet } from "../shared/question.js";
import { registry } from "../state/registry.js";
import { changedPlaces, changedSettings, type Setting } from "./recorded-settings.js";
import { declaredWords, unitOf } from "../state/registry-contract.js";
import { isTurnEvent } from "../state/pending/model.js";
import { stateCoordinate } from "../state/projection/model.js";
import { lastChange, threadNames } from "../state/thread/model.js";
import { standingActs, widgetStateWith } from "../state/widget-reading.js";
import { agentName } from "../state/semantic-state.js";
import { hasSource } from "../state/work/source.js";
import { readWork } from "./work/place.js";
import {
  giveBackWords,
  keepDiscardsWith,
  keepRefusedWords,
  settleSent,
} from "./draft-delivery.js";
import { aimTargetAt } from "../readings/anchor-resolution.js";
import { inChrome } from "../base/ui-marks.js";
import { randomId } from "../base/ids.js";
import { focused } from "../dom/focus.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  firstReading,
  until,
} from "../base/state-atom.js";
import type { CompleteUnion, EventMap, ServedState } from "../../types/contract.js";
import type { Discarded } from "./draft-delivery.js";
import type { Anchor, Event, Message, PendingCommand } from "../../types/domain.js";
import type { UndoCandidate } from "./pending/dispatch.js";
import type { NoticePress } from "../transport/notifications.js";
import type { threadList } from "./thread/state.js";
import type { Immutable } from "../base/snapshot.js";
import { AnchorTravel, Sending, Undo, WritingResume } from "./app-services.js";

type GestureFields<E> = E extends unknown
  ? Pick<
      E,
      Extract<
        keyof E,
        | "id"
        | "kind"
        | "attempt"
        | "emoji"
        | "anchor"
        | "parent"
        | "thread"
        | "message"
        | "text"
        | "widget"
        | "ts"
        | "drawing"
        | "suggestion"
        | "about"
        | "revision"
        | "base"
        | "verb"
        | "detail"
        | "summary"
      >
    >
  : never;
/** The fields a withdrawal reads, shared by an admitted event and a locally drawn
 *  gesture, with the definition an action stands under (`declaredWords`), which
 *  admission stamps and a drawn action carries from its widget's registry. */
type UndoEvent = CompleteUnion<
  GestureFields<
    | ReturnType<typeof threadList>[number]["root"]
    | UndoCandidate
    | Immutable<Event | Message>
  >
> & {
  readonly seq?: number;
  readonly meaning?: { readonly state?: unknown };
  readonly attention?: boolean;
};
/** What the page held at a moment: how far it had read the log, and what it was sending. */
type Before = { seq: number; attempts: ReadonlySet<string> };
type Discard = Omit<Discarded, "at"> & {
  kind: "discard";
  attempt: string;
  ts: string;
  before: Before;
  message: string | null;
  widget: string | null;
};
type Unresolved = ReturnType<typeof readApplication>["unresolved"][number];
type UserIntent = ReturnType<typeof retainUserIntent>;
type UndoPlace = { nodes: (Element | null)[] } & (
  | { thread: string | null; message?: string; id?: never }
  | {
      id: string;
      unit: string | undefined;
      settings: readonly Setting[];
      message?: string;
      thread?: never;
    }
);

const widgetNode = (get: AtomRead, id: string) =>
  sourceNodeById(get, id) ?? elementByIdWith(get, id);
// A widget as the chrome names it, on the page or in a message, drawn here or not, since
// the user may have acted on another device; else the word for its kind.
function widgetNamed(get: AtomRead, id: string | null | undefined): Inline {
  if (!id) return "a widget";
  const node = widgetNode(get, id);
  return node ? quotedName(get, node) : "a widget";
}

// Where a reaction stands, as Threads names its anchor.
function reactionPlace(event: {
  kind: string;
  anchor?: Anchor | null | undefined;
  about?: EventMap["comment"]["about"];
}): Inline {
  if (event.kind === "reply") return "the message";
  if (!event.anchor) return "the page";
  return anchorLabel(event.anchor, event.about);
}

// What a gesture did, in the words the page holds for it now.
function gestureWords(get: AtomRead, event: UndoEvent): Inline {
  if (event.emoji)
    return joinInline([`${event.emoji} reaction on `, reactionPlace(event)], "");
  switch (event.kind) {
    case "resolve":
    case "reopen": {
      const thread = threadNamed(event.thread, get(threadStateAtom));
      const name = thread ? quoted(threadName(thread), 48) : "a thread";
      return joinInline(
        [event.kind === "resolve" ? "resolved " : "reopened ", name],
        "",
      );
    }
    case "edit": {
      // By the words taking it back gives the message again, which the user wrote.
      const message = threadNamed(event.message, get(threadStateAtom))?.msgs.find(
        ({ id }) => id === event.message,
      );
      const was = message?.edited?.id === event.id ? message.edited.was : null;
      return joinInline(
        [
          event.text ? "edited " : "deleted ",
          was ? quoted(messageWords({ text: was }), 48) : "a message",
        ],
        "",
      );
    }
    case "comment":
    case "reply":
      return joinInline(
        [
          event.kind === "comment" ? "commented " : "replied ",
          event.text ? quoted(messageWords(event), 48) : "with a drawing",
        ],
        "",
      );
    default:
      return `recorded “${event.verb}”`;
  }
}

// The settings of a form that the action `event` changed, from the act on the form that
// stood before it, whether or not `event` still stands.
function settingsOf(get: AtomRead, event: UndoEvent): readonly Setting[] {
  const { id, widget, verb } = event;
  return changedSettings(originOf(event), event, () => {
    const undone = get(undoneAtom);
    const acts = [
      ...(get(runtimeAtoms.state)?.events ?? []),
      ...get(runtimeAtoms.unresolved).map(drawnAs),
    ].filter(
      (one) =>
        one.widget === widget &&
        one.verb === verb &&
        (one.id === id || !undone.has(one.id)),
    );
    return acts[acts.findIndex((one) => one.id === id) - 1]?.detail;
  });
}

// Where taking `event` back shows on the page: the thread it resolved, reopened or reacted in, the
// message a rewrite changed or a reply the user sent, or the element it changed or
// a comment was on, wherever the page or a message draws that element. An action on one
// member of a widget has that member for its place, and one on a form the settings it
// changed, or the widget where the page draws none of them.
// A rewrite changes only its message's words, so the thread's passage or marker in view
// doesn't show it. Taking a comment back removes its thread unless an answer stands on
// it, so its place is its passage, never the thread.
function placeOf(event: UndoEvent): UndoPlace | null {
  const message =
    event.kind === "edit"
      ? event.message
      : event.kind === "reply" && !event.emoji
        ? event.id
        : null;
  if (message)
    return {
      thread: null,
      message,
      nodes: [...document.querySelectorAll(messageWithId(message))],
    };
  // A reaction in a thread is a reply naming the message it reacts to.
  const named =
    event.kind === "resolve" || event.kind === "reopen"
      ? event.thread
      : event.kind === "reply"
        ? event.parent
        : null;
  if (named)
    return {
      thread: threadIdNamed(named, readAtom(threadStateAtom)),
      nodes: [],
    };
  const id = event.kind === "action" ? event.widget : event.anchor?.element;
  if (!id) return null;
  const unit = event.kind === "action" ? unitIn(event) : undefined;
  const held = messageHolding(id);
  const drawn = held
    ? [...document.querySelectorAll(`${MESSAGE_BODY} [id="${CSS.escape(id)}"]`)]
    : [elementById(id)];
  const settings = event.kind === "action" ? settingsOf(readAtom, event) : [];
  return {
    id,
    unit,
    settings,
    ...(held && { message: held.message }),
    nodes: drawn.flatMap((node) => (node ? changedPlaces(node, unit, settings) : [])),
  };
}

// The draft a message the user wrote was written in, holding what taking it back gives
// back: a comment's words, and its drawing, to the widget's draft this tab sent it from,
// its passage's or the page's, with the reply box of the thread it opened (`under`)
// unless something the page draws stands on the comment, which keeps the thread; a
// reply's to its thread's reply box;
// a rewrite's to the message's rewrite, written over the words taking it back restores.
// A reaction that opened a thread writes no words, so it brings only that reply box's.
// Null for a deletion, whose words come back on the message, and every other gesture
// that wrote none.
function writtenIn(
  get: AtomRead,
  event: UndoEvent,
): {
  ctx: string;
  text: string;
  payload?: object;
  under?: string | null;
} | null {
  const text = event.text ?? "";
  const threads = get(threadStateAtom);
  switch (event.kind) {
    case "comment": {
      const { anchor } = event;
      const thread = threadNamed(event.id, threads);
      const stands = thread?.msgs.some(
        ({ id, withdrawing, progress }) => id !== event.id && !withdrawing && !progress,
      );
      const under = thread && !stands ? replyContext(thread.id) : null;
      const sent = gestureOf(get, event)?.wrote;
      if (sent) return { ctx: sent.ctx, text, under };
      if (anchor) return { ...commentDraft({ ...event, anchor }), text, under };
      return text ? { ctx: PAGE_DRAFT, text, under } : null;
    }
    case "reply": {
      const thread = event.parent ? threadNamed(event.parent, threads) : null;
      return thread && text ? { ctx: replyContext(thread.id), text } : null;
    }
    case "edit": {
      const target = threadNamed(event.message, threads)?.msgs.find(
        ({ id }) => id === event.message,
      );
      return text
        ? {
            ctx: rewriteContext(target?.id ?? event.message),
            text,
            ...(typeof event.base === "string" && { payload: { over: event.base } }),
          }
        : null;
    }
    default:
      return null;
  }
}

// The tag of the widget an action was on.
const originOf = ({ meaning }: Pick<UndoEvent, "meaning">) =>
  (meaning?.state as { origin?: string } | undefined)?.origin;
const unitIn = ({ detail, meaning }: UndoEvent) =>
  unitOf(meaning?.state as { unit?: string } | undefined, detail);
// The words of a widget's action: those its verb declares, the draft it was sent from
// where this tab sent it, and the draft they go back to, which is that one, since it
// isn't the unit's own where all units share a field, else its unit's for its verb.
const actionWrote = (get: AtomRead, event: UndoEvent) => {
  const { kind, widget, verb, detail, meaning } = event;
  if (kind !== "action" || !widget || !verb || typeof detail !== "object") return null;
  const sent = gestureOf(get, event)?.wrote;
  const ctx = sent?.ctx ?? widgetDraft(widget, verb, unitIn(event));
  return { ctx, sent, wrote: declaredWords({ detail, meaning }), widget, verb };
};
const wordsBox = (get: AtomRead, event: UndoEvent) => {
  const words = actionWrote(get, event);
  return words && (words.sent || words.wrote.length) ? words.ctx : null;
};
// An edit kept in `ctx` and begun from what the undo takes back (`from`) stays as it is,
// over what stands `now`.
function moveEditOver(ctx: string, from: readonly string[], now: string | undefined) {
  const kept = activeDraftRecord(ctx);
  const edit = kept?.payload as { over?: string } | undefined;
  const begun = from.some((name) => name === edit?.over);
  if (now === undefined || !kept?.text || !begun) return false;
  saveDraft(ctx, kept.text, { ...edit, over: now });
  return true;
}
// Give back the words of a widget's action once the page draws its undo, less those the
// widget still stands on, as a list stands on words it marked and then sent. The words
// given back are an edit of what the action's own verb stands on.
function settleActionWords(
  event: UndoEvent,
  words: NonNullable<ReturnType<typeof actionWrote>>,
) {
  const { ctx, sent, wrote, widget, verb } = words;
  const { meaning } = event;
  const at = widgetStateWith(readAtom, widget)[verb];
  const standing = at && "units" in at ? at.units[unitIn(event) ?? ""] : at;
  const { record } = (meaning?.state ?? {}) as {
    record?: { kind?: string } | null;
  };
  const over = record?.kind === "body" ? (standing?.value as string) : null;
  const saidBy = ({ detail }: { detail: Readonly<Record<string, unknown>> }) =>
    declaredWords({ detail, meaning });
  const held = standing?.detail ? saidBy({ detail: standing.detail }) : [];
  const shown = standingActs(readAtom, widget, unitIn(event)).flatMap(saidBy);
  if (!wrote.length && sent)
    return giveBackWords(sent.ctx, sent.text, sent.payload as object | undefined);
  const lost = wrote.filter((said) => !shown.includes(said));
  if (lost.length) {
    const text = lost.join("\n\n");
    if (over === null) return giveBackWords(ctx, text);
    // What the action said beside its words goes back beside them.
    const { value: _value, ...beside } = event.detail as Record<string, unknown>;
    // The box's edit may hold them still, whole, and one waiting stands for them.
    moveEditOver(ctx, [text], over);
    const waiting = undoneDrafts(ctx).filter((each) =>
      moveEditOver(each, [text], over),
    );
    const kept = activeDraftRecord(ctx)?.text;
    if (waiting.length || `\n\n${kept}\n\n`.includes(`\n\n${text}\n\n`)) return;
    return giveBackWords(undoneDraft(ctx, event), text, { ...beside, over });
  }
  // Words that stand again leave the box, where they went ahead of what is written there.
  const back = held.filter((said) => !wrote.includes(said)).join("\n\n");
  const kept = activeDraftRecord(ctx);
  if (!back || !kept || !`${kept.text}\n\n`.startsWith(`${back}\n\n`)) return;
  const rest = kept.text.slice(back.length + 2);
  if (rest) saveDraft(ctx, rest, kept.payload);
  else clearDraft(ctx);
}

/** Once the log holds `event`, an action of the user's on a widget, the words an undo took
 *  back from the same verb there have their replacement and stop waiting, unless the user
 *  has taken `event` back too. */
export function settleReplaced(get: AtomRead, event: UndoEvent) {
  const words = actionWrote(get, event);
  if (words && !get(undoneAtom).has(event.id))
    undoneDrafts(words.ctx).forEach(clearDraft);
}

// Is any of the destination visible past the chrome at rest?
const seen = (where: Element | Range | null | undefined) => {
  const holder = where && placeHolder(where);
  return Boolean(
    where && holder && visibleTargetParts(holder).length && seenAtRest(where),
  );
};

// The id of each event an undo takes back, in the log or on its way there.
const undoneAtom = Atom.make((get) => {
  const logged = get(runtimeAtoms.state)?.events.map(({ undoes }) => undoes) ?? [];
  return new Set([...logged, ...get(runtimeAtoms.undone).keys()]);
});
// Whether the log holds `event`, and no undo takes it back.
const inForce = (get: AtomRead, { id }: UndoEvent) =>
  Boolean(get(runtimeAtoms.state)?.events.some((one) => one.id === id)) &&
  !get(undoneAtom).has(id);

const UNDO_KEYS = ["Mod+z"];
// Outside a field, Chromium's and WebKit's own undo and redo change the last field typed
// in. A press of theirs there that neither Leaf nor the page took does nothing: this hears
// it last, since it joins the window's listeners as the key goes down.
const keepTypingLayer = userInputLayer(
  (event) => {
    const { ctrlKey, metaKey } = event as KeyboardEvent;
    const key = latinKey(event as KeyboardEvent);
    const history = /^z$/i.test(key) ? ctrlKey || metaKey : ctrlKey && /^y$/i.test(key);
    if (!history || typesText(event.composedPath()[0])) return;
    window.addEventListener(
      "keydown",
      (heard) => heard === event && event.preventDefault(),
      { once: true },
    );
  },
  ["keydown"],
);

// The edits discarded on this page, newest last (`keepDiscard`).
const discards = createStateAtom<readonly Discard[]>([]);
// The attempts of the gestures on their way to the log.
const sendingFrom = (unresolved: ReturnType<typeof readApplication>["unresolved"]) =>
  unresolved.map((entry) => entry.event.attempt);
// The attempts of the gestures the page can still take back: on their way to the
// log, on the undo list, or in the discard stack. One taken back is in none once the log
// holds its undo. An older
// version on show lists only what it can take back, so the active one's list counts too.
// Null between revisions, when the page holds no undo list.
function takeableWith(get: AtomRead) {
  const view = get(runtimeAtoms.view);
  if (!view) return null;
  const active = get(runtimeAtoms.active);
  const newest = active && get(runtimeAtoms.browser)?.views[String(active.revision)];
  const discarded = get(discards.atom);
  return new Set([
    ...view.undo.map(({ event }) => event.attempt),
    ...(newest?.undo ?? []).map(({ event }) => event.attempt),
    ...sendingFrom(get(runtimeAtoms.unresolved)),
    ...discarded.map(({ attempt }) => attempt),
  ]);
}
// Kept by the tab while its gesture, or another of its act's, can still be taken back.
const GestureFacts = Schema.Struct({
  resolution: Schema.optional(Schema.Boolean),
  wrote: Schema.optional(
    Schema.Struct({
      ctx: Schema.String,
      text: Schema.String,
      payload: Schema.optional(Schema.Unknown),
    }),
  ),
  // The act of the user's that made this gesture with others, in the words either side of
  // how many it made, as in "Accepted 4 suggested changes".
  act: Schema.optional(
    Schema.Struct({ id: Schema.String, did: Schema.String, what: Schema.String }),
  ),
});
type GestureFacts = typeof GestureFacts.Type;
const gestures = tabEntry({
  key: "lf-gestures",
  schema: Schema.Record(Schema.String, GestureFacts),
  defaultValue: () => ({}),
});
type Gestures = Readonly<Record<string, GestureFacts>>;
const updateGestures = (update: (kept: Gestures) => Gestures) =>
  documentRuntime.registry.update(gestures, update);
const gestureOf = (get: AtomRead, { attempt }: { attempt?: string | undefined }) =>
  attempt === undefined ? undefined : get(gestures)[attempt];
function retainGesture(made: string | readonly string[], facts: GestureFacts) {
  const live = takeableWith(readAtom);
  updateGestures((kept) => {
    const acts = new Set(
      Object.entries(kept).flatMap(([held, { act }]) =>
        act && live?.has(held) ? [act.id] : [],
      ),
    );
    const stands = ([held, { act }]: [string, GestureFacts]) =>
      !live || live.has(held) || (act && acts.has(act.id));
    return {
      ...Object.fromEntries(Object.entries(kept).filter(stands)),
      ...Object.fromEntries(
        [made].flat().map((attempt) => [attempt, { ...kept[attempt], ...facts }]),
      ),
    };
  });
}
// What a discard was an edit of: a rewrite's message by its words, as taking a
// rewrite back says it, else the element its box stood in, as an action's undo names
// its widget.
const editOf = (get: AtomRead, { message: id, widget }: Discard): Inline => {
  if (id === null) return widgetNamed(get, widget);
  const message = threadNamed(id, get(threadStateAtom))?.msgs.find(
    (item) => item.id === id,
  );
  return message ? quoted(messageWords(message), 48) : "a message";
};
// What taking `event` back takes: by the name its widget gave the gesture, else in the
// words the page holds for it now; a discard by the
// words taking it back gives back.
const said = (get: AtomRead, event: UndoEvent | Discard): Inline => {
  if (event.kind === "discard")
    return joinInline(["discarded an edit of ", editOf(get, event)], "");
  return event.summary ?? gestureWords(get, event);
};
// ...and how long ago it was made, as one clause (the header).
const takes = (get: AtomRead, event: UndoEvent | Discard): Inline =>
  joinInline([said(get, event), ago(get, event.ts)], " ");
// "Undo" or "Undone" with what it takes, or alone (the header).
const undoSays = (get: AtomRead, word: string, event: UndoEvent | Discard): Inline =>
  get(annotationsHiddenAtom) ? word : joinInline([`${word}: `, takes(get, event)], "");

// The two notices a withdrawal may leave, worded while the page still holds what it takes.
const undoneSays = (get: AtomRead, event: UndoEvent) => ({
  plain: undoSays(get, "Undone", event),
  told: undoSays(get, `Undone, and told ${agentName(get)}`, event),
});

// A gesture of this tab's as the page draws it, under the log's id once its POST has
// answered, with the definition an action's drawing stands under, as an admitted action
// carries it (`writtenIn`).
const drawnAs = ({ event, projection, localId, timestamp }: Unresolved) => ({
  ...event,
  id: localId,
  ts: timestamp,
  ...(projection && { meaning: { state: projection.e.meaning.state } }),
});
// The user's newest gesture that no reading holds yet and no undo is taking back.
const unlogged = (get: AtomRead) => {
  const undone = get(runtimeAtoms.undone);
  const entry = get(runtimeAtoms.unresolved).findLast(
    (one) =>
      one.event.kind !== "undo" &&
      applicationState.drawnLocally(one) &&
      !undone.has(one.localId),
  );
  return entry ? drawnAs(entry) : null;
};
// The user's newest logged gesture that no undo is taking back: the one the server marks,
// or, once this tab's undos on their way take that one, the newest left in the log.
const newestLogged = (get: AtomRead) => {
  if (!get(runtimeAtoms.view)) return null;
  const [first] = get(runtimeAtoms.undo);
  const undone = get(undoneAtom);
  if (first?.newest && !undone.has(first.event.id)) return first.event;
  return get(runtimeAtoms.state)?.events.findLast(
    ({ author, kind, id }) => author === "user" && kind !== "undo" && !undone.has(id),
  );
};
// That gesture where this document can take it back: one the server lists, or a message in
// words, which it lists only while that is the newest. Where the agent has written that
// gesture into the page, the newest left of the act that made it stands for it.
const logged = (get: AtomRead) => {
  const newest = newestLogged(get);
  if (!newest) return null;
  const held =
    MESSAGE_KINDS.has(newest.kind) ||
    get(runtimeAtoms.undo).some(({ event }) => event.id === newest.id);
  if (held) return newest;
  return gestureOf(get, newest)?.act ? (wholeAct(get, newest)[0] ?? null) : null;
};
// The gestures a press takes with `event`, newest first: those of the act that made it
// which the page can still take back (the header), else `event` alone.
const wholeAct = (get: AtomRead, event: UndoEvent): readonly UndoEvent[] => {
  const act = gestureOf(get, event)?.act;
  if (!act) return [event];
  const undone = get(undoneAtom);
  return [
    ...get(runtimeAtoms.unresolved)
      .filter((one) => applicationState.drawnLocally(one))
      .map(drawnAs)
      .reverse(),
    ...get(runtimeAtoms.undo).map((candidate) => candidate.event),
  ].filter((one) => !undone.has(one.id) && gestureOf(get, one)?.act?.id === act.id);
};
// `event` by the words of its whole act and how many of its gestures the press takes,
// where the act still holds others.
const namedByAct = (get: AtomRead, event: UndoEvent): UndoEvent => {
  const act = gestureOf(get, event)?.act;
  const held = wholeAct(get, event).length;
  return act && held > 1
    ? ({ ...event, summary: `${act.did} ${held} ${act.what}` } as UndoEvent)
    : event;
};
const heldNow = (get: AtomRead): Before => ({
  seq: get(runtimeAtoms.seq) ?? 0,
  attempts: new Set(sendingFrom(get(runtimeAtoms.unresolved))),
});
// Whether the user made `event` after `before`: the page's reading didn't hold it then, and
// the page wasn't sending it.
const madeSince = ({ seq, attempts }: Before, event: UndoEvent | null | undefined) =>
  event != null &&
  (event.seq === undefined || event.seq > seq) &&
  (event.attempt === undefined || !attempts.has(event.attempt));
// Whether an undo made at `before` is still the last thing the user did, and so what its
// notice may go on saying.
const undoIsLatest = (get: AtomRead, before: Before) =>
  !madeSince(before, unlogged(get) ?? newestLogged(get));
// The gesture the next press takes: the newest discard, unless a gesture has been made
// since.
const nextAtom = Atom.make((get): UndoEvent | Discard | null => {
  const newest: UndoEvent | null = unlogged(get) ?? logged(get);
  const event = newest && namedByAct(get, newest);
  const held = get(discards.atom).at(-1);
  if (!held || !get(runtimeAtoms.view)) return event;
  return madeSince(held.before, event) ? event : held;
}).pipe(Atom.withEquality(Equal.equals));

// The boxes whose words the user's newest gesture took, untouched since (the header):
// each by the scope its own element names, with the gesture ⌘Z there takes back.
const untouchedBoxes = (get: AtomRead): readonly KeyScopeAddress[] => {
  const event = get(nextAtom);
  const of = event?.attempt;
  if (!event || of === undefined) return [];
  const message = MESSAGE_KINDS.has(event.kind);
  const written = event.kind !== "discard" && message ? writtenIn(get, event) : null;
  const boxes =
    event.kind === "discard"
      ? [event.ctx]
      : message
        ? [written?.ctx, written?.under]
        : event.kind === "reopen"
          ? [replyContext(event.thread)]
          : [wordsBox(get, event)];
  return boxes.flatMap((ctx) => {
    const reading = ctx ? get(draftAtom(ctx)) : null;
    if (!ctx || (reading && !reading.sending)) return [];
    return readEditorsForContext(get, ctx).flatMap(({ input }) => {
      if (message && !keepsWriter(get, input)) return [];
      const [scope] = input?.getAttribute(KEY_SCOPE)?.split(" ") ?? [];
      return scope ? [{ scope, of }] : [];
    });
  });
};

// The last thing the user did to this page, put back, on the platform's undo chord
// rather than a letter, the user's decision: an undo can change what is out of view,
// so a word typed onto the page by someone who thought they were in a box must not
// reach it. A box keeps every letter, with any modifier, for its words
// (dom/keyboard/text-entry.js), so ⌘Z undoes typing inside a box and a gesture outside
// one, as Draw mode's takes back a stroke. Rejected: `z`, which `zazu` typed onto the
// page presses twice; ⇧Z, which a capitalised word presses; and `g Z`, two presses
// for every undo. Resolve keeps `r`, also the user's choice, since what it changes is
// the thread in front of them. A chord is no printed key, so one pressed before the
// page's history arrives isn't held for it (bootstrap.js) and does nothing. The word is
// "undo" and never the verb it is about to state — `move` is one widget's word, and a
// line that said it would be naming a member where the mechanism is what holds.
// Dead while a drag is held, since the widget draws nothing until it ends
// (dom/press.js, `dragHeld`).
const available = (get: AtomRead) => !dragHeld(get) && get(nextAtom) !== null;
// Whether ⌘Z takes nothing because the live version replaced what the newest gesture set.
const replaced = (get: AtomRead) =>
  get(nextAtom) === null &&
  get(runtimeAtoms.showsActive) &&
  newestLogged(get)?.kind === "action";
const UNDO = { scope: "page", command: "history.undo" } as const;
// The command stands on the page, and on each untouched box itself, which the keyboard
// reads before the keys a box keeps for its typing (dom/keyboard/key-reading.ts), so
// ⌘Z in one takes back what emptied it.
const undoScopes = Atom.make((get): readonly KeyScope[] => {
  const event = get(nextAtom);
  const row: KeyRow = {
    command: UNDO.command,
    title: "undo",
    description: event
      ? inlineText(undoSays(get, "Undo", event))
      : "Undo the latest update",
    keys: UNDO_KEYS,
    does: available(get) || replaced(get) ? "runs" : "unavailable",
  };
  return [
    { scope: UNDO.scope, stands: "page", title: null, rows: [row] },
    ...untouchedBoxes(get).map((box) => ({
      ...box,
      stands: "around" as const,
      title: null,
      rows: [row],
    })),
  ];
}).pipe(Atom.withEquality(Equal.equals));
// What ⌘Z offers now, as the chrome's `UndoKeys` reports it.
const UndoScopes = UiAtom.share(undoScopes, {
  name: "UndoScopes",
  schema: Schema.Array(KeyScope),
});

/** A press of ⌘Z: the last thing the user did to this page, put back (`makeUndo`'s
 *  `undoLast`). */
class UndoLast extends Command.Service<UndoLast>()("leaf/UndoLast") {}
const UndoKeysMessage = UiSchema.TaggedEnum({ Pressed: {} });
/** ⌘Z, reported while the chrome draws it (document-root.js). */
export const UndoKeys = Html.component({
  name: "UndoKeys",
  model: Schema.Null,
  message: UndoKeysMessage,
  reads: { scopes: UndoScopes },
}).make({
  init: () => null,
  update: {
    Pressed: ($) => $.run(UndoLast.make({})),
  },
  view: (h) =>
    contents(
      h,
      h.reads.scopes.map((scope) =>
        KeyScopeRows(h, {
          key: `${scope.scope} ${scope.of ?? ""}`,
          props: { scope },
          onEmit: { Pressed: () => UndoKeysMessage.Pressed() },
        }),
      ),
    ),
});

// What the user did that the log hasn't answered for, an entry each, which this browser
// keeps from the act until its answer, since a tab can end without a word to its page.
// The page next opened here names each one the log doesn't hold. An act being taken back
// isn't kept, but its undo is, and the page next opened, which reads the log, names it
// where the log holds the act (`undoes`) and no undo of it. A later act in the same
// `place`, the part of a widget whose state the act set, stands instead of it. One whose
// verb is quiet wakes nobody, so that page sends it if its place and widget are as they
// were (`over`).
//
// A gesture made from a draft is kept with the words it sent (`draft`). That page sends a
// comment, an edit, which the log refuses where its base no longer stands, and a reply
// whose thread is as the user left it: another message there may ask something else, which
// the reply would answer. Any other, such as an answer, comes back to its draft, and an
// error there says it wasn't sent. The maintainer chose what goes by itself.
const Unsent = Schema.Struct({
  attempt: Schema.String,
  // The attempt of the act an undo takes back.
  undoes: Schema.NullOr(Schema.String),
  widget: Schema.optional(Schema.String),
  place: Schema.String,
  // The act itself, whose place the error's press goes to.
  act: Schema.Record(Schema.String, Schema.Unknown),
  // What the page sent for it.
  event: Schema.Record(Schema.String, Schema.Unknown),
  // The draft it was made from, as `startSending` takes it.
  draft: Schema.optional(SendingSchema),
  // How far the page had read the log.
  through: Schema.optional(Schema.NullOr(Schema.Number)),
  words: Schema.String,
  typed: Schema.optional(Schema.Array(Schema.String)),
  over: Schema.optional(Schema.String),
  at: Schema.Number,
});
type NotSent = typeof Unsent.Type;
// What an act on a thread sets there: whether the thread is resolved, a message's words, or
// one reaction to it. Null for one that starts a message.
const threadPlace = ({ thread, message, parent, emoji }: UndoEvent) => {
  const sets = thread ?? message ?? (emoji && parent);
  return sets ? stateCoordinate("", sets, emoji ?? "") : null;
};
const holds = (value: unknown) => (words: string) =>
  JSON.stringify([value]).includes(JSON.stringify(words));
const lastIn = (get: AtomRead, act: UndoEvent) =>
  get(runtimeAtoms.state)?.events.findLast(
    (event) => event.widget === act.widget && unitIn(event) === unitIn(act),
  );
const overIn = (get: AtomRead, act: UndoEvent) => {
  const over = [sourceNodeById(get, act.widget ?? ""), lastIn(get, act)?.id];
  return valueDigest(JSON.stringify(over, (key, it) => (key === "key" ? 0 : it)));
};
const typedIn = (act: UndoEvent) => {
  const fields = `[id="${act.widget}"] :is(input, textarea)`;
  return [...document.querySelectorAll<HTMLInputElement>(fields)]
    .flatMap((field) => (typesText(field) && field.value ? [field.value] : []))
    .filter(holds(act.detail));
};
const isQuietAct = (acted: Unresolved["projection"]) =>
  Boolean(acted && isQuiet(registry[originOf(acted.e) ?? ""] ?? {}, acted.e.verb));
export const notSent = (get: AtomRead, one: Unresolved): NotSent | null => {
  const { undoes } = one;
  const undone = one.event.kind === "undo";
  const taken = <T extends { attempt?: string }>(event: T) => event.attempt === undoes;
  const sending = undone
    ? get(runtimeAtoms.unresolved).find(({ event }) => taken(event))
    : one;
  const act =
    get(runtimeAtoms.state)?.events.find(taken) ?? (sending && drawnAs(sending));
  if (!act) return null;
  const did = capitalized(inlineText(said(get, act)));
  // A member of the widget that the page draws, such as a board's card, names the act.
  const unit = act.kind === "action" ? unitIn(act) : null;
  const part = unit && unit !== act.widget && elementById(unit) ? unit : null;
  const named = inlineText(widgetNamed(get, part ?? act.widget));
  const what =
    !act.widget || did.includes(named)
      ? did
      : part
        ? `${named} · ${did}`
        : `${did} in ${named}`;
  return {
    attempt: one.event.attempt,
    undoes,
    widget: act.widget,
    place: one.coordinate ?? threadPlace(act) ?? what,
    act,
    event: one.event,
    words: what,
    ...(isQuietAct(one.projection) && { typed: typedIn(act) }),
    at: Date.now(),
  };
};
// The answer `widget` still stands on, which the agent has in place of one it was never
// sent.
const standingAnswer = (get: AtomRead, widget: string) => {
  const asked = readWork(get).all.find(
    (item) => hasSource(item, "widget") && item.source.id === widget,
  );
  const words = asked?.answered && asked.answer?.summary;
  return words ? `. ${capitalized(agentName(get))} still has “${words}”` : "";
};
// Whether the thread a reply is in has changed since the page sent it, but by what the
// user sent from this browser.
const movedOn = (
  { active, browser, events }: ServedState,
  { event, through }: NotSent,
) => {
  const view = browser?.views[String(active?.revision)];
  const thread = threadNames(view?.thread.threads ?? []).get(String(event["parent"]));
  if (!thread) return false;
  const own = new Set(
    events.flatMap(({ id, attempt }) => (attempt && ownAttempt(attempt) ? [id] : [])),
  );
  const msgs = thread.msgs.filter(({ id }) => !own.has(id));
  return lastChange({ ...thread, msgs }) > (through ?? 0);
};
const unsentLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    if (config.offlineInteractive) return;
    const { post } = yield* Sending;
    const { show } = yield* Undo;
    const registry = yield* AtomRegistry.AtomRegistry;
    const errors = yield* Errors;
    const { stands, sentBefore } = yield* Drafts;
    const { resumeDraft } = yield* WritingResume;
    const { sessionIsActive, requestJson } = yield* ServerClient;
    const browser = KeyValueStore.toSchemaStore(
      yield* KeyValueStore.KeyValueStore,
      Unsent,
    );
    const run = yield* FiberSet.makeRuntime<never>();
    let left = (yield* Effect.forEach(sentBefore, (attempt) =>
      browser.get(attempt).pipe(Effect.orElseSucceed(() => Option.none<NotSent>())),
    ))
      .flatMap(Option.toArray)
      .sort((a, b) => a.at - b.at);
    const forget = (attempt: string) => {
      left = left.filter((one) => one.attempt !== attempt);
      run(Effect.ignore(browser.remove(attempt)));
    };
    const fromDrafts = left.filter(({ draft }) => draft);
    const message = ({ event }: NotSent) =>
      isTurnEvent(event as Parameters<typeof isTurnEvent>[0]);
    // A message's box shows nothing until the page knows whether it goes.
    for (const one of fromDrafts) if (message(one)) startSending(one.draft!);

    const read: AtomRead = (atom) => registry.get(atom);
    // What a later gesture stands instead of: nothing, for one made from a draft.
    const part = ({ attempt, undoes, place }: NotSent) =>
      fromDraft(attempt) ? attempt : (undoes ?? place);
    let kept: ReadonlySet<string> = new Set();
    const keep = () => {
      const { unresolved, effective } = registry.get(applicationState.atom);
      const acts = unresolved.flatMap((one) => {
        const act = effective.undone.has(one.localId) ? null : notSent(read, one);
        return act ? [act] : [];
      });
      const last = new Map(acts.map((act) => [part(act), act]));
      const standing = new Set([...last.values()].map(({ attempt }) => attempt));
      for (const attempt of kept) if (!standing.has(attempt)) forget(attempt);
      for (const [i, one] of [...last.values()].entries()) {
        if ([...kept, ...left.map((each) => each.attempt)].includes(one.attempt))
          continue;
        const entry = {
          ...one,
          over: one.typed && overIn(read, one.act as UndoEvent),
          draft: sendingOf(one.attempt) ?? undefined,
          through: read(runtimeAtoms.seq),
          // Gestures of one moment keep their order.
          at: one.at + i,
        };
        // The schema takes no field that holds `undefined`, which JSON leaves out.
        const plain = JSON.parse(JSON.stringify(entry)) as NotSent;
        run(Effect.ignore(browser.set(one.attempt, plain)));
      }
      kept = standing;
    };
    // A send names its draft just after its gesture joins the ledger, in the same task.
    yield* registered(() =>
      registry.subscribe(runtimeAtoms.unresolved, () => queueMicrotask(keep)),
    );

    if (!left.length) return;
    yield* Effect.gen(function* () {
      const state = yield* firstReading((get) => get(runtimeAtoms.state));
      // leaf.page's published page isn't the user's own until they ask it for
      // something of theirs, such as their drafts.
      const own = sessionIsActive()
        ? state
        : yield* Effect.andThen(
            requestJson("GET /api/drafts", {
              init: { cache: "no-store" },
              what: "what the log holds",
            }),
            requestJson("GET /api/state", {
              init: { cache: "no-store" },
              what: "what the log holds",
            }),
          );
      void afterPresentation(() => {
        const settle = async (one: NotSent) => {
          const { attempt, undoes, widget, place, words } = one;
          const held = undoes && own.events.find((event) => event.attempt === undoes);
          const act = (held || one.act) as UndoEvent;
          const settled = (events: ServedState["events"]) =>
            events.some((event) =>
              held ? event.undoes === held.id : event.attempt === attempt,
            );
          if ((undoes && !held) || settled(own.events)) {
            forget(attempt);
            return;
          }
          const last = lastIn(read, act);
          // As the server tells another browser's act this one hadn't seen.
          const unread =
            Number(last?.seq) > Number(one.act["through_seq"]) &&
            last?.attempt?.startsWith(attempt.slice(0, -32)) === false;
          const moved = unread || one.over !== overIn(read, act);
          const answer = widget ? standingAnswer(read, widget) : "";
          const here = read(runtimeAtoms.unresolved).map((other) =>
            notSent(read, other),
          );
          const later = [...left.filter(({ at }) => at > one.at), ...here].some(
            (other) => other && !other.undoes && other.place === place,
          );
          if (one.typed && !moved && !later) {
            if ((await post(one.event as PendingCommand)) !== null) return;
            run(Effect.ignore(browser.set(attempt, one)));
          }
          const typed = one.typed?.filter((it) => !holds(last?.detail)(it)) ?? [];
          const { id, clear } = errors.raiseError(
            `${typed.length ? `Not sent: “${typed.join("”, “")}”` : `${undoes ? "Undo failed" : "Not sent"}: ${words}`}${answer}`,
            {
              stays: true,
              press: {
                action: "show",
                command: null,
                stands: (get) => !act.widget || widgetNode(get, act.widget) !== null,
                // The error then waits in the menu, as one the user has come to.
                run: () => {
                  errors.passErrors([id]);
                  return show(act, retainUserIntent());
                },
              },
            },
          );
          // Each later opening names it too, until the user has gone to it.
          void until(
            (get) =>
              !get(errorsAtom).some((error) => error.id === id && !error.passed) ||
              null,
          ).then(() => forget(attempt));
          // The log can take it late, and the user can act there again.
          const over = (get: AtomRead) =>
            settled(get(runtimeAtoms.state)?.events ?? []) ||
            get(runtimeAtoms.unresolved).some((one) =>
              [place, ...typed].every(holds(notSent(get, one))),
            ) ||
            null;
          void until(over).then(clear);
        };
        left.forEach((one) => one.draft || settle(one));
        const unsent: NotSent[] = [];
        const resend = Effect.fnUntraced(function* (one: NotSent) {
          const { attempt, draft } = one;
          const logged = own.events.find((each) => each.attempt === attempt);
          const standing = !logged && (yield* stands(draft!.ctx, draft!.words));
          if (standing && message(one) && !movedOn(own as ServedState, one))
            return void post(one.event as PendingCommand);
          if (standing) return void unsent.push(one);
          forget(attempt);
          settleSent(attempt);
          if (logged) settleReplaced(read, logged as UndoEvent);
        });
        // Each comes back ahead of what its draft holds, so the last goes first.
        const giveBack = () => {
          for (const [ctx, same] of Map.groupBy(unsent, (one) => one.draft!.ctx))
            Atom.batch(() => {
              const attempts = same.map(({ attempt }) => attempt).reverse();
              for (const { draft } of same) startSending(draft!);
              attempts.forEach(forget);
              keepRefusedWords(attempts);
              // Their box may be off screen as the page opens, where an error over it
              // goes unseen, so Leaf's own field says it and leads to these words,
              // whatever the user has written since.
              const stands = (get: AtomRead) => activeDraft(get, ctx) !== null;
              const { id, clear } = errors.raiseError("Not sent. Kept as a draft", {
                stays: true,
                press: {
                  action: "show",
                  command: null,
                  stands,
                  run: () => {
                    errors.passErrors([id]);
                    return resumeDraft(ctx);
                  },
                },
              });
              void until((get) => !stands(get) || null).then(clear);
            });
        };
        run(
          Effect.andThen(
            Effect.forEach(fromDrafts, resend, { discard: true }),
            Effect.sync(giveBack),
          ),
        );
      });
    }).pipe(
      Effect.onError(() =>
        Effect.sync(() => fromDrafts.forEach(({ attempt }) => takeSending(attempt))),
      ),
      Effect.ignore,
      Effect.forkScoped,
    );
  }),
);

export const makeUndo = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const { post } = yield* Sending;
  const { openPageThread, showElement } = yield* AnchorTravel;
  const { resumeDraft } = yield* WritingResume;
  const notifications = yield* Notifications;
  const clock = yield* ServerClock;
  const notify = (...said: Parameters<Notifications["Service"]["notice"]>) =>
    notifications.notice(...said);
  // The one withdrawal door. Returns the delivery, which yields the admitted undo or null.
  function withdraw(
    event: UndoEvent,
    about: string | null = "undo",
    undone = undoneSays(read, event),
  ) {
    const before = heldNow(read);
    const written = writtenIn(read, event);
    const wrote = written ? null : actionWrote(read, event);
    const boxes = (
      wrote
        ? [wrote.ctx, undoneDraft(wrote.ctx, event), ...undoneDrafts(wrote.ctx)]
        : [written?.ctx, written?.under]
    ).filter((box) => box != null);
    const held = boxes.map(activeDraftRecord);
    const answer = post({ kind: "undo", undoes: event.id });
    if (!answer) return null;
    if (wrote) settleActionWords(event, wrote);
    else if (
      written &&
      !(event.kind === "edit" && moveEditOver(written.ctx, [event.id], event.base))
    )
      giveBackWords(written.ctx, written.text, written.payload, written.under);
    const given = boxes.map(activeDraftRecord);
    // Words given back are no longer their send's, which a refusal would give back again.
    if (event.attempt && given.some(Boolean)) settleSent(event.attempt);
    const next = resumeWritingPlace()?.context;
    // Words that wait behind an unsent edit aren't what Resume writing opens.
    const behind = next && undoneFrom(next) && given[0]?.text;
    const resumes = boxes.some(
      (box, i) =>
        box === next &&
        given[i]?.attempt !== held[i]?.attempt &&
        !behind &&
        !shownIn(box),
    );
    const notice = (words: Inline) =>
      notify(inlineWords(words), {
        holds: true,
        about,
        press: resumes ? RESUME_WRITING : null,
        stands: (get) => !inForce(get, event) && undoIsLatest(get, before),
      });
    notice(undone.plain);
    return answer.then((accepted) => {
      if (accepted) {
        if (accepted.attention && event.attention === false) notice(undone.told);
        const { attempt } = event;
        if (attempt) updateGestures(({ [attempt]: _taken, ...kept }) => kept);
      } else if (
        inForce(read, event) &&
        boxes.every((box, i) => activeDraftRecord(box)?.attempt === given[i]?.attempt)
      )
        // The gesture stands after all, so boxes the user hasn't touched since hold what
        // they held before the press.
        boxes.forEach((box, i) => {
          const was = held[i];
          if (was?.attempt === given[i]?.attempt) return;
          if (was) saveDraft(box, was.text, was.payload);
          else clearDraft(box);
        });
      return accepted;
    });
  }

  // The page's own drawings of a thread: in the panel, on a seat or beside its passage.
  const drawingsOf = (id: string) => [
    ...[...document.querySelectorAll(THREAD)].filter(
      (node) => drawnThreadId(node) === id,
    ),
    surfaceFocusTarget(read, id, { part: "thread" }),
  ];
  const inView = (place: UndoPlace) =>
    (place.thread
      ? [threadDestination(place.thread), ...drawingsOf(place.thread)]
      : place.nodes
    ).some(seen);

  // Whether `event`'s place stands out of view, so taking it back travels there.
  function outOfView(event: UndoEvent) {
    const place = placeOf(event);
    return place !== null && !inView(place);
  }

  // Put the user on a thread, under the intent of the gesture that asked for it, where a
  // route to it opens it (records/thread/destination.js), which reads the user's choice of
  // where threads open. Where the user sees the thread drawn on the page, as in a
  // widget's seat, the route doesn't travel, and `travel` is the route's too. A return
  // adds no Back step (records/history.js), whether an undo or the log refusing a
  // resolution asked for it.
  function returnToThread(
    id: string,
    intent: UserIntent,
    { travel = true }: { travel?: boolean } = {},
  ) {
    const drawn = drawingsOf(id).some((node) => node && !inChrome(node) && seen(node));
    return openPageThread(id, {
      part: "thread",
      intent,
      travel: travel && !drawn,
      history: false,
    });
  }

  // Whether this page made the resolution `event` is.
  const resolvedHere = (event: UndoEvent) =>
    Boolean(gestureOf(read, event)?.resolution);

  // The thread `event` was in, which a reply taken back leaves in its place.
  const threadOf = (event: UndoEvent, place: UndoPlace) =>
    place.thread ??
    (event.kind === "reply" && event.parent
      ? threadIdNamed(event.parent, read(threadStateAtom))
      : null);

  // Go to what the gesture changed, under the intent of the press that asked for it,
  // traveling there where `travel` says the place stood out of view. Neither route
  // adds a Back step, and an element is arrived at where it stands (the header).
  function show(event: UndoEvent, intent: UserIntent, travel: boolean = true) {
    const place = placeOf(event);
    if (!place) return;
    if (place.id) return showElement(place, intent);
    const thread = threadOf(event, place);
    if (thread) return returnToThread(thread, intent, { travel });
    if (place.message)
      return openPageThread(place.message, {
        part: "message",
        intent,
        travel,
        history: false,
      });
    return undefined;
  }

  // Tint what taking `event` back changed, as the page draws it now (the header): the
  // nodes at its place still drawn, else the thread a message it took away was in.
  function tint(event: UndoEvent) {
    const place = placeOf(event);
    if (!place) return;
    const drawn = place.nodes.filter((node) => node?.isConnected);
    const thread = threadOf(event, place);
    for (const node of new Set(drawn.length ? drawn : thread ? drawingsOf(thread) : []))
      if (node) backgroundFlash(node);
  }

  // Take back `event`, with the rest of its act, then leave the user at its place once
  // the page has drawn the withdrawal: for a resolution this page made, its thread, else
  // the place where it stood out of view when they pressed. Both are read before the withdrawal, which takes the
  // resolution's mark with it. What it changed is tinted once the user is there. Only a
  // place out of view is traveled to; a thread in view opens where the user stands.
  const walkTo = Effect.fnUntraced(function* (event: UndoEvent) {
    const act = wholeAct(read, event);
    const first = act.at(-1)!;
    const resolved = resolvedHere(first);
    const inSight = !act.every(outOfView);
    const undone = undoneSays(read, event);
    const intent = retainUserIntent();
    for (const one of act) void withdraw(one, null, undone);
    yield* nextDraw;
    yield* Effect.tryPromise(async () => {
      // An action's undo may move its place, as a board's card goes back to its column.
      const away = !inSight || (event.kind === "action" && act.every(outOfView));
      if (resolved || away) await show(first, intent, away);
      act.forEach(tint);
    }).pipe(Effect.ignore);
  });
  // Take a discard back: its words go back to their draft as a withdrawn message's do
  // (records/draft-delivery.js, `giveBackWords`), and the user is put in their box where Resume writing
  // opens it, which is tinted once they stand in it. The box is the discard's place, so
  // the route travels where it stood out of view, as for any undo.
  async function takeDiscard(held: Discard) {
    const intent = retainUserIntent();
    const undone = undoSays(read, "Undone", held);
    const before = heldNow(read);
    discards.set(discards.peek().filter((entry) => entry.attempt !== held.attempt));
    giveBackWords(held.ctx, held.text, held.payload);
    notify(inlineWords(undone), {
      holds: true,
      stands: (get) => undoIsLatest(get, before),
    });
    await resumeDraft(held.ctx, { intent });
    const box = focused(read);
    if (intent() && box) backgroundFlash(box);
  }
  const undoLast = Effect.gen(function* () {
    if (replaced(read))
      notify("Undo failed: it’s too late to undo this", { holds: true });
    const event = available(read) ? read(nextAtom) : null;
    if (!event) return;
    if (event.kind === "discard")
      yield* Effect.promise(() => takeDiscard(event)).pipe(
        Effect.ignoreCause({ log: "Unhandled" }),
      );
    else yield* walkTo(event);
  });

  // The press a notice of the gesture made under `attempt` offers (transport/notifications.js,
  // `press`), as a Reopen's notice, or a Resolve's that leaves no thread open, offers
  // Undo (records/thread/folding.js, `nextStep`). It names ⌘Z's command only while ⌘Z would
  // take that gesture: once another gesture of the user's is the newest, it names no
  // command, and the notice keeps its words without a press. The notice stands
  // while the page can still take the gesture back (`stands`), so the log refusing it,
  // or an undo of it by any route, takes the notice away. The user chose dropping the
  // press over keeping one that took back its own gesture while the ⌘Z it showed took
  // the newer one: a press showing ⌘Z does what ⌘Z does.
  const offerUndo = (attempt: string): NoticePress => ({
    action: "undo",
    command: (get) => (get(nextAtom)?.attempt === attempt ? UNDO.command : null),
    stands: (get) =>
      !get(runtimeAtoms.undone).has(deriveEventId(attempt)) &&
      (takeableWith(get)?.has(attempt) ?? true),
  });

  // A box's Discard is a gesture of the user's (the header).
  function keepDiscard({ at, ...discarded }: Discarded) {
    const attempt = randomId();
    // What it was an edit of, read while its box stands: a rewrite's message, else the
    // element a press on the box aims at.
    const rewrite = threadDraft(discarded.ctx);
    const message = rewrite?.part === "rewrite" ? rewrite.name : null;
    const widget =
      message === null && at ? (aimTargetAt(at)?.anchor.element ?? null) : null;
    // Both stand whether or not the page holds an undo list now, as between revisions,
    // so a list that arrives later is ordered by them.
    const before = heldNow(read);
    discards.set([
      ...discards.peek(),
      {
        ...discarded,
        kind: "discard",
        attempt,
        ts: clock.saidNow(),
        before,
        message,
        widget,
      },
    ]);
    notify("Edit discarded", {
      about: "edit",
      press: offerUndo(attempt),
    });
  }
  keepDiscardsWith(keepDiscard);
  return { offerUndo, returnToThread, retainGesture, show, undoLast, withdraw };
});

// Its row among the page's controls says how long ago the gesture it takes was made,
// read where the menu paints, so it follows the clock; the menu's row cuts long words,
// so the age stands at its end rather than after them.
const registerRow = () =>
  registerPageControl({
    key: `command:${UNDO.command}`,
    command: UNDO.command,
    label: "Undo",
    note: (get) => {
      const event = get(nextAtom);
      return event && !get(annotationsHiddenAtom) ? inlineText(said(get, event)) : "";
    },
    value: (get) => {
      const event = get(nextAtom);
      return event ? ago(get, event.ts) : "";
    },
    offered: () => true,
    disabled: (get) => !available(get),
    press: () => askKey(UNDO),
  });

/** Undo, ⌘Z's Commands and its row of the page's controls. */
export const undoLayer = Layer.mergeAll(
  Layer.effectDiscard(registered(registerRow)),
  unsentLayer.pipe(Layer.provide(unsentActStore)),
  UndoLast.toLayer(
    Effect.map(
      Undo,
      ({ undoLast }) =>
        () =>
          undoLast,
    ),
  ),
  keepTypingLayer,
).pipe(Layer.provideMerge(Layer.effect(Undo, makeUndo)));
