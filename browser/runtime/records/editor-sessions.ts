/* Editing sessions: one for each draft the user edits, outliving any field that shows it.

   A draft's words live in the draft store (drafts.ts), which every field showing the
   draft follows. What editing it keeps besides lives in its session: the field that
   presents it, whose words, caret and undo history (`LeafText.held`) the next field to
   present the session takes up where it shows the same words; whether the user is in
   that field, or was as a draw took it away (`userInAtom`), which tells the next field's
   owner to put them back in it; an image upload, whose pictures each field presenting
   the session shows from the paste, and which lands in whichever one presents it when
   the server has their bytes, with a press of Send made meanwhile, unless the draft
   changes or the box is put away first. The paste and the Send are steps of the box's
   history from the moment they are made, so ⌘Z takes each back before the words typed
   ahead of it, and the landing, which nobody pressed, is none; a dictation, which writes
   into that field; and whether the user is writing there (`engaged`). Words an input
   method is composing as a field is replaced aren't held: the next field shows them as
   typed, and the user converts them again.

   A session is keyed by the draft it edits (records/drafts.js), so whatever its box
   shows meanwhile, an upload stays with the draft it was pasted into, and the box finds
   it again when it opens there. A field names its session on the box it stands in, and
   its Send, and the Save and Discard of an edit, on themselves (`data-lf-session`,
   `sessionAt`), so a listener finds the session a
   node belongs to from the node, even a Send a draw has taken out of the page.

   A session lives while anything holds it (`RcMap`): a field presenting it, in its
   Mount's scope (`attach`), the user engaged in it, an upload running in it, or an owner
   keeping it in its own scope (`keep`), as the floating panel keeps its field's for the
   page's life and the comment surface its last box's. It holds nothing once the last of
   those lets go, and a batch of arrivals takes the old field away before it connects the
   new one (dom/arrivals.ts), so a field replaced while nothing else holds its session
   takes up no caret or history: a box the user is writing in is engaged. A dictation holds
   nothing: a microphone left listening once its last box had gone, with no owner
   bringing the session to another, would listen with no control in sight.

   The user writing in a box is the user's own act, so only that begins engagement: words
   typed, a press in the box, a Tab into it, or a command that takes them there (`c`,
   Enter on a thread, Dictate; `engage`). In a thread's reply a caret alone is not that
   act: the one an opening places (records/thread/focus.js, `openingPart`) begins nothing,
   so the card of a thread settled meanwhile goes once the user leaves it. A caret
   landing on words the box already holds does begin it, since those words are the user's
   draft. A press away from the box ends it, and stops its dictation, except a press
   within the thread whose reply it is, as on the thread's controls and messages, and a
   drag into or out of the box; the draft it writes settling ends it, as a send's
   acceptance does, though not the send itself, which a refusal may still give back; and
   its owner ends it, as Resolve does (`end`). Thread presentation reads engagement
   (`engagedAtom`, records/thread/replies.js, `replyIsEditing`), as does a revision's
   admission, so that none takes away the box they are in
   (annotations/composing/engagement.js, `midComposition`). */
import {
  Atom,
  AtomRegistry,
  Cause,
  Context,
  Effect,
  Equal,
  Exit,
  FiberMap,
  FiberSet,
  Layer,
  RcMap,
  Scope,
} from "/vendor/effect.js";
import { unhandledKeyedRunner, unhandledRunner } from "../base/effect-runtime.js";
import { withRenderingHold } from "../base/rendering.js";
import {
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import {
  documentHoldsKeysAtom,
  focusDestination,
  focused,
  onLocationChange,
} from "../dom/focus.js";
import { drawn, typesText } from "../dom/focus-targets.js";
import { dragHeld, onPressAway, pressHeld } from "../dom/press.js";
import { aimedAt, entryInputCount, writingIn } from "../dom/user-inputs.js";
import { describeFailure } from "../lib/exception.js";
import { registered } from "../lib/effect-helpers.js";
import { nextRender } from "../lib/frame-pass.js";
import {
  closestAcross,
  nativeLayerHolding,
  renderedUnder,
} from "../shared/shadow-tree.js";
import { runtimeAtoms } from "../state/context.js";
import { Errors } from "../transport/errors.js";
import { ServerClient } from "../transport/server-client.js";
import { Notifications } from "../transport/notifications.js";
import { createDictation } from "./dictation.js";
import { readAttachedMedia, scopedMediaUrl, writeAttachedMedia } from "./media.js";
import {
  activeDraft,
  activeDraftRecord,
  draftAtom,
  draftHasContent,
  isReply,
  isWidgetDraft,
  saveDraft,
} from "./drafts.js";
import type { DraftPayload } from "./drafts.js";
import { THREAD, threadPart } from "./thread/selectors.js";

/** What a field holds as data another field takes up: its words, with whatever else its
 *  kind keeps, as `<leaf-text>` keeps its caret and undo history
 *  (annotations/composing/text-field.js, `FieldHeld`). */
type HeldField = { readonly text: string };
/** A field presenting a session, a `leaf-text` (annotations/composing/text-field.js), by
 *  what a session reads of it and does to it. */
type OwnerStep = (host: HTMLElement) => void;
export type InputField = HTMLElement & {
  value: string;
  edit: (text: string) => void;
  record: (undo: OwnerStep, redo: OwnerStep) => void;
  restartHistory?(): void;
  readonly held?: HeldField;
  adopt?(held: HeldField): void;
};

/** What a session is keyed by: the name of the draft it edits. */
export type SessionKey = string;
/** What a box shows while its draft holds nothing (`text`), and what a draft started
 *  from those words keeps beside them (`payload`, records/drafts.js): a rewrite shows
 *  its message's words, and a draft started from them keeps the message's content
 *  version they come from; a comment's draft keeps its passage. */
export type Blank = Readonly<{ text: string; payload?: DraftPayload | undefined }>;
/** A field presenting a session: the field, what its box holds while its draft holds
 *  nothing (`blank`), and how it changes its draft's pictures from `from` to `to`, with
 *  the press of Send kept while they uploaded (`send`), which lands the user on its
 *  thread where they have done nothing since (`lands`), and, for an upload landing, the
 *  object URL each landed path stood at in its shelf (`stoodAt`). */
export type SessionField = Readonly<{
  field: InputField;
  blank: Blank;
  putMedia: (
    from: readonly string[],
    to: readonly string[],
    send: Readonly<{ alternate: boolean; lands: boolean }> | null,
    stoodAt?: Readonly<Record<string, string>>,
  ) => void;
}>;
type DictationPhase = ReturnType<typeof createDictation>["phase"];
/** What a field shows of its session: the pictures of the uploads running in it, in the
 *  order they were pasted, each by the object URL of the pasted file once its size is
 *  known, or null where none runs (`uploading`); the press of Send kept until the last
 *  of them lands, by whether the second send made it, or null (`send`); and where
 *  its dictation stands, with the words it says meanwhile and how it last failed. */
export type SessionReading = Readonly<{
  uploading: readonly string[] | null;
  send: boolean | null;
  dictation: Readonly<{
    phase: DictationPhase;
    status: string;
    failure: string | null;
  }>;
}>;
/** A session with no upload or dictation running, as one that isn't open reads. */
const IDLE_SESSION: SessionReading = Object.freeze({
  uploading: null,
  send: null,
  dictation: Object.freeze({ phase: "idle", status: "", failure: null }),
});
/** What the fields of the session `key` show of it (`SessionReading`), which a view
 *  follows through `get` and the sessions alone write: idle while none is open. Each
 *  stays in the registry for the document's life, as the reading of a draft does
 *  (drafts.js, `draftAtom`). */
export const sessionAtom = Atom.family((_key: string) =>
  Atom.make<SessionReading>(IDLE_SESSION).pipe(
    Atom.keepAlive,
    Atom.withEquality(Equal.equals),
  ),
);

const inside = Atom.family((_key: string) => Atom.make(false).pipe(Atom.keepAlive));
/** Whether the user is in the field of the session `key`, or was as a draw took it away. */
export const userInAtom: (key: SessionKey) => Atom.Atom<boolean> = inside;

/** The attribute naming the session a box, or a control that settles it, belongs to. */
export const SESSION = "data-lf-session";
/** The session the node stands in, by the box or control naming it (`SESSION`). */
export const sessionAt = (node: Node | null | undefined) =>
  closestAcross(node ?? null, `[${SESSION}]`)?.getAttribute(SESSION) ?? null;

/** The sessions the user is writing in, by key. The engagement of each is written as it
 *  begins and as it ends, and nowhere else. */
const NONE_ENGAGED: ReadonlySet<string> = new Set<string>();
const engagements = Atom.make<ReadonlySet<string>>(NONE_ENGAGED).pipe(Atom.keepAlive);
export const engagedAtom: Atom.Atom<ReadonlySet<string>> = engagements;
/** Whether a user standing at `node` is writing there, with or without words yet. They
 *  are in a box of Leaf's until a send accepted or a discard ends their writing there,
 *  though the caret stays, so the version that answers what they sent shows at once; and
 *  they are again once it holds a draft, as an Undo gives them their words back. They
 *  are in any other field while they stand in it. */
export const writingAt = (get: AtomRead, node: Element | null) => {
  const session = sessionAt(node);
  return session === null
    ? typesText(node)
    : get(engagedAtom).has(session) || activeDraft(get, session) !== null;
};
// Whether the user is typing in a field `widget` draws for itself, or has only just stopped.
const typesIn = (get: AtomRead, widget: Element) => {
  const field = writingIn(get);
  return field !== null && sessionAt(field) === null && renderedUnder(field, widget);
};
/** Whether new data drawn in `widget` now could move or take away what the user has in
 *  hand: a press or a drag, a control they move the pointer over, or the field of the
 *  widget's they are writing in. One it draws for itself counts as long as they stand in
 *  it in a row (`itemMarks`), which data moves and removes, and elsewhere only while they
 *  type, since a filter keeps the focus. A comment or reply written there is Leaf's, which
 *  keeps the user in it as its seat goes. */
export const holdsData = (get: AtomRead, widget: Element) => {
  const at = focused(get);
  const aim = aimedAt(get);
  if (pressHeld(get) || dragHeld(get) || typesIn(get, widget)) return true;
  if (aim && renderedUnder(aim, widget)) return true;
  if (!at || !renderedUnder(at, widget) || !writingAt(get, at)) return false;
  // One who has gone to another window has nothing in hand here.
  if (!get(documentHoldsKeysAtom)) return false;
  const session = sessionAt(at);
  return session
    ? isWidgetDraft(session)
    : closestAcross(at, "[data-lf-item]") !== null;
};
/** What the user has in hand, which has to stand where it is until they let go:
 *  `"press"` while they press or hold something in a widget; else the node with focus
 *  where it is in an open list, menu or dialog, or in a box they are writing in, its
 *  Send, Save and Discard included; else null. A control that only holds focus, as the
 *  one a press or a closed list leaves them on, is not in hand, nor is one the pointer
 *  rests on, nor an empty reply: it has no words to keep still, and the user in it may
 *  be waiting for the thread's answer. */
export const inHandAtom = Atom.make((get) => {
  if (pressHeld(get) || dragHeld(get)) return "press";
  const at = focused(get);
  const writing = writingAt(get, at) && !inEmptyReply(get, at);
  return writing || nativeLayerHolding(at) ? at : null;
});
const inEmptyReply = (get: AtomRead, node: Element | null) => {
  const session = sessionAt(node);
  if (session === null || !isReply(session)) return false;
  return (
    !activeDraft(get, session)?.text && get(sessionAtom(session)).uploading === null
  );
};

type Dictation = {
  recognizer: ReturnType<typeof createDictation> | null;
  // The words it last wrote, which it reads where no field shows the session, and the
  // words the draft held before it first wrote there with no field showing them, which
  // the next field takes its words from as a step of the history it carries.
  words: string;
  unshown: string | null;
  stopRevision: (() => void) | null;
};
type Session = {
  readonly key: SessionKey;
  // The fields presenting it now, the one presenting it last.
  readonly fields: SessionField[];
  // The field that presented it last, standing or gone, whose state the next takes up.
  last: SessionField | null;
  // Its field let its thread go on elsewhere (`release`) rather than being put away.
  released: boolean;
  // The steps an owner recorded in the history of a draft no field showed yet
  // (`record`), which the field that comes to show it takes up.
  steps: { undo: OwnerStep; redo: OwnerStep }[];
  // How many owners keep it (`keep`).
  keeps: number;
  // The uploads running in it, in the order they were pasted: each with its pictures
  // (`SessionReading`), whether the user has taken its paste back, which its landing
  // then leaves alone, when it ends, which the next waits for before it lands, so the
  // pictures stand in the draft in the order they were pasted, and how it hears that
  // the field it landed in has its pictures on the draft or has gone (`settled`).
  uploads: Upload[];
  // The press of Send kept until the last of its uploads lands, with how many inputs the
  // user had made by then (dom/user-inputs.js, `entryInputCount`).
  send: { alternate: boolean; inputs: number } | null;
  // The text its last upload to land put on the draft, until the user's next edit or
  // the last upload ends. A new generation of the draft that holds this text is that
  // landing's, not the user's edit; an edit that later restores the text is still theirs.
  landedDraft: string | null;
  readonly dictation: Dictation;
};

type Upload = {
  pictures: readonly string[];
  takenBack: boolean;
  readonly ended: Promise<void>;
  settled: (() => void) | null;
};

export type EditorSessionsService = Readonly<{
  /** Present the session `key` in `field` for as long as the caller's scope stands, as
   *  a field's Mount's does. */
  attach: (
    key: SessionKey,
    field: SessionField,
  ) => Effect.Effect<void, never, Scope.Scope>;
  /** The field presenting the session now, or, while its thread goes on elsewhere
   *  (`release`), the last that did. Null once its box was put away, though the user's
   *  writing may outlast it, as where they closed a card from outside the box. Read
   *  through `get` where a reading follows it. */
  field: (key: SessionKey, get?: AtomRead) => InputField | null;
  /** The user leaves the session's field, as a box put away is one they write in no
   *  more. */
  leave: (key: SessionKey) => void;
  /** The surface showing `field` lets its thread go on elsewhere, rather than putting
   *  the box away, as a seat a widget stops drawing does. */
  release: (key: SessionKey, field: InputField) => void;
  engage: (key: string) => void;
  end: (key: string) => void;
  /** Hold the session for as long as the caller's scope stands, as an owner that draws
   *  its box afresh keeps the session from one box to the next. */
  keep: (key: SessionKey) => Effect.Effect<void, never, Scope.Scope>;
  /** Upload the images `making` gives and land them in the field presenting the session
   *  once they have all arrived and the uploads pasted before them have ended; the
   *  promise says whether they landed. A failure to make them is said over the session's
   *  box in its own words. */
  upload: (
    key: SessionKey,
    making: Effect.Effect<readonly Blob[], string>,
  ) => Promise<boolean>;
  /** Keep a press of Send until the uploads running in the session land, by whether the
   *  second send made it, or with null take one back. */
  keepSend: (key: SessionKey, send: boolean | null) => void;
  /** The session's history starts from its draft as it stands. */
  restart: (key: SessionKey) => void;
  /** A step in the session's history, which changes something beside its words, as a
   *  drawing does: taking it back calls `undo`, redoing it `redo`. It goes into the field
   *  presenting the session, or the next that comes to. */
  record: (key: SessionKey, undo: OwnerStep, redo: OwnerStep) => void;
  /** Start dictating into `field`, which comes to present the session, else into the
   *  field presenting it, or stop the dictation running in it. */
  dictate: (key: SessionKey, field?: InputField) => void;
  /** The user edited the session's words, which stops its dictation. */
  dictationEdited: (key: SessionKey) => void;
  cancelDictation: (key: SessionKey) => void;
}>;

export class EditorSessions extends Context.Service<
  EditorSessions,
  EditorSessionsService
>()("leaf/EditorSessions") {
  static readonly layer = Layer.effect(
    EditorSessions,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const errors = yield* Errors;
      const notifications = yield* Notifications;
      const { uploadMedia } = yield* ServerClient;

      // The sessions open now, by key, which plain readers ask: each is added by its
      // session's acquisition and taken out by its release.
      const live = new Map<SessionKey, Session>();
      const sessions = yield* RcMap.make({
        lookup: (key: SessionKey) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const session: Session = {
                key,
                fields: [],
                last: null,
                released: false,
                steps: [],
                keeps: 0,
                uploads: [],
                send: null,
                landedDraft: null,
                dictation: {
                  recognizer: null,
                  words: "",
                  unshown: null,
                  stopRevision: null,
                },
              };
              live.set(key, session);
              return session;
            }),
            (session) =>
              Effect.sync(() => {
                cancelDictation(session);
                live.delete(session.key);
                registry.set(sessionAtom(session.key), IDLE_SESSION);
                registry.set(inside(session.key), false);
              }),
          ),
      });

      // Each hold on a session holds its entry in a scope: a field's in its Mount's
      // (`attach`), an owner's in its own (`keep`), an upload's while it runs, and the
      // user's engagement in a fiber under the session's key, until it ends.
      const entry = (key: SessionKey) => RcMap.get(sessions, key);
      const engaging = yield* FiberMap.make<SessionKey>();
      const runEngaged = yield* FiberMap.runtime(engaging)<never>().pipe(
        Effect.map(unhandledKeyedRunner),
      );
      const runUpload = yield* FiberSet.makeRuntimePromise<never>();
      const runTask = yield* FiberSet.makeRuntime<never>().pipe(
        Effect.map(unhandledRunner),
      );
      const holding = <A, E>(
        key: SessionKey,
        use: (session: Session) => Effect.Effect<A, E, Scope.Scope>,
      ) => Effect.scoped(Effect.flatMap(entry(key), use));

      // The field presenting the session, which the user writes in: the one they came
      // into or acted in last among those standing, else the one standing longest.
      // Another field that comes meanwhile, as a surface drawing the thread again does,
      // shows the words and stands behind it until the user comes into it or the
      // presenting field goes.
      const presenting = (session: Session) => session.fields.at(-1) ?? null;
      // A field coming to present the session takes up what the field that presented it
      // held, where it shows the same words, as a draft saved meanwhile from another tab
      // would not. Words a dictation wrote in the draft while no field showed them become
      // a step of that history, written in the field that went, whose edits no longer
      // reach the dictation as the user's own; and a dictation whose words the coming
      // field doesn't show stops there, as another writer changed them meanwhile. The
      // steps the owner recorded meanwhile go into its history.
      const carry = (session: Session, from: SessionField | null, to: SessionField) => {
        const { dictation } = session;
        const words = to.field.value;
        const before = dictation.unshown;
        dictation.unshown = null;
        if (from && from !== to) {
          if (from.field.value === before && words === dictation.words)
            from.field.edit(words);
          const held = from.field.held;
          if (held && held.text === words) to.field.adopt?.(held);
        }
        if (phase(session) !== "idle" && words !== dictation.words)
          cancelDictation(session);
        for (const { undo, redo } of session.steps.splice(0))
          to.field.record(undo, redo);
      };
      // Moves as the field presenting a session changes, for a reading of `field`.
      const presentedFields = invalidation();
      const present = (session: Session, field: SessionField) => {
        const at = session.fields.indexOf(field);
        if (at >= 0 && at === session.fields.length - 1) return;
        carry(session, presenting(session) ?? session.last, field);
        if (at >= 0) session.fields.splice(at, 1);
        session.fields.push(field);
        session.last = field;
        session.released = false;
        invalidate(presentedFields);
      };
      const publish = (session: Session) =>
        registry.set(sessionAtom(session.key), readingOf(session));

      const attach = (key: SessionKey, field: SessionField) =>
        entry(key).pipe(
          Effect.flatMap((session) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                if (presenting(session)) session.fields.unshift(field);
                else present(session, field);
                const listening = new AbortController();
                const { signal } = listening;
                // In `focusin`, never `focus`: taking up a held state can build the
                // field's editor, which moves focus inside its closed root, and the
                // browsers send no `focusin` for a node that passes focus on in its own
                // `focus` handler, so the page would never hear the user arrive
                // (annotations/composing/text-field.js). A control slotted into the
                // field is not the field.
                field.field.addEventListener(
                  "focusin",
                  (event) => {
                    if (event.target !== field.field) return;
                    present(session, field);
                    registry.set(inside(key), true);
                  },
                  { signal },
                );
                // A draw can drop focus before removing the field, as when a file
                // folds away its editor. Only a field still drawn was theirs to leave.
                field.field.addEventListener(
                  "blur",
                  () =>
                    queueMicrotask(() => {
                      if (presenting(session) === field && drawn(field.field))
                        registry.set(inside(key), false);
                    }),
                  { signal },
                );
                return listening;
              }),
              (listening) =>
                Effect.sync(() => {
                  listening.abort();
                  // Only the field presenting the session hands it on.
                  const handsOn = presenting(session) === field;
                  const at = session.fields.indexOf(field);
                  if (at >= 0) session.fields.splice(at, 1);
                  const next = presenting(session);
                  if (handsOn && next) {
                    carry(session, field, next);
                    session.last = next;
                    session.released = false;
                  }
                  if (handsOn) invalidate(presentedFields);
                  for (const upload of session.uploads) upload.settled?.();
                  stopUnshown(session);
                }),
            ),
          ),
          Effect.asVoid,
        );

      // ---------- engagement ----------
      const engage = (key: string) =>
        runEngaged(
          key,
          holding(key, (session) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                registry.update(engagements, (keys) => new Set(keys).add(key));
                // Settled, not sent: a send masks the words and leaves them the
                // draft's, since a refusal gives them back.
                return registry.subscribe(draftAtom(key), (reading) => {
                  if (reading === null && !draftHasContent(key)) {
                    end(key);
                    cancelDictation(session);
                  }
                });
              }),
              (stop) =>
                Effect.sync(() => {
                  stop();
                  registry.update(engagements, (keys) => {
                    const next = new Set(keys);
                    next.delete(key);
                    return next;
                  });
                }),
            ).pipe(Effect.andThen(Effect.never)),
          ),
          { onlyIfMissing: true },
        );
      const end = (key: string) => runTask(FiberMap.remove(engaging, key));

      // Focus arriving in a box begins the user's writing there, unless it was only put
      // back in an empty one, as in a box just sent from. In a thread's empty reply it
      // begins only where a Tab brought them in from outside it.
      const stopFocus = onLocationChange((node, cause, left) => {
        const key = sessionAt(node);
        const session = key === null ? null : live.get(key);
        if (key === null || !session) return;
        const field = session.fields.find((shown) => shown.field === node);
        const words = (field ?? presenting(session))?.field.value;
        if (
          words ||
          (cause === "step" && sessionAt(left) !== key) ||
          (cause !== "return" && !isReply(key))
        )
          engage(key);
      });
      // The session a press keeps: the box's it lands in, or the reply's of the thread
      // it lands in, wherever the thread draws its reply.
      const pressKeeps = (target: EventTarget | undefined) => {
        const node = target instanceof Element ? target : null;
        const key = sessionAt(node);
        if (key !== null) return key;
        const thread = closestAcross(node, THREAD);
        return thread ? sessionAt(threadPart(thread, "reply")) : null;
      };
      const stopPresses = onPressAway(
        ([node]) =>
          [...registry.get(engagedAtom)].some((key) => key !== pressKeeps(node)),
        ([node], [from]) => {
          const kept = [pressKeeps(node), pressKeeps(from)];
          for (const key of registry.get(engagedAtom)) {
            if (kept.includes(key)) continue;
            end(key);
            const session = live.get(key);
            if (session) cancelDictation(session);
          }
        },
      );

      // What the session's draft holds: its words and payload, else its last box's
      // blank. Words and pictures that come while no box shows the session join these,
      // so a draft they start keeps what the box's owner keeps beside its words, as a
      // rewrite keeps the message content version its words come from.
      const drafted = ({ key, last }: Session) => {
        const held = activeDraftRecord(key) ?? last?.blank;
        return held && { payload: held.payload, ...readAttachedMedia(held.text) };
      };

      // ---------- uploads ----------
      // The browser keeps a decoded picture for the tile only while something holds it,
      // so each is held until the render pass after its scope ends, which follows the
      // tile's draw. A garbage collection in between would leave the tile empty until
      // the picture loads again.
      const decoded = (urls: readonly string[]) =>
        Effect.acquireRelease(
          Effect.forEach(
            urls,
            (url) =>
              Effect.promise(() => {
                const picture = document.createElement("img");
                picture.src = url;
                return picture
                  .decode()
                  .catch(() => {})
                  .then(() => picture);
              }),
            { concurrency: "unbounded" },
          ),
          (pictures) => Effect.sync(() => void nextRender(() => pictures)),
        );
      // An upload holds the page's rendering until its pictures are on the draft
      // (base/rendering.js). A picture shows from the pasted file only once it has
      // decoded, since one decoding after its tile draws grows the tile and moves the
      // shelf without input. It lands from the page's media once that has decoded too,
      // so the tile's own element, which keeps its picture as its source changes
      // (comment-field.js, `shelf`), takes the new one at once. The paste's own
      // preparation ends as the pictures show, so that draw is the paste's.
      const upload = (
        key: SessionKey,
        making: Effect.Effect<readonly Blob[], string>,
      ) =>
        runUpload(
          holding(key, (session) =>
            Effect.gen(function* () {
              const ending = Promise.withResolvers<void>();
              const pending: Upload = {
                pictures: [],
                takenBack: false,
                ended: ending.promise,
                settled: null,
              };
              const before = session.uploads.at(-1)?.ended;
              yield* Effect.acquireRelease(
                Effect.sync(() => {
                  session.uploads.push(pending);
                  publish(session);
                }),
                () =>
                  Effect.sync(() => {
                    session.uploads = session.uploads.filter((u) => u !== pending);
                    if (!session.uploads.length) {
                      session.send = null;
                      session.landedDraft = null;
                    }
                    publish(session);
                    ending.resolve();
                  }),
              );
              const generation = Atom.make((get) => activeDraft(get, key)?.attempt);
              const takeBack = () => {
                session.send = null;
                publish(session);
              };
              // An edit the user makes takes the press back; an upload landing, which
              // nobody pressed, leaves it for the uploads still running.
              yield* registered(() =>
                registry.subscribe(generation, () => {
                  pending.settled?.();
                  if (activeDraftRecord(key)?.text === session.landedDraft) return;
                  session.landedDraft = null;
                  takeBack();
                }),
              );
              const images = yield* making;
              let landed: { from: string[]; to: string[] } | null = null;
              const step = (takenBack: boolean) => () => {
                pending.takenBack = takenBack;
                takeBack();
                if (!landed) return;
                const { from, to } = landed;
                const field = presenting(session);
                if (takenBack) field?.putMedia(to, from, null);
                else field?.putMedia(from, to, null);
              };
              record(key, step(true), step(false));
              // The picture in the shelf is the act's result, so only a listener is told
              // the upload began.
              notifications.announce(
                images.length === 1
                  ? "Adding image…"
                  : `Adding ${images.length} images…`,
              );
              const files = yield* Effect.acquireRelease(
                Effect.sync(() => images.map((image) => URL.createObjectURL(image))),
                (urls) =>
                  Effect.sync(() => urls.forEach((url) => URL.revokeObjectURL(url))),
              );
              const show = Effect.scoped(
                Effect.gen(function* () {
                  yield* decoded(files);
                  pending.pictures = files;
                  publish(session);
                }),
              ).pipe(withRenderingHold);
              const uploaded = Effect.forEach(
                images,
                (image) => Effect.exit(uploadMedia(image)),
                { concurrency: "unbounded" },
              );
              const [outcomes] = yield* Effect.all([uploaded, show], {
                concurrency: "unbounded",
              });
              const paths = outcomes.flatMap((outcome) =>
                Exit.isSuccess(outcome) ? [outcome.value] : [],
              );
              const stoodAt = Object.fromEntries(
                outcomes.flatMap((outcome, index) =>
                  Exit.isSuccess(outcome) ? [[outcome.value, files[index]!]] : [],
                ),
              );
              const refusals = outcomes.flatMap((outcome, index) => {
                if (Exit.isSuccess(outcome)) return [];
                const image = images[index];
                const name =
                  images.length > 1 && image instanceof File ? image.name : "Image";
                return [
                  `${name} not added — ${describeFailure(Cause.squash(outcome.cause))}`,
                ];
              });
              yield* decoded(paths.map(scopedMediaUrl));
              if (before) yield* Effect.promise(() => before);
              const held = drafted(session);
              if (held && paths.length)
                landed = { from: held.paths, to: [...held.paths, ...paths] };
              if (pending.takenBack) return false;
              if (refusals.length)
                errors.raiseError(refusals.join(". "), { subject: key });
              if (!held || !landed) return false;
              // The box presenting the session takes them; where none stands, as once a
              // card holding the box has closed, they go on the draft, beside what it
              // holds there.
              const { from, to } = landed;
              const field = presenting(session);
              // The press of Send goes with the last of the session's uploads to land.
              const later = session.uploads.some(
                (other) => other !== pending && !other.takenBack,
              );
              const send = later ? null : session.send;
              session.landedDraft = writeAttachedMedia(held.text, to);
              // A field lands the pictures through its owner, who saves the draft
              // (extending-verbs.md, `WidgetField`). The upload goes on until the draft
              // holds them or the field goes, so its pictures stand among the uploading
              // ones until the shelf draws them as landed, and the next upload reads a
              // draft that holds them.
              if (field) {
                const settled = Promise.withResolvers<void>();
                pending.settled = settled.resolve;
                field.putMedia(
                  from,
                  to,
                  send && {
                    alternate: send.alternate,
                    lands: send.inputs === entryInputCount(),
                  },
                  stoodAt,
                );
                yield* Effect.promise(() => settled.promise);
              } else saveDraft(key, session.landedDraft, held.payload);
              notifications.announce(
                paths.length === 1 ? "Image added" : `${paths.length} images added`,
              );
              return true;
            }).pipe(
              Effect.catch((failure) =>
                Effect.sync(() => {
                  errors.raiseError(failure, { subject: key });
                  return false;
                }),
              ),
            ),
          ).pipe(withRenderingHold),
        );
      const keepSend = (key: SessionKey, send: boolean | null) => {
        const session = live.get(key);
        if (!session?.uploads.length) return;
        const put = (alternate: boolean | null) => () => {
          session.send =
            alternate === null ? null : { alternate, inputs: entryInputCount() };
          publish(session);
        };
        if (send !== null && session.send === null) record(key, put(null), put(send));
        put(send)();
      };
      const restart = (key: SessionKey) => {
        const session = live.get(key);
        if (!session) return;
        session.steps.length = 0;
        (presenting(session) ?? session.last)?.field.restartHistory?.();
      };
      const record = (key: SessionKey, undo: OwnerStep, redo: OwnerStep) => {
        const session = live.get(key);
        const shown = session && presenting(session);
        if (shown) shown.field.record(undo, redo);
        else session?.steps.push({ undo, redo });
      };

      // ---------- dictation ----------
      // A dictation writes into the field presenting its session, or keeps the words it
      // heard while none does, as an owner carries the session from one field to the
      // next (`keep`) or a surface lets its thread go on elsewhere (`release`), for the
      // next to show at its next reading. It stops as the last field goes with nothing
      // carrying the session on, as a box put away does, and as a revision the page
      // shows meanwhile, a send, or the box closing would change the draft under it.
      // Words heard while no field shows the session, as its thread moves between
      // surfaces or the panel shows another view over its page box, go into the draft,
      // beside the pictures it holds, so the next field shows them and a reload keeps
      // them. Words another writer put in the draft meanwhile stop the dictation rather
      // than go under its words. Says whether the words went in.
      const writeUnshown = (session: Session, words: string) => {
        const { dictation } = session;
        const held = drafted(session);
        if (!held || held.text !== dictation.words) {
          cancelDictation(session);
          return false;
        }
        dictation.unshown ??= held.text;
        saveDraft(session.key, writeAttachedMedia(words, held.paths), held.payload);
        return true;
      };
      const stopUnshown = (session: Session) => {
        if (session.fields.length || session.keeps || session.released) return;
        cancelDictation(session);
        keepSend(session.key, null);
      };
      const shown = (session: Session) => {
        const field = presenting(session)?.field;
        return field?.isConnected ? field : null;
      };
      const phase = ({ dictation }: Session): DictationPhase =>
        dictation.recognizer?.phase ?? "idle";
      const changed = (session: Session) => {
        const { dictation } = session;
        if (phase(session) === "idle") {
          dictation.stopRevision?.();
          dictation.stopRevision = null;
        }
        publish(session);
      };
      function cancelDictation(session: Session) {
        const { dictation } = session;
        dictation.stopRevision?.();
        dictation.stopRevision = null;
        dictation.recognizer?.cancel();
      }
      const dictate = (key: SessionKey, from?: InputField) => {
        const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
        const session = live.get(key);
        const pressed = from
          ? session?.fields.find(({ field }) => field === from)
          : session && presenting(session);
        if (!Recognition || !session || !pressed) return;
        present(session, pressed);
        const field = shown(session);
        if (!field) return;
        const { dictation } = session;
        dictation.words = field.value;
        if (dictation.recognizer && dictation.recognizer.phase !== "idle")
          return dictation.recognizer.stop();
        focusDestination(field, "return");
        engage(key);
        const revision = registry.get(runtimeAtoms.revision);
        dictation.stopRevision ??= registry.subscribe(runtimeAtoms.revision, (next) => {
          if (next !== revision) cancelDictation(session);
        });
        dictation.recognizer ??= createDictation({
          Recognition,
          language: document.documentElement.lang || navigator.language,
          read: () => shown(session)?.value ?? dictation.words,
          write: (words) => {
            const into = shown(session);
            if (into) into.edit(words);
            else if (!writeUnshown(session, words)) return;
            dictation.words = words;
          },
          changed: () => changed(session),
          announce: (news) => notifications.announce(news),
        });
        dictation.recognizer.start();
      };
      const dictationEdited = (key: SessionKey) => {
        live.get(key)?.dictation.recognizer?.edited();
      };
      const stopAll = () => {
        for (const session of live.values()) cancelDictation(session);
      };
      window.addEventListener("pagehide", stopAll);

      function readingOf(session: Session): SessionReading {
        const { dictation } = session;
        const now = phase(session);
        if (!session.uploads.length && !dictation.recognizer) return IDLE_SESSION;
        const shown = session.uploads.filter((upload) => !upload.takenBack);
        return {
          uploading: shown.length ? shown.flatMap((upload) => upload.pictures) : null,
          send: session.send?.alternate ?? null,
          dictation: {
            phase: now,
            status: dictation.recognizer?.status ?? "",
            failure: dictation.recognizer?.failure?.error ?? null,
          },
        };
      }

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          stopFocus();
          stopPresses();
          window.removeEventListener("pagehide", stopAll);
        }),
      );

      return {
        attach,
        field: (key, get = readAtom) => {
          get(presentedFields);
          const session = live.get(key);
          if (!session) return null;
          const field = presenting(session) ?? (session.released ? session.last : null);
          return field?.field ?? null;
        },
        leave: (key) => registry.set(inside(key), false),
        release: (key, field) => {
          const session = live.get(key);
          if (session && (presenting(session) ?? session.last)?.field === field)
            session.released = true;
        },
        engage,
        end,
        keep: (key) =>
          Effect.flatMap(entry(key), (session) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                session.keeps += 1;
              }),
              () =>
                Effect.sync(() => {
                  session.keeps -= 1;
                  stopUnshown(session);
                }),
            ),
          ),
        upload,
        keepSend,
        restart,
        dictate,
        dictationEdited,
        record,
        cancelDictation: (key) => {
          const session = live.get(key);
          if (session) cancelDictation(session);
        },
      };
    }),
  );
}
