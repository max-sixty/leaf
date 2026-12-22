/* What the anchored comment box does: it opens on a passage's draft, takes the user into
   its field, changes and sends that draft, and goes. Its state is box.js's, and
   box-view.js draws it and says what the user did there.

   Three gestures open it with the user in its field: Alt-click and the aim's other
   presses, `c`, and a visual's “Respond to…” (`commentOnTarget`). Selecting a passage with
   a mouse opens it beside the words, unfocused, so the live selection stays the
   browser's to copy (page-selection.js). Escape, a press away, a page mode and a thread's
   reply put it away; its words stay the passage's draft, which it says once ("Draft
   kept"), and Resume writing or its row under Threads' Drafts brings it back
   (`resumeAt`). A send settles the draft it posts and lands the user on the thread it
   starts, and a refusal reopens the box with the words while the user has done nothing
   since Send. A draft sent or discarded elsewhere takes the box down (`follow`). */
import type { Context } from "/vendor/effect-ui.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { getService } from "../../base/document-context.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { currentLocationIn, focusDestination, focused } from "../../dom/focus.js";
import { letGo } from "../../dom/focus-layers.js";
import { drawn } from "../../dom/focus-targets.js";
import { covered, outOfWindow, placeBox, seenRect } from "../../dom/geometry.js";
import { pageModeStands } from "../../dom/page-modes.js";
import {
  restrictUserIntent,
  retainUserIntent,
  type UserIntent,
} from "../../dom/user-intent.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { closestAcross, hostIn, upFrom } from "../../lib/shadow-tree.js";
import { counted } from "../../lib/words.js";
import {
  addressedFocus,
  anchorForRange,
  elementOf,
  lightSeat,
  resolveAnchor,
} from "../../readings/anchor-resolution.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { bringBackSurfaceOf } from "../../readings/off-flow.js";
import { passageStart, rangeOf } from "../../readings/passage-geometry.js";
import { commitPoint, livePoint } from "../../readings/pointed-place.js";
import {
  targetElement,
  targetPlace,
  targetSegments,
} from "../../readings/resolved-target.js";
import type { Leaving } from "../../records/dialog-opening.js";
import { sendMessage } from "../../records/draft-delivery.js";
import {
  registerDraftHost,
  rememberWriting,
  watchDraft,
} from "../../records/draft-editors.js";
import {
  alike,
  anchoredCommentBoxCtx,
  anchoredCommentBoxPayload,
  clearDraft,
  draftAtom,
  draftContexts,
  loadDraft,
  noticeDraftKept,
  saveDraft,
} from "../../records/drafts.js";
import { EditorSessions, type InputField } from "../../records/editor-sessions.js";
import { readAttachedMedia } from "../../records/media.js";
import type { ThreadActions } from "../../records/thread/actions.js";
import { landSent } from "../../records/thread/landing.js";
import { THREAD } from "../../records/thread/selectors.js";
import { applicationState } from "../../state/semantic-state.js";
import { Errors } from "../../transport/errors.js";
import { Notifications } from "../../transport/notifications.js";
import type { Anchor, DraftDrawing } from "../../../types/domain.js";
import { margin } from "../overlay.js";
import { visualActionAnchor } from "../visual-actions.js";
import {
  box,
  closeOptions,
  COMMENT_SESSION,
  draftNow,
  fieldStands,
  HOME,
  keptDraft,
  openOn,
  openOptions,
  type OptionsOpen,
  placement,
  responseOffer,
  restingOn,
  restOn,
  commentSeatAtom,
  shut,
  stood,
  takesFocus,
  takingFocus,
  turnedAway,
} from "./box.js";
import { pageSelection, selectionAnchor } from "./capture.js";
import { sentDrawing } from "./drawing-record.js";

type Draft = NonNullable<ReturnType<typeof draftNow>>;
type Threads = Context.Service.Shape<typeof ThreadActions>["threadActions"];

const sessions = () => getService(EditorSessions);
const isOpen = () => box.peek().on !== null;
const seated = () => readAtom(commentSeatAtom) !== null;
// Whether a draft holds what a user would miss, its words, pictures or drawing.
const holdsWork = (draft: Draft | null) =>
  Boolean(draft && (draft.text || draft.drawing));

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

const save = (draft: Draft, change: Partial<Draft> = {}) => {
  const { text, ...fields } = { ...draft, ...change };
  saveDraft(
    anchoredCommentBoxCtx(draft.anchor),
    text,
    anchoredCommentBoxPayload(fields),
  );
};
// The draft `ctx` names as an act changes it, and whether the open box writes it: a field
// can say its last words, as an input method's ending does, once its box has gone.
const draftAt = (ctx: string) => {
  const here = isOn(ctx);
  return { here, draft: here ? draftNow() : keptDraft(ctx) };
};
/** The words of the draft `ctx` as the user writes them, pictures' Markdown included. */
export const saveWords = (ctx: string, text: string) => {
  const { draft } = draftAt(ctx);
  if (draft) save(draft, { text });
};
/** The drawing a passage's draft holds, box up or not. */
export const draftDrawing = (anchor: Anchor | null) =>
  keptDraft(anchoredCommentBoxCtx(anchor))?.drawing ?? null;
/** Replace the drawing a passage's draft holds, or take it off with null, leaving the
 *  words. ⌘Z and ⌘⇧Z walk the box's whole draft in the order it changed, so each change
 *  to the open box's drawing, whichever control made it, is a step in its history
 *  (records/editor-sessions.js, `record`); taking a step back or redoing it, `replayed`,
 *  records none and says how many strokes the drawing holds. A put-away draft left
 *  holding nothing is settled. */
export function setDraftDrawing(
  anchor: Anchor | null,
  drawing: DraftDrawing | null,
  { replayed = false } = {},
) {
  const ctx = anchoredCommentBoxCtx(anchor);
  const { here, draft } = draftAt(ctx);
  if (!draft) return;
  const { drawing: before } = draft;
  if (!here && !draft.text && !drawing) clearDraft(ctx);
  else {
    // The box's own change is no news to it (`follow`).
    if (here) unfollow();
    save(draft, { drawing });
    if (here) follow(ctx);
  }
  if (replayed) {
    const strokes = drawing?.strokes.length ?? 0;
    getService(Notifications).announce(
      strokes ? `Drawing, ${counted(strokes, "stroke")}.` : "No drawing.",
    );
  } else if (here && !alike(before, drawing))
    sessions().record(
      COMMENT_SESSION,
      ctx,
      () => setDraftDrawing(anchor, before, { replayed: true }),
      () => setDraftDrawing(anchor, drawing, { replayed: true }),
    );
}
/** The newest draft with words or ink, which startup reopens, even one whose passage is
 *  gone: it opens in the window, since losing the passage never loses its words. */
export function newestDraft() {
  return (
    draftContexts()
      .filter((ctx) => ctx.startsWith(COMMENT_SESSION))
      .map(keptDraft)
      .filter((draft) => draft !== null && holdsWork(draft))
      .sort((a, b) => b!.touched - a!.touched)[0] ?? null
  );
}

// The box is one view of its passage's draft, whose words its field shows by itself
// (records/comment-field.js). It hears what comes from elsewhere: the draft sent or
// discarded, which leaves the box nothing to be open about; and a drawing or an anchor
// another tab wrote, where the box's history starts again and the box stands again. A
// send of its own only masks the draft, since a refusal gives the words back (`send`).
let unfollow = () => {};
function follow(ctx: string) {
  let was = draftNow();
  unfollow = watchDraft(
    ctx,
    () => {
      const reading = readAtom(draftAtom(ctx));
      if (!reading) return settled();
      if (reading.sending) return;
      const now = draftNow();
      if (!alike(was?.drawing, now?.drawing)) sessions().arrive(COMMENT_SESSION);
      if (!alike(was?.anchor, now?.anchor)) refreshBox();
      was = now;
    },
    { resume: () => resumeAt(ctx) },
  );
}
// Settlement may arrive after another gesture has begun, so it lets go of the user only
// where the box or its subject still holds them.
function settled() {
  putAway(landingOn([], true));
  arrive(null);
}
// The passage whose history the comment's session holds, which another passage's draft
// starts afresh: the dictation running stops and an upload under way lands nowhere.
const historyOf = createStateAtom<string | null>(null);
function arrive(ctx: string | null) {
  if (ctx !== null && ctx === historyOf.peek()) return;
  historyOf.set(ctx);
  sessions().arrive(COMMENT_SESSION);
}

// ---------------------------------------------------------------------------
// The target
// ---------------------------------------------------------------------------

/** What the box stands beside: the open box's anchor, else the target it rests at. */
export const subject = () => draftNow()?.anchor ?? restingOn.peek()?.anchor ?? null;
/** Where `anchor` resolves to something a box can stand beside, whether or not it is on
 *  screen: quoted words wherever they are, and anything else on its element. A source
 *  replacement must not close a draft about its prior revision, so an outdated quote
 *  stands on its section, an identified subject keeps the draft beside its current datum
 *  even if the quoted words changed, and the open box's own quote, unless it was
 *  detached, keeps to what contains it. The original anchor remains the event's
 *  meaning. */
export function resolveSubject(anchor: Anchor | null) {
  if (!anchor) return null;
  const found = resolveAnchor(anchor);
  const stands =
    found &&
    (!anchor.quote ||
      targetSegments(found).length > 0 ||
      found.status === "outdated" ||
      (anchor.identity && found.datumElement)) &&
    (targetSegments(found).length > 0 || targetElement(found));
  if (stands) return found;
  return isOpen() &&
    anchor.quote &&
    !anchor.detached &&
    sameAnchor(anchor, draftNow()?.anchor ?? null)
    ? (found ?? (anchor.element ? resolveAnchor({ element: anchor.element }) : null))
    : null;
}
/** The element `anchor` stands at: for quoted words the block they are drawn in, lifted
 *  out of a shadow root, though the event names the section around them. */
export const targetAt = (anchor: Anchor | null) => {
  const found = resolveSubject(anchor);
  if (!found) return null;
  return anchor?.quote ? lightSeat(targetPlace(found)) : targetElement(found);
};
/** The row inside `target` the gesture that opened the box pointed at, where it stands. */
export const pointIn = (target: Element | null) =>
  livePoint(target, box.peek().on?.point ?? null);

// ---------------------------------------------------------------------------
// Placement, and who waits on it
// ---------------------------------------------------------------------------

// An editor its current seat hides is not ready, however its placement answered.
const ready = () => {
  const at = stood.peek();
  return Boolean(
    at &&
    at.seated === seated() &&
    drawn(at.input) &&
    (at.seated || HOME === "panel" || placement.peek()?.ready()),
  );
};
let waiting: PromiseWithResolvers<boolean> | null = null;
/** Whether the open box stands with its field drawn, once it does: in an outlet or the
 *  floating panel's row as it is drawn there, floating once its placement stands it. A
 *  box put away first answers false, and so does one in the panel's row that takes no
 *  focus, since only an opening that takes the user there clears the row for it
 *  (panel/panel.js). */
export function boxReady(): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  if (!isOpen() || (HOME === "panel" && !seated() && !takingFocus.peek()))
    return Promise.resolve(false);
  return (waiting ??= Promise.withResolvers<boolean>()).promise;
}
/** Answers whoever waits on the box standing, once it does. */
export function boxStands(stands = true) {
  if (stands && !ready()) return;
  waiting?.resolve(stands);
  waiting = null;
}
/** Places the floating box again where the page moved. Geometry says where a box stands,
 *  never whether: one with no usable room waits for it, draft and all. */
export function refreshBox({ reveal = false } = {}) {
  const at = placement.peek();
  if (!at || (isOpen() ? seated() : !restingOn.peek())) return;
  if (!at.place({ reveal }) && isOpen()) at.withhold();
}
/** An outlet's geometry is judged only as the box comes into it. One the page doesn't
 *  draw, as in a closed disclosure, takes none, and neither does one the chrome covers,
 *  since it can't take the user even where it paints. One merely scrolled out of the
 *  window takes a box as it opens, whose landing brings it in, but not one the user is
 *  writing in, since a move takes the user with it. */
export function admits(element: HTMLElement) {
  if (!drawn(element)) return false;
  let seat: Element | null = element.parentElement;
  while (seat && !(seat.getBoundingClientRect().width > 0)) seat = upFrom(seat);
  const room = seat && placeBox(seat);
  if (!seat || !room) return true;
  if (covered(room, seat)) return false;
  return (
    landing.peek() !== null || !outOfWindow(room) || !sessions().userIn(COMMENT_SESSION)
  );
}
/** An outlet turns the box away, which keeps it at its home while it stands open here. */
export function refuseSeat(element: HTMLElement) {
  const outlet = element.closest("[data-lf-thread-surface]")?.id;
  if (outlet) turnedAway(outlet);
}

// ---------------------------------------------------------------------------
// Focus
// ---------------------------------------------------------------------------

// Focus on its way into the box, marked at once and landed a frame or more later, once
// the box stands. The user owns the page for the whole of that gap: a newer gesture, or
// a passage selected since that the box did not open on, keeps focus where it is, since
// focusing the field would collapse that selection before anything could read it.
const landing = createStateAtom<UserIntent | null>(null);
function takeFocus() {
  const intent: UserIntent = retainUserIntent({
    available: () => landing.peek() === intent,
  });
  landing.set(intent);
  takesFocus(true);
  return intent;
}
function endLanding() {
  landing.set(null);
  takesFocus(false);
}
async function land(intent = takeFocus()) {
  const anchor = draftNow()?.anchor ?? null;
  const current = restrictUserIntent(
    intent,
    () => isOpen() && sameAnchor(anchor, draftNow()?.anchor ?? null),
  );
  const stands = await boxReady();
  if (landing.peek() !== intent) return false;
  const taken = pageSelection();
  const words = taken ? selectionAnchor(taken) : null;
  let landed = false;
  if (stands && (!words?.quote?.trim() || sameAnchor(words, anchor)))
    current.handoff(() => {
      const at = stood.peek();
      landed = Boolean(at && focusDestination(at.input, "move"));
      if (landed && at && (at.seated || HOME === "panel"))
        scrollIntoView(at.input, { block: "nearest" });
    });
  // Landed, the field's focus keeps the mark from here (`standBox`).
  if (landed) landing.set(null);
  else endLanding();
  return landed;
}
// The node the user is on while the box holds them, else null.
const heldAt = () =>
  currentLocationIn(readAtom, stood.peek()?.element ?? null) ? focused(readAtom) : null;
// Where a close hands on a user the box held: to the first of `places` that takes them,
// else onto the page.
const landingOn = (places: Leaving["places"], fromSubject = false): Leaving | null => {
  const at = focused(readAtom);
  const held =
    heldAt() ??
    (fromSubject &&
    returnPlaces(draftNow()?.anchor ?? null).includes(hostIn(at, document))
      ? at
      : null);
  return held && { places, from: held, intent: retainUserIntent() };
};
// An element response exits to its subject, or the declared proxy representing it where
// the subject can't take focus, and never to a focus saved before the gesture: being on
// an option comments on its question, and closing returns to the question itself. A
// drawing's proxy is the fallback, not the parent, even for a user who pressed it, since
// it is a hidden stand-in for the drawing, which the user sees. A part of a drawing is
// returned to as travel reaches it (`addressedFocus`). A quoted selection, and a subject
// the page no longer holds, name no place.
const returnPlaces = (anchor: Anchor | null) => {
  if (!anchor || anchor.quote) return [];
  const drawing = anchor.part ? elementOf(anchor) : null;
  const part = drawing && anchor.part ? addressedFocus(drawing, anchor.part) : null;
  return [part, targetAt(anchor), visualActionAnchor(anchor)];
};

/** A box stands with its field drawn: its field takes up the caret, undo history, upload
 *  and dictation the last held (records/editor-sessions.js), and the user goes on writing
 *  in it where they were writing in the last. A handoff that leaves them elsewhere ends
 *  their writing, so a later box takes no focus from where they went. What it gives back
 *  is the box going. */
export function standBox(element: HTMLElement, input: InputField, inline: boolean) {
  const writing = sessions().userIn(COMMENT_SESSION);
  const at = { element, input, seated: inline };
  const goes = fieldStands(at);
  const listening = new AbortController();
  const { signal } = listening;
  input.addEventListener("focus", () => takesFocus(true), { signal });
  input.addEventListener("blur", () => takesFocus(false), { signal });
  if (writing)
    void land().then((landed) => {
      if (!landed && stood.peek() === at) sessions().leave(COMMENT_SESSION);
    });
  if (inline || HOME === "panel") boxStands();
  return () => {
    listening.abort();
    goes();
  };
}

// ---------------------------------------------------------------------------
// Opening
// ---------------------------------------------------------------------------

/** Opens the box on `anchor`'s own draft, whatever gesture asked, leaving the words of a
 *  box open elsewhere with their passage. A pointing gesture gives the row inside the
 *  target it landed on (`point`), or null; a route that names none leaves the box where
 *  it stands on this anchor. `drawing` is a change to the draft, which its history
 *  holds. */
export function openBox(
  anchor: Anchor | null,
  {
    drawing,
    focus = true,
    point,
    revision = applicationState.peek().document.revision,
  }: {
    drawing?: DraftDrawing;
    focus?: boolean;
    point?: Element | null;
    revision?: number | null;
  } = {},
) {
  const ctx = anchoredCommentBoxCtx(anchor);
  const { on } = box.peek();
  const same = on?.draft === ctx ? on : null;
  if (!same) {
    const was = draftNow();
    putAway(null, { quiet: was?.suggest === true && was.text === was.anchor?.quote });
  }
  arrive(ctx);
  unfollow();
  openOn({
    anchor,
    draft: ctx,
    revision,
    about: same ? same.about : pageModeStands(readAtom, "design") ? "design" : null,
    over: loadDraft(ctx)?.attempt ?? null,
    point: point === undefined ? (same?.point ?? null) : point,
    refused: same?.refused ?? [],
  });
  follow(ctx);
  if (same && point !== undefined && point !== same.point) placement.peek()?.restart();
  const intent = focus ? takeFocus() : null;
  if (!focus) endLanding();
  refreshBox({ reveal: true });
  // The thread card may cover a box floating on a new passage, and the user has moved on
  // from its thread to a comment.
  if (!same && !seated()) margin.peek()?.closeCard();
  if (intent) void land(intent);
  if (drawing) {
    setDraftDrawing(anchor, drawing);
    // The box on the drawing's draft stands as the box draws it, after this.
    rememberWriting(null, ctx);
  }
}
/** A capture arrives with its passage and pictures together. Opening and attaching in one
 *  turn binds the upload to that draft, so it cannot land on another. */
export function openWithMedia(anchor: Anchor | null, images: readonly Blob[]) {
  openBox(anchor);
  const draft = draftNow();
  if (!images.length || !draft) return Promise.resolve(false);
  if (draft.suggest) {
    getService(Errors).raiseError(
      "Images can be added to comments, not replacement text",
      { subject: anchoredCommentBoxCtx(anchor) },
    );
    return Promise.resolve(false);
  }
  getService(Notifications).announce(
    images.length === 1 ? "Adding image…" : `Adding ${images.length} images…`,
  );
  return sessions().upload(COMMENT_SESSION, images);
}
export type Target = {
  anchor: Anchor;
  element?: Element | null;
  point?: Element | null;
};
/** Every explicit target gesture ends here: the box opens on the target's own draft with
 *  the user in its field. Any visible part of the subject is enough, since the box owns
 *  its attachment; one wholly out of view, as from a stale location, is travelled to
 *  first. */
export function commentOnTarget({ anchor, element = null, point = null }: Target) {
  if (element && !seenRect(element, new Map())) scrollToElement(element);
  const selection = getSelection();
  if (selection?.rangeCount) selection.removeAllRanges();
  openBox(anchor, { point });
}
/** Takes the user into the open box's field, brought back into view. */
export function focusBox() {
  if (!isOpen()) return;
  const intent = takeFocus();
  const element = stood.peek()?.element;
  if (element) bringBackSurfaceOf(element);
  refreshBox({ reveal: true });
  void land(intent);
}

// ---------------------------------------------------------------------------
// Going
// ---------------------------------------------------------------------------

/** The box at rest goes, and its placement with it. */
export function letGoOfRest() {
  if (!restingOn.peek()) return;
  restOn(null);
  placement.peek()?.clear();
}
/** The box goes, by whatever took it, with where a user it held goes (`leaving`). Its
 *  words stay the passage's draft. A hide that says nothing leaves no sign the sentence
 *  still exists, so it says so where it held any, but for the quote Suggest put there,
 *  untouched, as the box moves on to another passage (`quiet`). */
export function putAway(leaving: Leaving | null = null, { quiet = false } = {}) {
  letGoOfRest();
  const draft = draftNow();
  if (!draft) return;
  sessions().cancelDictation(COMMENT_SESSION);
  if (!quiet && holdsWork(draft)) noticeDraftKept();
  unfollow();
  endLanding();
  placement.peek()?.clear();
  boxStands(false);
  shut(leaving);
  sessions().leave(COMMENT_SESSION);
}
/** Escape hands a user in the box back to its subject. */
export const putAwayBox = () =>
  putAway(landingOn(returnPlaces(draftNow()?.anchor ?? null)));
/** The box lets a user in it, or on its subject, go onto the page. */
export const letGoOfBox = () => putAway(landingOn([], true));
/** The box gives way to a press away, a page mode, or a reading or writing surface. The
 *  press has placed the user where it landed, so the box lets go only of one it still
 *  holds: a user who pressed its subject stays there. */
export const standDownBox = () => putAway(landingOn([]));

// Where Resume writing opens the box on the draft `ctx` names: its passage, or for a
// detached draft its native editor, not a guessed passage.
function resumeAt(ctx: string) {
  const draft = keptDraft(ctx);
  if (!draft) return null;
  const start = draft.anchor?.quote
    ? passageStart(targetSegments(resolveAnchor(draft.anchor)))
    : [];
  const input = () => (isOn(ctx) ? (stood.peek()?.input ?? null) : null);
  return {
    where:
      (start.length ? rangeOf(start) : targetAt(draft.anchor)) ??
      stood.peek()?.input ??
      document.body,
    input,
    frame: () => input()?.closest<HTMLElement>(".lf-compose-field") ?? null,
    close: () => {
      if (isOn(ctx)) putAway();
    },
    open: () => {
      openDraft(draft, { focus: false });
      const intent = takeFocus();
      return () => {
        if (landing.peek() === intent) endLanding();
      };
    },
    present: boxReady,
  };
}
const isOn = (ctx: string) => box.peek().on?.draft === ctx;
registerDraftHost(COMMENT_SESSION, { destination: resumeAt });
/** Opens the box on a kept draft, under the anchor and revision it was written on. */
export const openDraft = (
  { anchor, revision }: { anchor: Anchor | null; revision: number | null },
  { focus = true } = {},
) => openBox(anchor, { revision, focus });

// ---------------------------------------------------------------------------
// Other responses, and Send
// ---------------------------------------------------------------------------

export const toggleOptions = (method: OptionsOpen["method"] = "keyboard") =>
  responseOffer(readAtom).open
    ? closeOptions()
    : openOptions({ focus: "first", method });
/** Focus went somewhere outside Other responses, as the kit's popover reports it: they
 *  stay open while the user is in the box, back in its field, and close as focus leaves
 *  the box, leaving the user where focus went. */
export const leaveOptions = (get: AtomRead) => {
  if (!currentLocationIn(get, stood.peek()?.element ?? null)) closeOptions();
};
/** Suggest turns the draft to replacement text, starting from the passage's own words
 *  where it holds none, and back. */
export function toggleSuggest() {
  closeOptions();
  const draft = draftNow();
  if (!draft) return;
  const suggest = !draft.suggest;
  if (suggest && readAttachedMedia(draft.text).paths.length) {
    getService(Errors).raiseError(
      "Remove attached images before suggesting replacement text",
    );
    return;
  }
  const quote = suggest ? draft.anchor?.quote : undefined;
  save(draft, { suggest, text: draft.text || (quote ?? "") });
}

// The words of the element a comment was pointed at, as the passage that finds them
// again once a re-render has replaced the element (readings/pointed-place.js).
function wordsOf(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const words = anchorForRange(range);
  return words?.quote?.trim() ? words : null;
}
/** Posts the comment `raw`, holding the widget it is about while its thread is open where
 *  the second send asked (`alternate`), and takes the box down. */
export async function send(raw: string, alternate: boolean, threads: Threads) {
  const draft = draftNow();
  if (!draft) return;
  const { anchor, revision, suggest, about } = structuredClone(draft);
  const drawing = draft.drawing && sentDrawing(structuredClone(draft.drawing));
  const holds = alternate ? anchor?.element : null;
  const ctx = anchoredCommentBoxCtx(anchor);
  // The new card stands where the field did.
  const origin = seated() ? null : (placement.peek()?.frame() ?? null);
  const point = pointIn(targetAt(anchor));
  const from = heldAt();
  const intent = retainUserIntent();
  const sent = sendMessage(
    ctx,
    () => draftNow()?.text === raw,
    (attempt) => {
      // Kept under the attempt, which names the thread before and after the log answers
      // (`threadKey`), with the words that find the row again.
      if (point) commitPoint(attempt, point, wordsOf(point));
      return (
        threads.create({
          ...(drawing ? { drawing, ...(raw && { text: raw }) } : { text: raw }),
          revision,
          attempt,
          ...(anchor && { anchor }),
          ...(suggest && { suggestion: true }),
          ...(about && { about }),
          ...(holds && { holds }),
        })?.delivery ?? null
      );
    },
    // A refusal withdraws the thread the send drew, hands the words back to this
    // passage's draft, and the user who has done nothing since back to its box, unless
    // another passage's stands meanwhile.
    () => {
      const kept = isOpen() ? null : keptDraft(ctx);
      if (kept) openDraft(kept);
    },
  );
  if (!sent) return;
  // A send lands the user itself, on the conversation it opens, so the box it takes down
  // hands on no one.
  putAway();
  arrive(null);
  // The thread the send starts is its acknowledgement. The hold says what its press did
  // beyond sending, and names the comment too, since it is the later write to the live
  // region and would otherwise be all a listener heard.
  if (holds) getService(Notifications).notice("Held until resolved");
  // A later draft or selection keeps its focus. The accepted comment still belongs in an
  // open panel, including when revealing it must widen the panel's filter.
  const available = () => !isOpen() && loadDraft(ctx) === null && !pageSelection();
  if (available() && intent()) {
    // Land where any send leaves the user (`landSent`): on the conversation's card or
    // title, never back on its page target.
    const destination = await threads.open(sent.id, {
      part: "thread",
      focus: true,
      travel: false,
      intent: restrictUserIntent(intent, available),
      origin,
    });
    const thread = destination && closestAcross(destination, THREAD);
    if (available() && intent() && thread) intent.handoff(() => landSent(thread));
  }
  // A send that lands the user nowhere, its conversation unshown or a later gesture
  // taking over, lets them go from the box it took down.
  const at = focused(readAtom);
  if (!isOpen() && from && (at === from || at === document.body)) letGo(from);
}
