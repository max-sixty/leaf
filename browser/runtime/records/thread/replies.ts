/* One reply draft and send lifecycle shared by every view of a thread.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the session still owes a refusal; acceptance finishes editing,
   and the session begins again when the user comes back to the box or types in it.
   A session is the user writing, so only their own act begins one: words typed, a
   press in the box, a Tab into its row, or a command that takes them there (`c`, Enter
   on a thread; `beginReplyAt`, landing.js). A caret alone is not that act: the one an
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
   Tab preserves the row's session independently of focus. The complete presentation
   carries its detached native owner through a complete commit, then hands the
   session to the current same-key route. The owner's row is the session's, not its
   view's, so the editor moves with the thread, its caret and undo history with it. A
   view that can draw the thread no more, a seat the thread left, a margin card whose
   thread left the margin, open or closed, or the floating panel's view of a thread the
   page takes from it, releases the row (`releaseReplies`): to a view that draws the
   thread now, or else to a parked place, connected and out of sight, until the next
   view drawing the thread claims it in place of its own row (`claim`). A thread pass releases and claims in one task, so a user writing in the
   row keeps focus throughout; a row left parked past it keeps its words, caret and
   history, but not the user. A route's view also puts the row in place of its own
   (`carry`), taking it from a view that holds it out of sight. A hidden panel keeps
   its row, since the user goes on there when it opens again. A margin card that closed
   keeps its row until it has faded; the row then leaves the document with the card's
   seat, dictation into it stopped, and the card that opens on the thread again claims
   it, with its words, caret and history (annotations/annotation-overlay/thread-preview.js,
   `close`). Every view draws whichever row it holds, a
   primary reader's reply part (primary-reader.js) as a card does. */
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
import { drawn, readCaret, blurFocused } from "../../dom/focus-targets.js";
import { markTransferring } from "../../dom/focus-holds.js";
import { currentLocationIn, onCurrentLocation } from "../../dom/focus.js";
import { onPressAway } from "../../dom/press.js";
import { threadKey } from "../../state/thread/model.js";
import { retainUserIntent, restrictUserIntent } from "../../dom/user-intent.js";
import { THREAD, SAY_ROW, threadPart } from "./selectors.js";
import { el } from "../../lib/elements.js";
import { offer } from "../../lib/controls.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { move } from "../../dom/dom-move.js";
import { chromeRoot, chromeForeground } from "../../base/chrome.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { createHeightTransition } from "../../dom/motion.js";
import { closestAcross } from "../../lib/shadow-tree.js";

import type {
  WireInput,
  InputField,
  InputOptions,
  Sender,
} from "../composition-input.js";
import type { Caret } from "../../base/held-place.js";
import type { createThreadActions } from "./actions.js";
import type { threadRewrites } from "./message-edit.js";
import type { ThreadRecord } from "./thread-card.js";
import type { Cell } from "../../base/command-declaration.js";
import type { landInThread, landSent } from "./landing.js";
/** A reply box's field, which the box puts the caret back in as it changes hands. */
type ReplyField = InputField & { setSelectionRange: (...caret: Caret) => void };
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
type BoxOptions = Required<
  Pick<
    ReplyOptions,
    | "hint"
    | "hintParts"
    | "hintLead"
    | "enters"
    | "accessibleName"
    | "busy"
    | "closed"
    | "cornerAtRest"
  >
>;
type Binding = ReplyCommands & {
  onChange: () => void;
  editLast: ReplyOptions["editLast"];
  sent: ReplyOptions["sent"];
  give: () => () => void;
  take: (owner: Composition) => void;
  box: BoxOptions;
};
type Composition = {
  context: string;
  key: string;
  row: HTMLDivElement;
  controls: { input: ReplyField; send: HTMLButtonElement | null };
  send: Sender | null;
  binding: Binding | null;
  changed: () => void;
  sync: ReturnType<WireInput>;
  playShrink: (() => void) | null;
  cancelShrink: (() => void) | null;
  retired?: boolean;
};
type Session = {
  owner: Composition | null;
  editing?: NonNullable<ReturnType<typeof captureDraftEditing>>;
  continuing?: boolean;
};
const rowCompositions = new WeakMap<Element, Composition>();
const compositions = new Map<string, Session>(); // context -> native session, with its current owner
// The contexts that have a session, a reading paints follow (`replyIsEditing`): a
// settled thread keeps its margin entry and its box while one stands, so a session's
// start and end repaint them. Which view owns a session moves nothing here.
const sessions = createStateAtom<ReadonlySet<string>>(new Set());
export const replySessionsAtom = sessions.atom;
function openSession(context: string, session: Session) {
  compositions.set(context, session);
  if (!sessions.peek().has(context)) sessions.set(new Set(compositions.keys()));
  return session;
}
function closeSession(context: string) {
  if (compositions.delete(context)) sessions.set(new Set(compositions.keys()));
}
// The views holding a row each, set as a view takes a row or gives it up, which a row's
// key that reads what the view holding it offers follows (`message.edit.last`).
type View = { composition: Composition; binding: Binding };
const views = createStateAtom<ReadonlySet<View>>(new Set());
const available = (composition: Composition | null | undefined) =>
  !!composition &&
  [...views.peek()].some((view) => view.composition === composition) &&
  composition.controls.input.isConnected;
function adopt(context: string, composition: Composition) {
  const session = compositions.get(context);
  if (session?.owner !== composition) session?.owner?.sync.cancelDictation();
  const caret = readCaret(session?.owner?.controls.input ?? null);
  if (session) session.owner = composition;
  else openSession(context, { owner: composition });
  if (caret) composition.controls.input.setSelectionRange(...caret);
  remember(composition);
}
function remember(composition: Composition) {
  const session = compositions.get(composition.context);
  if (!session || session.owner !== composition) return;
  const editing = captureDraftEditing(composition.controls.input);
  if (editing) session.editing = editing;
}
const compositionOf = (node: Element | null | undefined) => {
  const row = closestAcross(node ?? null, SAY_ROW);
  return row ? rowCompositions.get(row) : undefined;
};
export const replyDraftContext = (node: Element | null) =>
  compositionOf(node)?.context ?? null;
// The `threadKey` of the thread a reply row writes in, wherever the row stands, the park
// included.
export const replyThreadKey = (node: Element | null) =>
  compositionOf(node)?.key ?? null;
// Capture native owners before preparation can detach their subscriptions. A complete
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
    session: Session;
    owner: Composition;
    id: string;
    intent: ReturnType<typeof retainUserIntent>;
  }[] = [];
  const retired: [string, Session][] = [];
  for (const [context, session] of compositions) {
    const thread = current.get(context);
    if (!thread) {
      retired.push([context, session]);
      continue;
    }
    if (!session.owner || session.continuing) continue;
    const owner = session.owner;
    // Preparation can displace only a row the document holds. One that has already
    // left it, with a closed margin card's seat, waits for the next card on its thread
    // to claim it; continuing it here would open that card again.
    if (!owner.controls.input.isConnected) continue;
    const editing = captureDraftEditing(owner.controls.input) ?? session.editing;
    if (!editing) continue;
    session.editing = editing;
    const intent = restrictUserIntent(
      retainUserIntent(),
      () =>
        compositions.get(context) === session &&
        session.owner === owner &&
        draftEditingStands(editing),
    );
    retained.push({ context, session, owner, intent, id: thread.id });
  }
  return async (restore: (() => unknown) | null | undefined) => {
    for (const [context, session] of retired)
      if (compositions.get(context) === session) endSession(context);
    const displaced = retained.filter(
      ({ session, owner, intent }) =>
        !available(owner) && !session.continuing && intent(),
    );
    // Focus restoration can itself reveal a route and start another Thread cohort.
    // Claim the whole continuation before that wait, not just its nonfocus tail.
    for (const { session } of displaced) session.continuing = true;
    try {
      await restore?.();
      for (const { context, owner, intent, id } of displaced) {
        if (available(owner) || !intent()) continue;
        const destination = await realize(id, intent);
        // Native Tab may move the current location while this route paints. The session still
        // owns its caret; only focus and scroll require the older placement intent.
        if (!intent.available()) continue;
        const replacement =
          compositionOf(destination) ??
          compositionOf(destination?.querySelector(SAY_ROW));
        if (replacement && drawn(replacement.controls.input))
          adopt(context, carry(replacement, owner));
      }
    } finally {
      for (const { session } of displaced) session.continuing = false;
    }
  };
}

// Revision admission asks the owner about every native editing session, including
// one the user left by Tab. Persisted words alone do not create a session.
export const replyDraftsHold = (retains: (input: Element | undefined) => boolean) =>
  [...compositions].some(
    ([context, session]) =>
      loadDraft(context) !== null && !retains(session.owner?.controls.input),
  );

// A composition is the row's mechanical session, not the saved draft and not focus.
// Native Tab walks its controls and the surrounding page without dismissing it.
function endSession(context: string) {
  const session = compositions.get(context);
  closeSession(context);
  // A parked row goes with its session; a row a view holds stays that view's.
  if (session?.owner && !session.owner.binding) session.owner.row.remove();
  return session;
}
function dismissContext(context: string) {
  const session = endSession(context);
  if (!session) return;
  session.owner?.sync.cancelDictation();
  session.owner?.changed();
}
export const dismissReply = (key: string) => dismissContext(replyContext(key));
// A press within the owning thread keeps its composition, including its controls
// and messages outside the reply row. Read the row first so a parked editor still
// owns its press. The declared reply part gives a split drawing the same scope.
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
  ([node]) =>
    [...compositions.keys()].some((context) => context !== pressContext(node)),
  ([node], [from]) => {
    const kept = [pressContext(node), pressContext(from)];
    for (const context of [...compositions.keys()])
      if (!kept.includes(context)) dismissContext(context);
  },
);

export const dismissReplyAt = (node: Element | null) => {
  const context = replyDraftContext(node);
  if (context !== null) dismissContext(context);
};

// The giver lets go before the taker attaches, and draws its fresh row only once the
// taker has moved this one out, so the row never leaves the document between them.
function handOver(owner: Composition, binding: Binding) {
  const redrawGiver = owner.binding?.give();
  binding.take(owner);
  redrawGiver?.();
  const session = compositions.get(owner.context);
  if (session) session.owner = owner;
  return owner;
}

// Once no view shows the session's row, the view now drawing its thread puts that row
// in place of its own, and the user goes on in their own editor, with its undo history.
// A view holding the row out of sight gives it up and draws a fresh one.
function carry(target: Composition, owner: Composition) {
  if (
    target === owner ||
    owner.retired ||
    !target.binding ||
    (owner.binding && drawn(owner.row))
  )
    return target;
  const session = compositions.get(owner.context);
  if (session && session.owner !== owner && session.owner !== target) return target;
  return handOver(owner, target.binding);
}

// Where a released row waits for the next view of its thread: in the chrome, so a user
// writing in it keeps the editor, its caret and its undo history through both moves,
// and hidden. The thread pass that released it puts the thread up again in the same
// task, where a view drawing it claims the row (`claim`) before the browser drops focus
// from a hidden node.
let park: HTMLDivElement | null = null;
function parkRow(row: HTMLDivElement) {
  if (!park) {
    park = el("div", "lf-reply-park");
    park.hidden = true;
    markTransferring(park);
  }
  if (!park.isConnected) move(chromeRoot, park, chromeForeground);
  move(park, row, null);
}

// A view that can draw its thread no more (above) releases the session rows it holds
// within `surface`: each goes to a view drawing that thread now, or to the park.
export function releaseReplies(surface: Element) {
  for (const { owner } of compositions.values()) {
    if (!owner?.binding || !surface.contains(owner.row)) continue;
    const shown = [...views.peek()].find(
      ({ composition: view }) =>
        view.context === owner.context && view !== owner && drawn(view.controls.input),
    );
    // This view is leaving. Redrawing its replacement row could restore focus into
    // that retiring view and adopt a new session owner just before it disappears.
    owner.binding.give();
    if (shown) shown.binding.take(owner);
    else parkRow(owner.row);
  }
}

// The producer gives each native control its place in the same row on another view.
// A handoff carries Send as Send and an editor as that editor, in the row itself where
// no view holds it any more (`carry`).
export function replyControlDestination(node: Element | null) {
  const composition = compositionOf(node);
  if (!composition) return null;
  const parts: readonly (keyof Composition["controls"])[] = ["input", "send"];
  const part = parts.find((name) => composition.controls[name] === node);
  if (!part) return null;
  return (thread: Element | null) => {
    const target = compositionOf(thread?.querySelector(SAY_ROW));
    return target ? carry(target, composition).controls[part] : null;
  };
}

// A thread's reply draft has several views, and sending claims its exact generation.
// A second view pressing Send afterwards reads the generation as
// spent and refuses on its own — in this tab and in any other showing the page, which a
// hold kept in this document's memory would not reach. A send returns the
// message it drew; nothing when nothing was sent. A refusal comes `back` to the box.
function sendReply(
  draftCtx: string,
  key: string,
  text: string,
  owns: Parameters<typeof sendMessage>[1],
  actions: ReplyCommands["actions"],
  back: () => unknown,
) {
  return sendMessage(
    draftCtx,
    owns,
    (attempt) => actions.reply(key, text, { attempt }),
    back,
  );
}

// One reply row: its native editor, wired once to the thread's draft, send, and typing
// continuation. `key` is the thread's `threadKey`, which names its draft; `parent` reads
// the message the reply answers when it is sent, since the log can name that message
// after the draft began. The typed action resolves that target from the current reading.
// What the row does for a view, its actions, `onChange` and `editLast`, is the binding
// of whichever view holds it now (`attach`).
function wireReply(
  key: string,
  row: HTMLDivElement,
  input: ReplyField,
  commands: ReplyCommands,
  options: BoxOptions,
) {
  row.classList.add("lf-comment-box");
  input.setAttribute("data-lf-voice", "leaf");
  const draftCtx = replyContext(key);
  input.value = loadDraft(draftCtx)?.text ?? "";
  // What the box says and offers is the view's that holds the row now, so a row another
  // view takes (`take`) reads that view's words, keys, corner and stance, not those of
  // the view it was made for.
  let composition: Composition | undefined;
  const box = () => composition?.binding?.box ?? options;
  const read = (cell: Cell<string> | null) =>
    typeof cell === "function" ? cell(readAtom) : cell;
  const sync = commands.wireInput(input, {
    hint: () => read(box().hint) ?? "",
    hintParts: () => box().hintParts?.() ?? null,
    hintLead: () => box().hintLead(),
    enters: () => box().enters(),
    accessibleName: () => read(box().accessibleName) ?? "",
    busy: () => box().busy(),
    closed: (get) => box().closed(get),
    cornerAtRest: () => box().cornerAtRest(),
    sends: "send",
    sendClass: "lf-thread-send",
    // localStorage notifies other tabs but skips this document. Page, margin, and panel
    // reply boxes are views of one draft here, so they take the same bus directly.
    // Other draft kinds still have one view per document.
    // The user's own edit is writing a reply, so it opens the session where none
    // stands: a box an opening left the caret in counts once they type.
    save: (v) => {
      saveDraft(draftCtx, v);
      tellDraft(draftCtx, v);
      if (!composition) return;
      if (composition.binding && !compositions.has(draftCtx)) {
        adopt(draftCtx, composition);
        composition.changed();
      }
      remember(composition);
    },
    // The new turn is drawn above the box, and the send leaves the user on the thread;
    // the landing shows the turn with the box, read before the send draws. A view that
    // lands its turns itself, as the floating panel's does, says so (`sent`).
    send: (...args) => composition?.send?.(...args),
    // ↑ from an empty box reaches back to the user's own last words in the thread, to
    // rewrite them where they stand (`message-edit.js`). A box holding words keeps the
    // key for its caret.
    rows: [
      {
        id: "message.edit.last",
        keys: ["ArrowUp"],
        title: "edit last message",
        when: (get) => {
          get(views.atom);
          return (
            sync.empty(get) && Boolean(composition?.binding?.editLast?.available(get))
          );
        },
        run: () => composition?.binding?.editLast?.open(),
      },
    ],
  });
  const made: Composition = {
    context: draftCtx,
    key,
    row,
    controls: {
      input,
      // The Send the box's frame draws now, which it draws again as the box comes back.
      get send() {
        return sync.button();
      },
    },
    send: null,
    binding: null,
    changed: () => made.binding?.onChange(),
    sync,
    playShrink: null,
    cancelShrink: null,
  };
  composition = made;
  rowCompositions.set(row, made);
  sync();
  return made;
}

// Make this row the owner of its thread's session, opening the session where none
// stands.
function beginIn(composition: Composition) {
  adopt(composition.context, composition);
  composition.changed();
}
// A command that takes the user into a box says so as it lands (landing.js, `landInThread`).
export const beginReplyAt = (node: Element | null) => {
  const composition = compositionOf(node);
  if (composition?.binding) beginIn(composition);
};
// Focus arriving in a row of a view: a session standing moves to it, words in it are
// the user's to go on with, and a Tab into the row is their own move. Any other caret
// begins nothing (above).
onCurrentLocation((node, cause, left) => {
  const composition = compositionOf(node);
  if (
    composition?.binding &&
    (compositions.has(composition.context) ||
      composition.controls.input.value !== "" ||
      (cause === "step" && compositionOf(left) !== composition))
  )
    beginIn(composition);
});

// A view takes the row: it joins the thread's draft views and mirrors the draft, and a
// press in its box makes it the editing session's owner, a caret already there included,
// which moves no focus. The returned detach gives it up.
function attach(composition: Composition, binding: Binding) {
  const { context, controls, sync } = composition;
  const shrink = createHeightTransition(composition.row);
  composition.binding = binding;
  composition.playShrink = () => shrink.play({ durationToken: "--lf-motion-fold" });
  composition.cancelShrink = shrink.cancel;
  composition.send = (_text, raw, owns) => {
    const { actions, landSent, sent } = binding;
    const land = sendLanding(controls.input);
    if (!shrink.active()) shrink.cancel();
    shrink.capture();
    // The box a refusal brings the user back to is this row's, in whichever view holds
    // it by then.
    const back = () =>
      controls.input.isConnected && composition.binding?.landInThread(controls.input);
    if (!sendReply(context, composition.key, raw, owns, actions, back)) {
      shrink.cancel();
      return;
    }
    landSent(controls.input);
    if (sent) return sent();
    land();
  };
  const attached = { composition, binding };
  views.set(new Set([...views.peek(), attached]));
  const begin = () => beginIn(composition);
  // A row taken again catches up with words another view or tab wrote meanwhile. The
  // same words are left alone, with their caret and undo history (records/drafts.js, `sync.load`).
  sync.load(loadDraft(context)?.text ?? "");
  // Attaching supplies a mirror, not ownership: a hidden panel mirror cannot take the
  // session from the current route while that route is being replaced. Nor does it
  // tell the view, which draws the row itself (`redraw`): a told view of a settled
  // thread asks for a presentation, whose continuation would carry again.
  const stopMirror = mirrorDraft(controls.input, sync, context, {
    retained: true,
    mirrored: true,
    onChange: (value) => {
      // A provisional send masks words; only settlement ends their native session.
      // Refusal restores the same generation unless the user already put it away.
      if (value === null && !draftHasContent(context)) dismissContext(context);
      remember(composition);
      composition.changed();
    },
  });
  controls.input.addEventListener("pointerdown", begin);
  controls.input.addEventListener("input", shrink.cancel);
  // A row handed on to another view (`give`) keeps its dictation, as it keeps focus,
  // caret and history; one this view ends with it stops listening.
  return ({ handingOn = false } = {}) => {
    shrink.cancel();
    if (!handingOn) sync.cancelDictation();
    stopMirror();
    controls.input.removeEventListener("pointerdown", begin);
    controls.input.removeEventListener("input", shrink.cancel);
    composition.binding = null;
    composition.send = null;
    composition.playShrink = null;
    composition.cancelShrink = null;
    views.set(new Set([...views.peek()].filter((view) => view !== attached)));
  };
}

// null means this is not a reply composition. False is the useful third state: a row
// opened by the runtime but never edited, whose empty focus is a landing rather than
// a composition the next live revision must preserve.
export const replyCompositionHasDraft = (node: Element | null) => {
  const ctx = replyDraftContext(node);
  return ctx ? loadDraft(ctx) !== null : null;
};

// Editing belongs to the reply row's session, including Send and native Tab browsing.
// Persisted words alone never reopen an editor after settlement or reload. `editing` is
// the contexts that have a session (`replySessionsAtom`), which a paint follows, so it
// paints again as a session starts or ends.
export const repliesTo = (editing: ReadonlySet<string>, key: string) =>
  editing.has(replyContext(key));
export const replyIsEditing = (get: AtomRead, key: string) =>
  repliesTo(get(sessions.atom), key);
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
// A session that no longer stands, as one whose words another tab sent or cleared,
// keeps nothing open, and `land` runs all the same, since it carries more of the
// arrival than the session (features/version-continuity.js, `keepReplySession`).
export async function restoreReplyEditing(
  editing: ReturnType<typeof captureDraftEditing>,
  land: () => Promise<Element | null>,
) {
  if (!editing?.mirrored || !draftEditingStands(editing)) return land();
  const context = editing.context;
  let session = compositions.get(context);
  if (!session) session = openSession(context, { owner: null });
  try {
    return await land();
  } finally {
    if (compositions.get(context) === session && !available(session.owner))
      closeSession(context);
  }
}

// Native editor construction has one home; cards and package fragments share its
// draft, input, delivery and recovery lifetime rather than constructing another one.
// A presentation may say what its empty box reads (`hint`), what stands before that
// (`hintLead`), the press its end offers (`enters`), and is named (`accessibleName`), hold its sends while it covers the box's words (`busy`), take no words while its owner says so (`closed`), and
// land a send's turn itself (`sent`), as the floating panel's view does at its end.
// The view draws its row again on `redraw`, as it takes another in its place.
export function createReplyView(
  key: string,
  commands: ReplyCommands,
  redraw: () => void,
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
  const fresh = () => {
    const row = offer("div", "lf-thread-reply");
    const input = offer(TEXT_FIELD);
    input.name = "reply";
    row.append(input);
    return wireReply(key, row, input, commands, box);
  };
  const box: BoxOptions = {
    hint,
    hintParts,
    hintLead,
    enters,
    accessibleName,
    busy,
    closed,
    cornerAtRest,
  };
  let composition = fresh();
  const binding: Binding = {
    ...commands,
    box,
    onChange,
    editLast,
    sent,
    give: () => {
      detach({ handingOn: true });
      composition = fresh();
      detach = attach(composition, binding);
      return redraw;
    },
    take: (owner) => {
      if (currentLocationIn(readAtom, composition.row)) blurFocused();
      detach();
      composition.retired = true;
      composition = owner;
      detach = attach(composition, binding);
      redraw();
    },
  };
  let detach = attach(composition, binding);
  // A view takes the session's row in its place and draws it (`redraw`), and gives its
  // own up for a fresh one (`carry`), drawn by the step it returns.
  return {
    get node() {
      return composition.row;
    },
    get input() {
      return composition.controls.input;
    },
    cancelDictation: () => composition.sync.cancelDictation(),
    playShrink: () => composition.playShrink?.(),
    cancelShrink: () => composition.cancelShrink?.(),
    // Paint the box again where what its `hint` reads has changed.
    sync: () => composition.sync(),
    // A view drawing the thread takes its session's row where no view holds it: one
    // released to the park, or one whose view went. It does so once it stands in the
    // document, `shown`, so the move keeps the user in the row (dom/dom-move.js).
    claim(shown: () => boolean) {
      const owner = compositions.get(composition.context)?.owner;
      if (owner && owner !== composition && !owner.binding && !owner.retired && shown())
        binding.take(owner);
    },
    dispose: () => detach(),
  };
}
