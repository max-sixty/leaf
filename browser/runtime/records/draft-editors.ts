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

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { randomId } from "../base/ids.js";
import { focusDestination, focused } from "../dom/focus.js";
import {
  followKeys,
  invalidate,
  invalidateKeys,
  invalidation,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import { drawn, holdsCaret, readCaret } from "../dom/focus-targets.js";
import { nameIn } from "./carry.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { nextRender, sizeObserver } from "../lib/frame-pass.js";
import { setScroll } from "../dom/arrivals.js";
import { elementById } from "../readings/passages.js";
import { CARET_KEYS, selectsAll } from "../dom/control-selectors.js";
import {
  activeDraftRecord,
  draftAtom,
  draftWidget,
  draftsAtom,
  keepWritingPlace,
  savedWritingSelection,
  updateWritingSelection,
} from "./drafts.js";
import type { Caret } from "../base/held-place.js";
import type { retainUserIntent } from "../dom/user-intent.js";
import type { FocusKey } from "./carry.js";
import type { DraftPayload } from "./drafts.js";
import { sameFields } from "../base/snapshot.js";

/** A draft's text field: a `leaf-text` (annotations/composing/text-field.js) or a textarea. */
export type DraftField = HTMLElement & { value: string };

export type EditorDestination = {
  where: Element | Range;
  input: () => DraftField | null;
  frame?: () => Element | null;
  close?: () => void;
  open?: () => void;
  present?: () => unknown;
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
  /** Destination for `arriveEditor` (used by the anchored comment box and `watchDraft({ resume })`). */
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
  input: DraftField | null;
  mirrored: boolean;
  resume: (() => EditorDestination | null) | null;
  closed: (get: AtomRead) => boolean;
  box: () => Element | null;
};

// Existing draft subscriptions own current editor identity and lifetime. A subscription
// follows the draft's reading (`draftAtom`): it hears active words, an optional
// submission payload and any words put ahead of the box's own, or null and no payload
// where the draft is settled or this document is sending it, at each change of the
// reading, its own box's saves included. Editor membership is mechanical: connected
// root editors recover by context, and reply mirrors land through their
// current thread owner. Unsubscribing retires that membership alongside the listener. A subscription also
// says whether its box takes words now (`closed`) and which box its words are written
// in (`box`), which a comment box answers as it registers (`registerDraftEditor`), so
// Resume writing and history ask the editor they reach.
//
// It does not run on subscribe, which is where this parts company with controller state. The
// draft a box opens with and the news that another tab changed one are different facts,
// and the boxes answer them differently: a draft editor opens on recovery at load and
// stays shut for a keystroke made elsewhere, because news arriving has no gesture behind
// it and so may move nothing.
const draftEditors = new Set<DraftEditor>();
const editorsByContext = new Map<string, Set<DraftEditor>>();
// The editors each field is the box of, the first to name it first, so a keystroke finds
// its editor by the field it was typed in rather than by asking every editor.
const editorsByField = new Map<Element, Set<DraftEditor>>();

const addTo = <K>(index: Map<K, Set<DraftEditor>>, key: K, editor: DraftEditor) => {
  const editors = index.get(key) ?? new Set();
  index.set(key, editors.add(editor));
};
const takeFrom = <K>(index: Map<K, Set<DraftEditor>>, key: K, editor: DraftEditor) => {
  const editors = index.get(key);
  editors?.delete(editor);
  if (editors && !editors.size) index.delete(key);
};

// Moves whenever a draft's box may have appeared or disappeared, so a reading that
// follows it asks `shownIn` again: when an editor registers or unregisters, when an
// editor's field changes size, as it does when its box opens, closes, is hidden with
// its view or leaves the document, and when a disclosure opens or closes, which hides
// or shows what it holds without resizing it. Editors registering and unregistering
// move it once, in the next frame's pass, before that frame paints: a box that moves
// from one surface to another goes from one and stands in the next within a task, and
// a reading between the two would say its draft was put away. Which editors a draft
// has moves at once (`editorsChanged`), as a key reads it the moment a box opens.
const boxesMoved = invalidation();
const editorsChanged = invalidation();
const fieldSizes = sizeObserver(() => invalidate(boxesMoved));
let registering: number | null = null;
const editorsMoved = () => {
  invalidate(editorsChanged);
  registering ??= nextRender(() => {
    registering = null;
    invalidate(boxesMoved);
  });
};
document.addEventListener("toggle", () => invalidate(boxesMoved), true);

function addEditor(editor: DraftEditor) {
  draftEditors.add(editor);
  addTo(editorsByContext, editor.ctx, editor);
  if (editor.input) {
    if (!editorsByField.has(editor.input)) fieldSizes.observe(editor.input);
    addTo(editorsByField, editor.input, editor);
    invalidateKeys([editor.input]);
  }
  editorsMoved();
}

function removeEditor(editor: DraftEditor) {
  draftEditors.delete(editor);
  takeFrom(editorsByContext, editor.ctx, editor);
  if (editor.input) {
    takeFrom(editorsByField, editor.input, editor);
    if (!editorsByField.has(editor.input)) fieldSizes.unobserve(editor.input);
    invalidateKeys([editor.input]);
  }
  editorsMoved();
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
  if (!(node instanceof Element)) return null;
  return editorsByField.get(node)?.values().next().value ?? null;
}
/** The draft the field `field` holds, read through `get` where one is given, which
 *  follows that field's editor registering and unregistering alone, so its cover
 *  follows an error about that draft to whichever field takes it up
 *  (transport/errors.js). */
export const draftIn = (field: Element, get?: AtomRead) => {
  if (get) followKeys(get, [field]);
  return editorForField(field)?.ctx ?? null;
};
/** `editorsForContext`, read through `get`, so a reading follows a box for `ctx` opening
 *  and closing. */
export const readEditorsForContext = (get: AtomRead, ctx: string) => {
  get(editorsChanged);
  return [...editorsForContext(ctx)];
};

// The box on screen that shows `ctx`'s words, or null where none does, read through
// `get` where one is given.
export function shownIn(ctx: string, get?: AtomRead) {
  get?.(boxesMoved);
  const views = editorsByContext.get(ctx);
  if (!views) return null;
  for (const view of views) {
    const input = view.input;
    if (input?.isConnected && input.checkVisibility()) return input;
  }
  return null;
}

/** Whether an editor's field shows, so it can take the user, read through `get`. */
export const fieldShows = (field: DraftField, get: AtomRead) => {
  get(boxesMoved);
  return Boolean(drawn(field));
};

// The drafts the user has put away: listed drafts (`draftsAtom`) that no open box
// shows. A box is open while it is in the document and rendered, even when scrolled
// out of the window. Leaf's grey draft marks show only these, so typing in a box marks
// nothing, and closing the box with words in it marks the draft: the icon's dot
// (panel/icon-press.js, `marks`), a thread's margin entry and a new comment's own entry
// (features/annotation-inventory.js). The draft the user is typing in counts as open
// without asking `shownIn`, whose style read would otherwise run in the task of the
// draft's first key; once focus leaves its field, the list asks again. A list holding
// the same drafts is the last one, so a box that opens or closes without putting a
// draft away or taking one out wakes no reader.
export const putAwayDraftsAtom = Atom.make((get) => {
  const drafts = get(draftsAtom);
  if (!drafts.length) return drafts;
  get(boxesMoved);
  const writing = writingEditor(get)?.ctx;
  return drafts.filter((draft) => draft.context !== writing && !shownIn(draft.context));
}).pipe(Atom.withEquality(sameFields));

// Reveal capabilities belong to each draft owner's registered `DraftHost`
// (`registerDraftHost`, or `watchDraft({ resume })`). Where no owner says more, a box
// watching the draft is where it resumes, so a widget's own field needs no `resume`.
// No editor node is stored as identity.
const prefixHosts = new Map<string, DraftHost>();
const LISTED_HOST = "";
export function findDraftHost(ctx: string): DraftHost | null {
  for (const [prefix, host] of prefixHosts) {
    if (prefix && ctx.startsWith(prefix)) return host;
  }
  const views = editorsByContext.get(ctx) ?? [];
  for (const view of views) {
    if (view.resume) return { destination: view.resume };
  }
  for (const { input, mirrored } of views) {
    if (input && !mirrored)
      return { destination: () => ({ where: input, input: () => input }) };
  }
  // A widget that draws no box for the draft now, as one whose form is shut, holds it.
  const widget = elementById(draftWidget(ctx));
  return widget && { destination: () => ({ where: widget, input: () => null }) };
}

const writingEditor = (get: AtomRead = readAtom) => editorForField(focused(get));
const keepWritingCaret = () => {
  const editor = writingEditor();
  if (editor) updateWritingSelection(editor.ctx, readCaret(editor.input));
};
const recordWriting = (ctx: string, input: DraftField | null) =>
  keepWritingPlace({
    context: ctx,
    selection: readCaret(input),
    generation: randomId(),
  });
/** Make the draft the field `input` writes, or the draft `ctx` where its box has yet to
 *  stand, the place Resume writing comes back to. */
export function rememberWriting(
  input: DraftField | null,
  ctx: string | null = editorForField(input)?.ctx ?? null,
) {
  if (ctx) recordWriting(ctx, input);
}
document.addEventListener("input", (event) => {
  for (const node of event.composedPath()) {
    const view = editorForField(node);
    if (view?.input) {
      recordWriting(view.ctx, view.input);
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

export function registerDraftHost(prefix: string, host: DraftHost) {
  // Availability can include an empty current editor.
  prefixHosts.set(prefix, host);
  return () => {
    if (prefixHosts.get(prefix) === host) prefixHosts.delete(prefix);
  };
}

// Fallback destination for a listed draft whose owner holds no box on the page
// (registered by panel/threads.ts), stored under `LISTED_HOST` so `findDraftHost`
// skips it and Resume writing still relocates boxless drafts into the page comment box.
export const registerListedDraftDestination = (
  destination: (ctx: string) => EditorDestination | null,
) => registerDraftHost(LISTED_HOST, { destination });
export function draftDestination(ctx: string): EditorDestination | null {
  const own = findDraftHost(ctx)?.destination?.(ctx) ?? null;
  return own?.frame ? own : (prefixHosts.get(LISTED_HOST)?.destination?.(ctx) ?? own);
}

// Whether the user stands on the frame `ctx` opens on, as the thread walk leaves them
// (`showDraft`), rather than in its editor: a draft box's frame, or its row in Threads
// where no box stands on the page. The walk puts it away once it has taken the user on
// to another stop (`closeDraft`), keeping its words, as `c` into a thread does.
export function standsOnDraft(ctx: string, get: AtomRead = readAtom) {
  const frame = draftDestination(ctx)?.frame?.();
  return Boolean(frame) && focused(get) === frame;
}
export const closeDraft = (ctx: string) => draftDestination(ctx)?.close?.();

// A subscription owns its editor's context and lifetime. A context's root editor is
// the box it is written in directly, which takes the caret back after a revision.
// Replies explicitly declare mirrors and land through their thread owner.
// A revision carries mechanical editing, never another copy of the draft's words.
export function captureDraftEditing(at: Element | null = focused(readAtom)) {
  const editor = editorForField(at);
  const input = editor?.input;
  if (!editor || !input || input !== at) return null;
  const scroll: [number, number] = [input.scrollLeft, input.scrollTop];
  return {
    input,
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
  at: Element | null = focused(readAtom),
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
    const frame = draftDestination(view.ctx)?.frame?.();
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
    Boolean(view.input?.checkVisibility({ visibilityProperty: true }));
  const placed = (view: DraftEditor) => view.input?.isConnected;
  const roots = [...(editorsByContext.get(editing.context) ?? [])].filter(
    (view) => !view.mirrored && (placed(view) || view.resume),
  );
  const editor = roots.find(shown) ?? roots.find(placed) ?? roots[0];
  if (!editor) return null;
  // A route may have no place to offer now, or no disclosure of its own to open. One
  // that opens may stand a box of its own as it does, as an lf-draft's route does.
  const open = shown(editor) ? null : editor.resume?.()?.open;
  if (open) handoff(open);
  if (shown(editor)) return editor.input;
  const opened = editorsByContext.get(editing.context) ?? [];
  return [...opened].find((view) => !view.mirrored && shown(view))?.input ?? null;
}

export function restoreDraftEditing(editing: DraftEditing, input: Element | null) {
  if (!draftEditingStands(editing)) return false;
  for (const editor of editorsByContext.get(editing.context) ?? []) {
    const field = editor.input;
    if (!field || field !== input) continue;
    if (
      !field.isConnected ||
      !field.checkVisibility() ||
      field.value !== editing.words ||
      focused(readAtom) !== field
    )
      return false;
    focusDestination(field, "return", { caret: editing.selection });
    const [left, top] = editing.scroll;
    setScroll(field, { left, top });
    return true;
  }
  return false;
}

type EditorOptions = {
  input?: DraftField | null;
  mirrored?: boolean;
  resume?: (() => EditorDestination | null) | null;
  closed?: (get: AtomRead) => boolean;
  box?: () => Element | null;
};
/** Stand the box `input`, or the place Resume writing can open one (`resume`), as an
 *  editor of the draft `ctx` until the function given back is called: the editors are
 *  what Resume writing, revision continuity, history and the drafts the user put away
 *  read (`shownIn`, `draftIn`, `findDraftHost`). Where `input` holds a caret and `ctx`
 *  has a saved selection for its active draft attempt, it starts there. A comment field
 *  registers its own editor as it stands (records/comment-field.js), and follows the
 *  draft's reading in its view. */
export function registerDraftEditor(
  ctx: string,
  {
    input = null,
    mirrored = false,
    resume = null,
    closed = () => false,
    box = () => null,
  }: EditorOptions,
) {
  if (input && holdsCaret(input)) {
    const left = savedWritingSelection(ctx);
    if (left) input.setSelectionRange(...left);
  }
  const editor = { ctx, input, mirrored, resume, closed, box };
  addEditor(editor);
  return () => removeEditor(editor);
}

export function watchDraft(
  ctx: string,
  callback: (value: string | null, payload?: DraftPayload, ahead?: string) => void,
  options: EditorOptions = {},
) {
  // An editor is a box the draft is written in, or a place Resume writing can open one.
  const unregister =
    options.input || options.resume ? registerDraftEditor(ctx, options) : null;
  // A view that throws is reported, and the code that changed the draft goes on.
  const stop = documentRuntime.registry.subscribe(draftAtom(ctx), (reading) => {
    const shown = reading?.sending ? null : reading;
    try {
      callback(shown?.text ?? null, shown?.payload, shown?.ahead);
    } catch (error) {
      reportError(error);
    }
  });
  return () => {
    stop();
    unregister?.();
  };
}
// Reply drafts are never pruned. A thread resolving is not a discard, so another
// tab's Resolve, or this tab accepting a suggestion whose action `resolves`,
// sweeps no unsent reply out of storage, which would lose words where the
// norm is that Cancel is the only discard. A thread a retraction reopens finds
// the draft where it was left.
