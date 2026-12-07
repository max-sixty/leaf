/* Compiled from replies.ts by build/typescript.mjs; edit that file. */ /* One reply draft and send lifecycle shared by every view of a thread.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the session still owes a refusal; acceptance finishes editing,
   and the session begins again when the user comes back to the box or types in it.
   A session is the user writing, so only their own act begins one: words typed, a
   press in the box, a Tab into its row, or a command that takes them there (`c`, Enter
   on a thread; `beginReplyAt`, landing.js). A caret alone is not that act: the one an
   opening places (records/thread/focus.js, `openingPart`) or a pass carries begins
   nothing, so a thread settled meanwhile leaves the margin as it would for a reader. A
   caret landing on words the box already holds does begin one, since those words are
   the user's draft. Everything that asks whether the user is writing reads the session
   (`replyIsEditing`).

   Every view of a thread mounts its own reply editor cleanly inside its Effect UI tree
   (`ReplyComposer`, or `createReplyView` for apart outlets), loading the shared draft
   from `drafts.ts` and restoring the saved caret (`savedCarets`) across surface
   handoffs (margin card ↔ floating panel, displaced inline seats, or reader
   replacement). No reply row is reparented across surfaces or parked in hidden chrome
   DOM. When a surface retires a thread while a reply is open, `saveDisplacedReply`
   records the caret, editing generation, and transfer mark as pure data so widget
   focus holds yield and `holdThreadPlace` / `holdReplyCompositions` land the user on
   the replacement surface's freshly mounted editor with their exact draft and selection. */
import {
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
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
import { drawn, readCaret } from "../../dom/focus-targets.js";
import { markTransferring } from "../../dom/focus-holds.js";
import { focused, onCurrentLocation } from "../../dom/focus.js";
import { onPressAway } from "../../dom/press.js";
import { threadKey } from "../../state/thread/model.js";
import { retainUserIntent, restrictUserIntent } from "../../dom/user-intent.js";
import { THREAD, SAY_ROW, threadPart } from "./selectors.js";
import { offer } from "../../lib/controls.js";
import { strictRef } from "../../lib/effect-helpers.js";
import {                createStateAtom, readAtom } from "../../base/state-atom.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { createHeightTransition } from "../../dom/motion.js";
import { closestAcross } from "../../lib/shadow-tree.js";














/** A reply box's field, which restores its saved caret on mount and handoff. */













































































/** Maps every reply row and its controls (input, send button) to its `Composition`,
 *  including after unmount so displaced focus recovery still resolves the thread. */
const compositionByNode = new WeakMap                      ();
const compositions = new Map                 ();
const savedCarets = new Map               ();

// The contexts that have a session, a reading paints follow (`replyIsEditing`): a
// settled thread keeps its margin entry and its box while one stands, so a session's
// start and end repaint them.
const sessions = createStateAtom                     (new Set());
export const replySessionsAtom = sessions.atom;
function openSession(context        , session         ) {
  compositions.set(context, session);
  if (!sessions.peek().has(context)) sessions.set(new Set(compositions.keys()));
  return session;
}
function clearDisplaced(session                     ) {
  if (!session?.displaced) return;
  session.displaced.endTransfer();
  session.displaced = null;
}
function closeSession(context        ) {
  const session = compositions.get(context);
  clearDisplaced(session);
  savedCarets.delete(context);
  if (compositions.delete(context)) sessions.set(new Set(compositions.keys()));
}

// Active mounted reply views, subscribed by keys that depend on view options (`↑`).

const views = createStateAtom                   (new Set());
const available = (composition                                ) =>
  !!composition &&
  [...views.peek()].some((view) => view.composition === composition) &&
  composition.controls.input.isConnected;

function saveCaret(context        , input                               ) {
  const caret = readCaret(input ?? null);
  if (caret) savedCarets.set(context, caret);
  return caret;
}
function applyCaret(input            , caret              ) {
  if (caret && typeof input.setSelectionRange === "function")
    input.setSelectionRange(...caret);
}
function restoreCaret(context        , input            ) {
  applyCaret(input, savedCarets.get(context) ?? null);
}

function adopt(context        , composition             ) {
  const session = compositions.get(context);
  const switching = session?.owner !== composition;
  if (switching) session?.owner?.sync.cancelDictation();
  const caret = switching
    ? (readCaret(session?.owner?.controls.input ?? null) ??
      session?.displaced?.caret ??
      savedCarets.get(context) ??
      null)
    : null;
  if (caret) savedCarets.set(context, caret);
  if (session) {
    clearDisplaced(session);
    session.owner = composition;
  } else {
    openSession(context, { owner: composition, displaced: null });
  }
  applyCaret(composition.controls.input, caret);
  remember(composition);
}
function remember(composition             ) {
  const session = compositions.get(composition.context);
  if (!session || session.owner !== composition) return;
  saveCaret(composition.context, composition.controls.input);
  const editing = captureDraftEditing(composition.controls.input);
  if (editing) session.editing = editing;
}
const compositionOf = (node                            ) => {
  if (!node) return undefined;
  const direct = compositionByNode.get(node);
  if (direct) return direct;
  const row = closestAcross(node, SAY_ROW);
  return row ? compositionByNode.get(row) : undefined;
};
export const replyDraftContext = (node                ) =>
  compositionOf(node)?.context ?? null;
export const replyThreadKey = (node                ) =>
  compositionOf(node)?.key ?? null;

// Capture active or freshly-displaced reply sessions before a thread presentation pass,
// then restore any displaced session onto the current destination's freshly mounted
// `ReplyComposer` with its saved draft and caret.
export function holdReplyCompositions(
  threads                         ,
  realize


                              ,
) {
  const current = new Map(
    threads.map((thread) => [replyContext(threadKey(thread)), thread]),
  );
  const retained




      = [];
  const retired                      = [];
  for (const [context, session] of compositions) {
    const thread = current.get(context);
    if (!thread) {
      retired.push([context, session]);
      continue;
    }
    if (session.continuing) continue;
    const owner = session.owner;
    const displaced = session.displaced ?? null;
    if (!displaced && !owner?.controls.input.isConnected) continue;
    const editing =
      displaced?.editing ??
      (owner ? captureDraftEditing(owner.controls.input) : null) ??
      session.editing;
    if (!editing) continue;
    session.editing = editing;
    const intent = restrictUserIntent(
      retainUserIntent(),
      () => compositions.get(context) === session && draftEditingStands(editing),
    );
    retained.push({ context, session, intent, id: thread.id });
  }
  return async (restore                                    ) => {
    for (const [context, session] of retired)
      if (compositions.get(context) === session) endSession(context);
    const displaced = retained.filter(
      ({ session, intent }) =>
        !available(session.owner) && !session.continuing && intent(),
    );
    for (const { session } of displaced) session.continuing = true;
    try {
      await restore?.();
      for (const { context, session, intent, id } of displaced) {
        if (available(session.owner) || !intent()) continue;
        const destination = await realize(id, intent);
        if (!intent.available()) continue;
        const replacement =
          compositionOf(destination) ??
          compositionOf(destination?.querySelector(SAY_ROW));
        if (replacement && drawn(replacement.controls.input))
          adopt(context, replacement);
      }
    } finally {
      for (const { session } of displaced) {
        session.continuing = false;
        clearDisplaced(session);
      }
    }
  };
}

// Revision admission asks the owner about every active editing session, including one
// the user left by Tab. Persisted words alone do not create a session.
export const replyDraftsHold = (retains                                         ) =>
  [...compositions].some(
    ([context, session]) =>
      loadDraft(context) !== null && !retains(session.owner?.controls.input),
  );

function endSession(context        ) {
  const session = compositions.get(context);
  closeSession(context);
  return session;
}
function dismissContext(context        ) {
  const session = endSession(context);
  if (!session) return;
  session.owner?.sync.cancelDictation();
  session.owner?.changed();
}
export const dismissReply = (key        ) => dismissContext(replyContext(key));

const pressContext = (target                         ) => {
  const node = target instanceof Element ? target : null;
  const row = replyDraftContext(node);
  if (row !== null) return row;
  const thread = closestAcross(node, THREAD);
  return thread ? replyDraftContext(threadPart(thread, "reply")) : null;
};
onPressAway(
  ([node]) =>
    [...compositions.keys()].some((context) => context !== pressContext(node)),
  ([node], [from]) => {
    const kept = [pressContext(node), pressContext(from)];
    for (const context of [...compositions.keys()])
      if (!kept.includes(context)) dismissContext(context);
  },
);

export const dismissReplyAt = (node                ) => {
  const context = replyDraftContext(node);
  if (context !== null) dismissContext(context);
};

/** Record active reply draft carets and mark displaced reply controls as transferring
 *  before a surface retires or hands off a thread. Pure data only — no DOM node is
 *  moved or parked in hidden chrome. */
export function saveDisplacedReply(surface         ) {
  for (const [context, session] of compositions) {
    const owner = session.owner;
    if (!owner || !surface.contains(owner.row)) continue;
    const caret = saveCaret(context, owner.controls.input);
    const editing = captureDraftEditing(owner.controls.input) ?? session.editing;
    if (editing) session.editing = editing;
    const sendBtn = owner.controls.send;
    if (sendBtn) compositionByNode.set(sendBtn, owner);
    const at = focused(readAtom);
    const part                   = at && at === sendBtn ? "send" : "input";
    const source = owner.controls[part] ?? owner.controls.input;
    clearDisplaced(session);
    session.displaced = {
      context,
      key: owner.key,
      part,
      source,
      caret,
      editing,
      endTransfer: markTransferring(source),
    };
  }
}

// Resolve the corresponding reply control (`input` or `send`) in another view of the
// thread and restore the saved caret onto its freshly mounted editor.
export function replyControlDestination(node                ) {
  const composition = compositionOf(node);
  if (!composition) return null;
  const parts                                             = ["input", "send"];
  const part = parts.find((name) => composition.controls[name] === node);
  if (!part) return null;
  const caret =
    readCaret(composition.controls.input) ??
    compositions.get(composition.context)?.displaced?.caret ??
    savedCarets.get(composition.context) ??
    null;
  if (caret) savedCarets.set(composition.context, caret);
  return (thread                ) => {
    const target = compositionOf(thread?.querySelector(SAY_ROW));
    if (!target) return null;
    if (part === "input" && caret) {
      savedCarets.set(target.context, caret);
      applyCaret(target.controls.input, caret);
    }
    return target.controls[part];
  };
}

function sendReply(
  draftCtx        ,
  key        ,
  text        ,
  owns                                   ,
  actions                          ,
  back               ,
) {
  return sendMessage(
    draftCtx,
    owns,
    (attempt) => actions.reply(key, text, { attempt }),
    back,
  );
}

function wireReply(
  key        ,
  row                ,
  input            ,
  commands               ,
  options            ,
) {
  input.setAttribute("data-lf-voice", "leaf");
  const draftCtx = replyContext(key);
  input.value = loadDraft(draftCtx)?.text ?? "";
  let composition                         ;
  const box = () => composition?.binding?.box ?? options;
  const read = (cell                     ) =>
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
    send: (...args) => composition?.send?.(...args),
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
  const made              = {
    context: draftCtx,
    key,
    row,
    controls: {
      input,
      get send() {
        const btn = sync.button();
        if (btn) compositionByNode.set(btn, made);
        return btn;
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
  compositionByNode.set(row, made);
  compositionByNode.set(input, made);
  sync();
  return made;
}

function beginIn(composition             ) {
  adopt(composition.context, composition);
  composition.changed();
}
export const beginReplyAt = (node                ) => {
  const composition = compositionOf(node);
  if (composition?.binding) beginIn(composition);
};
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

function attach(composition             , binding         ) {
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
    const back = () =>
      controls.input.isConnected && composition.binding?.landInThread(controls.input);
    if (!sendReply(context, composition.key, raw, owns, actions, back)) {
      shrink.cancel();
      return;
    }
    savedCarets.delete(context);
    landSent(controls.input);
    if (sent) return sent();
    land();
  };
  const attached = { composition, binding };
  views.set(new Set([...views.peek(), attached]));
  const begin = () => beginIn(composition);
  const trackCaret = () => saveCaret(context, controls.input);
  sync.load(loadDraft(context)?.text ?? "");
  if (compositions.has(context)) restoreCaret(context, controls.input);
  const stopMirror = mirrorDraft(controls.input, sync, context, {
    retained: true,
    mirrored: true,
    onChange: (value) => {
      if (value === null && !draftHasContent(context)) dismissContext(context);
      remember(composition);
      composition.changed();
    },
  });
  controls.input.addEventListener("pointerdown", begin);
  controls.input.addEventListener("input", shrink.cancel);
  controls.input.addEventListener("keyup", trackCaret);
  controls.input.addEventListener("pointerup", trackCaret);
  controls.input.addEventListener("blur", trackCaret);
  return () => {
    saveCaret(context, controls.input);
    shrink.cancel();
    sync.cancelDictation();
    stopMirror();
    controls.input.removeEventListener("pointerdown", begin);
    controls.input.removeEventListener("input", shrink.cancel);
    controls.input.removeEventListener("keyup", trackCaret);
    controls.input.removeEventListener("pointerup", trackCaret);
    controls.input.removeEventListener("blur", trackCaret);
    composition.binding = null;
    composition.send = null;
    composition.playShrink = null;
    composition.cancelShrink = null;
    const session = compositions.get(context);
    if (session?.owner === composition) session.owner = null;
    views.set(new Set([...views.peek()].filter((view) => view !== attached)));
  };
}

export const replyCompositionHasDraft = (node                ) => {
  const ctx = replyDraftContext(node);
  return ctx ? loadDraft(ctx) !== null : null;
};

export const repliesTo = (editing                     , key        ) =>
  editing.has(replyContext(key));
export const replyIsEditing = (get          , key        ) =>
  repliesTo(get(sessions.atom), key);
export const standsOnPage = (
  thread              ,
  replies                     ,
  drafted                     ,
) =>
  !thread.resolved || repliesTo(replies, threadKey(thread)) || drafted.has(thread.id);

export async function restoreReplyEditing(
  editing                                        ,
  land                               ,
) {
  if (!editing?.mirrored || !draftEditingStands(editing)) return land();
  const context = editing.context;
  if (editing.selection) savedCarets.set(context, editing.selection);
  let session = compositions.get(context);
  if (!session) session = openSession(context, { owner: null, displaced: null });
  try {
    return await land();
  } finally {
    if (compositions.get(context) === session && !available(session.owner))
      closeSession(context);
  }
}














export function createReplyController(
  key        ,
  commands               ,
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
  }               = {},
)                  {
  const box             = {
    hint,
    hintParts,
    hintLead,
    enters,
    accessibleName,
    busy,
    closed,
    cornerAtRest,
  };
  const binding          = {
    ...commands,
    box,
    onChange,
    editLast,
    sent,
  };
  const controller                  = Equal.byReferenceUnsafe({
    key,
    context: replyContext(key),
    binding,
    current: null,
    get node() {
      return controller.current?.row ?? null;
    },
    get input() {
      return controller.current?.controls.input ?? null;
    },
    sync: () => controller.current?.sync(),
    cancelDictation: () => controller.current?.sync.cancelDictation(),
    playShrink: () => controller.current?.playShrink?.(),
    cancelShrink: () => controller.current?.cancelShrink?.(),
  });
  return controller;
}

function mountReplyRow(row                , controller                 ) {
  const input = offer(TEXT_FIELD);
  input.name = "reply";
  row.replaceChildren(input);
  const composition = wireReply(
    controller.key,
    row,
    input,
    controller.binding,
    controller.binding.box,
  );
  const detach = attach(composition, controller.binding);
  controller.current = composition;
  return () => {
    detach();
    if (controller.current === composition) controller.current = null;
  };
}

const ReplyControllerRef = strictRef                 (
  (value)                           => typeof value === "object" && value !== null,
);

const MountReplyComposer = Mount.make(
  "ReplyComposer.mount",
  { args: { controller: ReplyControllerRef }, beforeCommit: true },
  (row                , _args, changes) => {
    let unmount                      = null;
    return Stream.runForEach(changes, ({ controller }) =>
      Effect.sync(() => {
        unmount?.();
        unmount = mountReplyRow(row, controller);
      }),
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          unmount?.();
          unmount = null;
        }),
      ),
      Effect.as(Component.noop),
    );
  },
);

export const ReplyComposerProps = Schema.Struct({
  controller: ReplyControllerRef,
});


/** Effect UI reply composer rendered directly inside `ThreadCardView` (replacing
 *  `Adopt` + `.lf-reply-park`). Loads the shared draft and restores the saved caret on
 *  mount; saves caret and disposes listeners deterministically on unmount. */
export const ReplyComposer = Html.component({
  name: "ReplyComposer",
  props: ReplyComposerProps,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .class("lf-thread-reply lf-comment-box")
      .attr("data-lf-offer", "")
      .onMount(MountReplyComposer({ controller: h.props.controller })),
});

/** Standalone reply row for apart outlets (the floating panel's field and primary
 *  reader reply parts), sharing the exact same draft/caret mount lifecycle. */
export function createReplyView(
  key        ,
  commands               ,
  options               = {},
) {
  const controller = createReplyController(key, commands, options);
  const row = offer("div", "lf-thread-reply lf-comment-box");
  const unmount = mountReplyRow(row, controller);
  return {
    node: row,
    get input() {
      const input = controller.input;
      if (!input) throw new Error("Reply view input read after disposal");
      return input;
    },
    cancelDictation: controller.cancelDictation,
    playShrink: controller.playShrink,
    cancelShrink: controller.cancelShrink,
    sync: controller.sync,
    dispose: unmount,
  };
}
