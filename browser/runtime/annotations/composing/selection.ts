/* The selection composer: the response bar's field bound to a passage's draft.

   The selection composer keeps its passage painted after an explicit Comment gesture
   moves focus into the field. Automatic passage selection leaves the native
   selection in place. Its `.lf-composer` wrapper contributes state and draft machinery
   and draws nothing: seated in a widget it is `display: contents`, and floating it is
   the box holding what moves as the field changes size (annotation-chrome.css), and
   only the field's frame draws. `showComposer` states
   whether it is open through `data-lf-open`; the shared response stylesheet derives
   its field and bar's visible shape from that and the surface's target-only state.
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

   The response surface (annotations/composing/surface.js) constructs the command owner with its bar's
   commands and boot's travel, delivery, and repaint capabilities. Importing this module exposes only passive nodes and live draft
   readings. mount binds the field and its controls after those owners exist. */
import { signal } from "/vendor/signals-core.js";
import type { Signal } from "@preact/signals-core";
import { responseAction } from "../../dom/widget-elements.js";
import { el } from "../../lib/elements.js";
import { offerAction } from "../../lib/controls.js";
import { COMMENT_HINT } from "../../base/voice.js";
import { keeps, keepsHidden } from "../../lib/keeps.js";

import {
  clearDraft,
  commentContext,
  composerCtx,
  composerPayload,
  draftContexts,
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
import { keys, paintKeys } from "../../dom/keyboard/scopes.js";
import { showNativeLayer, closeNativeLayer } from "../../dom/keyboard/layer-stack.js";
import { pageScope } from "../../dom/keyboard/register.js";
import {
  cycledRow,
  hasRows,
  savedReadingSettled,
} from "../../dom/keyboard/bindings.js";
import { onCurrentLocation, focusDestination, focused } from "../../dom/focus.js";
import { takesLetters } from "../../dom/focus-targets.js";
import { closeLayer } from "../../dom/focus-layers.js";
import { repaint } from "../../dom/repaint.js";
import { restrictUserIntent, retainUserIntent } from "../../dom/user-intent.js";
import { applicationState } from "../../state/semantic-state.js";
import { bindQueuedWork } from "../../lib/queued-work.js";

import { elementById } from "../../readings/passages.js";

import { notice } from "../../transport/notifications.js";
import { sentDrawing } from "./drawing-record.js";
import { commitPoint } from "../../readings/pointed-place.js";
import { textField } from "./text-field.js";
import { raiseError } from "../../transport/errors.js";
import { isNativeLayer, closestAcross } from "../../lib/shadow-tree.js";
import { inChrome } from "../../base/ui-marks.js";
import { landSent } from "../../records/thread/landing.js";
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
import type { InputSync } from "../../records/composition-input.js";
import type { Command } from "../../dom/keyboard/bindings.js";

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
export const fabBar = el("div", "lf-ui lf-fab-bar lf-target-paint");
fabBar.dataset.lfRuntime = ""; // Leaf's own when seated in a widget (readings/passages.js, leafSurface)
fabBar.setAttribute("role", "group");
fabBar.setAttribute("aria-label", "Respond");
// A public part a theme restyles (`layer.chrome_restyle`), its ground inside it.
fabBar.setAttribute("part", "composer");
export const fabInput = textField();
fabInput.className = "lf-ui lf-response-control lf-fab-input";
fabInput.name = "comment";
fabInput.placeholder = COMMENT_HINT;
fabInput.setAttribute("data-lf-voice", "leaf");
fabInput.setAttribute("aria-label", "Comment");
const fab = responseAction(offerAction("response", "lf-fab"), {
  action: "comment",
  label: "Comment",
  behavior: "disclosure",
});
fab.id = "lf-comment-button";
// The field's face while the box rests (annotations/composing/surface.js, `restFab`). `c` is its
// keyboard route, and the box goes with the focus Tab would take to it, so Tab skips it.
export const fabRest = offerAction("response", "lf-fab-rest");
fabRest.tabIndex = -1;
export const fabOptions = el("span", "lf-response-options");
fabOptions.id = "lf-response-options";
fabOptions.popover = "auto";
fabOptions.setAttribute("role", "group");
fabOptions.setAttribute("aria-label", "Other responses");
const fabSuggest = responseAction(offerAction("response", "lf-fab-suggest"), {
  action: "suggest",
  label: "Suggest",
  collapse: true,
});
fabOptions.append(fabSuggest);
// It stands in the composer's field, which its frame holds beside the words (`fieldNodes`).
export const fabOptionsTrigger = offerAction(
  "symbol",
  "lf-response-trigger",
  "Other responses",
  { action: "more" },
);
fabOptionsTrigger.setAttribute("data-lf-disc", "");
fabOptionsTrigger.setAttribute("aria-controls", fabOptions.id);
// The layer stack keeps it as the options open and close (dom/keyboard/layer-stack.js).
fabOptionsTrigger.setAttribute("aria-expanded", "false");
fabOptionsTrigger.popoverTargetElement = fabOptions;
fabBar.append(fab, fabRest, fabOptions);

const composer = el("div", "lf-ui lf-composer");
composer.id = "lf-composer";
// Never shown: anchor paint, its one writer, fills it with the words the field's
// description reads (below). lf-ui on the element itself, not just on the composer
// around it: this is the only injected chrome carrying an id, and "which section is this
// in" is asked as `[id]:not(.lf-ui)` of the element rather than of its ancestors, so
// without the class it answers that question with itself.
export const composerQuote = el("blockquote", "lf-ui");
composerQuote.id = "lf-composer-quote";
composerQuote.hidden = true;
// The page-anchored composer is the extended Comment control itself. The hidden
// composer node keeps the draft's controls and quote description, while this field
// stays in the response bar and never jumps to a second box.
const composerInput = fabInput;
// The mark is a paint, and a paint is nothing to a screen reader. So what the box is anchored to travels as the box's own description,
// announced on focus — which is more than the visible quote ever said, since nothing
// pointed a user at it.
composerInput.setAttribute("aria-describedby", composerQuote.id);
// The field, and the shelf and controls `wireInput` gathers around it, wait outside the
// page until the composer first opens (`showComposer`), since a connected field builds
// its editor: a page whose composer never opens builds none. Everything that reads the
// field before then reads its words and draft, which it holds unconnected.
const composerField = document.createDocumentFragment();
composerField.append(composerInput);
composer.append(composerQuote);
fabBar.prepend(composer);

export type Anchor = NonNullable<EventMap["comment"]["anchor"]>;
type ComposerRecord = ComposerDraft & { text: string };
type ComposerFrame = SendFrame | null;
export type ComposerOptions = {
  setReact: (on: boolean) => unknown;
  designModeActive: () => boolean;
  openPageThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  anchorTravelAt: (anchor: Anchor | null) => Element | Range | null;
  fabAnchorAt: () => Anchor | null;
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
// What the page's threads draw of the composer (`composerDraft`): whether it is open,
// where it stands, what it is about and its drawing. Each is a signal the thread
// presenter's paint reads, so setting one repaints the threads; this module alone sets
// them. A stored draft read again holds new objects for the same anchor and drawing, so
// taking it up keeps the standing ones where they say the same (`adoptComposerDraft`),
// and another tab's words alone change none of them.
export const composerOpen = signal(false);
const pendingAnchor: Signal<Anchor | null> = signal(null);
export const pendingAbout: Signal<"design" | null> = signal(null);
const pendingDrawing: Signal<DraftDrawing | null> = signal(null);
export const composerDraft = (): ThreadDraft => ({
  open: composerOpen.value,
  anchor: pendingAnchor.value,
  about: pendingAbout.value,
  drawing: pendingDrawing.value,
});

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
  let syncComposer: InputSync;
  let pendingRevision = applicationState.read().document.revision;
  // The draft owns its mode; the response action and editor hint present it.
  let suggestionMode = false;
  const composerDraftPayload = () =>
    composerPayload({
      anchor: pendingAnchor.value,
      revision: pendingRevision,
      suggest: suggestionMode,
      about: pendingAbout.value,
      drawing: pendingDrawing.value,
    });
  const saveComposerDraft = (text = syncComposer.value()) =>
    saveDraft(composerCtx(pendingAnchor.value), text, composerDraftPayload());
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
  function heldDrawings() {
    const at = composerCtx(pendingAnchor.value);
    const held = [];
    for (const ctx of draftContexts()) {
      if (!ctx.startsWith(COMPOSER_KEY)) continue;
      const record = composerRecord(ctx);
      const drawing = ctx === at ? pendingDrawing.value : record?.drawing;
      if (!record || !drawing) continue;
      held.push({
        anchor: record.anchor,
        drawing,
        open: composerOpen.value && ctx === at,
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
    if (ctx === composerCtx(pendingAnchor.value)) {
      pendingDrawing.value = drawing;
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
    Boolean(draft || pendingDrawing.value);
  const composerHolds = () => holdsContent(syncComposer.value());

  // The composer's suggest-mode rendering — the offer of it, the button label and the
  // placeholder — derived from the current state in one place, so the four paths that
  // set that state (toggle, open, close, another tab's keystroke) can't each restate
  // half of it. The placeholder itself is wireInput's to paint, from the box's hint;
  // syncComposer asks for that paint.
  function syncSuggestMode() {
    const suggest = !suggestionMode;
    responseAction(fabSuggest, {
      action: suggest ? "suggest" : "comment",
      label: suggest ? "Suggest" : "Comment",
      collapse: true,
    });
    syncComposer();
    syncResponseOptions();
    repaint(); // the submit action says which of the two the box will do
  }
  function setSuggestionMode(suggest: boolean) {
    suggestionMode = Boolean(suggest);
    if (suggestionMode && syncComposer.hasMedia()) {
      suggestionMode = false;
      syncSuggestMode();
      raiseError("Remove attached images before suggesting replacement text");
      focusDestination(composerInput, "return");
      return;
    }
    // Entering suggestion mode seeds the box with the passage to edit in place.
    if (suggestionMode && !syncComposer.value() && pendingAnchor.value?.quote)
      syncComposer.load((seededQuote = pendingAnchor.value.quote));
    syncSuggestMode();
    saveComposerDraft();
    focusDestination(composerInput, "return");
  }

  let responseOptionsOpen = false;
  const availableResponseOptions = () => {
    const controls: NodeListOf<HTMLButtonElement> = fabOptions.querySelectorAll(
      ".lf-response-action:not([hidden])",
    );
    return [...controls];
  };

  const responseOptionsAreOpen = () => responseOptionsOpen;
  const responseOptionsAvailable = () => availableResponseOptions().length > 0;
  const responseOptionButtons = () =>
    availableResponseOptions().filter((control) => control.checkVisibility());
  const focusedResponseOption = () =>
    responseOptionButtons().find((control) => control === focused()) ?? null;
  const responseReactionButtons = () =>
    responseOptionButtons().filter((control) => control.classList.contains("lf-react"));

  // The options stand whole around the ring, so a step says no position.
  function stepResponseOptions(binding: string) {
    const choices = responseOptionButtons();
    if (!hasRows(choices)) return;
    const backward = [rowArrows(choices[0])[0], "ArrowUp"].includes(binding);
    focusDestination(
      cycledRow(
        choices,
        choices.find((control) => control === focused()),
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
      if (!positioned || !responseOptionsOpen) return;
      const options = responseOptionButtons();
      const destination =
        focus === "reaction"
          ? options.find((control) => control.classList.contains("lf-react"))
          : options[0];
      if (destination) mayFocus.handoff(() => focusDestination(destination, "move"));
      paintKeys();
    });
  };

  function setResponseOptions(
    open: boolean,
    { focus = null }: { focus?: "reaction" | "first" | null } = {},
  ) {
    const next = Boolean(open && fabAnchorAt() && responseOptionsAvailable());
    if (next === responseOptionsOpen) {
      if (next && focus) focusResponseOption(focus);
      return next;
    }
    if (next) setReact(false);
    responseOptionsOpen = next;
    if (next) showNativeLayer(fabOptions, { source: fabOptionsTrigger });
    else closeNativeLayer(fabOptions);
    if (next && focus) focusResponseOption(focus);
    paintKeys();
    return next;
  }

  function syncResponseOptions(anchor: Anchor | null = fabAnchorAt()) {
    keepsHidden(
      fabSuggest,
      !(
        anchor?.quote &&
        !designModeActive() &&
        (!composerOpen.value || (!pendingAbout.value && !pendingDrawing.value))
      ),
    );
    keepsHidden(fabOptionsTrigger, !responseOptionsAvailable());
    if (responseOptionsOpen && !responseOptionsAvailable()) setResponseOptions(false);
  }

  function resetResponseOptions() {
    setResponseOptions(false);
  }

  // Whether the composer is up, and the only thing that decides it. The stylesheet renders
  // this state; nothing reads it back, because the rendering has a third value the state
  // doesn't — display is "" before the first open, which is neither "block" nor "none", and
  // a guard testing for one of them ran on every mousedown in the page and swallowed the
  // click. Painting hangs off the same call, so the mark and the box are up together.
  function showComposer(open: boolean) {
    if (open && composerField.hasChildNodes()) composer.append(composerField);
    if (!open) syncComposer.cancelDictation();
    // Hiding keeps the words and says so: a hide that says nothing lets a press on the
    // chrome take the box off screen with the user's sentence in it and leaves no sign the
    // sentence still exists — recoverable only by reselecting that exact passage on that
    // exact version. Said here rather than at each dismissal because every one of them — an
    // outside press, Escape, another target — leaves the same state, and
    // every path that discards the words empties the box before hiding it (leaveComposer),
    // so those stay silent. The notice offers the press that brings the draft back,
    // which is the whole of what the user needs from this moment.
    if (composerOpen.value && !open && composerHolds()) noticeDraftKept();
    // The page's threads mark the passage while the box is open (`composerOpen`). An
    // explicit Comment gesture focuses the field and drops the native selection, so
    // this mark then becomes the durable pointer to the quoted passage. Automatic passage
    // selection leaves both readings in place until the user enters the field.
    composerOpen.value = open;
    // The wrapper contributes no card or box. Its field is the extended Comment
    // control inside the response bar; the other composer controls stay hidden there.
    composer.toggleAttribute("data-lf-open", open);
    repaint();
  }

  // The quote suggestion mode auto-seeded, so reopening on a new anchor can tell
  // machine seed from user text: the seed belongs to its old anchor and is dropped;
  // user text stays with its passage.
  let seededQuote = "";
  // Every view adopts the complete draft here. A fresh capture supplies its own
  // anchor/revision while taking existing words and modes; Resume supplies the saved
  // pair. Mirroring another tab takes that same pair rather than only its new text.
  // An anchor or drawing that says what the standing one says stays, so taking up a
  // draft repaints the page's threads only where it moves what they draw
  // (`pendingAnchor`). It says which of the two it moved.
  function adoptComposerDraft({
    anchor,
    revision,
    text,
    suggest,
    about,
    drawing,
  }: Omit<ComposerRecord, "format" | "touched">) {
    const retargeted = JSON.stringify(pendingAnchor.value) !== JSON.stringify(anchor);
    const redrawn =
      JSON.stringify(pendingDrawing.value) !== JSON.stringify(drawing ?? null);
    if (syncComposer.value() !== text) {
      syncComposer.load(text);
      seededQuote = "";
    }
    if (retargeted) pendingAnchor.value = anchor;
    pendingRevision = revision;
    pendingAbout.value = about ?? null;
    if (redrawn) pendingDrawing.value = drawing ?? null;
    suggestionMode = Boolean(suggest);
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
      revision = applicationState.read().document.revision,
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
    const previousCtx = composerCtx(pendingAnchor.value);
    const drawingSupplied = drawing !== undefined;
    let storedDrawing = null;
    if (previousCtx !== ctx) {
      suggest = suggest === undefined ? false : suggest;
      about = about === undefined ? (designModeActive() ? "design" : null) : about;
      // The machine's untouched seed belongs to its passage. Resuming that passage
      // retains it; moving to another neither carries it nor mistakes it for user words.
      if (seededQuote && composerInput.value === seededQuote) syncComposer.load("");
      seededQuote = "";
      composerEpoch += 1;
      // Every passage keeps its own draft (records/drafts.js, `draftSubject`), so the box
      // takes up the one at the passage it opens on, whatever gesture opened it, and
      // the words it leaves stay with their passage, listed under Threads' Drafts.
      const leaves = composerOpen.value && composerHolds();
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
      suggest: suggest === undefined ? suggestionMode : suggest,
      about: about === undefined ? pendingAbout.value : about,
      drawing: previousCtx !== ctx ? storedDrawing : pendingDrawing.value,
    });
    const target = pendingAnchor.value?.section
      ? elementById(pendingAnchor.value.section)
      : null;
    keeps(
      fabBar,
      "data-lf-paint-plane",
      target && inChrome(target) ? "chrome" : "page",
    );
    // The box takes up the passage's draft as it stands, and its history starts there; a
    // drawing the gesture brings is a change to that draft, which the history holds.
    if (previousCtx !== ctx) syncComposer.arrive();
    if (drawingSupplied) pendingDrawing.value = drawing ?? null;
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
      landFabFocus(handoff, pendingAnchor.value, () => focusEpoch === composerEpoch);
    }
    watchComposer();
    // An automatically opened empty field has no draft to save; its first edit does.
    if (
      drawingSupplied &&
      JSON.stringify(composerRecord(ctx)?.drawing ?? null) !==
        JSON.stringify(pendingDrawing.value)
    ) {
      saveComposerDraft();
      rememberWriting(composerInput);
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
      composerCtx(pendingAnchor.value),
      (value) => {
        // Settled, not discarded. A send masks its generation and leaves the record
        // in place, because a refusal has to give the words back; discarding here would
        // tombstone them first and there would be nothing left to give.
        if (value === null) return settleComposer();
        const record = composerRecord(composerCtx(pendingAnchor.value));
        if (!record) return settleComposer();
        const typed = syncComposer.value() !== record.text;
        const { retargeted, redrawn } = adoptComposerDraft(record);
        if (retargeted && composerOpen.value) showFab(pendingAnchor.value);
        // Another tab's change is the draft this box takes up, not a step it can take back.
        if (typed || redrawn) syncComposer.arrive();
        syncSuggestMode();
      },
      { input: fabInput, box: () => syncComposer.composition().frame },
    );
  }
  // Hiding keeps the draft and closing discards it, but the mark goes down with the box
  // either way: a marked passage with no composer on screen points at nothing.
  const hideComposer = () => showComposer(false);
  function leaveComposer(discard: boolean) {
    if (discard) clearDraft(composerCtx(pendingAnchor.value)); // before the anchor goes: the key is the anchor
    composerWatch?.();
    composerWatch = null;
    syncComposer.load(""); // the whole draft, so an attached image does not outlive its send
    seededQuote = "";
    suggestionMode = false;
    pendingAnchor.value = null;
    pendingRevision = null;
    pendingAbout.value = null;
    pendingDrawing.value = null;
    syncComposer.arrive();
    syncSuggestMode(); // after the state it renders, which is now all of it
    hideComposer();
  }
  // `c` taking the user into a thread's reply leaves the composer's passage. Its draft
  // stays there (records/drafts.js, `draftSubject`), and the box going down says so where it
  // held words. Advancing the generation makes the detachment later than both a draft
  // watch and a send already in flight, so neither can reclaim the view when it settles.
  function leaveForThread() {
    if (!pendingAnchor.value) return;
    const kept = composerOpen.value && composerHolds();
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

  registerDraftHost(COMPOSER_KEY, {
    destination: (ctx) => {
      const record = composerRecord(ctx);
      if (!record) return null;
      return {
        hasContent: Boolean(record.text || record.drawing),
        // A detached draft's destination is its native editor, not a guessed passage.
        // Arrival clears covering surfaces before this same field is materialized.
        where: anchorTravelAt(record.anchor) ?? composerInput,
        input: () =>
          composerOpen.value && composerCtx(pendingAnchor.value) === ctx
            ? composerInput
            : null,
        frame: () =>
          composerOpen.value && composerCtx(pendingAnchor.value) === ctx
            ? syncComposer.composition().field
            : null,
        close: () => {
          if (composerOpen.value && composerCtx(pendingAnchor.value) === ctx)
            leaveForThread();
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

  function mount() {
    declareResponseOptionKeys();
    syncComposer = wireInput(composerInput, {
      hint: () =>
        suggestionMode
          ? "Replacement text"
          : pendingAbout.value
            ? "About the layer"
            : COMMENT_HINT,
      sends: () => (suggestionMode ? "suggest" : "comment"),
      allowsMedia: () =>
        suggestionMode ? "Images can be added to comments, not replacement text" : true,
      hasContent: holdsContent,
      save: saveComposerDraft,
      // Other responses stands in the field, which the frame holds beside the words.
      fieldNodes: [fabOptionsTrigger],
      // The floating composer stands for the page's life, moving between its seats.
      lasting: true,
      drawing: {
        read: () => pendingDrawing.value,
        target: () => drawingEdits.target(pendingAnchor.value),
        replace: (drawn) => drawingEdits.replace(pendingAnchor.value, drawn),
        undoStroke: () => drawingEdits.undoStroke(pendingAnchor.value),
        remove: () => drawingEdits.remove(pendingAnchor.value),
      },
      // The second send an outlet's hold offers (`fabHoldAt`), whose comment holds the
      // widget it is about while its thread is open. A suggestion and a drawing's
      // comment hold nothing (`$events`, comment).
      altLabel: () => (suggestionMode || pendingDrawing.value ? null : fabHoldAt()),
      send: async (_text, raw, owns, _typed, alternate) => {
        const anchor = structuredClone(pendingAnchor.value);
        const holds = alternate ? anchor?.section : null;
        const revision = pendingRevision;
        const ctx = composerCtx(anchor);
        const suggestion = suggestionMode;
        const about = pendingAbout.value;
        const drawing =
          pendingDrawing.value && sentDrawing(structuredClone(pendingDrawing.value));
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
            () => composerCtx(pendingAnchor.value) === ctx && owns(),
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
              if (composerEpoch !== epoch || composerOpen.value) return;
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
        if (holds) notice("Held until resolved");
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
    fabSuggest.onclick = () => {
      setResponseOptions(false);
      setSuggestionMode(!suggestionMode);
    };
    fabOptions.addEventListener("toggle", () => {
      if (!isNativeLayer(fabOptions)) setResponseOptions(false);
    });
    onCurrentLocation((node: Element | null) => {
      if (node && responseOptionsOpen && !fabBar.contains(node))
        setResponseOptions(false);
    });
    fab.onclick = () => {
      if (!fabAnchorAt()) return;
      openComposer(fabAnchorAt(), "");
    };
  }
  // The other-responses disclosure. Its choices apply only while focus is inside them, so
  // they stand ahead of neither the field's exact send command nor native text entry. The
  // same rows are declared twice on purpose: once as a page scope, which answers while the
  // field itself holds focus, and once on the disclosure element, where the arrows move
  // through the choices themselves. Tab is the browser's: it walks the field and the
  // choices in their order and on out of the bar, which closes them.
  const RESPONSE_OPTIONS_TITLE = "With other responses open";
  const RESPONSE_REACTION: Command = {
    id: "response.reaction.choose",
    touch: false,
    ready: savedReadingSettled,
    keys: () =>
      reactionEmoji()
        .slice(0, 9)
        .map((_, index) => String(index + 1)),
    label: () => {
      const count = Math.min(reactionEmoji().length, 9);
      return count > 1 ? `1–${count}` : "1";
    },
    description: () =>
      reactionEmoji()
        .slice(0, 9)
        .map((emoji, index) => `${index + 1} ${emoji}`)
        .join(", "),
    title: "react",
    when: () =>
      reactionAvailable() &&
      !takesLetters(focused()) &&
      responseReactionButtons().length > 0,
    runKey: (binding: string) => responseReactionButtons()[+binding - 1]?.click(),
  };
  const RESPONSE_MOVE: Command = {
    id: "response.move",
    touch: false,
    keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
    title: "move",
    repeat: true,
    when: () => focusedResponseOption() !== null,
    runKey: stepResponseOptions,
  };
  const RESPONSE_ACTIVATE: Command = {
    id: "response.activate",
    touch: false,
    keys: PRESS,
    title: "choose",
    when: () => {
      const option = focusedResponseOption();
      return (
        option !== null &&
        (!option.classList.contains("lf-react") || reactionAvailable())
      );
    },
    run: () => focusedResponseOption()?.click(),
  };
  const RESPONSE_CLOSE: Command = {
    id: "response.close",
    touch: false,
    keys: ["Escape"],
    title: "close",
    // Closing the other responses hands the user back to the bar they opened them from.
    run: () =>
      closeLayer(
        () => setResponseOptions(false),
        () => {
          const back = [fabInput, fab].find((control) => control.checkVisibility());
          if (back) focusDestination(back, "return");
        },
      ),
  };
  const responseOptionRows = () => [
    RESPONSE_REACTION,
    RESPONSE_MOVE,
    RESPONSE_ACTIVATE,
    RESPONSE_CLOSE,
  ];
  pageScope("response options", {
    title: RESPONSE_OPTIONS_TITLE,
    escape: "inner",
    at: () => responseOptionsAreOpen() && focused() === fabInput,
    rows: responseOptionRows(),
  });
  function declareResponseOptionKeys() {
    keys(fabOptions, RESPONSE_OPTIONS_TITLE, responseOptionRows(), {
      when: responseOptionsAreOpen,
      escape: "inner",
    });
  }

  return {
    composition: () => syncComposer.composition(),
    frame: composer,
    pendingComposer,
    draftDrawing,
    heldDrawings,
    setDraftDrawing,
    composerHolds,
    responseOptionsAreOpen,
    responseOptionsAvailable,
    setResponseOptions,
    syncResponseOptions,
    resetResponseOptions,
    openComposer,
    openComposerWithMedia,
    hideComposer,
    leaveForThread,
    openDraft,
    mount,
  };
}
