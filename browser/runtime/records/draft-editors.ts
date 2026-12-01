/* Live draft editors, `DraftHost` registration, writing-place input tracking, and
   mechanical editing continuity across revisions.

   One context has one shared generation. `watchDraft` mirrors every change into every
   live view. Ordinary disconnected inputs retire their subscription. Retained reply
   editors keep mirroring through candidate detachment; their presentation owner
   disposes the subscription when removal commits.

   An editor belongs to its existing draft subscription. A root editor has the context's
   one current connected destination; reply mirrors use the current Thread route
   instead. Revision continuity carries words, generation, caret and local scroll under
   that identity. It restores only the same active generation and only after the
   original input intent has landed the actual editor. A root editor the arriving
   document holds behind a disclosure, as the page comment card holds the page's box,
   is shown through the route its owner declares for Resume writing, since the user was
   writing in it when the revision came; no other hidden editor is opened by this
   mechanical handoff, and a newer edit is never overwritten by it. */

import { randomId } from "../base/ids.js";
import { focusDestination, focused } from "../dom/focus.js";
import { readCaret } from "../dom/focus-targets.js";
import { nameIn } from "./carry.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { setScroll } from "../dom/arrivals.js";
import { CARET_KEYS, selectsAll } from "../dom/control-selectors.js";
import {
  DRAFT_NEWS,
  HELD_WORDS,
  activeDraftRecord,
  currentWritingPlace,
  dropWritingPlace,
  keepWritingPlace,
  noticeDraftKept,
} from "./drafts.js";
import type { Caret } from "../base/held-place.js";
import type { retainUserIntent } from "../dom/user-intent.js";
import type { FocusKey } from "./carry.js";
import type { DraftNews, DraftPayload } from "./drafts.js";

/** A draft's text field: a `leaf-text` (annotations/composing/text-field.js) or a textarea. */
export type DraftField = HTMLElement & { value: string };
type InputSync = {
  load: (value: string) => void;
  closed: () => boolean;
  composition: () => { frame: Element };
};
export type EditorDestination = {
  where: Element | Range;
  input: () => DraftField | null;
  frame?: () => Element | null;
  close?: () => void;
  open?: () => void | (() => void);
  present?: () => unknown;
  hasContent?: boolean;
};
export type DraftRoute = {
  travel?: boolean;
  caret?: Caret;
  control?: FocusKey;
  intent?: ReturnType<typeof retainUserIntent>;
};
type DraftHost = {
  /** Whether this host currently holds a box for `ctx` on the shown document.
   * Defaults to true when omitted. */
  holds?: (ctx: string) => boolean;
  /** Destination for `arriveEditor` (used by composer and `watchDraft({ resume })`). */
  destination?: (ctx: string) => EditorDestination | null;
  /** Custom reveal route for hosts that own their own travel/opening (such as threads). */
  reveal?: (
    ctx: string,
    intent: ReturnType<typeof retainUserIntent>,
    route?: DraftRoute,
  ) => Promise<Element | null | undefined>;
};
export type DraftEditor = {
  ctx: string;
  input: DraftField | (() => DraftField | null);
  mirrored: boolean;
  resume: (() => EditorDestination | null) | null;
  closed: () => boolean;
  box: () => Element | null;
};

// Existing draft subscriptions own current editor identity and lifetime. The store
// supplies active words and an optional submission payload, or null and no payload
// for settlement. Editor membership is mechanical: connected root editors recover
// by context, and retained reply mirrors land through their current thread owner.
// Unsubscribing retires that membership alongside the listener. A subscription also
// says whether its box takes words now (`closed`) and which box its words are written
// in (`box`), which a wired box's wiring answers (`mirrorDraft`), so Resume writing and
// history ask the editor they reach.
//
// It does not run on subscribe, which is where this parts company with controller state. The
// draft a box opens with and the news that another tab changed one are different facts,
// and the boxes answer them differently: a draft editor opens on recovery at load and
// stays shut for a keystroke made elsewhere, because news arriving has no gesture behind
// it and so may move nothing.
const draftEditors = new Set<DraftEditor>();
const editorsByContext = new Map<string, Set<DraftEditor>>();

function addEditor(editor: DraftEditor) {
  draftEditors.add(editor);
  let byCtx = editorsByContext.get(editor.ctx);
  if (!byCtx) {
    byCtx = new Set();
    editorsByContext.set(editor.ctx, byCtx);
  }
  byCtx.add(editor);
}

function removeEditor(editor: DraftEditor) {
  draftEditors.delete(editor);
  const byCtx = editorsByContext.get(editor.ctx);
  if (byCtx) {
    byCtx.delete(editor);
    if (!byCtx.size) editorsByContext.delete(editor.ctx);
  }
}

export function firstEditorForContext(ctx: string): DraftEditor | null {
  return editorsByContext.get(ctx)?.values().next().value ?? null;
}

export function editorsForContext(ctx: string): Iterable<DraftEditor> {
  return editorsByContext.get(ctx) ?? [];
}

export function hasEditorsForContext(ctx: string): boolean {
  return editorsByContext.has(ctx);
}

function editorForField(node: EventTarget | null): DraftEditor | null {
  if (!node) return null;
  for (const view of draftEditors) {
    if (editorInput(view) === node) return view;
  }
  return null;
}

export const editorInput = (editor: DraftEditor) =>
  typeof editor.input === "function" ? editor.input() : editor.input;

// The box on screen that shows `ctx`'s words, or null where none does.
export function shownIn(ctx: string) {
  const views = editorsByContext.get(ctx);
  if (!views) return null;
  for (const view of views) {
    const input = editorInput(view);
    if (input?.isConnected && input.checkVisibility()) return input;
  }
  return null;
}

// Reveal capabilities belong to each draft owner's registered `DraftHost`
// (`registerDraftHost`, or `watchDraft({ resume })`). No editor node is stored as identity.
const prefixHosts = new Map<string, DraftHost>();
export function findDraftHost(ctx: string): DraftHost | null {
  for (const [prefix, host] of prefixHosts) {
    if (ctx.startsWith(prefix)) return host;
  }
  for (const view of editorsByContext.get(ctx) ?? []) {
    if (view.resume) return { destination: view.resume };
  }
  return null;
}

// Words put away, discarded or sent, leave nowhere to resume there: Resume writing goes
// back to the latest place still holding words, or a destination its owner can resume
// without words, as a drawing's composer.
export function forgetWritingPlace(ctx: string) {
  dropWritingPlace(ctx, (context) =>
    Boolean(findDraftHost(context)?.destination?.(context)?.hasContent),
  );
}

const writingEditor = () => editorForField(focused());
const keepWritingCaret = () => {
  const editor = writingEditor();
  const place = currentWritingPlace();
  if (editor && editor.ctx === place?.context)
    keepWritingPlace({ ...place, selection: readCaret(editorInput(editor)) });
};
const recordWriting = (editor: DraftEditor, input: DraftField | null) =>
  keepWritingPlace({
    context: editor.ctx,
    selection: readCaret(input),
    generation: randomId(),
  });
export function rememberWriting(input: DraftField | null) {
  const editor = editorForField(input);
  if (editor) recordWriting(editor, input);
}
document.addEventListener("input", (event) => {
  const path = event.composedPath();
  for (const view of draftEditors) {
    const input = editorInput(view);
    if (input !== null && path.includes(input)) {
      recordWriting(view, input);
      return;
    }
  }
});
// In capture, since a key typed in the editor stops at it (base/field-keys.js).
document.addEventListener(
  "keyup",
  (event) => {
    // The gesture's end, not `selectionchange`, which fires on every typed character and
    // every step of a drag: the place is stored once per gesture.
    if (CARET_KEYS.includes(event.key) || selectsAll(event)) keepWritingCaret();
  },
  true,
);
document.addEventListener("pointerup", keepWritingCaret);
// When bootstrap's early key hold finishes handing back words typed through a reload,
// announce "Draft kept" with Resume writing if those words aren't on screen in their box.
document.addEventListener(HELD_WORDS, (event) => {
  const ended = event instanceof CustomEvent ? event.detail : null;
  if (typeof ended === "string" && !shownIn(ended)) noticeDraftKept();
});

export function registerDraftHost(prefix: string, host: DraftHost) {
  // Availability can include an empty current editor. `destination().hasContent` tells
  // fallback selection whether its owner holds work beyond the shared draft's words.
  prefixHosts.set(prefix, host);
  return () => {
    if (prefixHosts.get(prefix) === host) prefixHosts.delete(prefix);
  };
}

// Whether the user stands on the box `ctx` is written in, as the thread walk leaves them
// (`showDraft`), rather than in its editor: only a draft whose host declares a destination
// with a `frame` has such a box. The walk puts the box away once it has taken the
// user on to another stop (`closeDraft`), keeping its words, as `c` into a thread does.
export function standsOnDraft(ctx: string) {
  const frame = findDraftHost(ctx)?.destination?.(ctx)?.frame?.();
  return Boolean(frame) && focused() === frame;
}
export const closeDraft = (ctx: string) =>
  findDraftHost(ctx)?.destination?.(ctx)?.close?.();

// A subscription owns its editor's context and lifetime. A context's root editor is
// the box it is written in directly, which takes the caret back after a revision.
// Replies explicitly declare mirrors and land through their thread owner.
// A revision carries mechanical editing, never another copy of the draft's words.
export function captureDraftEditing(at: Element | null = focused()) {
  const editor = editorForField(at);
  const input = editor && editorInput(editor);
  if (!editor || !input || input !== at) return null;
  const scroll: [number, number] = [input.scrollLeft, input.scrollTop];
  return {
    context: editor.ctx,
    mirrored: editor.mirrored,
    attempt: activeDraftRecord(editor.ctx)?.attempt,
    words: input.value,
    selection: readCaret(input),
    scroll,
  };
}

// The draft focus is on, as history keeps it for an entry the user left writing
// (history.js): its context, and the caret where focus is in its editor, or `box` where
// the user stands on the box it is written in, as a walk leaves them
// (`standsOnDraft`), or on a control inside it, as a drawing's Undo, which `control`
// names within the box (carry.js, `nameIn`). A reply's mirror is its thread's, which
// history names by the thread. The words stay in the drafts store, which brings them
// back with the box.
export function draftFocus(
  at: Element | null = focused(),
): { draft: string; caret?: Caret; box?: true; control?: FocusKey } | null {
  const editing = captureDraftEditing(at);
  if (editing && !editing.mirrored)
    return {
      draft: editing.context,
      ...(editing.selection && { caret: editing.selection }),
    };
  if (!at) return null;
  for (const view of draftEditors) {
    if (view.mirrored) continue;
    const box = view.box();
    if (!box || !renderedUnder(at, box)) continue;
    const frame = findDraftHost(view.ctx)?.destination?.(view.ctx)?.frame?.();
    return {
      draft: view.ctx,
      box: true,
      ...(at !== frame && { control: nameIn(box, at) }),
    };
  }
  return null;
}

type DraftEditing = NonNullable<ReturnType<typeof captureDraftEditing>>;
export const draftEditingStands = (editing: DraftEditing | null) =>
  editing !== null && activeDraftRecord(editing.context)?.attempt === editing.attempt;

// The root editor a revision hands the caret back to, shown first through its owner's
// Resume writing route when a disclosure holds it shut; `handoff` gates that showing on
// the user's intent. A root off the page counts when its owner's route places it there,
// as the page comment card places its box at its first open, and so does one whose
// owner has no box until that route builds it, as a closed document edit has none.
export function draftEditingDestination(
  editing: DraftEditing,
  handoff: (move: () => unknown) => unknown,
) {
  const shown = (view: DraftEditor) =>
    Boolean(editorInput(view)?.checkVisibility({ visibilityProperty: true }));
  const placed = (view: DraftEditor) => editorInput(view)?.isConnected;
  const roots = [...(editorsByContext.get(editing.context) ?? [])].filter(
    (view) => !view.mirrored && (placed(view) || view.resume),
  );
  const editor = roots.find(shown) ?? roots.find(placed) ?? roots[0];
  if (!editor) return null;
  // A route may have no place to offer now, or no disclosure of its own to open.
  const open = shown(editor) ? null : editor.resume?.()?.open;
  if (open) handoff(open);
  return shown(editor) ? editorInput(editor) : null;
}

export function restoreDraftEditing(editing: DraftEditing, input: Element | null) {
  if (!draftEditingStands(editing)) return false;
  for (const editor of editorsByContext.get(editing.context) ?? []) {
    const field = editorInput(editor);
    if (!field || field !== input) continue;
    if (
      !field.isConnected ||
      !field.checkVisibility() ||
      field.value !== editing.words ||
      focused() !== field
    )
      return false;
    focusDestination(field, "return", { caret: editing.selection });
    const [left, top] = editing.scroll;
    setScroll(field, { left, top });
    return true;
  }
  return false;
}

export function watchDraft(
  ctx: string,
  callback: (value: string | null, payload?: DraftPayload) => void,
  {
    input = null,
    mirrored = false,
    resume = null,
    closed = () => false,
    box = () => null,
  }: {
    input?: DraftField | (() => DraftField | null) | null;
    mirrored?: boolean;
    resume?: (() => EditorDestination | null) | null;
    closed?: () => boolean;
    box?: () => Element | null;
  } = {},
) {
  const editor = input && { ctx, input, mirrored, resume, closed, box };
  if (editor) addEditor(editor);
  const update = (ev: CustomEvent<DraftNews>) =>
    ev.detail.ctx === ctx && callback(ev.detail.value, ev.detail.payload);
  document.addEventListener(DRAFT_NEWS, update);
  return () => {
    document.removeEventListener(DRAFT_NEWS, update);
    if (editor) removeEditor(editor);
  };
}
// News of every draft whose context starts with `prefix`, for a reader of a whole kind
// of draft rather than one box's.
export function watchDrafts(prefix: string, callback: (ctx: string) => void) {
  const update = (ev: CustomEvent<DraftNews>) =>
    ev.detail.ctx.startsWith(prefix) && callback(ev.detail.ctx);
  document.addEventListener(DRAFT_NEWS, update);
  return () => document.removeEventListener(DRAFT_NEWS, update);
}
// One box's view of one draft: sync.load() takes the complete durable value, splits the
// attached-media projection that is not exposed in the field back out of it, and makes
// the visible words, the media shelf, and the Send button agree. It leaves a value the
// box already holds alone, because writing .value on a focused box moves the caret to
// the end. The box grows to fit either way, sizing being the stylesheet's (wireInput).
//
// A retained editor remains a draft view during candidate detachment and receives
// concurrent draft changes before rollback reconnects it. Its owner explicitly disposes
// that lifetime on committed removal. Ordinary inputs retire on disconnection. The
// owner receives the original notification after hydration: null can mask a provisional
// send or report settlement, so its lifecycle reads canonical draft availability.
// `blank` answers what the box holds with no draft: nothing for a new message, and the
// message's own words for a rewrite of it.
export function mirrorDraft(
  ta: DraftField,
  sync: InputSync,
  ctx: string,
  {
    retained = false,
    mirrored = false,
    resume = null,
    onChange = () => {},
    blank = () => "",
  }: {
    retained?: boolean;
    mirrored?: boolean;
    resume?: (() => EditorDestination | null) | null;
    onChange?: (value: string | null) => void;
    blank?: () => string;
  } = {},
) {
  const off = watchDraft(
    ctx,
    (value) => {
      if (!retained && !ta.isConnected) return off();
      sync.load(value ?? blank());
      onChange(value);
    },
    {
      input: ta,
      mirrored,
      resume,
      closed: sync.closed,
      box: () => sync.composition().frame,
    },
  );
  return off;
}
// Reply drafts are never pruned. A thread resolving is not a discard, so another
// tab's Resolve, or this tab accepting a suggestion whose action `resolves`,
// sweeps no unsent reply out of storage, which would lose words where the
// norm is that Cancel is the only discard. A thread a retraction reopens finds
// the draft where it was left.
