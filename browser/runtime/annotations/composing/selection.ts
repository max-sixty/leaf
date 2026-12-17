/* The selection composer: the comment box's draft on a passage. It sets the state the
   bar draws from, which comment-bar.js keeps.

   The comment box is the bar a selection or a chosen target raises, which the surface it
   stands on draws (comment-bar.js, `CommentBar`): floating beside its target, or in the
   outlet a widget offers for it (records/thread/outlets.js, `composerOutlet`). The box
   can change surface while the user types, and each surface draws a fresh bar, since
   Effect UI places a node only in the view that draws it and a widget draws its own
   outlet (the maintainer's pick). One bar stands at a time (`commentBox`). The box's
   words are the draft of the passage it stands on, which the bar's field shows and
   writes (records/comment-field.js); what a move keeps besides lives in the comment's editing
   session (records/editor-sessions.js), which the composer keeps for the page's life,
   whatever passage the box stands on: the caret and undo history the box that went
   held, an image still uploading and a dictation, which the next bar's field takes up,
   and whether the user was writing in it, which takes them into that field
   (`standBox`). Text an input method is composing as the box moves stays as typed,
   and the user converts it again.

   The selection composer keeps its passage painted after an explicit Comment gesture
   moves focus into the field. Automatic passage selection leaves the native
   selection in place. Its `.lf-composer` wrapper draws nothing: seated in a widget it is
   `display: contents`, and floating it is the box holding what moves as the field
   changes size (annotation-chrome.css), and only the field's frame draws. Whether it is
   open (`composerOpen`) the bar draws as `data-lf-open`; the shared response
   stylesheet derives its field and bar's visible shape from that and the surface's
   target-only state.
   Reopening the same passage resumes its words, seed, and modes; omitted modes
   initialize only a new passage, while explicit options restore a stored record.
   `openComposer`'s `focus` option decides focus independently. Outside clicks and
   Escape hide without discarding words. A successful send settles only the submitted draft generation.

   A hidden draft is news and a place: hiding one that still holds words, or moving the
   box off it to another passage or a thread, says so once, and Resume writing or its
   row under Threads' Drafts brings its editor back. A refused send reopens its box with the
   words while the user has done nothing since Send. Startup reopens a stored composer
   record through `openDraft`. Every path that discards words empties
   the box first, so those hide silently.

   The response surface (annotations/composing/surface.js) constructs the command owner
   with its bar's commands and boot's travel, delivery, and repaint capabilities.
   Importing this module exposes only the state the bar draws and live draft readings;
   each bar's field stands as the bar draws it (`standBox`), once those owners exist. */
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";

import {
  alike,
  clearDraft,
  composerCtx,
  composerPayload,
  draftContexts,
  draftsAtom,
  isComposerDraft,
  loadDraft,
  noticeDraftKept,
  saveDraft,
} from "../../records/drafts.js";
import {
  registerDraftHost,
  rememberWriting,
  watchDraft,
} from "../../records/draft-editors.js";
import { sendMessage } from "../../records/draft-delivery.js";

import { pageSelection } from "./capture.js";
import { anchorForRange } from "../../readings/anchor-resolution.js";
import { THREAD } from "../../records/thread/selectors.js";
import { currentLocationIn } from "../../dom/focus.js";
import { repaint } from "../../dom/repaint.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { applicationState } from "../../state/semantic-state.js";
import { bindQueuedWork } from "../../lib/queued-work.js";

import { Notifications } from "../../transport/notifications.js";
import { sentDrawing } from "./drawing-record.js";
import { commitPoint } from "../../readings/pointed-place.js";
import { Errors } from "../../transport/errors.js";
import { getService } from "../../base/document-context.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { landSent } from "../../records/thread/landing.js";
import type { ComposerDraft } from "../../records/drafts.js";
import type { OptionsOpen } from "./comment-bar.js";
import type { EventMap } from "../../../types/contract.js";
import type {
  SendFrame,
  createThreadDestinations,
} from "../../records/thread/destination.js";
import type { FabFocusHandoff } from "./surface.js";
import type {
  CreateComment,
  createThreadActions,
} from "../../records/thread/actions.js";
import { EditorSessions } from "../../records/editor-sessions.js";
import { readAttachedMedia } from "../../records/media.js";
import { counted } from "../../lib/words.js";
import { focusDestination } from "../../dom/focus.js";
import { holdsDraft } from "../../records/comment-field.js";
import {
  COMMENT_SESSION,
  composerOpen,
  composerOpened,
  optionsOpen,
  pendingAbout,
  pendingAnchor,
  pendingDrawing,
  refusedSeats,
  responseOffer,
  suggesting,
  suggestOffered,
} from "./comment-bar.js";
import type { DraftDrawing } from "../../../types/domain.js";
import type { InputField } from "../../records/editor-sessions.js";

// The comment field keeps Send or Dictate as its primary action. Other responses
// open in one anchored picker from a ⋯ in the field's corner, Tab, or e. The same
// picker follows the composer between the floating panel, a passage, and a widget
// outlet; opening it never changes the field's size or position.
//
// The ⋯ stands beside Dictate only while the field is empty, and the draft's first
// word takes its place, so the field spans the bar in every state and nothing moves
// as the user starts typing (response.css). Max chose this over a
// bordered button beside the field, which keeps part of the bar from the words
// and ends a sent card's message short of its Reply field, over hiding that button
// at the first key, which widens the field under the caret, and over no button at
// all, which leaves a mouse or finger no way to Suggest or a reaction. Rejected too: a
// ⋯ over the field's end, in the head row the floating frame reserves, which
// only the floating presentation has.

export type Anchor = NonNullable<EventMap["comment"]["anchor"]>;
type ComposerRecord = ComposerDraft & { text: string };
type ComposerFrame = SendFrame | null;
export type ComposerOptions = {
  setReact: (on: boolean) => unknown;
  designModeActive: () => boolean;
  // The user coming into the comment's field, and leaving it (surface.js).
  fieldFocused: () => unknown;
  fieldBlurred: () => unknown;
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  anchorTravelAt: (anchor: Anchor | null) => Element | Range | null;
  fabAnchorAt: (get: AtomRead) => Anchor | null;
  fabPointAt: () => Element | null;
  fabFrameAt: () => ComposerFrame;
  fabPositioned: () => Promise<boolean>;
  beginFabFocus: () => FabFocusHandoff;
  endFabFocus: (handoff?: FabFocusHandoff | null) => unknown;
  landFabFocus: (
    handoff: FabFocusHandoff,
    anchor: Anchor | null,
    stands: () => boolean,
  ) => Promise<boolean>;
  showFab: (
    anchor: Anchor | null,
    options?: { point?: Element | null | undefined; reveal?: boolean },
  ) => unknown;
  letGoOfFab: () => unknown;
  takeDownFab: () => () => unknown;
  createComment: (
    command: CreateComment,
  ) =>
    | NonNullable<
        ReturnType<ReturnType<typeof createThreadActions>["create"]>
      >["delivery"]
    | null;
  refreshThread: () => Promise<unknown>;
  drawingEdits: {
    target: (anchor: Anchor | null) => Element | null;
    replace: (anchor: Anchor | null, drawing: DraftDrawing | null) => unknown;
    undoStroke: (anchor: Anchor | null) => unknown;
    remove: (anchor: Anchor | null) => unknown;
  };
};

/** A bar's comment box as it stands (comment-bar.js, `StandBox`): the bar, its field's
 *  editor, and Other responses' trigger, which stands in the field beside the words. */
export type ComposerBox = {
  readonly bar: HTMLElement;
  readonly input: InputField;
  readonly trigger: HTMLElement;
};
// The comment box standing now, if one does.
const standing = createStateAtom<ComposerBox | null>(null);
/** The comment box standing now, read through `get`, or as it stands without one. */
export const commentBox = (get?: AtomRead) =>
  get ? get(standing.atom) : standing.peek();

// The words of the element a comment was pointed at, as the passage that finds them
// again once a re-render has replaced the element (readings/pointed-place.js); null for none.
function wordsOf(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const words = anchorForRange(range);
  return words?.quote?.trim() ? words : null;
}

export function createSelectionComposer({
  setReact,
  designModeActive,
  fieldFocused,
  fieldBlurred,
  openPageThread,
  anchorTravelAt,
  fabAnchorAt,
  fabPointAt,
  fabFrameAt,
  fabPositioned,
  beginFabFocus,
  endFabFocus,
  landFabFocus,
  showFab,
  letGoOfFab,
  takeDownFab,
  createComment,
  refreshThread,
  drawingEdits,
}: ComposerOptions) {
  const closeReactions = () => setReact(false);

  // What the open composer's comment is about: "design" for one opened in design mode, so
  // the anchor chosen there — a widget, a control, a runtime part — posts with the word
  // that says so. Decided at the open, where the anchor is, and carried with the draft: a
  // draft in the panel remains about design however the mode stands when it is sent.
  // The composer's draft is keyed by the passage it is on. Under one key — which is what it
  // was while a draft lived and died in one tab — two tabs composing on different passages
  // would each overwrite the other's words, so the key says which passage and the record
  // says the rest: the anchor and its capture revision (a later document still has to
  // say what the draft was about), the mode it was written in, and when it was last touched,
  // which is what picks the one to reopen at load. The key is the anchor's identity, so a
  // draft follows an identified subject across a data replacement as `sameAnchor` does;
  // reopened on the re-minted anchor, it posts that anchor, the rendering last aimed at.
  const COMPOSER_KEY = COMMENT_SESSION;
  // The comment's editing session, which the composer keeps for the page's life from
  // the first box it stands (`standBox`).
  const sessions = () => getService(EditorSessions);
  let keptSession: (() => void) | null = null;
  // The comment's words: the draft of the passage the box stands on, which the bar's
  // field shows and writes (records/comment-field.js), whether or not a box stands, so a moment
  // with no box, as within the draw that moves the box, reads what the next box shows.
  const composerDraftCtx = () => composerCtx(pendingAnchor.peek());
  const syncComposer = {
    value: () => loadDraft(composerDraftCtx())?.text ?? "",
    // The box takes up another draft with a history of its own: the dictation running
    // stops, an upload under way lands nowhere, and no field hands it the caret and
    // history of the draft that went (records/editor-sessions.js, `arrive`).
    arrive: () => sessions().arrive(COMPOSER_KEY),
    empty: (get: AtomRead) => !holdsDraft(get, composerCtx(get(pendingAnchor.atom))),
    hasMedia: () => readAttachedMedia(syncComposer.value()).paths.length > 0,
    // A capture's pictures upload in the comment's session, as a paste's do, unless the
    // draft suggests replacement text, which takes none.
    addMedia: (images: readonly Blob[]) => {
      if (!images.length) return Promise.resolve(false);
      if (suggesting.peek()) {
        getService(Errors).raiseError(
          "Images can be added to comments, not replacement text",
          { subject: composerDraftCtx() },
        );
        return Promise.resolve(false);
      }
      getService(Notifications).announce(
        images.length === 1 ? "Adding image…" : `Adding ${images.length} images…`,
      );
      return sessions().upload(COMPOSER_KEY, images);
    },
    cancelDictation: () => sessions().cancelDictation(COMPOSER_KEY),
    // The box standing now: its field's frame, and the seat that holds it.
    composition: () => {
      const input = commentBox()?.input;
      const frame = input?.closest<HTMLElement>(".lf-compose-seat");
      return input && frame
        ? { field: input.closest<HTMLElement>(".lf-compose-field"), frame }
        : null;
    },
  };
  let pendingRevision = applicationState.peek().document.revision;
  const composerDraftPayload = () =>
    composerPayload({
      anchor: pendingAnchor.peek(),
      revision: pendingRevision,
      suggest: suggesting.peek(),
      about: pendingAbout.peek(),
      drawing: pendingDrawing.peek(),
    });
  const saveComposerDraft = (text = syncComposer.value()) =>
    saveDraft(composerCtx(pendingAnchor.peek()), text, composerDraftPayload());
  // Words and their submission metadata belong to the shared draft generation.
  // The draft store parses and caches it once for every reader, including parked ink.
  const composerRecord = (ctx: string) => {
    const draft = loadDraft(ctx);
    return draft && isComposerDraft(draft.payload)
      ? { ...draft.payload, text: draft.text }
      : null;
  };
  // The drawing a passage's draft holds, whether or not its box is up: putting the box
  // away keeps the draft, strokes included.
  const draftDrawing = (anchor: Anchor | null) => {
    return composerRecord(composerCtx(anchor))?.drawing ?? null;
  };
  // Every passage's draft that holds a drawing, box up or not: each is ink the user drew
  // and has neither sent nor taken back, so the page shows all of it. `open` says the
  // composer stands on it now.
  function heldDrawings(get: AtomRead) {
    get(draftsAtom);
    const at = composerCtx(get(pendingAnchor.atom));
    const held = [];
    for (const ctx of draftContexts()) {
      if (!ctx.startsWith(COMPOSER_KEY)) continue;
      const record = composerRecord(ctx);
      const drawing = ctx === at ? get(pendingDrawing.atom) : record?.drawing;
      if (!record || !drawing) continue;
      held.push({
        anchor: record.anchor,
        drawing,
        open: get(composerOpen.atom) && ctx === at,
      });
    }
    return held;
  }
  // Replace the drawing a passage's draft holds, or take it off with null, leaving the
  // words. The composer on that passage, up or put away, holds the draft's
  // current reading, so it takes the change and saves it; any other draft is rewritten
  // where it is stored, and one left holding nothing is settled.
  function setDraftDrawing(anchor: Anchor | null, drawing: DraftDrawing | null) {
    const ctx = composerCtx(anchor);
    if (ctx === composerCtx(pendingAnchor.peek())) {
      const before = pendingDrawing.peek();
      pendingDrawing.set(drawing);
      saveComposerDraft();
      syncSuggestMode();
      if (!replayingDrawing && !alike(before, drawing))
        recordDrawing(anchor, before, drawing);
      return;
    }
    const record = composerRecord(ctx);
    if (!record) return;
    const { text, ...payload } = record;
    if (!text && !drawing) clearDraft(ctx);
    else saveDraft(ctx, text, { ...payload, drawing });
  }
  // ⌘Z and ⌘⇧Z walk the box's whole draft in the order it changed: each change to its
  // drawing, whichever control made it, a stroke, a press on the shelf or Draw mode's
  // undo, is a step in the history of the drawing's draft, in the field that shows it
  // or the next to (records/editor-sessions.js, `record`), as the stroke that opens the
  // box comes before its field stands; taking it back or redoing it puts the drawing as
  // it stood and says how many strokes it holds. A drawing another tab writes is where
  // the history stands rather than a step in it (`adoptComposerDraft`).
  let replayingDrawing = false;
  function recordDrawing(
    anchor: Anchor | null,
    before: DraftDrawing | null,
    after: DraftDrawing | null,
  ) {
    const put = (drawn: DraftDrawing | null) => {
      replayingDrawing = true;
      try {
        drawingEdits.replace(anchor, drawn);
      } finally {
        replayingDrawing = false;
      }
      const strokes = drawn?.strokes.length ?? 0;
      getService(Notifications).announce(
        strokes ? `Drawing, ${counted(strokes, "stroke")}.` : "No drawing.",
      );
    };
    sessions().record(
      COMPOSER_KEY,
      composerCtx(anchor),
      () => put(before),
      () => put(after),
    );
  }
  // An empty open box is not settled, but holds nothing to reopen. The newest draft
  // with words or ink stays recoverable even when its original passage is detached.
  function pendingComposer() {
    let best = null;
    for (const ctx of draftContexts()) {
      if (!ctx.startsWith(COMPOSER_KEY)) continue;
      const record = composerRecord(ctx);
      if ((record?.text || record?.drawing) && (!best || record.touched > best.touched))
        best = record;
    }
    return best;
  }
  let composerEpoch = 0;
  // What the box holds that a user would miss, asked once: the complete draft, because an
  // attached image is in it and not in the field, plus a drawing, which stands beside the
  // words rather than in them. The sentence a hiding box says about what became of the
  // words asks, and so does the word Escape's row shows; the field's own send asks its
  // draft and drawing alike (records/comment-field.js).
  const composerHolds = (get: AtomRead = readAtom) =>
    !syncComposer.empty(get) || Boolean(get(pendingDrawing.atom));

  // The composer's suggest mode as the box says it: the offer of it and the button label
  // the bar draws (comment-bar.js), and the placeholder and send the box's wiring paints
  // from its hint, which `syncSuggestMode` asks for, so the four paths that set that state
  // (toggle, open, close, another tab's keystroke) can't each restate half of it.
  function syncSuggestMode() {
    syncResponseOptions();
    repaint(); // the submit action says which of the two the box will do
  }
  function setSuggestionMode(suggest: boolean) {
    suggesting.set(Boolean(suggest));
    if (suggesting.peek() && syncComposer.hasMedia()) {
      suggesting.set(false);
      syncSuggestMode();
      getService(Errors).raiseError(
        "Remove attached images before suggesting replacement text",
      );
      return;
    }
    // Entering suggestion mode seeds the box with the passage to edit in place.
    const quote = pendingAnchor.peek()?.quote;
    const seeds = suggesting.peek() && !syncComposer.value() && quote;
    if (seeds) seededQuote = quote;
    syncSuggestMode();
    saveComposerDraft(seeds ? quote : syncComposer.value());
  }

  // Whether Other responses stand open, read through `get`.
  const responseOptionsAreOpen = (get: AtomRead = readAtom) =>
    get(optionsOpen.atom) !== null;

  // Other responses opening on the choice `focus` names, the first that stands or the
  // first reaction, by the input `method` names, or closing, which the bar's popover
  // follows (comment-bar.ts). While they stand open, their own `e` moves the user to the
  // first reaction.
  function setResponseOptions(
    open: boolean,
    { focus = "first", method = "keyboard" }: Partial<OptionsOpen> = {},
  ) {
    const next = open && responseOffer(readAtom).opens;
    if (next === responseOptionsAreOpen()) return next;
    if (next) setReact(false);
    optionsOpen.set(next ? { focus, method } : null);
    return next;
  }
  const closeResponseOptions = () => setResponseOptions(false);
  // Focus going somewhere outside Other responses, as the kit's popover reports it
  // (comment-bar.ts): they stay open while the user is in the bar, back in its field, and
  // close as focus leaves the bar. The close is the kit's focus-out, so it leaves the user
  // where focus went rather than handing them back to the field.
  const leaveResponseOptions = (get: AtomRead) => {
    if (!currentLocationIn(get, commentBox(get)?.bar ?? null)) closeResponseOptions();
  };

  const toggleOptions = (method: OptionsOpen["method"] = "keyboard") =>
    setResponseOptions(!responseOptionsAreOpen(), { method });

  function syncResponseOptions(anchor: Anchor | null = fabAnchorAt(readAtom)) {
    suggestOffered.set(
      Boolean(
        anchor?.quote &&
        !designModeActive() &&
        (!composerOpen.peek() || (!pendingAbout.peek() && !pendingDrawing.peek())),
      ),
    );
    if (responseOptionsAreOpen() && !responseOffer(readAtom).stands)
      setResponseOptions(false);
  }

  // Whether the composer is up, and the only thing that decides it. The stylesheet renders
  // this state; nothing reads it back, because the rendering has a third value the state
  // doesn't — display is "" before the first open, which is neither "block" nor "none", and
  // a guard testing for one of them ran on every mousedown in the page and swallowed the
  // click. The page's threads follow it (`composerDraft`), so the mark and the box are up
  // together.
  function showComposer(open: boolean) {
    if (!open) syncComposer.cancelDictation();
    // Hiding keeps the words and says so: a hide that says nothing lets a press on the
    // chrome take the box off screen with the user's sentence in it and leaves no sign the
    // sentence still exists — recoverable only by reselecting that exact passage on that
    // exact revision. Said here rather than at each dismissal because every one of them —
    // an outside press, Escape, another target — leaves the same state, and
    // every path that discards the words empties the box before hiding it (leaveComposer),
    // so those stay silent. The notice offers the press that brings the draft back,
    // which is the whole of what the user needs from this moment.
    if (composerOpen.peek() && !open && composerHolds()) noticeDraftKept();
    // An explicit Comment gesture focuses the field and drops the native selection, so
    // the threads' mark then becomes the durable pointer to the quoted passage. Automatic
    // passage selection leaves both readings in place until the user enters the field.
    // The field draws before the box stands open on it (comment-bar.js, `StandBox`).
    if (open) composerOpened.set(true);
    composerOpen.set(open);
    // A box put away is one the user writes in no more, so the next box that stands
    // takes no one with it, and the next opening judges each outlet afresh.
    if (!open) sessions().leave(COMPOSER_KEY);
    if (!open && refusedSeats.peek().size) refusedSeats.set(new Set());
    repaint();
  }

  // The quote suggestion mode auto-seeded, so reopening on a new anchor can tell
  // machine seed from user text: the seed belongs to its old anchor and is dropped;
  // user text stays with its passage.
  let seededQuote = "";
  // Every view adopts the complete draft here. A fresh capture supplies its own
  // anchor/revision while taking existing words and modes; Resume supplies the saved
  // pair. Mirroring another tab takes that same pair rather than only its new text.
  // It says whether the draft moved the box's anchor or its drawing, and whether it
  // changed anything the box holds. The box shows the words of the passage's draft
  // itself (records/comment-field.js); words other than those it showed are no seed.
  function adoptComposerDraft({
    anchor,
    revision,
    text,
    suggest,
    about,
    drawing,
  }: Omit<ComposerRecord, "format" | "touched">) {
    const typed = syncComposer.value() !== text;
    if (typed) seededQuote = "";
    const retargeted = pendingAnchor.set(anchor);
    const revised = pendingRevision !== revision;
    pendingRevision = revision;
    const reframed = pendingAbout.set(about ?? null);
    const redrawn = pendingDrawing.set(drawing ?? null);
    const remoded = suggesting.set(Boolean(suggest));
    const changed = typed || retargeted || revised || reframed || redrawn || remoded;
    return { retargeted, redrawn, changed };
  }
  // A new passage defaults to the mode current at the open — a composer opened in
  // design mode is about design — and a restored draft passes its saved modes. A pointing
  // gesture passes the row inside the target it landed on (`point`, readings/pointed-place.js),
  // or null; a route that names no point leaves the bar where it stands on this anchor.
  function openComposer(
    anchor: Anchor | null,
    text: string | null | undefined,
    {
      suggest = undefined,
      about = undefined,
      drawing = undefined,
      focus = true,
      point = undefined,
      revision = applicationState.peek().document.revision,
    }: {
      suggest?: boolean | undefined;
      about?: "design" | null | undefined;
      drawing?: DraftDrawing | null | undefined;
      focus?: boolean;
      point?: Element | null | undefined;
      revision?: number | null;
    } = {},
  ) {
    // The comment's session outlives each passage's box, from the first the composer
    // opens, so what one box hands the next is there as it stands.
    keptSession ??= sessions().keep(COMPOSER_KEY);
    closeReactions();
    const ctx = composerCtx(anchor || null);
    const previousCtx = composerCtx(pendingAnchor.peek());
    const drawingSupplied = drawing !== undefined;
    let storedDrawing = null;
    if (previousCtx !== ctx) {
      suggest = suggest === undefined ? false : suggest;
      about = about === undefined ? (designModeActive() ? "design" : null) : about;
      // The machine's untouched seed belongs to its passage. Resuming that passage
      // retains it; moving to another neither carries it nor mistakes it for user words.
      const seeded = Boolean(seededQuote) && syncComposer.value() === seededQuote;
      seededQuote = "";
      composerEpoch += 1;
      // Another target's outlets judge the box afresh (surface.js, `admits`).
      if (refusedSeats.peek().size) refusedSeats.set(new Set());
      // Every passage keeps its own draft (records/drafts.js, `draftSubject`), so the box
      // takes up the one at the passage it opens on, whatever gesture opened it, and
      // the words it leaves stay with their passage, listed under Threads' Drafts.
      if (composerOpen.peek() && !seeded && composerHolds()) noticeDraftKept();
      const record = text ? null : composerRecord(ctx);
      storedDrawing = composerRecord(ctx)?.drawing ?? null;
      if (record) ({ text, suggest, about } = record);
    }
    adoptComposerDraft({
      anchor: anchor || null,
      revision,
      text: text || (previousCtx !== ctx ? "" : syncComposer.value()),
      suggest: suggest === undefined ? suggesting.peek() : suggest,
      about: about === undefined ? pendingAbout.peek() : about,
      drawing: previousCtx !== ctx ? storedDrawing : pendingDrawing.peek(),
    });
    // The box takes up the passage's draft as it stands, and its history starts there; a
    // drawing the gesture brings is a change to that draft, which the history holds.
    if (previousCtx !== ctx) syncComposer.arrive();
    if (drawingSupplied) pendingDrawing.set(drawing ?? null);
    // Chromium may collapse the native page Selection before dispatching the field's
    // focus event. Mark the handoff before showing the surface so that an intermediate
    // selectionchange cannot dismiss the durable passage this composer is opening on.
    const handoff = focus ? beginFabFocus() : null;
    if (!focus) endFabFocus();
    showComposer(true);
    showFab(anchor, { point, reveal: true });
    // The suggest mode renders against the bar once it stands on this anchor with the box
    // open: rendered before, its response choices would follow the bar's previous
    // anchor and flip as the bar arrived.
    syncSuggestMode();
    // The landing waits on the placement this open is about to ask for, so it is set up
    // after the surface is shown rather than against the previous anchor's placement.
    if (handoff) {
      const focusEpoch = composerEpoch;
      void landFabFocus(
        handoff,
        pendingAnchor.peek(),
        () => focusEpoch === composerEpoch,
      );
    }
    watchComposer();
    // An automatically opened empty field has no draft to save; its first edit does.
    const stood = composerRecord(ctx)?.drawing ?? null;
    if (drawingSupplied && !alike(stood, pendingDrawing.peek())) {
      // The stroke that opens the box is the draft's first change.
      recordDrawing(anchor || null, stood, pendingDrawing.peek());
      saveComposerDraft();
      // The box on the drawing's draft stands as the bar draws it, after this.
      rememberWriting(null, ctx);
    }
  }
  // A capture arrives with its passage and bytes together. Opening and attaching in one
  // synchronous turn binds delivery to that draft's arrival generation. Upload
  // completion cannot retarget the picture if the user moves this composer to another
  // passage.
  function openComposerWithMedia(
    anchor: Anchor | null,
    images: readonly Blob[],
    options: Parameters<typeof openComposer>[2] = {},
  ) {
    openComposer(anchor, "", options);
    return syncComposer.addMedia(images);
  }
  // The box is one view of the draft on this passage, and it follows the plain
  // boxes' rule with one thing of its own: the composer is chrome as well as a box, so a
  // draft settled in another tab — sent, or discarded — leaves it nothing to be open about
  // and it goes down. The subscription moves with the anchor, because the key does.
  let composerWatch: (() => void) | null = null;
  // The box opens on the draft it follows wherever its words come back, as a refusal
  // gives them back, so the draft has a place Resume writing opens it at (`resume`)
  // from the moment the box follows it, before its field draws.
  function watchComposer() {
    composerWatch?.();
    const ctx = composerCtx(pendingAnchor.peek());
    composerWatch = watchDraft(
      ctx,
      (value) => {
        // Settled, not discarded. A send masks its generation and leaves the record
        // in place, because a refusal has to give the words back; discarding here would
        // tombstone them first and there would be nothing left to give.
        if (value === null) return settleComposer();
        const record = composerRecord(composerCtx(pendingAnchor.peek()));
        if (!record) return settleComposer();
        const { retargeted, redrawn, changed } = adoptComposerDraft(record);
        // The box's own save comes back as its draft's reading, with nothing new in it.
        if (!changed) return;
        // Another tab's drawing is where the box's history stands, not a step in it;
        // its words start the history afresh as the box shows them (records/comment-field.js).
        if (redrawn) syncComposer.arrive();
        if (retargeted && composerOpen.peek()) showFab(pendingAnchor.peek());
        syncSuggestMode();
      },
      { resume: () => composerDestination(ctx) },
    );
  }
  // Hiding keeps the draft and closing discards it, but the mark goes down with the box
  // either way: a marked passage with no composer on screen points at nothing.
  const hideComposer = () => showComposer(false);
  function leaveComposer(discard: boolean) {
    // The composer stops following its draft before discarding it. Otherwise it would
    // hear its own discard as a settlement (`settleComposer`) and let go of the bar
    // while this call is still taking it down.
    composerWatch?.();
    composerWatch = null;
    if (discard) clearDraft(composerCtx(pendingAnchor.peek())); // before the anchor goes: the key is the anchor
    seededQuote = "";
    suggesting.set(false);
    pendingAnchor.set(null);
    pendingRevision = null;
    pendingAbout.set(null);
    pendingDrawing.set(null);
    syncComposer.arrive();
    syncSuggestMode(); // after the state it renders, which is now all of it
    hideComposer();
  }
  // `c` taking the user into a thread's reply leaves the composer's passage. Its draft
  // stays there (records/drafts.js, `draftSubject`), and the box going down says so where it
  // held words. Advancing the generation makes the detachment later than both a draft
  // watch and a send already in flight, so neither can reclaim the view when it settles.
  function leaveForThread() {
    if (!pendingAnchor.peek()) return;
    const kept = composerOpen.peek() && composerHolds();
    composerEpoch += 1;
    leaveComposer(false);
    showFab(null);
    if (kept) noticeDraftKept();
  }
  // This tab's send, while it settles the composer it sends from (`send` below).
  let sending: { letGo: (() => unknown) | null } | null = null;
  // The composer going down because its draft is spent rather than because the user
  // dropped it: the words are somewhere else now, or on their way back.
  function settleComposer() {
    leaveComposer(false);
    // A send lands the user itself, on the conversation it opens, so the bar it takes
    // down lets go of no one first. Letting go reads the page's reading place, which
    // the first read after a change measures across the whole page (readings/reading-place.js,
    // `runsIn`), only for the send to move the user on.
    if (sending) {
      sending.letGo = takeDownFab();
      return;
    }
    // Settlement may arrive after Escape has already started another keyboard gesture.
    // Move focus only when it still belongs to the field this settlement hid; showFab's
    // page return makes that distinction from a later focus elsewhere.
    letGoOfFab();
  }

  // The response bar's Comment action returns to this same compact field on the anchor
  // the bar is carrying. It remains a button only while the choices are visible.

  // The one place a stored composer record becomes an open box. Startup reopens the most
  // recently touched draft through it, and the address below returns to that same record
  // mid-session; two hand-written copies of "what a record means" would be free to drift
  // about the mode a draft was written in. A detached record retains its native editor
  // in the shared unanchored window posture; losing the passage never loses its words.
  function openDraft(record = pendingComposer(), { focus = true } = {}) {
    if (!record) return false;
    openComposer(record.anchor, record.text, { ...record, focus });
    return true;
  }

  // Whether the box stands open on the draft `ctx` names.
  const openOn = (ctx: string) =>
    composerOpen.peek() && composerCtx(pendingAnchor.peek()) === ctx;
  // Where Resume writing opens the box on the draft `ctx` names.
  function composerDestination(ctx: string) {
    const record = composerRecord(ctx);
    if (!record) return null;
    return {
      hasContent: Boolean(record.text || record.drawing),
      // A detached draft's destination is its native editor, not a guessed passage.
      // Arrival clears covering surfaces before this same field is materialized.
      where: anchorTravelAt(record.anchor) ?? commentBox()?.input ?? document.body,
      input: () => (openOn(ctx) ? (commentBox()?.input ?? null) : null),
      frame: () => (openOn(ctx) ? (syncComposer.composition()?.field ?? null) : null),
      close: () => {
        if (openOn(ctx)) leaveForThread();
      },
      open: () => {
        openDraft(composerRecord(ctx), { focus: false });
        const handoff = beginFabFocus();
        return () => endFabFocus(handoff);
      },
      present: fabPositioned,
    };
  }
  registerDraftHost(COMPOSER_KEY, { destination: composerDestination });

  // What the bar's field says and does (comment-bar.js, `field`): its words go to the
  // passage's draft as the user writes them, with its mode, anchor and drawing; its
  // shelf's drawing presses act on that draft's drawing, and taking the drawing off
  // returns the user to the words; and a send posts the comment, the second send's
  // holding the widget it is about while its thread is open (`fabHoldAt`). Its
  // dictation is the comment's, so it keeps listening as the box moves.
  const saveComment = (value: string) => saveComposerDraft(value);
  const undoStroke = () => {
    drawingEdits.undoStroke(pendingAnchor.peek());
    const input = commentBox()?.input;
    if (!pendingDrawing.peek() && input) focusDestination(input, "return");
  };
  const removeDrawing = () => drawingEdits.remove(pendingAnchor.peek());
  async function sendComment(raw: string, alternate: boolean) {
    const owns = () => syncComposer.value() === raw;
    const anchor = structuredClone(pendingAnchor.peek());
    const holds = alternate ? anchor?.section : null;
    const revision = pendingRevision;
    const ctx = composerCtx(anchor);
    const suggestion = suggesting.peek();
    const about = pendingAbout.peek();
    const held = pendingDrawing.peek();
    const drawing = held && sentDrawing(structuredClone(held));
    // The accepted comment becomes a thread, drawn as a card beside the passage unless
    // Threads is open. The new card stands where the field did (`origin`).
    const origin = fabFrameAt();
    const point = fabPointAt();
    const epoch = composerEpoch;
    const currentIntent = retainUserIntent();
    // A send that lands the user nowhere, its conversation unshown or a later
    // gesture taking over, lets them go from the bar it took down as the
    // settlement would have (`takeDownFab`).
    const settling: { letGo: (() => unknown) | null } = { letGo: null };
    sending = settling;
    const landElsewhere = () => settling.letGo?.();
    let sent: ReturnType<typeof sendMessage>;
    try {
      sent = sendMessage(
        ctx,
        () => composerCtx(pendingAnchor.peek()) === ctx && owns(),
        (attempt) => {
          // Kept under the attempt, which names the thread before and after the log
          // answers (`threadKey`), with the words that find the row again.
          if (point) commitPoint(attempt, point, wordsOf(point));
          const content = drawing
            ? raw
              ? { text: raw, drawing }
              : { drawing }
            : { text: raw };
          return createComment({
            ...content,
            revision,
            attempt,
            ...(anchor && { anchor }),
            ...(suggestion && { suggestion: true }),
            ...(about && { about }),
            ...(holds && { holds }),
          });
        },
        // A refusal withdraws the thread the send drew and hands the words back to
        // this passage's draft, and the user who has done nothing since back to its
        // box (records/draft-delivery.js, `sendMessage`), as the page comment card's does, unless
        // another passage's composer stands meanwhile.
        () => {
          if (composerEpoch !== epoch || composerOpen.peek()) return;
          const record = composerRecord(ctx);
          if (record) openDraft(record);
        },
      );
    } finally {
      sending = null;
    }
    if (!sent) return landElsewhere();
    // The thread the send starts is its acknowledgement. The hold says what its
    // press did beyond sending, and names the comment too, since it is the later
    // write to the live region and would otherwise be all a listener heard. What
    // being held means is the widget's to say, as it labelled the press.
    if (holds) getService(Notifications).notice("Held until resolved");
    const revealSent = bindQueuedWork((options: Parameters<typeof openPageThread>[1]) =>
      openPageThread(sent.id, options),
    );
    // The semantic publication is synchronous, while the retained thread list
    // commits its keyed DOM asynchronously. Wait for that presentation before
    // choosing the destination: otherwise an already-open panel can be asked to
    // focus a pending thread before the thread exists.
    await refreshThread();
    // A later draft or selection keeps its focus. The accepted comment still belongs
    // in an open panel, including when revealing it must widen the panel's filter.
    const revealAvailable = () =>
      composerEpoch === epoch && loadDraft(ctx) === null && !pageSelection();
    const mayReveal = () => revealAvailable() && currentIntent();
    const shouldReveal = mayReveal();
    // Land where any send leaves the user (`landSent`): on the conversation's
    // card or title, never back on its page target. A later
    // gesture may already have moved the user elsewhere while presentation was
    // settling.
    if (shouldReveal) {
      const destination = await revealSent({
        part: "thread",
        focus: true,
        travel: false,
        intent: restrictUserIntent(currentIntent, revealAvailable),
        origin,
      });
      const thread = destination && closestAcross(destination, THREAD);
      if (mayReveal() && thread) currentIntent.handoff(() => landSent(thread));
    }
    landElsewhere();
  }

  // A bar's comment box stands (comment-bar.js, `StandBox`): its field shows the
  // passage's draft, and, as it presents the comment's session, takes up the caret, undo
  // history, upload and dictation the last box held (records/editor-sessions.js),
  // which the composer keeps for the page's life; and the user goes on writing in it
  // where they were writing in the last. What it gives back is the box going.
  function standBox(made: ComposerBox) {
    const { input } = made;
    const writing = sessions().userIn(COMPOSER_KEY);
    standing.set(made);
    const listening = new AbortController();
    const { signal } = listening;
    input.addEventListener("focus", fieldFocused, { signal });
    input.addEventListener("blur", fieldBlurred, { signal });
    // The user writing in the last box goes on writing in this one, once it stands where
    // they can. A handoff that leaves them elsewhere, as one does once they act before it
    // lands, ends their writing here, so a later box takes no focus from where they went.
    if (writing && composerOpen.peek()) {
      const epoch = composerEpoch;
      void landFabFocus(
        beginFabFocus(),
        pendingAnchor.peek(),
        () => epoch === composerEpoch,
      ).then((landed) => {
        if (!landed && commentBox() === made) sessions().leave(COMPOSER_KEY);
      });
    }
    return () => {
      listening.abort();
      if (commentBox() === made) standing.set(null);
    };
  }

  // The bar's own presses (comment-bar.js): Comment opens the box on the target the bar
  // stands for, Suggest turns the draft to replacement text and back, and Other
  // responses closing as the platform closes a popover leaves them closed.
  const pressComment = () => {
    const anchor = fabAnchorAt(readAtom);
    if (anchor) openComposer(anchor, "");
  };
  const pressSuggest = () => {
    setResponseOptions(false);
    setSuggestionMode(!suggesting.peek());
  };

  // An outlet that turned the box away (surface.js, `admits`), which keeps it at its home
  // for as long as the box stays open on its target.
  const refuseSeat = (outlet: string) =>
    refusedSeats.set(new Set([...refusedSeats.peek(), outlet]));

  return {
    standBox,
    saveComment,
    sendComment,
    undoStroke,
    removeDrawing,
    refuseSeat,
    // Whether the user writes in the box: in it now, or in the one a draw just took away.
    writing: () => sessions().userIn(COMPOSER_KEY),
    composition: () => syncComposer.composition(),
    pendingComposer,
    draftDrawing,
    heldDrawings,
    setDraftDrawing,
    composerHolds,
    responseOptionsAreOpen,
    toggleOptions,
    setResponseOptions,
    syncResponseOptions,
    closeResponseOptions,
    leaveResponseOptions,
    openComposer,
    openComposerWithMedia,
    hideComposer,
    leaveForThread,
    openDraft,
    pressComment,
    pressSuggest,
  };
}
