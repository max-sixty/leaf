/* One reply draft, editor state, and send lifecycle shared by every view of a thread.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the session still owes a refusal; acceptance finishes editing,
   and the session begins again when the user comes back to the box or types in it.
   A session is the user writing, so only their own act begins one: words typed, a
   press in the box, a Tab into its row, or a command that takes them there (`c`, Enter
   on a thread, or Dictate; `beginReplyAt`, landing.js, `ReplyBox`). A caret alone is
   not that act: the one an opening places (records/thread/focus.js, `openingPart`) or a
   pass carries begins nothing, so a thread settled meanwhile leaves the margin as it
   would for a reader. A caret
   landing on words the box already holds does begin one, since those words are the
   user's draft. Everything that asks whether the user is writing reads the session
   (`replyIsEditing`), a margin card's news as a margin's entry
   (annotations/annotation-overlay/thread-preview.js, `endNewsMoves`); the line the card keeps
   asks only whether the user is typing words in its reply box (`keptLine`), not the
   session, which stands through a send until the server accepts it. Rejected:
   beginning on every `focusin`, which made an opening's caret a session nobody began
   and kept a resolved thread's card standing over its empty box.
   The send preserves the panel's narrowing and, whichever control sent it, leaves the
   box for the conversation's card, seat or view (`landSent`, landing.js, which
   says why the user chose that over keeping the caret in the box): `c` or Enter on
   the thread opens the box again for the next message. A refusal gives the words back
   to the box, and the user with them while they have done nothing since the send
   (records/draft-delivery.js, `sendMessage`). A saved draft preserves words independently of the
   editor. External settlement retains a reply the user is
   editing; deliberate Resolve leaves that editing place and closes the editor. Native
   Tab preserves the row's session independently of focus.

   Each surface drawing a thread draws its own `ReplyBox`, a `CommentField`
   (records/composing/comment-field.js) on the thread's reply draft. Per-context
   state here holds the session's owner surface (whose `<leaf-text>` retains its caret
   and CodeMirror undo/redo history even after disconnecting); the box's dictation is
   the draft's, so it keeps listening across remounts. When a
   thread moves from one surface to another — diff seat, margin card, or floating panel —
   the receiving surface restores directly from the previous owner's field on mount or
   adoption and takes focus through the normal thread destination route. A surface its
   thread leaves outside a thread pass, as a seat a widget stops drawing or the floating
   panel whose thread the page takes, releases it (`release`), so the next pass
   continues the session where the thread now stands, and puts back there a user who
   was writing in it. A surface put away, as a
   closed margin card's is, waits for the next surface on its thread instead. */
import { REPLY_HINT } from "../../base/voice.js";
import {
  draftHasContent,
  loadDraft,
  readActiveDraft,
  replyContext,
  saveDraft,
  tellDraft,
} from "../drafts.js";
import {
  captureDraftEditing,
  draftEditingStands,
  editorsForContext,
} from "../draft-editors.js";
import { sendMessage } from "../draft-delivery.js";
import { sendLanding } from "./reply-landing.js";
import { drawn } from "../../dom/focus-targets.js";
import { focusDestination, focused, onCurrentLocation } from "../../dom/focus.js";
import { onPressAway } from "../../dom/press.js";
import { threadKey } from "../../state/thread/model.js";
import { retainUserIntent, restrictUserIntent } from "../../dom/user-intent.js";
import { THREAD, SAY_ROW, threadPart } from "./selectors.js";
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { heightTransitionOf } from "../../dom/motion.js";
import { offerAttributes } from "../../lib/controls.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { CommentField } from "../composing/comment-field.js";
import { sharedDictationAtom } from "../composing/dictation-atom.js";
import { HintWordsSchema } from "../composing/field-frame.js";
import { ThreadActions } from "./actions.js";

import type { WireInput, HeldField, InputField } from "../composition-input.js";
import type { createThreadActions } from "./actions.js";
import type { ThreadRecord } from "./thread-card.js";
import type { landInThread, landSent, leaveBox } from "./landing.js";

export type ReplyCommands = {
  actions: {
    reply: (
      key: string,
      text: string,
      options: { attempt: string },
    ) => ReturnType<ReturnType<typeof createThreadActions>["reply"]>;
  };
  wireInput: WireInput;
  landSent: typeof landSent;
  landInThread: typeof landInThread;
  leaveBox: typeof leaveBox;
};

// The editor a thread's reply box writes in.
type Editor = InputField;

type ReplyState = {
  // The editor of the box the session is written in.
  owner: Editor | null;
  // The words, caret and undo history the owner's editor held as it went, as data the
  // next editor on the thread takes up.
  field: HeldField | null;
  editing: NonNullable<ReturnType<typeof captureDraftEditing>> | undefined;
  continuing?: boolean;
  // The owner's thread left its box for another surface, rather than the box being
  // put away, as a closed margin card's is: `held` where the user was in its editor as
  // it went, `left` where they were elsewhere.
  released: "held" | "left" | null;
};

// Per-context reply state kept alive by `replySessionsAtom` while a session is open and
// by each drawn reply box until it goes.
const replyStateAtom = Atom.family((_context: string) =>
  Atom.make<ReplyState>(() => ({
    owner: null,
    field: null,
    editing: undefined,
    released: null,
  })),
);
const sessions = createStateAtom<ReadonlySet<string>>(new Set());
// Contexts with an active editing session, read reactively by paints (`replyIsEditing`).
// Changes only when a session starts or ends, never on keystrokes or surface remounts.
export const replySessionsAtom: Atom.Atom<ReadonlySet<string>> = Atom.make((get) => {
  const active = get(sessions.atom);
  for (const context of active) get(replyStateAtom(context));
  return active;
}).pipe(Atom.keepAlive);

const isSessionOpen = (context: string) => sessions.peek().has(context);
const setSessionOpen = (context: string, open: boolean) => {
  const current = sessions.peek();
  if (current.has(context) === open) return;
  const next = new Set(current);
  if (open) next.add(context);
  else next.delete(context);
  sessions.set(next);
  // Rebuild `replySessionsAtom` immediately so its dependency edges mount or release
  // `replyStateAtom(context)` even when no view is subscribed yet.
  readAtom(replySessionsAtom);
};
const stateOf = (context: string) => readAtom(replyStateAtom(context));
// The editors the thread's boxes draw now, in the page or out of it during a pass: those
// the reply draft's fields register as they mount (draft-editors.js,
// `editorsForContext`).
const drawnEditors = (context: string) =>
  [...editorsForContext(context)].flatMap((view) =>
    view.input ? [view.input as Editor] : [],
  );
const drawnFor = (context: string, editor: Editor | null | undefined) =>
  Boolean(editor) && drawnEditors(context).includes(editor!);
// A box stands while its editor is drawn for the thread and in the page.
const available = (context: string, editor: Editor | null | undefined) =>
  drawnFor(context, editor) && Boolean(editor?.isConnected);
const liveEditor = (context: string) => {
  const { owner } = stateOf(context);
  return available(context, owner)
    ? owner
    : (drawnEditors(context).find((editor) => available(context, editor)) ?? null);
};

// What the thread's reply holds now: the owner's editor while its box stands, in the
// page or not, since an editor a move has taken out of the page still holds its words,
// caret and history; else what that editor held as it left.
const heldNow = (context: string, state: ReplyState) =>
  state.owner && drawnFor(context, state.owner) ? state.owner.held : state.field;
// An editor takes up what the reply held where it shows the same words, as a draft
// saved meanwhile from another tab would not.
const carry = (held: HeldField | null | undefined, target: Editor) => {
  if (held && held.text === target.value) target.adopt?.(held);
};

function adopt(context: string, editor: Editor) {
  const state = stateOf(context);
  if (state.owner !== editor) carry(heldNow(context, state), editor);
  state.owner = editor;
  state.released = null;
  // The owner's editor holds the reply now.
  state.field = null;
  setSessionOpen(context, true);
  remember(context, editor);
}

function remember(context: string, editor: Editor) {
  if (!isSessionOpen(context)) return;
  const state = stateOf(context);
  if (state.owner !== editor) return;
  const editing = captureDraftEditing(editor);
  if (editing) state.editing = editing;
}

// The thread's reply box under `node`: its row, the thread it answers and its editor.
const replyAt = (node: Element | null | undefined) => {
  const row = closestAcross(node ?? null, SAY_ROW);
  const key = row?.getAttribute("data-lf-reply") ?? null;
  const editor = row?.querySelector<Editor>(`:scope ${TEXT_FIELD}`) ?? null;
  if (!row || key === null || !editor) return null;
  return { row, key, context: replyContext(key), editor };
};
const sendOf = (row: Element) =>
  row.querySelector<HTMLButtonElement>("button.lf-compose-submit");
// The thread leaves a box for another surface, so the next thread pass continues an
// editing session the box owns where the thread now stands (`holdReplyCompositions`).
const release = (context: string, editor: Editor) => {
  const state = stateOf(context);
  if (state.owner === editor)
    state.released = focused(readAtom) === editor ? "held" : "left";
};
// The thread the reply box under `node` draws leaves it for another surface, as the
// floating panel's does when the page takes its thread.
export const releaseReplyIn = (node: Element) => {
  const reply = replyAt(node.querySelector(SAY_ROW));
  if (reply) release(reply.context, reply.editor);
};
export const replyThreadKey = (node: Element | null) => replyAt(node)?.key ?? null;

// Capture active reply owners before preparation can detach their boxes. A complete
// cohort then continues through the core destination policy, independently of its own
// presentation ticket: revealing that route may need another Thread presentation.
export function holdReplyCompositions(
  threads: readonly ThreadRecord[],
  realize: (
    id: string,
    intent: ReturnType<typeof retainUserIntent>,
  ) => Promise<Element | null>,
) {
  const current = new Map(
    threads.map((thread) => [replyContext(threadKey(thread)), thread]),
  );
  const retained: {
    context: string;
    state: ReplyState;
    owner: Editor;
    released: ReplyState["released"];
    id: string;
    intent: ReturnType<typeof retainUserIntent>;
  }[] = [];
  const retired: [string, ReplyState][] = [];
  const holds: (() => void)[] = [];
  for (const context of sessions.peek()) {
    const state = stateOf(context);
    const thread = current.get(context);
    if (!thread) {
      retired.push([context, state]);
      continue;
    }
    const owner = state.owner;
    // A pass continues a box it displaces, or one its thread already left for another
    // (`release`), as a seat a widget stops drawing does. A box put away, such as a
    // closed margin card's, keeps its editor's state for the next box that mounts on
    // its thread; continuing it here would open that card again.
    if (
      !owner ||
      state.continuing ||
      (!drawnFor(context, owner) && state.released === null)
    )
      continue;
    const editing = captureDraftEditing(owner) ?? state.editing;
    if (!editing) continue;
    state.editing = editing;
    // The reply's dictation keeps listening through the handoff.
    holds.push(documentRuntime.registry.mount(sharedDictationAtom(context)));
    const intent = restrictUserIntent(
      retainUserIntent(),
      () =>
        isSessionOpen(context) && state.owner === owner && draftEditingStands(editing),
    );
    retained.push({
      context,
      state,
      owner,
      released: state.released,
      intent,
      id: thread.id,
    });
  }
  const clearHold = () => {
    for (const release of holds.splice(0)) release();
  };
  return {
    clearHold,
    finish: async (restore: (() => unknown) | null | undefined) => {
      for (const [context, state] of retired)
        if (isSessionOpen(context) && stateOf(context) === state)
          dismissContext(context);
      const displaced = retained.filter(
        ({ context, state, owner, intent }) =>
          !available(context, owner) && !state.continuing && intent(),
      );
      // Focus restoration can itself reveal a route and start another Thread cohort.
      // Claim the whole continuation before that wait, not just its nonfocus tail.
      for (const { state } of displaced) state.continuing = true;
      try {
        await restore?.();
        for (const { context, state, released, intent, id } of displaced) {
          if (available(context, state.owner) || !intent()) continue;
          const destination = await realize(id, intent);
          // Native Tab may move the current location while this route paints. The
          // session still owns its caret; only focus and scroll require placement intent.
          if (!intent.available()) continue;
          const replacement =
            replyAt(destination) ?? replyAt(destination?.querySelector(SAY_ROW));
          if (!replacement || !drawn(replacement.editor)) continue;
          // A user writing in a box their thread left goes on writing where it stands
          // now, even where the box that let it go put them elsewhere meanwhile. Focus
          // goes first, since adopting places the carried caret, which is a newer
          // placement than the one this continuation holds.
          if (released === "held")
            intent.handoff(() => focusDestination(replacement.editor, "move"));
          adopt(context, replacement.editor);
        }
      } finally {
        for (const { state } of displaced) state.continuing = false;
        clearHold();
      }
    },
  };
}

// Revision admission asks the owner about every native editing session, including
// one the user left by Tab. Persisted words alone do not create a session.
export const replyDraftsHold = (retains: (input: Element | undefined) => boolean) =>
  [...sessions.peek()].some(
    (context) =>
      loadDraft(context) !== null && !retains(stateOf(context).owner ?? undefined),
  );

// A composition is the reply's editing session, not the saved draft and not focus.
// Native Tab walks its controls and the surrounding page without dismissing it.
function dismissContext(context: string) {
  if (!isSessionOpen(context)) return;
  const state = stateOf(context);
  state.owner = null;
  // An ended session carries nothing to the next editor on the thread.
  state.field = null;
  state.editing = undefined;
  state.released = null;
  setSessionOpen(context, false);
  readAtom(sharedDictationAtom(context)).slot.cancel();
}

export const dismissReply = (key: string) => dismissContext(replyContext(key));

// A press within the owning thread keeps its composition, including its controls
// and messages outside the reply row. The declared reply part gives a split drawing
// the same scope.
const pressContext = (target: EventTarget | undefined) => {
  const node = target instanceof Element ? target : null;
  const row = replyAt(node)?.context ?? null;
  if (row !== null) return row;
  const thread = closestAcross(node, THREAD);
  return thread ? (replyAt(threadPart(thread, "reply"))?.context ?? null) : null;
};

// A press away puts the composition away (dom/press.js, `onPressAway`); a drag into
// or out of its thread leaves it standing.
onPressAway(
  ([node]) => [...sessions.peek()].some((context) => context !== pressContext(node)),
  ([node], [from]) => {
    const kept = [pressContext(node), pressContext(from)];
    for (const context of [...sessions.peek()])
      if (!kept.includes(context)) dismissContext(context);
  },
);

export const dismissReplyAt = (node: Element | null) => {
  const context = replyAt(node)?.context ?? null;
  if (context !== null) dismissContext(context);
};

// Maps a focused reply control on a retiring box to its counterpart on the thread's
// replacement box: the editor or Send.
export function replyControlDestination(node: Element | null) {
  const reply = replyAt(node);
  if (!node || !reply) return null;
  const part =
    node === reply.editor ? "input" : node === sendOf(reply.row) ? "send" : null;
  if (!part) return null;
  return (thread: Element | null) => {
    const target = replyAt(thread?.querySelector(SAY_ROW));
    if (!target) return null;
    if (isSessionOpen(target.context)) adopt(target.context, target.editor);
    else if (target.editor !== reply.editor) carry(reply.editor.held, target.editor);
    return part === "input" ? target.editor : sendOf(target.row);
  };
}

// Make this box the owner of its thread's session, opening the session where none
// stands.
const beginIn = (context: string, editor: Editor) => {
  if (drawnFor(context, editor)) adopt(context, editor);
};

// A command that takes the user into a box says so as it lands (landing.js, `landInThread`).
export const beginReplyAt = (node: Element | null) => {
  const reply = replyAt(node);
  if (reply) beginIn(reply.context, reply.editor);
};

// Focus arriving in a reply box adopts an existing session, words in the box, or an
// explicit Tab into the row; any other caret begins nothing (header).
onCurrentLocation((node, cause, left) => {
  const reply = replyAt(node);
  if (!reply) return;
  if (
    isSessionOpen(reply.context) ||
    reply.editor.value !== "" ||
    (cause === "step" && replyAt(left)?.row !== reply.row)
  )
    beginIn(reply.context, reply.editor);
});

// null means this is not a reply composition. False is the useful third state: a row
// opened by the runtime but never edited, whose empty focus is a landing rather than
// a composition the next live revision must preserve.
export const replyCompositionHasDraft = (node: Element | null) => {
  const context = replyAt(node)?.context;
  return context ? loadDraft(context) !== null : null;
};

// Editing belongs to the reply's session, including Send and native Tab browsing.
// Persisted words alone never reopen an editor after settlement or reload.
export const repliesTo = (editing: ReadonlySet<string>, key: string) =>
  editing.has(replyContext(key));
export const replyIsEditing = (get: AtomRead, key: string) =>
  repliesTo(get(replySessionsAtom), key);

// Whether a thread stands on the page (margin entry, walk stop, current location): open,
// being replied to, or holding an unsent reply or rewrite draft.
export const standsOnPage = (
  thread: ThreadRecord,
  replies: ReadonlySet<string>,
  drafted: ReadonlySet<string>,
) =>
  !thread.resolved || repliesTo(replies, threadKey(thread)) || drafted.has(thread.id);

// A live revision carries an actual editing session, under its draft subscription's
// exact generation: the session stands through `land`, the route's awaited landing,
// then either has an owner or retires.
export async function restoreReplyEditing(
  editing: NonNullable<ReturnType<typeof captureDraftEditing>>,
  land: () => Promise<Element | null>,
) {
  const context = editing.context;
  const openedHere = !isSessionOpen(context);
  if (openedHere) setSessionOpen(context, true);
  try {
    return await land();
  } finally {
    const state = stateOf(context);
    if (openedHere && isSessionOpen(context) && !available(context, state.owner))
      setSessionOpen(context, false);
  }
}

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

const ReplyRowRef = Html.ref("ReplyBox.row", "div");
// The box's row and its editor, as the latest draw left them.
const lookUp = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const row = Option.getOrNull(yield* refs.lookup(ReplyRowRef));
  const editor = row?.querySelector<Editor>(`:scope ${TEXT_FIELD}`) ?? null;
  return row && editor ? { row, editor } : null;
});

// The words the user writes go to the thread's reply draft, which every view of the
// thread holds, and begin the reply's session: the box that saves them owns it.
const KeepReply = Command.make(
  "ReplyBox.keep",
  { args: { thread: Schema.String, value: Schema.String } },
  ({ thread, value }) =>
    Effect.gen(function* () {
      const context = replyContext(thread);
      saveDraft(context, value);
      // Every view of the draft in this document hears it, as another tab's do.
      tellDraft(context, value);
      const box = yield* lookUp;
      if (box) {
        heightTransitionOf(box.row).cancel();
        if (!isSessionOpen(context)) beginIn(context, box.editor);
        remember(context, box.editor);
      }
      return Component.noop;
    }),
);

// The user's own act in the box, a press on its words or a dictation begun there,
// begins the reply.
const BeginReply = Command.make(
  "ReplyBox.begin",
  { args: { thread: Schema.String } },
  ({ thread }) =>
    Effect.gen(function* () {
      const box = yield* lookUp;
      if (box) beginIn(replyContext(thread), box.editor);
      return Component.noop;
    }),
);

// What another view of the draft, another tab or a send's settlement did with it: a
// provisional send masks the words, and only settlement ends their session. A refusal
// restores the same generation unless the user already put it away.
const HeardReply = Command.make(
  "ReplyBox.heard",
  { args: { thread: Schema.String, value: Schema.NullOr(Schema.String) } },
  ({ thread, value }) =>
    Effect.gen(function* () {
      const context = replyContext(thread);
      if (value === null && !draftHasContent(context)) dismissContext(context);
      const box = yield* lookUp;
      if (box) remember(context, box.editor);
      return Component.noop;
    }),
);

// A send draws its turn above the box and leaves the user on the thread, the landing
// showing the turn with the box, read before the send draws. A refusal returns the user
// to whichever box now holds the thread's reply. The row shrinks back as the thread's
// answer settles (answers.js), from the height it stood at as it sent. A box whose
// owner lands the send itself (`landsItself`), as the panel's does, says it was sent.
// Escape from the box goes back to the thread it answers (landing.js, `leaveBox`).
class LeaveReply extends Command.Service<LeaveReply>()("ReplyBox.leave", {}) {}
const leaveReplyLayer = LeaveReply.toLayer(
  Effect.gen(function* () {
    const { commands } = yield* ThreadActions;
    return () =>
      Effect.gen(function* () {
        const box = yield* lookUp;
        if (box) commands.reply.leaveBox(box.editor);
      });
  }),
);

class SendReply extends Command.Service<SendReply>()("ReplyBox.send", {
  args: { thread: Schema.String, raw: Schema.String, landsItself: Schema.Boolean },
  success: Schema.Boolean,
}) {}
const sendReplyLayer = SendReply.toLayer(
  Effect.gen(function* () {
    const { commands } = yield* ThreadActions;
    return ({ thread, raw, landsItself }) =>
      Effect.gen(function* () {
        const box = yield* lookUp;
        if (!box) return false;
        const { row, editor } = box;
        const context = replyContext(thread);
        const land = sendLanding(editor);
        const shrink = heightTransitionOf(row);
        if (!shrink.active()) shrink.cancel();
        shrink.capture();
        const back = () => {
          const target = editor.isConnected ? editor : liveEditor(context);
          return target && commands.reply.landInThread(target);
        };
        const sent = sendMessage(
          context,
          () => loadDraft(context)?.text === raw,
          (attempt) => commands.reply.actions.reply(thread, raw, { attempt }),
          back,
        );
        if (!sent) {
          shrink.cancel();
          return false;
        }
        commands.reply.landSent(editor);
        if (landsItself) return true;
        land();
        return false;
      });
  }),
);

// The box's row: its editor stands for the thread's reply while the box is drawn, and
// takes up what the reply held. A box a seat stops drawing lets its thread go on to the
// next surface (`release`); any other that goes puts its reply away for the next box
// of its thread.
const ReplyRow = Mount.make(
  "ReplyBox.row",
  { args: { thread: Schema.String, releases: Schema.Boolean } },
  (row: HTMLElement, { thread, releases }) =>
    Effect.gen(function* () {
      const context = replyContext(thread);
      const editor = row.querySelector<Editor>(`:scope ${TEXT_FIELD}`);
      if (!editor) return Component.noop;
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          carry(heldNow(context, stateOf(context)), editor);
          return documentRuntime.registry.mount(replyStateAtom(context));
        }),
        (unmount) =>
          Effect.sync(() => {
            if (releases) release(context, editor);
            heightTransitionOf(row).cancel();
            const state = stateOf(context);
            if (state.owner === editor) state.field = editor.held ?? null;
            unmount();
          }),
      );
      return Component.noop;
    }),
);

const ReplyOpen = UiAtom.family(
  (thread: string) =>
    Atom.make((get) => get(replySessionsAtom).has(replyContext(thread))),
  { name: "ReplyBox.open" },
);

const RestPress = Schema.Struct({
  word: Schema.String,
  keys: Schema.Array(Schema.String),
});

const ReplyBoxMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Sent: { raw: Schema.String },
  Landed: { itself: Schema.Boolean },
  Heard: { value: Schema.NullOr(Schema.String) },
  Pressed: {},
  PressedKey: { command: Schema.String },
  PressedRest: {},
  PressedLeave: {},
  Opened: {},
});

/** What a reply box tells the place that draws it: the box changed what it holds or
 *  whether it is written in, so a card that fits its box fits it again (`Changed`); a
 *  send was made where the owner lands it itself (`Sent`); ↑ from the empty box asks
 *  for the user's last words in the thread (`EditLast`); and the press the box offers
 *  at rest was pressed (`PressedRest`). */
const ReplyBoxEvent = UiSchema.TaggedEnum({
  Changed: {},
  Sent: {},
  EditLast: { id: Schema.String },
  PressedRest: {},
});

/** A thread's reply box, which each place that draws the thread draws: its row, with
 *  the comment box's field on the thread's reply draft. The place says what the box's
 *  empty words say (the thread's own reply words where it says nothing), whether ↑
 *  reaches the user's last words (`editsLast`), whether the box takes words, and
 *  whether it lands a send itself (`landsItself`). */
// The words the thread's reply draft holds, which a box opens on.
const KeptReply = UiAtom.family(
  (context: string) => Atom.make((get) => readActiveDraft(get, context)?.text ?? ""),
  { name: "ReplyBox.kept" },
);

const ReplyBoxNoDeps = Html.component({
  name: "ReplyBox",
  props: Schema.Struct({
    thread: Schema.String,
    hint: Schema.optional(Schema.String),
    hintParts: Schema.optional(Schema.NullOr(HintWordsSchema)),
    hintLead: Schema.optional(Schema.NullOr(HintWordsSchema)),
    enters: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, RestPress]))),
    label: Schema.optional(Schema.String),
    // Attributes the place draws on the box's editor, as the panel says whose words
    // its placeholder says (panel/field-controller.ts, `sayingFace`).
    attrs: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
    closed: Schema.optional(Schema.Boolean),
    cornerAtRest: Schema.optional(Schema.Boolean),
    last: Schema.optional(Schema.NullOr(Schema.String)),
    landsItself: Schema.optional(Schema.Boolean),
    // A seat that stops drawing the box lets its thread go on to the next surface.
    releases: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({}),
  message: ReplyBoxMessage,
  events: ReplyBoxEvent,
  reads: {
    open: {
      provider: ReplyOpen,
      select: (_model, props) => props.thread,
      onChange: () => ReplyBoxMessage.Opened(),
    },
    kept: {
      provider: KeptReply,
      select: (_model, props) => replyContext(props.thread),
    },
  },
}).make({
  init: () => ({}),
  update: {
    Edited: ($, { value }) =>
      $.run(KeepReply.make({ thread: $.props.thread, value })).emit(
        ReplyBoxEvent.Changed(),
      ),
    Sent: ($, { raw }) =>
      $.run(
        SendReply.make({
          thread: $.props.thread,
          raw,
          landsItself: $.props.landsItself ?? false,
        }).pipe(Command.map((itself) => ReplyBoxMessage.Landed({ itself }))),
      ),
    Landed: ($, { itself }) => (itself ? $.emit(ReplyBoxEvent.Sent()) : $),
    Heard: ($, { value }) =>
      $.run(HeardReply.make({ thread: $.props.thread, value })).emit(
        ReplyBoxEvent.Changed(),
      ),
    Pressed: ($) => $.run(BeginReply.make({ thread: $.props.thread })),
    PressedLeave: ($) => $.run(LeaveReply.make().pipe(Command.asNoop)),
    PressedKey: ($, { command }) =>
      command === "message.edit.last" && $.props.last
        ? $.emit(ReplyBoxEvent.EditLast({ id: $.props.last }))
        : $,
    PressedRest: ($) => $.emit(ReplyBoxEvent.PressedRest()),
    Opened: ($) => $.emit(ReplyBoxEvent.Changed()),
  },
  view: (h) => {
    const props = h.props;
    const context = replyContext(props.thread);
    return h.div
      .ref(ReplyRowRef)
      .attrs(offerAttributes("div", "lf-thread-reply lf-comment-box"))
      .attr("data-lf-reply", props.thread)
      .onMount(ReplyRow({ thread: props.thread, releases: props.releases ?? false }))
      .children(
        CommentField(h, {
          key: "field",
          props: {
            draft: context,
            initialValue: h.reads.kept,
            scope: `text-box:${h.id("keys")}`,
            name: "reply",
            label: props.label ?? "Reply",
            attrs: props.attrs ?? {},
            hint: props.hint ?? REPLY_HINT,
            hintParts: props.hintParts ?? null,
            hintLead: props.hintLead ?? null,
            enters: props.enters ?? "",
            closed: props.closed ?? false,
            cornerAtRest: props.cornerAtRest ?? true,
            sends: "send",
            sendClass: "lf-thread-send",
            mirrored: true,
            retained: true,
            // ↑ from an empty box reaches back to the user's own last words in the
            // thread, to rewrite them where they stand (message-edit.js).
            emptyKeys: [
              {
                command: "message.edit.last",
                title: "edit last message",
                keys: ["ArrowUp"],
                does: props.last ? "runs" : "unavailable",
              },
            ],
            leaves: true,
          },
          onEmit: {
            Edited: ({ value }) => ReplyBoxMessage.Edited({ value }),
            RequestedSend: ({ raw }) => ReplyBoxMessage.Sent({ raw }),
            PressedKey: ({ command }) => ReplyBoxMessage.PressedKey({ command }),
            PressedRest: () => ReplyBoxMessage.PressedRest(),
            PressedWords: () => ReplyBoxMessage.Pressed(),
            PressedLeave: () => ReplyBoxMessage.PressedLeave(),
            Heard: ({ value }) => ReplyBoxMessage.Heard({ value }),
          },
        }),
      );
  },
});
export const ReplyBox = Component.provide(ReplyBoxNoDeps, [
  sendReplyLayer,
  leaveReplyLayer,
]);
