/* One reply draft, editor state, and send lifecycle shared by every view of a thread.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the session still owes a refusal; acceptance finishes editing,
   and the session begins again when the user comes back to the box or types in it.
   A session is the user writing, so only their own act begins one: words typed, a
   press in the box, a Tab into its row, or a command that takes them there (`c`, Enter
   on a thread, or Dictate; `beginReplyAt`, landing.js, input.js). A caret alone is not that act: the one an
   opening places (records/thread/focus.js, `openingPart`) or a pass carries begins nothing, so
   a thread settled meanwhile leaves the margin as it would for a reader. A caret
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

   Each surface drawing a thread mounts its own `<leaf-text>`. Per-context state here
   holds the session's owner surface (whose `<leaf-text>` retains its caret and
   CodeMirror undo/redo history even after disconnecting) and passes a shared
   `dictationKey` to `wireInput` so dictation keeps listening across remounts. When a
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
  replyContext,
  saveDraft,
  tellDraft,
} from "../drafts.js";
import {
  captureDraftEditing,
  draftEditingStands,
  mirrorDraft,
} from "../draft-editors.js";
import { sendMessage } from "../draft-delivery.js";
import { sendLanding } from "./reply-landing.js";
import { drawn } from "../../dom/focus-targets.js";
import { focusDestination, focused, onCurrentLocation } from "../../dom/focus.js";
import { onPressAway } from "../../dom/press.js";
import { threadKey } from "../../state/thread/model.js";
import { retainUserIntent, restrictUserIntent } from "../../dom/user-intent.js";
import { THREAD, SAY_ROW, threadPart } from "./selectors.js";
import { offer } from "../../lib/controls.js";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { createHeightTransition } from "../../dom/motion.js";
import { closestAcross } from "../../lib/shadow-tree.js";

import type {
  Cell,
  WireInput,
  HeldField,
  InputField,
  InputOptions,
} from "../composition-input.js";
import type { createThreadActions } from "./actions.js";
import type { threadRewrites } from "./message-edit.js";
import type { ThreadRecord } from "./thread-card.js";
import type { landInThread, landSent } from "./landing.js";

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
};
export type ReplyOptions = Partial<
  Pick<
    InputOptions,
    | "hint"
    | "hintParts"
    | "hintLead"
    | "enters"
    | "accessibleName"
    | "busy"
    | "closed"
    | "cornerAtRest"
  >
> & {
  onChange?: () => void;
  editLast?: ReturnType<typeof threadRewrites>["editLast"] | null;
  sent?: (() => unknown) | null;
};

type ReplySurface = {
  readonly context: string;
  readonly key: string;
  readonly input: InputField;
  readonly sync: ReturnType<WireInput>;
  readonly onChange: () => void;
  disposed: boolean;
  // The surface's thread left it for another surface (`release`), rather than the
  // surface being put away, as a closed margin card is: `held` where the user was in its
  // box as it went, `left` where they were elsewhere.
  released: "held" | "left" | null;
};

type ReplyState = {
  owner: ReplySurface | null;
  // The words, caret and undo history the owner's field held as it left, as data the
  // next field on the thread takes up.
  field: HeldField | null;
  readonly surfaces: Set<ReplySurface>;
  editing: NonNullable<ReturnType<typeof captureDraftEditing>> | undefined;
  continuing?: boolean;
};

const rowSurfaces = new WeakMap<Element, ReplySurface>();
// Tracks focused Send buttons so `replyControlDestination` and `replyThreadKey` still
// identify a Send button after `CompositionFrame` detaches it on disconnect.
const sendSurfaces = new WeakMap<Element, ReplySurface>();
// Per-context reply state kept alive by `replySessionsAtom` while a session is open and
// by each mounted reply surface until it disposes.
const replyStateAtom = Atom.family((_context: string) =>
  Atom.make<ReplyState>(() => ({
    owner: null,
    field: null,
    surfaces: new Set(),
    editing: undefined,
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
const available = (surface: ReplySurface | null | undefined) =>
  Boolean(surface && !surface.disposed && surface.input.isConnected);
const liveSurface = (context: string) => {
  const state = readAtom(replyStateAtom(context));
  return available(state.owner)
    ? state.owner
    : ([...state.surfaces].find(available) ?? null);
};

// What the thread's reply holds now: the owner's field while it stands, connected or
// not, since a field a move has taken out of the page still holds its words, caret and
// history; else what that field held as it left.
const heldNow = (state: ReplyState) =>
  state.owner && !state.owner.disposed ? state.owner.input.held : state.field;
// A field takes up what the reply held where it shows the same words, as a draft saved
// meanwhile from another tab would not.
const carry = (held: HeldField | null | undefined, target: InputField) => {
  if (held && held.text === target.value) target.adopt?.(held);
};

function adopt(context: string, surface: ReplySurface) {
  const state = readAtom(replyStateAtom(context));
  if (state.owner !== surface) carry(heldNow(state), surface.input);
  state.owner = surface;
  // The owner's field holds the reply now.
  state.field = null;
  setSessionOpen(context, true);
  remember(surface);
}

function remember(surface: ReplySurface) {
  if (!isSessionOpen(surface.context)) return;
  const state = readAtom(replyStateAtom(surface.context));
  if (state.owner !== surface) return;
  const editing = captureDraftEditing(surface.input);
  if (editing) state.editing = editing;
}

const surfaceOf = (node: Element | null | undefined) => {
  const row = closestAcross(node ?? null, SAY_ROW);
  return (row && rowSurfaces.get(row)) || (node && sendSurfaces.get(node));
};
// The thread leaves a surface for another one, so the next thread pass continues an
// editing session the surface owns where the thread now stands (`holdReplyCompositions`).
const release = (surface: ReplySurface) => {
  surface.released = focused(readAtom) === surface.input ? "held" : "left";
};
// The thread the reply box under `node` draws leaves it for another surface, as the
// floating panel's does when the page takes its thread.
export const releaseReplyIn = (node: Element) => {
  const surface = surfaceOf(node.querySelector(SAY_ROW));
  if (surface) release(surface);
};
const replyDraftContext = (node: Element | null) => surfaceOf(node)?.context ?? null;
export const replyThreadKey = (node: Element | null) => surfaceOf(node)?.key ?? null;

// Capture active reply owners before preparation can detach their surfaces. A complete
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
    owner: ReplySurface;
    id: string;
    intent: ReturnType<typeof retainUserIntent>;
  }[] = [];
  const retired: [string, ReplyState][] = [];
  const holds: (() => void)[] = [];
  for (const context of sessions.peek()) {
    const state = readAtom(replyStateAtom(context));
    const thread = current.get(context);
    if (!thread) {
      retired.push([context, state]);
      continue;
    }
    const owner = state.owner;
    // A pass continues a surface it displaces, or one its thread already left for another
    // (`release`), as a seat a widget stops drawing does. A surface put away, such as a
    // closed margin card's seat, keeps its field state for the next surface that mounts on
    // its thread; continuing it here would open that card again.
    if (!owner || state.continuing || (owner.disposed && !owner.released)) continue;
    const editing = captureDraftEditing(owner.input) ?? state.editing;
    if (!editing) continue;
    state.editing = editing;
    // Mounting `writingAtom` keeps any shared dictation atom subscribed across surface
    // handoffs through Effect's atom dependency graph.
    holds.push(documentRuntime.registry.mount(owner.sync.writingAtom));
    const intent = restrictUserIntent(
      retainUserIntent(),
      () =>
        isSessionOpen(context) && state.owner === owner && draftEditingStands(editing),
    );
    retained.push({ context, state, owner, intent, id: thread.id });
  }
  const clearHold = () => {
    for (const release of holds.splice(0)) release();
  };
  return {
    clearHold,
    finish: async (restore: (() => unknown) | null | undefined) => {
      for (const [context, state] of retired)
        if (isSessionOpen(context) && readAtom(replyStateAtom(context)) === state)
          endSession(context)?.anySurface?.sync.cancelDictation();
      const displaced = retained.filter(
        ({ state, owner, intent }) =>
          !available(owner) && !state.continuing && intent(),
      );
      // Focus restoration can itself reveal a route and start another Thread cohort.
      // Claim the whole continuation before that wait, not just its nonfocus tail.
      for (const { state } of displaced) state.continuing = true;
      try {
        await restore?.();
        for (const { context, state, owner, intent, id } of displaced) {
          if (available(state.owner) || !intent()) continue;
          const destination = await realize(id, intent);
          // Native Tab may move the current location while this route paints. The
          // session still owns its caret; only focus and scroll require placement intent.
          if (!intent.available()) continue;
          const replacement =
            surfaceOf(destination) ?? surfaceOf(destination?.querySelector(SAY_ROW));
          if (!replacement || !drawn(replacement.input)) continue;
          // A user writing in a box their thread left goes on writing where it stands now,
          // even where the surface that let it go put them elsewhere meanwhile. Focus
          // goes first, since adopting places the carried caret, which is a newer
          // placement than the one this continuation holds.
          if (owner.released === "held")
            intent.handoff(() => focusDestination(replacement.input, "move"));
          adopt(context, replacement);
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
      loadDraft(context) !== null &&
      !retains(readAtom(replyStateAtom(context)).owner?.input),
  );

// A composition is the reply's editing session, not the saved draft and not focus.
// Native Tab walks its controls and the surrounding page without dismissing it.
function endSession(context: string) {
  if (!isSessionOpen(context)) return null;
  const state = readAtom(replyStateAtom(context));
  const owner = state.owner;
  const anySurface = owner ?? [...state.surfaces][0] ?? null;
  state.owner = null;
  // An ended session carries nothing to the next field on the thread.
  state.field = null;
  state.editing = undefined;
  setSessionOpen(context, false);
  return { owner, anySurface };
}

function dismissContext(context: string) {
  const ended = endSession(context);
  if (!ended) return;
  ended.anySurface?.sync.cancelDictation();
  ended.owner?.onChange();
}

export const dismissReply = (key: string) => dismissContext(replyContext(key));

// A press within the owning thread keeps its composition, including its controls
// and messages outside the reply row. The declared reply part gives a split drawing
// the same scope.
const pressContext = (target: EventTarget | undefined) => {
  const node = target instanceof Element ? target : null;
  const row = replyDraftContext(node);
  if (row !== null) return row;
  const thread = closestAcross(node, THREAD);
  return thread ? replyDraftContext(threadPart(thread, "reply")) : null;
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
  const context = replyDraftContext(node);
  if (context !== null) dismissContext(context);
};

// Maps a focused reply control on a retiring surface to its counterpart on the thread's
// replacement surface.
export function replyControlDestination(node: Element | null) {
  if (!node) return null;
  const sendSurface = sendSurfaces.get(node);
  const surface = sendSurface ?? surfaceOf(node);
  if (!surface) return null;
  const part =
    sendSurface || surface.sync.button() === node
      ? "send"
      : surface.input === node
        ? "input"
        : null;
  if (!part) return null;
  return (thread: Element | null) => {
    const target = surfaceOf(thread?.querySelector(SAY_ROW));
    if (!target) return null;
    if (isSessionOpen(target.context)) adopt(target.context, target);
    else if (target !== surface) carry(surface.input.held, target.input);
    return part === "input" ? target.input : target.sync.button();
  };
}

// Make this surface the owner of its thread's session, opening the session where none
// stands.
function beginIn(surface: ReplySurface) {
  adopt(surface.context, surface);
  surface.onChange();
}

// A command that takes the user into a box says so as it lands (landing.js, `landInThread`).
export const beginReplyAt = (node: Element | null) => {
  const surface = surfaceOf(node);
  if (surface && !surface.disposed) beginIn(surface);
};

// Focus arriving in a reply surface records its Send control identity and adopts an
// existing session, words in the box, or an explicit Tab into the row; any other caret
// begins nothing (header).
onCurrentLocation((node, cause, left) => {
  const surface = surfaceOf(node);
  if (!surface || surface.disposed) return;
  if (node && node === surface.sync.button()) sendSurfaces.set(node, surface);
  if (
    isSessionOpen(surface.context) ||
    surface.input.value !== "" ||
    (cause === "step" && surfaceOf(left) !== surface)
  )
    beginIn(surface);
});

// null means this is not a reply composition. False is the useful third state: a row
// opened by the runtime but never edited, whose empty focus is a landing rather than
// a composition the next live revision must preserve.
export const replyCompositionHasDraft = (node: Element | null) => {
  const ctx = replyDraftContext(node);
  return ctx ? loadDraft(ctx) !== null : null;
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
// exact generation. A fresh document has not materialized its native owner yet: the
// session stands through that route's awaited landing, then either has an owner or
// retires. Ordinary reload carries no editing capability and never enters this path.
export async function restoreReplyEditing(
  editing: ReturnType<typeof captureDraftEditing>,
  land: () => Promise<Element | null>,
) {
  if (!editing?.mirrored || !draftEditingStands(editing)) return land();
  const context = editing.context;
  const openedHere = !isSessionOpen(context);
  if (openedHere) setSessionOpen(context, true);
  try {
    return await land();
  } finally {
    if (
      openedHere &&
      isSessionOpen(context) &&
      !available(readAtom(replyStateAtom(context)).owner)
    )
      setSessionOpen(context, false);
  }
}

// Native editor construction has one home; cards and package fragments share its draft,
// input, delivery, and recovery lifetime rather than constructing another one.
export function createReplyView(
  key: string,
  commands: ReplyCommands,
  {
    onChange = () => {},
    editLast = null,
    hint = () => REPLY_HINT,
    hintParts = null,
    hintLead = () => "",
    enters = () => "",
    accessibleName = "Reply",
    busy = () => false,
    closed = () => false,
    cornerAtRest = () => true,
    sent = null,
  }: ReplyOptions = {},
) {
  const draftCtx = replyContext(key);
  const row = offer("div", "lf-thread-reply");
  row.classList.add("lf-comment-box");
  const input = offer(TEXT_FIELD);
  input.name = "reply";
  input.setAttribute("data-lf-voice", "leaf");
  input.value = loadDraft(draftCtx)?.text ?? "";
  row.append(input);

  const shrink = createHeightTransition(row);
  const read = (cell: Cell<string> | null) =>
    typeof cell === "function" ? cell(readAtom) : cell;
  let surface: ReplySurface | undefined;

  const sync = commands.wireInput(input, {
    hint: () => read(hint) ?? "",
    hintParts: () => hintParts?.() ?? null,
    hintLead,
    enters,
    accessibleName: () => read(accessibleName) ?? "",
    busy,
    closed,
    cornerAtRest,
    sends: "send",
    sendClass: "lf-thread-send",
    dictationKey: draftCtx,
    // localStorage notifies other tabs but skips this document. Page, margin, and panel
    // reply boxes are views of one draft here, so they take the same bus directly.
    save: (v) => {
      saveDraft(draftCtx, v);
      tellDraft(draftCtx, v);
      if (!surface || surface.disposed) return;
      if (!isSessionOpen(draftCtx)) {
        adopt(draftCtx, surface);
        surface.onChange();
      }
      remember(surface);
    },
    // The new turn is drawn above the box, and the send leaves the user on the thread;
    // the landing shows the turn with the box, read before the send draws.
    send: (_text, raw, owns) => {
      const land = sendLanding(input);
      if (!shrink.active()) shrink.cancel();
      shrink.capture();
      // A refusal returns the user to whichever connected view currently holds this
      // thread's reply box.
      const back = () => {
        const target = input.isConnected ? input : liveSurface(draftCtx)?.input;
        return target && commands.landInThread(target);
      };
      if (
        !sendMessage(
          draftCtx,
          owns,
          (attempt) => commands.actions.reply(key, raw, { attempt }),
          back,
        )
      ) {
        shrink.cancel();
        return;
      }
      commands.landSent(input);
      if (sent) return sent();
      land();
    },
    // ↑ from an empty box reaches back to the user's own last words in the thread, to
    // rewrite them where they stand (`message-edit.js`).
    keys: {
      rows: (get, box) => [
        {
          command: "message.edit.last",
          title: "edit last message",
          keys: ["ArrowUp"],
          does: box.empty(get) && editLast?.available(get) ? "runs" : "unavailable",
        },
      ],
      press: () => editLast?.open(),
    },
  });

  const made: ReplySurface = {
    context: draftCtx,
    key,
    input,
    sync,
    onChange,
    disposed: false,
    released: null,
  };
  surface = made;
  rowSurfaces.set(row, made);

  const unmountState = documentRuntime.registry.mount(replyStateAtom(draftCtx));
  const state = readAtom(replyStateAtom(draftCtx));
  state.surfaces.add(made);
  carry(heldNow(state), made.input);
  sync();

  // Only a press on the editor itself begins a session; slotted field-end presses
  // (such as Show on page or Undo) live as light-DOM children of `input` and leave the
  // session closed.
  const begin = (event: PointerEvent) => {
    if (event.target === input && !sync.closed(readAtom)) beginIn(made);
  };
  const stopMirror = mirrorDraft(input, sync, draftCtx, {
    retained: true,
    mirrored: true,
    onChange: (value) => {
      // A provisional send masks words; only settlement ends their native session.
      // Refusal restores the same generation unless the user already put it away.
      if (value === null && !draftHasContent(draftCtx)) dismissContext(draftCtx);
      remember(made);
      onChange();
    },
  });
  input.addEventListener("pointerdown", begin);
  input.addEventListener("input", shrink.cancel);

  return {
    node: row,
    input,
    playShrink: () => shrink.play({ durationToken: "--lf-motion-fold" }),
    cancelShrink: shrink.cancel,
    // Paint the box again where what its `hint` reads has changed.
    sync: () => sync(),
    release: () => release(made),
    dispose: () => {
      if (made.disposed) return;
      made.disposed = true;
      shrink.cancel();
      stopMirror();
      input.removeEventListener("pointerdown", begin);
      input.removeEventListener("input", shrink.cancel);
      if (state.owner === made) state.field = input.held ?? null;
      state.surfaces.delete(made);
      unmountState();
    },
  };
}
