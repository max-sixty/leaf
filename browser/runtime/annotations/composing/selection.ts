/* The selection composer: the comment box's draft on a passage, and the state its bar
   draws from.

   The comment box is the bar a selection or a chosen target raises, which the surface it
   stands on draws (comment-bar.js, `CommentBar`): floating beside its target, or in the
   outlet a widget offers for it (records/thread/outlets.js, `composerOutlet`). The box
   can change surface while the user types, and each surface draws a fresh bar, since
   Effect UI places a node only in the view that draws it and a widget draws its own
   outlet (the maintainer's pick). One bar stands at a time. What a move keeps lives in
   the comment's session (`session`): the box standing now, and as one goes, the words,
   caret and undo history its field held and whether the user was writing in it, which
   the next bar's field takes up, and the user with it (`standBox`). Text an input method
   is composing as the box moves stays as typed, and the user converts it again.

   The selection composer keeps its passage painted after an explicit Comment gesture
   moves focus into the field. Automatic passage selection leaves the native
   selection in place. Its `.lf-composer` wrapper draws nothing: seated in a widget it is
   `display: contents`, and floating it is the box holding what moves as the field
   changes size (annotation-chrome.css), and only the field's frame draws. Whether it is
   open (`composerOpenAtom`) the bar draws as `data-lf-open`; the shared response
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
   each bar's field is wired as the bar stands (`standBox`), once those owners exist. */
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { offerAction } from "../../lib/controls.js";
import { COMMENT_HINT } from "../../base/voice.js";

import {
  alike,
  clearDraft,
  commentContext,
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
import {
  cycledRow,
  hasRows,
  savedReadingSettled,
} from "../../dom/keyboard/bindings.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { onCurrentLocation, focusDestination, focused } from "../../dom/focus.js";
import { closeLayer } from "../../dom/focus-layers.js";
import { repaint } from "../../dom/repaint.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { applicationState } from "../../state/semantic-state.js";
import { bindQueuedWork } from "../../lib/queued-work.js";

import { elementById } from "../../readings/passages.js";

import { Notifications } from "../../transport/notifications.js";
import { sentDrawing } from "./drawing-record.js";
import { commitPoint } from "../../readings/pointed-place.js";
import { textField } from "./text-field.js";
import { Errors } from "../../transport/errors.js";
import { getService } from "../../base/document-context.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import { inChrome } from "../../base/ui-marks.js";
import { landSent } from "../../records/thread/landing.js";
import { anchorLabel } from "../../records/thread/messages.js";
import { composerOutlet } from "../../records/thread/outlets.js";
import { readAttachedMedia } from "../../records/media.js";
import { reactionAvailable } from "../../records/thread/actions.js";
import { reactionEmoji } from "../../state/registry.js";
import { PRESS, rowArrows } from "../../lib/keys.js";
import type { ComposerDraft } from "../../records/drafts.js";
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
import { wireInput } from "./input.js";
import type { DraftDrawing } from "../../../types/domain.js";
import type { ThreadDraft } from "../../records/thread/anchor-placement.js";
import type {
  HeldField,
  InputField,
  InputSync,
} from "../../records/composition-input.js";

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
/** The ids of the bar's Other responses and of the quote its field is described by,
 *  which only one bar stands at a time to wear (comment-bar.js). */
export const RESPONSE_OPTIONS = "lf-response-options";
export const COMPOSER_QUOTE = "lf-composer-quote";
type ComposerRecord = ComposerDraft & { text: string };
type ComposerFrame = SendFrame | null;
export type ComposerOptions = {
  setReact: (on: boolean) => unknown;
  designModeActive: (get?: AtomRead) => boolean;
  // The user coming into the comment's field, and leaving it (surface.js).
  fieldFocused: () => unknown;
  fieldBlurred: () => unknown;
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  anchorTravelAt: (anchor: Anchor | null) => Element | Range | null;
  fabAnchorAt: (get: AtomRead) => Anchor | null;
  fabHoldAt: () => string | null;
  fabPointAt: () => Element | null;
  fabFrameAt: () => ComposerFrame;
  fabPositioned: () => Promise<boolean>;
  beginFabFocus: () => FabFocusHandoff;
  endFabFocus: (handoff?: FabFocusHandoff | null) => unknown;
  landFabFocus: (
    handoff: FabFocusHandoff,
    anchor: Anchor | null,
    stands: () => boolean,
  ) => unknown;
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
// What the page's threads draw of the comment box (`composerDraft`): whether it is
// open, where it stands, what it is about and its drawing. Each is a state atom, which
// its readers follow: the threads' presenter and the keys whose rows it decides (this
// module syncs the box itself via `syncSuggestMode`). This module alone sets them. A stored draft read again,
// as another tab's write is, holds new objects for the same anchor and drawing, so
// those two compare by content (`alike`), and words alone change none of them.
const boxOpen = createStateAtom(false);
const pendingAnchor = createStateAtom<Anchor | null>(null, { equals: alike });
const pendingAbout = createStateAtom<"design" | null>(null);
const pendingDrawing = createStateAtom<DraftDrawing | null>(null, { equals: alike });
export const composerOpenAtom = boxOpen.atom;
export const composerAbout = (get: AtomRead) => get(pendingAbout.atom);
export const composerDraft = (get: AtomRead): ThreadDraft => ({
  open: get(boxOpen.atom),
  anchor: get(pendingAnchor.atom),
  about: get(pendingAbout.atom),
  drawing: get(pendingDrawing.atom),
});

// What the bar draws besides its draft (comment-bar.js), each a state atom its one
// writer sets: the target the bar stands for, open or not, which the response surface
// sets (surface.js), compared by content as the draft's anchor is; whether the draft
// suggests replacement text rather than comments, whether Suggest is offered, and
// whether Other responses stands open, which this module sets; the face the box rests with beside the target `c` would
// open it on (`restFab`), and the plane its target paints in, which the surface sets;
// and whether the margin raised its reactions for the target, which the reactions set
// (reactions.js).
export const barAnchor = createStateAtom<Anchor | null>(null, { equals: alike });
const suggesting = createStateAtom(false);
const suggestOffered = createStateAtom(false);
const optionsOpen = createStateAtom(false);
export const suggestingAtom = suggesting.atom;
export const suggestOfferedAtom = suggestOffered.atom;
export const optionsOpenAtom = optionsOpen.atom;
// Whether the bar offers reactions, once the page has them (reactions.js,
// `buildReactBar`).
export const barReactionsReady = createStateAtom(false);
// Whether the composer stands, once the response surface that acts for the bar has
// mounted (surface.js), so a surface draws no bar before something can act on it.
export const composerStands = createStateAtom(false);
// The outlets that turned the box away as it came to them (surface.js, `admits`), by
// the id each element wears, for as long as the box stays open on its target.
export const refusedSeats = createStateAtom<ReadonlySet<string>>(new Set());
/** The face the box rests with: the name of its target, the words of a draft kept
 *  there, and the keys that open it. */
export type BarRest = { label: string; words: string; key: string };
export const barRest = createStateAtom<BarRest | null>(null, { equals: alike });
export const barPlane = createStateAtom<"chrome" | "page" | null>(null);
export const barRaised = createStateAtom(false);

/** A bar's comment box as it stands (comment-bar.js, `ComposerField`): the bar, its
 *  field, the wiring this module gave the field, and Other responses' trigger, which
 *  stands in the field beside the words. */
export type ComposerBox = {
  readonly bar: HTMLElement;
  readonly input: InputField;
  readonly sync: InputSync;
  readonly trigger: HTMLElement;
};
// The comment's session: the box standing now, and what the box that went last held,
// which the next takes up: its words, caret and undo history (`held`), its whole draft,
// pictures included (`value`), and whether the user was writing in it (`writing`).
// The field marks the user writing as they come into it and lets go as they leave it
// for somewhere still on the page; a field a draw takes away, with the user in it,
// leaves the mark standing, since Chromium blurs a node it removes and other engines
// say nothing.
type ComposerSession = {
  box: ComposerBox | null;
  held: HeldField | null;
  value: string;
  writing: boolean;
};
const session = createStateAtom<ComposerSession>({
  box: null,
  held: null,
  value: "",
  writing: false,
});
/** The comment box standing now, read through `get`, or once (`standingBox`). */
export const commentBox = (get: AtomRead) => get(session.atom).box;
export const standingBox = () => session.peek().box;
/** The outlet the open comment box stands in, read through `get`: the one a widget
 *  offers for its target, where placement finds that target exactly
 *  (records/thread/outlets.js, `composerOutlet`), which draws the box; null where none
 *  does, and the box floats, or stands in the floating panel's row. */
export const commentSeatAtom = Atom.make((get) => {
  const anchor = get(boxOpen.atom) ? get(barAnchor.atom) : null;
  const offer = anchor
    ? composerOutlet(get, { anchor, about: get(pendingAbout.atom) })
    : null;
  return offer && !get(refusedSeats.atom).has(offer.outlet) ? offer : null;
}).pipe(Atom.withEquality(alike));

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
  fabHoldAt,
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
  const COMPOSER_KEY = commentContext("");
  // The comment's words and the field they are written in, as the box standing now holds
  // them (`session`). Every reading and change of the box goes through here, so a
  // moment with no box standing, as before the floating bar first stands or within the
  // draw that moves the box, reads and changes what the next box takes up.
  const box = () => session.peek().box;
  const syncComposer = {
    value: () => box()?.sync.value() ?? session.peek().value,
    load: (value: string) => {
      const standing = box();
      if (standing) standing.sync.load(value);
      else if (value !== session.peek().value)
        session.set({ ...session.peek(), held: null, value });
    },
    // The box takes up the draft it now stands on with a history of its own.
    arrive: () => {
      const standing = box();
      if (standing) standing.sync.arrive();
      else session.set({ ...session.peek(), held: null });
    },
    empty: (get: AtomRead) => {
      const { box: standing, value } = get(session.atom);
      return standing ? standing.sync.empty(get) : value === "";
    },
    hasMedia: () =>
      box()?.sync.hasMedia() ??
      readAttachedMedia(session.peek().value).paths.length > 0,
    addMedia: (images: readonly Blob[]) =>
      box()?.sync.addMedia(images) ?? Promise.resolve(false),
    cancelDictation: () => box()?.sync.cancelDictation(),
    composition: () => box()?.sync.composition() ?? null,
    // The box paints again where what its hint or name reads has changed.
    paint: () => box()?.sync(),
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
        open: get(boxOpen.atom) && ctx === at,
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
      pendingDrawing.set(drawing);
      saveComposerDraft();
      syncSuggestMode();
      return;
    }
    const record = composerRecord(ctx);
    if (!record) return;
    const { text, ...payload } = record;
    if (!text && !drawing) clearDraft(ctx);
    else saveDraft(ctx, text, { ...payload, drawing });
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
  // What the box holds that a user would miss, asked once. The complete draft, because a
  // attached image is in it and not in the field, plus a drawing, which stands beside the
  // words rather than in them. Three places ask: the send's own guard, the sentence a
  // hiding box says about what became of the words, and the word Escape's row shows. With
  // a spelling each, the one over the field alone would read a box holding a picture
  // and nothing else as empty.
  const holdsContent = (draft: string | null | undefined) =>
    Boolean(draft || pendingDrawing.peek());
  const composerHolds = (get: AtomRead = readAtom) =>
    !syncComposer.empty(get) || Boolean(get(pendingDrawing.atom));

  // The composer's suggest mode as the box says it: the offer of it and the button label
  // the bar draws (comment-bar.js), and the placeholder and send the box's wiring paints
  // from its hint, which `syncSuggestMode` asks for, so the four paths that set that state
  // (toggle, open, close, another tab's keystroke) can't each restate half of it.
  function syncSuggestMode() {
    syncComposer.paint();
    syncResponseOptions();
    repaint(); // the submit action says which of the two the box will do
  }
  // The field the user writes the comment in, where a box stands.
  const returnToField = () => {
    const input = box()?.input;
    if (input) focusDestination(input, "return");
  };
  function setSuggestionMode(suggest: boolean) {
    suggesting.set(Boolean(suggest));
    if (suggesting.peek() && syncComposer.hasMedia()) {
      suggesting.set(false);
      syncSuggestMode();
      getService(Errors).raiseError(
        "Remove attached images before suggesting replacement text",
      );
      returnToField();
      return;
    }
    // Entering suggestion mode seeds the box with the passage to edit in place.
    const quote = pendingAnchor.peek()?.quote;
    if (suggesting.peek() && !syncComposer.value() && quote)
      syncComposer.load((seededQuote = quote));
    syncSuggestMode();
    saveComposerDraft();
    returnToField();
  }

  // Which of Other responses stand, in their order, the reactions marked, which the bar
  // draws (comment-bar.js) and the box's keys read through `get`: Suggest, on a
  // passage's comment, which `syncResponseOptions` publishes, then the reactions, once the
  // page offers them (reactions.js, `buildReactBar`).
  const shownOptions = (get: AtomRead) => ({
    suggest: get(suggestOffered.atom),
    reactions: get(barReactionsReady.atom) ? reactionEmoji().length : 0,
  });
  const responseOptionsAreOpen = (get: AtomRead = readAtom) => get(optionsOpen.atom);
  const responseOptionsAvailable = (get: AtomRead = readAtom) => {
    const { suggest, reactions } = shownOptions(get);
    return suggest || reactions > 0;
  };
  // The options standing, each as the bar standing now draws it, in their order.
  const optionControls = () => [
    ...(box()?.bar.querySelectorAll<HTMLButtonElement>(
      ".lf-response-options .lf-response-action:not([hidden])",
    ) ?? []),
  ];
  const responseReactionButtons = () =>
    optionControls().filter((control) => control.classList.contains("lf-react"));
  // The option the user is on, read through `get`.
  const focusedResponseOption = (get: AtomRead) => {
    const at = focused(get);
    return at?.closest(".lf-response-options .lf-response-action") ?? null;
  };

  // The options stand whole around the ring, so a step says no position.
  function stepResponseOptions(binding: string) {
    const choices = optionControls();
    if (!hasRows(choices)) return;
    const backward = [rowArrows(choices[0])[0], "ArrowUp"].includes(binding);
    focusDestination(
      cycledRow(
        choices,
        choices.find((control) => control === focused(readAtom)),
        backward ? -1 : 1,
      ),
      "move",
    );
  }

  const focusResponseOption = (focus: "reaction" | "first") => {
    // The bar may place a frame or more later; a newer input meanwhile keeps the user
    // where it put them.
    const mayFocus = retainUserIntent();
    void fabPositioned().then((positioned) => {
      if (!positioned || !optionsOpen.peek()) return;
      const options = optionControls();
      const destination =
        focus === "reaction"
          ? options.find((control) => control.classList.contains("lf-react"))
          : options[0];
      if (destination) mayFocus.handoff(() => focusDestination(destination, "move"));
    });
  };

  // Other responses opening or closing, which the bar's popover follows
  // (comment-bar.js, `OptionsLayer`).
  function setResponseOptions(
    open: boolean,
    { focus = null }: { focus?: "reaction" | "first" | null } = {},
  ) {
    const next = Boolean(open && fabAnchorAt(readAtom) && responseOptionsAvailable());
    if (next === optionsOpen.peek()) {
      if (next && focus) focusResponseOption(focus);
      return next;
    }
    if (next) setReact(false);
    optionsOpen.set(next);
    if (next && focus) focusResponseOption(focus);
    return next;
  }

  // Whether Other responses would open on the bar's target, which its trigger and its
  // key say, read through `get`.
  const optionsAvailable = (get: AtomRead) => {
    const anchor = fabAnchorAt(get);
    return Boolean(
      anchor &&
      (reactionEmoji().length > 0 || (anchor.quote && !designModeActive(get))) &&
      responseOptionsAvailable(get),
    );
  };
  // The trigger in the field, which stands while any option does and takes a press
  // while they would open (comment-bar.js, `ComposerField`).
  const optionsTrigger = (get: AtomRead) => ({
    hidden: !responseOptionsAvailable(get),
    disabled: !optionsAvailable(get),
  });
  const toggleOptions = () =>
    setResponseOptions(!optionsOpen.peek(), { focus: "first" });

  function syncResponseOptions(anchor: Anchor | null = fabAnchorAt(readAtom)) {
    suggestOffered.set(
      Boolean(
        anchor?.quote &&
        !designModeActive() &&
        (!boxOpen.peek() || (!pendingAbout.peek() && !pendingDrawing.peek())),
      ),
    );
    if (optionsOpen.peek() && !responseOptionsAvailable()) setResponseOptions(false);
  }

  function resetResponseOptions() {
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
    // exact version. Said here rather than at each dismissal because every one of them — an
    // outside press, Escape, another target — leaves the same state, and
    // every path that discards the words empties the box before hiding it (leaveComposer),
    // so those stay silent. The notice offers the press that brings the draft back,
    // which is the whole of what the user needs from this moment.
    if (boxOpen.peek() && !open && composerHolds()) noticeDraftKept();
    // An explicit Comment gesture focuses the field and drops the native selection, so
    // the threads' mark then becomes the durable pointer to the quoted passage. Automatic
    // passage selection leaves both readings in place until the user enters the field.
    boxOpen.set(open);
    // A box put away is one the user writes in no more, so the next box that stands
    // takes no one with it, and the next opening judges each outlet afresh.
    if (!open && session.peek().writing)
      session.set({ ...session.peek(), writing: false });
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
  // It says whether the draft moved the box's anchor or its drawing.
  function adoptComposerDraft({
    anchor,
    revision,
    text,
    suggest,
    about,
    drawing,
  }: Omit<ComposerRecord, "format" | "touched">) {
    if (syncComposer.value() !== text) {
      syncComposer.load(text);
      seededQuote = "";
    }
    const retargeted = pendingAnchor.set(anchor);
    pendingRevision = revision;
    pendingAbout.set(about ?? null);
    const redrawn = pendingDrawing.set(drawing ?? null);
    suggesting.set(Boolean(suggest));
    return { retargeted, redrawn };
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
      if (seededQuote && syncComposer.value() === seededQuote) syncComposer.load("");
      seededQuote = "";
      composerEpoch += 1;
      // Another target's outlets judge the box afresh (surface.js, `admits`).
      if (refusedSeats.peek().size) refusedSeats.set(new Set());
      // Every passage keeps its own draft (records/drafts.js, `draftSubject`), so the box
      // takes up the one at the passage it opens on, whatever gesture opened it, and
      // the words it leaves stay with their passage, listed under Threads' Drafts.
      const leaves = boxOpen.peek() && composerHolds();
      syncComposer.load("");
      if (leaves) noticeDraftKept();
      const record = text ? null : composerRecord(ctx);
      storedDrawing = composerRecord(ctx)?.drawing ?? null;
      if (record) ({ text, suggest, about } = record);
    }
    adoptComposerDraft({
      anchor: anchor || null,
      revision,
      text: text || syncComposer.value(),
      suggest: suggest === undefined ? suggesting.peek() : suggest,
      about: about === undefined ? pendingAbout.peek() : about,
      drawing: previousCtx !== ctx ? storedDrawing : pendingDrawing.peek(),
    });
    const section = pendingAnchor.peek()?.section;
    const target = section ? elementById(section) : null;
    barPlane.set(target && inChrome(target) ? "chrome" : "page");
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
      landFabFocus(handoff, pendingAnchor.peek(), () => focusEpoch === composerEpoch);
    }
    watchComposer();
    // An automatically opened empty field has no draft to save; its first edit does.
    if (
      drawingSupplied &&
      !alike(composerRecord(ctx)?.drawing ?? null, pendingDrawing.peek())
    ) {
      saveComposerDraft();
      rememberWriting(box()?.input ?? null);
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
  function watchComposer() {
    composerWatch?.();
    composerWatch = watchDraft(
      composerCtx(pendingAnchor.peek()),
      (value) => {
        // Settled, not discarded. A send masks its generation and leaves the record
        // in place, because a refusal has to give the words back; discarding here would
        // tombstone them first and there would be nothing left to give.
        if (value === null) return settleComposer();
        const record = composerRecord(composerCtx(pendingAnchor.peek()));
        if (!record) return settleComposer();
        const typed = syncComposer.value() !== record.text;
        const { retargeted, redrawn } = adoptComposerDraft(record);
        if (retargeted && boxOpen.peek()) showFab(pendingAnchor.peek());
        // Another tab's change is the draft this box takes up, not a step it can take back.
        if (typed || redrawn) syncComposer.arrive();
        syncSuggestMode();
      },
      {
        input: box()?.input ?? null,
        box: () => syncComposer.composition()?.frame ?? null,
      },
    );
  }
  // Hiding keeps the draft and closing discards it, but the mark goes down with the box
  // either way: a marked passage with no composer on screen points at nothing.
  const hideComposer = () => showComposer(false);
  function leaveComposer(discard: boolean) {
    if (discard) clearDraft(composerCtx(pendingAnchor.peek())); // before the anchor goes: the key is the anchor
    composerWatch?.();
    composerWatch = null;
    syncComposer.load(""); // the whole draft, so an attached image does not outlive its send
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
    const kept = boxOpen.peek() && composerHolds();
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
    boxOpen.peek() && composerCtx(pendingAnchor.peek()) === ctx;
  registerDraftHost(COMPOSER_KEY, {
    destination: (ctx) => {
      const record = composerRecord(ctx);
      if (!record) return null;
      return {
        hasContent: Boolean(record.text || record.drawing),
        // A detached draft's destination is its native editor, not a guessed passage.
        // Arrival clears covering surfaces before this same field is materialized.
        where: anchorTravelAt(record.anchor) ?? box()?.input ?? document.body,
        input: () => (openOn(ctx) ? (box()?.input ?? null) : null),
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
    },
  });

  // A bar's field, wired as every comment box is: its hint, send and pictures follow the
  // draft's mode, and Other responses' trigger stands in the field beside its words. Its
  // dictation is the comment's, so it keeps listening as the box moves.
  const wire = (input: InputField, trigger: HTMLElement) =>
    wireInput(input, {
      hint: () =>
        suggesting.peek()
          ? "Replacement text"
          : pendingAbout.peek()
            ? "Comment on the interface…"
            : COMMENT_HINT,
      // What the box is about, as its bar names it (surface.js, `paintFab`).
      accessibleName: (get) => {
        const anchor = get(barAnchor.atom);
        const label = anchor
          ? anchorLabel(anchor, get(pendingAbout.atom)).replace(/^§\s*/, "")
          : "";
        return label ? `Comment on ${label}` : "Comment";
      },
      sends: () => (suggesting.peek() ? "suggest" : "comment"),
      allowsMedia: () =>
        suggesting.peek()
          ? "Images can be added to comments, not replacement text"
          : true,
      hasContent: holdsContent,
      save: saveComposerDraft,
      fieldNodes: [trigger],
      dictationKey: COMPOSER_KEY,
      drawing: {
        read: pendingDrawing.peek,
        target: () => drawingEdits.target(pendingAnchor.peek()),
        replace: (drawn) => drawingEdits.replace(pendingAnchor.peek(), drawn),
        undoStroke: () => drawingEdits.undoStroke(pendingAnchor.peek()),
        remove: () => drawingEdits.remove(pendingAnchor.peek()),
      },
      // The second send an outlet's hold offers (`fabHoldAt`), whose comment holds the
      // widget it is about while its thread is open. A suggestion and a drawing's
      // comment hold nothing (`$events`, comment).
      altLabel: () => (suggesting.peek() || pendingDrawing.peek() ? null : fabHoldAt()),
      send: async (_text, raw, owns, _typed, alternate) => {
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
              if (composerEpoch !== epoch || boxOpen.peek()) return;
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
        const revealSent = bindQueuedWork(
          (options: Parameters<typeof openPageThread>[1]) =>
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
      },
    });

  // A bar's comment box stands (comment-bar.js, `ComposerField`): its field takes up what
  // the comment holds as the last box went or as the one still standing holds it, its
  // words, caret and undo history included, and the user goes on writing in it where
  // they were writing in the last. A box standing open takes its place in `composer` as
  // it is wired, so its frame draws in the same task; one standing closed is wired out
  // of the page, and its bar places it as it first opens. What it gives back is the box
  // going, which leaves what the field holds for the next.
  function standBox(
    bar: HTMLElement,
    composer: HTMLElement | null,
  ): { box: ComposerBox; go: () => void } {
    const field = textField();
    field.name = "comment";
    const input: InputField = field;
    input.className = "lf-ui lf-response-control lf-fab-input";
    input.placeholder = COMMENT_HINT;
    input.setAttribute("data-lf-voice", "leaf");
    input.setAttribute("aria-label", "Comment");
    // The mark is a paint, and a paint is nothing to a screen reader. So what the box is
    // anchored to travels as the box's own description, announced on focus — which is
    // more than the visible quote ever said, since nothing pointed a user at it.
    input.setAttribute("aria-describedby", COMPOSER_QUOTE);
    const trigger = offerAction("symbol", "lf-response-trigger", "Other responses", {
      action: "more",
    });
    trigger.setAttribute("data-lf-disc", "");
    trigger.setAttribute("aria-controls", RESPONSE_OPTIONS);
    // The layer stack keeps it as the options open and close (dom/layer-stack.js).
    trigger.setAttribute("aria-expanded", "false");
    const options = bar.querySelector<HTMLElement>(`#${RESPONSE_OPTIONS}`);
    if (options) trigger.popoverTargetElement = options;
    const prior = session.peek();
    const from = prior.box;
    const held = from ? from.input.held : prior.held;
    input.value = from ? from.sync.value() : prior.value;
    composer?.append(input);
    const sync = wire(input, trigger);
    if (held && held.text === input.value) input.adopt?.(held);
    const made: ComposerBox = { bar, input, sync, trigger };
    const writing = prior.writing;
    session.set({ box: made, held: null, value: "", writing });
    const listening = new AbortController();
    const { signal } = listening;
    // Tab opens responses from the editor, outside a list item, where the editor takes
    // Tab to nest it; its control is the ⋯ in the field's corner.
    trigger.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        if (optionsAvailable(readAtom)) toggleOptions();
      },
      { signal },
    );
    input.addEventListener(
      "focus",
      () => {
        if (session.peek().box === made && !session.peek().writing)
          session.set({ ...session.peek(), writing: true });
        fieldFocused();
      },
      { signal },
    );
    input.addEventListener(
      "blur",
      () => {
        fieldBlurred();
        // A field a draw took away with the user in it is no field they left: the next
        // box takes them up (the header).
        queueMicrotask(() => {
          if (
            input.isConnected &&
            session.peek().box === made &&
            session.peek().writing
          )
            session.set({ ...session.peek(), writing: false });
        });
      },
      { signal },
    );
    // Its words are the draft the composer watches, so Resume writing and the drafts list
    // find them in this field now.
    if (composerWatch) watchComposer();
    // The user writing in the last box goes on writing in this one, once it stands where
    // they can.
    if (writing && boxOpen.peek()) {
      const epoch = composerEpoch;
      landFabFocus(
        beginFabFocus(),
        pendingAnchor.peek(),
        () => epoch === composerEpoch,
      );
    }
    return {
      box: made,
      go: () => {
        listening.abort();
        const now = session.peek();
        if (now.box !== made) return;
        session.set({
          box: null,
          held: input.held ?? null,
          value: sync.value(),
          writing: now.writing,
        });
      },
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
  const optionsClosed = () => setResponseOptions(false);

  function mount() {
    declareResponseOptionKeys();
    onCurrentLocation((node: Element | null) => {
      if (node && optionsOpen.peek() && !box()?.bar.contains(node))
        setResponseOptions(false);
    });
  }
  // The other-responses disclosure, over whatever the user is in while it stands open.
  // Its choices' keys apply only while focus is on one of them, so they stand ahead of
  // neither the field's exact send command nor native text entry; from anywhere in the
  // bar its Escape closes it. Tab is the browser's: it walks the field and the choices in
  // their order and on out of the bar, which closes them. Enter and Space press the
  // focused choice, as the browser presses a button.
  const RESPONSE_OPTIONS_TITLE = "With other responses open";
  const reactionDigits = () =>
    reactionEmoji()
      .slice(0, 9)
      .map((_, index) => String(index + 1));
  const responseOptionKeys = Atom.make((get): readonly KeyScope[] => {
    if (!responseOptionsAreOpen(get)) return [];
    const onChoice = focusedResponseOption(get) !== null;
    const { reactions } = shownOptions(get);
    const rows: KeyRow[] = [
      ...(onChoice
        ? [
            ...(reactions
              ? [
                  {
                    command: "response.reaction.choose",
                    keys: reactionDigits().slice(0, reactions),
                    label: reactions > 1 ? `1–${Math.min(reactions, 9)}` : "1",
                    description: reactionEmoji()
                      .slice(0, 9)
                      .map((emoji, index) => `${index + 1} ${emoji}`)
                      .join(", "),
                    title: "react",
                    does: !savedReadingSettled(get)
                      ? ("pending" as const)
                      : reactionAvailable(get)
                        ? ("runs" as const)
                        : ("unavailable" as const),
                  },
                ]
              : []),
            {
              command: "response.move",
              keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
              title: "move",
              repeat: true,
              does: "runs" as const,
            },
            {
              command: "response.activate",
              keys: PRESS,
              title: "choose",
              does: "browser" as const,
            },
          ]
        : []),
      {
        command: "response.close",
        keys: ["Escape"],
        title: "close",
        does: "runs",
      },
    ];
    return [
      {
        scope: "response options",
        title: RESPONSE_OPTIONS_TITLE,
        stands: "over",
        rows,
      },
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  function declareResponseOptionKeys() {
    declareKeys(responseOptionKeys, (row, _scope, binding) => {
      if (row.command === "response.reaction.choose")
        responseReactionButtons()[Number(binding) - 1]?.click();
      else if (row.command === "response.move") stepResponseOptions(binding ?? "");
      // Closing the other responses hands the user back to the bar they opened them
      // from.
      else
        closeLayer(
          () => setResponseOptions(false),
          () => {
            const bar = box()?.bar;
            const back = [box()?.input, bar?.querySelector(".lf-fab")].find((control) =>
              control?.checkVisibility(),
            );
            if (back) focusDestination(back, "return");
          },
        );
      sayRan(row, binding);
    });
  }

  return {
    box,
    standBox,
    // Whether the user writes in the box: in it now, or in the one a draw just took away.
    writing: () => session.peek().writing,
    composition: () => syncComposer.composition(),
    pendingComposer,
    draftDrawing,
    heldDrawings,
    setDraftDrawing,
    composerHolds,
    responseOptionsAreOpen,
    responseOptionsAvailable,
    optionsAvailable,
    optionsTrigger,
    toggleOptions,
    setResponseOptions,
    syncResponseOptions,
    resetResponseOptions,
    openComposer,
    openComposerWithMedia,
    hideComposer,
    leaveForThread,
    openDraft,
    pressComment,
    pressSuggest,
    optionsClosed,
    mount,
  };
}
