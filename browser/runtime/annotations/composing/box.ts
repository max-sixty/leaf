/* The anchored comment box: where it stands, what it holds and answers with, as readings
   its view (box-view.js) and the page's other owners follow, and what it does
   (`CommentBox`), which alone changes them.

   The box is open on one passage, or shut (`box`). The draft store keeps each passage's
   words, mode and drawing (records/drafts.js), and the draft's editing session its caret,
   history and upload (records/editor-sessions.js).

   Three gestures open it with the user in its field: Alt-click and the aim's other
   presses, `c`, and a visual's “Respond to…”. Selecting a passage with a mouse opens it
   beside the words, unfocused, so the live selection stays the browser's to copy
   (page-selection.js). However it goes, its words stay the passage's draft, which it says
   once, and Resume writing or its row under Threads' Drafts brings it back.

   One arrival runs at a time, in a `FiberHandle`: it waits for the box to stand, then
   hands the user into its field, and any input of theirs meanwhile ends it. On a box
   already standing it lands in the press's own task, where a phone raises its keyboard
   most reliably. */
import {
  windowHoldsCard,
  windowHoldsCardWith,
} from "../../readings/content-layout.js";
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  FiberHandle,
  Layer,
  Option,
  Scheduler,
  UiAtom,
} from "/vendor/effect.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { syncScheduler, unhandledRunner } from "../../base/effect-runtime.js";
import {
  type AtomRead,
  createStateAtom,
  firstReading,
  stateUntil,
  type StateReading,
  until,
} from "../../base/state-atom.js";
import {
  isLocationWithin,
  focusDestination,
  focused,
} from "../../dom/focus.js";
import { keysLeft } from "../../readings/keys-left.js";
import { blurToReading } from "../../readings/focus-return.js";
import { drawn } from "../../dom/focus-targets.js";
import {
  covered,
  outOfWindow,
  placeBox,
  seenRect,
} from "../../dom/geometry.js";
import { advertisesKeys } from "../../dom/keyboard/bindings.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { clearSelection } from "../../dom/native-selection.js";
import { isPageModeActive } from "../../dom/page-modes.js";
import { inputCount } from "../../dom/user-inputs.js";
import {
  restrictUserIntent,
  retainUserIntent,
  type UserIntent,
} from "../../dom/user-intent.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { registered } from "../../lib/effect-helpers.js";
import { upFrom } from "../../lib/composed-tree.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import { counted } from "../../lib/text-format.js";
import {
  addressedFocus,
  anchorForRange,
  elementOf,
  lightSeat,
  resolveAnchor,
  withShown,
} from "../../readings/anchor-resolution.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { bringBackSurfaceOf } from "../../readings/off-flow.js";
import { passageStart, rangeOf } from "../../readings/passage-geometry.js";
import { elementById, pageSelection } from "../../readings/passages.js";
import { commitPoint, livePoint } from "../../readings/anchor-line.js";
import { deriveEventId } from "../../shared/event-id.js";
import {
  targetElement,
  targetPlace,
  targetRange,
  targetSegments,
} from "../../readings/resolved-target.js";
import { holdsDraft } from "../../records/comment-field.js";
import { alike } from "../../base/snapshot.js";
import type { Leaving } from "../../records/dialog-opening.js";
import { sendMessage } from "../../records/draft-delivery.js";
import {
  fieldShows,
  readEditorsForContext,
  registerDraftEditor,
  registerDraftHost,
  rememberWriting,
} from "../../records/draft-editors.js";
import {
  activeDraft,
  anchoredCommentBoxCtx,
  type AnchoredCommentBoxDraft,
  anchoredCommentBoxPayload,
  clearDraft,
  commentContext,
  draftAtom,
  draftHoldsWork,
  draftsAtom,
  isAnchoredCommentBoxDraft,
  isQuoteAlone,
  loadDraft,
  moveDraft,
  noticeDraftKept,
  PAGE_DRAFT,
  saveDraft,
} from "../../records/drafts.js";
import {
  EditorSessions,
  type InputField,
  userInAtom,
} from "../../records/editor-sessions.js";
import { readAttachedMedia } from "../../records/media.js";
import type { ThreadActions } from "../../records/thread/actions.js";
import type { SendFrame } from "../../records/thread/destination.js";
import type { OpenMethod } from "../../records/field-options.js";
import { landSent } from "../../records/thread/landing.js";
import {
  anchoredCommentBoxOutlet,
  type CardsOffer,
} from "../../records/thread/outlets.js";
import { THREAD } from "../../records/thread/selectors.js";
import { annotationMode, runtimeAtoms } from "../../state/context.js";
import { reactionEmoji } from "../../state/registry.js";
import { applicationState } from "../../state/semantic-state.js";
import { Errors } from "../../transport/errors.js";
import type { Anchor, DraftDrawing } from "../../../types/domain.js";
import { visualActionAnchor } from "../visual-actions.js";
import { type Quoted, sameWords, selectedWords } from "./capture.js";
import { sentDrawing } from "./drawing-record.js";
import { Notifications } from "../../transport/notifications.js";

// ---------------------------------------------------------------------------
// The box and its draft
// ---------------------------------------------------------------------------

/** The passage the box stands open on, as the gesture that opened it named it. */
type Passage = Readonly<{
  anchor: Anchor | null;
  /** The name of the draft the box writes, which its view keeps its field by. */
  draft: string;
  revision: number | null;
  /** "design" for a box opened in Design mode, however the mode stands at Send. */
  about: "design" | null;
  /** The draft's generation the box opened over. While it stands, the anchor and
   *  revision here are the newer ones. A generation that came since carries its own,
   *  unless it was written on an earlier revision, as another tab's words can land after
   *  this box opened. */
  over: string | null;
  /** What a draft started while no box shows it keeps beside its words. */
  blank: AnchoredCommentBoxDraft;
  /** The row inside the target the gesture pointed at (readings/anchor-line.js). */
  point: Element | null;
  /** Whether a capture opened it, whose picture of the page is drawn as it stands. */
  captured: boolean;
}>;
/** Open on a passage, with the intent the user is taken into its field on (`arriving`,
 *  below); or shut, with where the close that shut it hands on a user it held, which the
 *  chrome does once that close has drawn (box-view.js, `LeaveBox`). */
type BoxState =
  | { readonly on: Passage; readonly arriving: UserIntent | null }
  | { readonly on: null; readonly leaving: Leaving | null };
const boxState = createStateAtom<BoxState>({ on: null, leaving: null });
export const box: StateReading<BoxState> = boxState;

/** A passage's draft as the store keeps it, its words beside the rest, or null. */
const keptDraft = (get: AtomRead, ctx: string) => {
  const draft = activeDraft(get, ctx);
  return draft && isAnchoredCommentBoxDraft(draft.payload)
    ? { ...draft.payload, text: draft.text }
    : null;
};
const draftOn = (on: Passage, stored: ReturnType<typeof activeDraft>) => {
  const kept =
    stored && isAnchoredCommentBoxDraft(stored.payload) ? stored : null;
  const payload = kept?.payload as ReturnType<typeof keptDraft> | undefined;
  const moved =
    payload &&
    kept?.attempt !== on.over &&
    (payload.revision ?? 0) >= (on.revision ?? 0);
  const { anchor, revision } = moved ? payload : on;
  return {
    anchor,
    revision,
    about: payload ? payload.about : on.about,
    suggest: payload?.suggest ?? false,
    drawing: payload?.drawing ?? null,
  };
};
/** The draft the open box writes, its words apart, which its readers follow without
 *  hearing each keystroke, or null while no box stands open. It reads the box and the
 *  draft's own state atoms, so a read inside the batch that wrote either sees the write
 *  (base/state-atom.js). */
export const boxDraftAtom = Atom.make((get) => {
  const { on } = get(box.atom);
  return on && draftOn(on, activeDraft(get, on.draft));
}).pipe(Atom.withEquality(alike));
/** The draft the page itself shows, by its target's mark or in a widget's outlet, read
 *  through `get`: the open box's, or null in the box a capture opened, whose picture would
 *  show it (capture-area.js). */
export const boxDraftOnPage = (get: AtomRead) =>
  get(box.atom).on?.captured ? null : get(boxDraftAtom);
const captures = Atom.make(0).pipe(Atom.keepAlive);
/** Whether a capture's picture of the page is being drawn, read through `get`. Until it is,
 *  the aim marks nothing (aim.js) and a new version waits (engagement.js). */
export const capturing = (get: AtomRead) => get(captures) > 0;
/** The open box's draft, its words included. */
const draftNow = (get: AtomRead) => {
  const { on } = get(box.atom);
  const draft = get(boxDraftAtom);
  return (
    draft && on && { ...draft, text: activeDraft(get, on.draft)?.text ?? "" }
  );
};
/** The drawing a passage's draft holds, box up or not. */
export const draftDrawing = (get: AtomRead, anchor: Anchor | null) =>
  keptDraft(get, anchoredCommentBoxCtx(anchor))?.drawing ?? null;
/** The target the open box stands on, read through `get`, or null. */
export const boxAnchor = (get: AtomRead): Anchor | null =>
  get(boxDraftAtom)?.anchor ?? null;
/** What the floating box stands by: the open box's draft, or null while shut. */
export const standsBy = (get: AtomRead) => get(box.atom).on?.draft ?? null;

/** Whether the open box holds what a user would miss, its words, pictures or drawing, read
 *  through `get`. */
export const boxHoldsWork = (get: AtomRead) => {
  const { on } = get(box.atom);
  return (
    on !== null &&
    (Boolean(get(boxDraftAtom)?.drawing) || holdsDraft(get, on.draft))
  );
};

/** Every passage's draft that holds a drawing, box up or not, read through `get`: each is
 *  ink the user drew and has neither sent nor taken back, so the page shows all of it.
 *  `open` says the box stands on it. */
export function heldDrawings(get: AtomRead) {
  const at = get(box.atom).on?.draft;
  return get(draftsAtom).flatMap((listed) =>
    listed.part === "comment" && listed.payload?.drawing
      ? [
          {
            anchor: listed.payload.anchor ?? null,
            drawing: listed.payload.drawing,
            open: listed.context === at,
          },
        ]
      : [],
  );
}

// ---------------------------------------------------------------------------
// Where it stands
// ---------------------------------------------------------------------------

const OUTLET = "[data-lf-thread-surface]";
// Whether the outlet `element` takes the box: one the user could see it in. One merely
// scrolled out of the window does, since the landing brings it in, but not from a user
// already writing, whom the move would take along.
const admits = (element: Element | null, writing: boolean) => {
  if (!drawn(element)) return false;
  let seat = element ?? null;
  while (seat && !(seat.getBoundingClientRect().width > 0)) seat = upFrom(seat);
  const room = seat && placeBox(seat);
  if (!seat || !room) return true;
  return !covered(room, seat) && !(writing && outOfWindow(room));
};
type Offered = { draft: string; offer: CardsOffer; takes: boolean } | null;
// Each outlet is judged once, as it is first offered to the box on this draft, since it
// grows as it takes the box.
const offeredOutlet = Atom.make((get): Offered => {
  const at = get(box.atom);
  const draft = boxDraftOnPage(get);
  const offer =
    draft?.anchor &&
    anchoredCommentBoxOutlet(get, { anchor: draft.anchor, about: draft.about });
  if (!at.on || !offer) return null;
  const was = Option.getOrNull(get.self<Offered>());
  const judged =
    was?.draft === at.on.draft && was.offer.outlet === offer.outlet;
  const writing = !get(arriving) && get(userInAtom(at.on.draft));
  return {
    draft: at.on.draft,
    offer,
    takes: judged ? was.takes : admits(elementById(offer.outlet), writing),
  };
}).pipe(Atom.keepAlive);
/** The outlet the open box stands in, read through `get`: the one a widget offers for its
 *  target, where placement finds that target exactly (records/thread/outlets.js,
 *  `anchoredCommentBoxOutlet`) and the user could see the box there; else null. */
export const commentOfferAtom = Atom.make((get) => {
  const offered = get(offeredOutlet);
  return offered?.takes && windowHoldsCardWith(get) ? offered.offer : null;
}).pipe(Atom.withEquality(alike));
/** The hold that the outlet for the open box's target offers as a second send, wherever the
 *  box stands, read through `get`, or null. */
export const boxHold = (get: AtomRead) =>
  get(offeredOutlet)?.offer.hold ?? null;
/** Whether the open comment box writes on `widget` itself, read through `get`. */
export const boxOnWidget = (get: AtomRead, widget: string) =>
  get(box.atom).on?.draft === anchoredCommentBoxCtx({ element: widget });
/** The box's home, where it stands while no outlet takes it, read through `get`. In a
 *  window too narrow for a card beside the words it is the panel's row, in the page's own
 *  box's place, so a phone shows one text box whatever a comment is about. */
export const homeWith = (get: AtomRead) =>
  annotationMode === "overlay" && windowHoldsCardWith(get)
    ? "floating"
    : "panel";
/** Where the box stands: in the outlet whose element wears this id, else at its home,
 *  `"floating"` (document-root.ts, `ChromeRoot`) or `"panel"` (panel/panel-view.ts).
 *  An export draws no box. */
export const commentOutlet = Atom.make((get) =>
  get(runtimeAtoms.hostAvailable)
    ? (get(commentOfferAtom)?.outlet ?? homeWith(get))
    : null,
);
export const CommentOutlet = UiAtom.share(commentOutlet, {
  name: "CommentOutlet",
});

/** The open box's field, from when it registers as its draft's editor until it goes. */
export const boxField = Atom.make((get): InputField | null => {
  const { on } = get(box.atom);
  if (!on) return null;
  const fields = readEditorsForContext(get, on.draft).flatMap(
    ({ input }) => input ?? [],
  );
  return (fields.at(-1) ?? null) as InputField | null;
});
/** The open box as drawn, read through `get`, or null. */
export const boxElement = (get: AtomRead) =>
  get(boxField)?.closest<HTMLElement>(".lf-anchored-comment-box") ?? null;
/** What others read of the floating box's placement, which the overlay makes for as long
 *  as that box is drawn (annotation-overlay/composing/floating-response.js). */
type BoxPlacement = Readonly<{
  /** Where the box paints, which the card Send opens grows from. */
  frame: () => SendFrame | null;
  /** Where it stands the box, or null while it stands it nowhere. */
  placed: StateReading<Placed | null>;
}>;
/** The draft the floating box is placed for (`standsBy`), which a box just opened
 *  elsewhere isn't yet, and where, as Floating UI names it (`bottom-start`). */
export type Placed = Readonly<{ by: string | null; at: string }>;
const placing = createStateAtom<BoxPlacement | null>(null);
export const placement: StateReading<BoxPlacement | null> = placing;
/** The overlay places the floating box by `made`, until what this gives back runs. */
export const placedBy = (made: BoxPlacement) => {
  placing.set(made);
  return () => {
    if (placing.peek() === made) placing.set(null);
  };
};
/** Whether the open box's field stands where its seat says and shows there, so it can take
 *  the user. */
export const isBoxOpen = Atom.make((get) => {
  const { on } = get(box.atom);
  const field = get(boxField);
  if (!on || !field) return false;
  const outlet = get(commentOfferAtom)?.outlet ?? null;
  if ((closestAcross(field, OUTLET)?.id ?? null) !== outlet) return false;
  const placed = get(placement.atom)?.placed;
  const placedFor = placed && get(placed.atom)?.by;
  if (outlet === null && homeWith(get) === "floating" && placedFor !== on.draft)
    return false;
  return fieldShows(field, get);
});
const inField = Atom.make((get) => {
  const field = get(boxField);
  return field !== null && focused(get) === field;
});
// Whether the user is on their way into the open box's field: until they are in it, or do
// anything else.
const arriving = Atom.make((get) => {
  const at = get(box.atom);
  const intent = at.on && at.arriving;
  if (!intent || get(inField)) return false;
  // Focus isn't followed: as the box opens from a card that closes, focus passes over a
  // heading, which would end the arrival.
  inputCount(get);
  return intent();
});
/** Whether the box is taking focus, read through `get`: while the user is on their way to
 *  it, and while focus stands in its field. */
export const takingFocus = Atom.make((get) => get(arriving) || get(inField));
/** Whether the box is taking the user into the floating panel's row, read through `get`,
 *  which the panel clears for it (panel/panel.js). */
export const entersPanel = Atom.make(
  (get) =>
    homeWith(get) === "panel" &&
    get(takingFocus) &&
    get(commentOfferAtom) === null,
);

// ---------------------------------------------------------------------------
// The target
// ---------------------------------------------------------------------------

/** Where `anchor` resolves to something a box can stand beside, whether or not it is on
 *  screen: quoted words wherever they are, and anything else on its element. A source
 *  replacement must not close a draft about its prior revision, so an outdated quote
 *  stands on its section, an identified subject keeps the draft beside its current datum
 *  even if the quoted words changed, and the open box's own quote, unless it was
 *  detached, keeps to what contains it. The original anchor remains the event's
 *  meaning. */
export function resolveSubject(get: AtomRead, anchor: Anchor | null) {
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
  return anchor.quote && !anchor.detached && sameAnchor(anchor, boxAnchor(get))
    ? (found ??
        (anchor.element ? resolveAnchor({ element: anchor.element }) : null))
    : null;
}
/** The element `anchor` stands at: for quoted words the block they are drawn in, lifted
 *  out of a shadow root, though the event names the section around them. */
export const targetAt = (get: AtomRead, anchor: Anchor | null) => {
  const found = resolveSubject(get, anchor);
  if (!found) return null;
  return anchor?.quote ? lightSeat(targetPlace(found)) : targetElement(found);
};
/** What the page shows of what the open box is about: its words, else the row the user
 *  pointed at in it, else the whole of it; or null. */
export const boxSubject = (get: AtomRead) => {
  const anchor = boxAnchor(get);
  const found = resolveSubject(get, anchor);
  return (
    targetRange(found) ??
    pointIn(get, targetAt(get, anchor)) ??
    targetElement(found)
  );
};
/** The row inside `target` the gesture that opened the box pointed at, where it stands. */
export const pointIn = (get: AtomRead, target: Element | null) =>
  livePoint(target, get(box.atom).on?.point ?? null);
// An element response exits to the control the user's keys were on inside its subject
// (readings/keys-left.ts), such as the option they were at as they commented on its
// question, else to the subject, or the declared proxy representing it where the subject
// can't take focus. A drawing's proxy is the fallback, not the parent, even for a user who pressed it, since
// it is a hidden stand-in for the drawing, which the user sees. A part of a drawing is
// returned to as travel reaches it (`addressedFocus`). A quoted selection, and a subject
// the page no longer holds, name no place.
const returnPlaces = (get: AtomRead, anchor: Anchor | null) => {
  if (!anchor || anchor.quote) return [];
  const drawing = anchor.part ? elementOf(anchor) : null;
  const part =
    drawing && anchor.part ? addressedFocus(drawing, anchor.part) : null;
  const target = targetAt(get, anchor);
  return [
    part,
    target && keysLeft(get, target),
    target,
    visualActionAnchor(anchor),
  ];
};
// The words of the element a comment was pointed at, as the passage that finds them
// again once a re-render has replaced the element (readings/anchor-line.js).
function wordsOf(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  const words = anchorForRange(range);
  return words?.quote?.trim() ? words : null;
}

// ---------------------------------------------------------------------------
// What it answers with
// ---------------------------------------------------------------------------

/** Other responses standing open: what they open on, the first choice that stands or, as
 *  `e` opens them, the reactions with none chosen, and how the user opened them, which
 *  decides whether that choice wears its focus ring. */
type OptionsOpen = {
  readonly focus: "first" | "reaction";
  readonly method: OpenMethod;
};
const offerNow = (get: AtomRead) => {
  const draft = get(boxDraftAtom);
  const suggest = Boolean(
    draft?.anchor?.quote &&
    !draft.about &&
    !draft.drawing &&
    !isPageModeActive(get, "design"),
  );
  const stands =
    suggest || (get(runtimeAtoms.hostAvailable) && reactionEmoji().length > 0);
  return { suggest, stands, opens: stands && draft !== null };
};
const offers = Atom.make((get) => offerNow(get).opens);
// Closed again whenever the offer begins or ends.
const options = stateUntil<OptionsOpen | null>(offers, null);
/** Other responses on the open box, read through `get`: Suggest, for a comment on quoted
 *  words that carries no drawing and isn't about the interface; whether any stands,
 *  Suggest or a reaction on a live page; and how they stand open, or null. */
export const responseOffer = (get: AtomRead) => ({
  ...offerNow(get),
  open: get(options.atom),
});
/** The keys that make `c`'s press now, each as its binding, read through
 *  `get`: none where the page shows no keys, as on a touchscreen. */
export const commentKeys = (get: AtomRead) => {
  if (!advertisesKeys(get)) return [];
  return keyReading(get).reading.bindings.flatMap(({ binding, to }) =>
    to.scope === "page" && to.command === "comment.create" ? [binding] : [],
  );
};

// ---------------------------------------------------------------------------
// What it does
// ---------------------------------------------------------------------------

type Draft = NonNullable<ReturnType<typeof draftNow>>;
type Threads = Context.Service.Shape<typeof ThreadActions>["threadActions"];
type Target = {
  anchor: Anchor;
  revision?: number;
  element?: Element | null;
  point?: Element | null;
};

const save = (draft: Draft, change: Partial<Draft> = {}) => {
  const { text, ...fields } = { ...draft, ...change };
  saveDraft(
    anchoredCommentBoxCtx(draft.anchor),
    text,
    anchoredCommentBoxPayload(fields),
  );
};
/** The words selected as the open box last opened, such as a stroke's, for as long as both
 *  stand. */
type PassedOver = {
  readonly on: Passage | null;
  readonly words: Quoted | null;
};
export const passedOver = Atom.make((get): PassedOver => {
  const { on } = get(box.atom);
  const words = on && selectedWords(get);
  const last = Option.getOrNull(get.self<PassedOver>());
  const stays = on !== last?.on || sameWords(words, last.words);
  return { on, words: stays ? words : null };
});
// Whether the draft `ctx` has gone, sent or discarded wherever that was, since the box
// open on it held it. A send of this document's only masks it (`sending`), since a
// refusal gives the words back, and a box opened over the masked draft holds none of it.
type Held = { draft: string; held: boolean; gone: boolean } | null;
const heldDraft = Atom.make((get): Held => {
  const draft = get(box.atom).on?.draft;
  if (draft === undefined) return null;
  const reading = get(draftAtom(draft));
  const was = Option.getOrNull(get.self<Held>());
  const held = (was?.draft === draft && was.held) || reading?.sending === false;
  return { draft, held, gone: held && reading === null };
});
// The wait an arrival makes: true once the box stands, or false where the user is no
// longer on their way into it.
const ready = (get: AtomRead) =>
  get(arriving) ? get(isBoxOpen) || null : false;

const make = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const sessions = yield* EditorSessions;
  const errors = yield* Errors;
  const notifications = yield* Notifications;
  const run = yield* FiberHandle.makeRuntime<never, never, void>().pipe(
    Effect.map(unhandledRunner),
  );
  const get: AtomRead = (atom) => registry.get(atom);
  yield* Atom.mount(passedOver);
  const isOn = (ctx: string) => get(box.atom).on?.draft === ctx;

  // ---------- the user, into the box and out ----------
  // Focusing the field collapses a selection, so words selected since the box opened
  // (`passedOver`), other than the box's own, keep the user where they are: a selection can
  // change with no input, as a selection handle or the page's script moves it.
  const arrival = (draft: string, intent: UserIntent) =>
    Effect.gen(function* () {
      const stands = yield* firstReading(ready);
      const field = get(boxField);
      const words = selectedWords(get);
      const kept =
        !words ||
        sameWords(words, get(passedOver).words) ||
        sameWords(words, boxAnchor(get));
      if (stands && field && kept)
        intent.handoff(() => {
          const landed = focusDestination(field, "move");
          if (landed && (homeWith(get) === "panel" || get(commentOfferAtom)))
            scrollIntoView(field, { block: "nearest" });
        });
      // A user left elsewhere is done writing, so a later box takes no focus from there.
      if (!heldAt()) sessions.leave(draft);
    });
  const arrive = (on: Passage, intent = retainUserIntent()) => {
    boxState.set({ on, arriving: intent });
    run(arrival(on.draft, intent));
  };
  // The user a box held as a draw took its field goes on in the next one, once its Mount
  // has given that field the caret and history the last held.
  yield* registered(() =>
    registry.subscribe(boxField, (field) => {
      const { on } = get(box.atom);
      if (!on || !field || get(inField) || !get(userInAtom(on.draft))) return;
      const intent = retainUserIntent();
      boxState.set({ on, arriving: intent });
      run(Effect.andThen(Effect.yieldNow, arrival(on.draft, intent)));
    }),
  );
  // An arrival is over once the user is in the field, however they leave it.
  yield* registered(() =>
    registry.subscribe(inField, (entered) => {
      const at = get(box.atom);
      if (entered && at.on && at.arriving)
        boxState.set({ on: at.on, arriving: null });
    }),
  );
  // The node the user is on while the box holds them, else null.
  const heldAt = () =>
    isLocationWithin(get, boxElement(get)) ? focused(get) : null;

  // ---------- going ----------
  // The box goes, with where a user it held goes. Its words stay the passage's draft, but
  // for the quote Suggest put there, which goes with the box where the user changed
  // nothing in it.
  const shut = (leaving: Leaving | null = null) => {
    const { on } = get(box.atom);
    if (!on) return;
    const draft = draftNow(get);
    const unchanged = isQuoteAlone(loadDraft(on.draft));
    sessions.cancelDictation(on.draft);
    sessions.keepSend(on.draft, null);
    if (!unchanged && (draft?.text || draft?.drawing))
      noticeDraftKept(on.draft, notifications);
    boxState.set({ on: null, leaving });
    sessions.leave(on.draft);
    if (unchanged) clearDraft(on.draft);
  };
  const leavingFor = (places: Leaving["places"]): Leaving | null => {
    const from = heldAt();
    return from && { places, from, intent: retainUserIntent() };
  };
  /** Escape hands a user in the box back to its subject. */
  const putAway = () => shut(leavingFor(returnPlaces(get, boxAnchor(get))));
  /** The box gives way to a press away, a page mode, or a reading or writing surface, and
   *  lets a user it still holds go onto the page. */
  const dismiss = () => shut(leavingFor([]));
  yield* registered(() =>
    registry.subscribe(heldDraft, (now) => {
      // The user may be typing here yet, whatever another device sent or discarded.
      if (now?.gone && !(get(inField) && document.hasFocus())) dismiss();
    }),
  );

  // The words in the phone's one box, with the draft they are in: the open box's, or the
  // page's own, or null. Replacement text and a drawing stay with what they are of.
  const heldWords = () => {
    const { on } = get(box.atom);
    const draft = on && draftNow(get);
    const ctx = on?.draft ?? PAGE_DRAFT;
    if (draft?.suggest || draft?.drawing) return null;
    const text = loadDraft(ctx)?.text ?? "";
    return text.trim() ? { ctx, text } : null;
  };
  /** The comment goes on about the whole page: its words go to the page's box, after any
   *  there, and the box goes. Gives back whether the page's box took the user's words. */
  const letGoOfSubject = () => {
    const from = heldWords();
    const { on } = get(box.atom);
    if (!on) return;
    sessions.cancelDictation(on.draft);
    boxState.set({ on: null, leaving: null });
    sessions.leave(on.draft);
    if (from?.ctx === on.draft) {
      const there = loadDraft(PAGE_DRAFT)?.text;
      moveDraft(
        on.draft,
        PAGE_DRAFT,
        there ? `${there}\n\n${from.text}` : from.text,
      );
    } else if (loadDraft(on.draft) && !draftHoldsWork(on.draft))
      clearDraft(on.draft);
  };

  // ---------- opening ----------
  /** `anchor` with what the user sees there now (`withShown`). */
  const shown = (anchor: Anchor) => withShown(get, anchor);
  /** Opens the box on the draft of the anchor `to`, whatever gesture asked, leaving the words
   *  of a box open elsewhere with their passage. A pointing gesture gives the row inside the
   *  target it landed on (`point`), or null; a route that names none leaves the box where
   *  it stands on this anchor, and one that takes no focus leaves the user on their way
   *  there. `drawing` is a change to the draft, which its history holds. A kept draft keeps
   *  the words its place showed when it was begun. On a whole widget, where every press
   *  shares one draft, a press on something else it names gives its own. */
  const open = (
    to: Anchor | null,
    {
      captured = false,
      drawing,
      focus: takes = true,
      point,
      revision = get(applicationState.atom).document.revision,
    }: {
      captured?: boolean;
      drawing?: DraftDrawing;
      focus?: boolean;
      point?: Element | null;
      revision?: number | null;
    } = {},
  ) => {
    const draft = anchoredCommentBoxCtx(to);
    const kept = keptDraft(get, draft);
    const begun = kept?.text || kept?.drawing ? kept.anchor : null;
    const fresh = to && shown(to);
    const then = begun?.shown;
    const now = fresh?.shown?.label;
    const keeps = then && (to?.item || to?.part || !now || then.label === now);
    const anchor = fresh && { ...fresh, ...(keeps && { shown: then }) };
    const at = get(box.atom);
    const same = at.on && at.on.draft === draft ? at : null;
    const about = isPageModeActive(get, "design") ? ("design" as const) : null;
    const subject = { anchor, revision, about: same ? same.on.about : about };
    if (!same) {
      // Where the page's box and this one are one box, the words in it go on to what the
      // user points at next, which may hold a draft of its own.
      const from = homeWith(get) === "panel" && !kept ? heldWords() : null;
      if (from) {
        boxState.set({ on: null, leaving: null });
        moveDraft(
          from.ctx,
          draft,
          from.text,
          anchoredCommentBoxPayload({
            ...subject,
            suggest: false,
            drawing: null,
          }),
        );
      }
      shut();
      if (!loadDraft(draft)) sessions.restart(draft);
    }
    const on: Passage = {
      ...subject,
      draft,
      over: loadDraft(draft)?.attempt ?? null,
      blank: anchoredCommentBoxPayload({
        ...subject,
        suggest: false,
        drawing: null,
      }),
      point: point === undefined ? (same?.on.point ?? null) : point,
      captured: captured || (same?.on.captured ?? false),
    };
    if (takes) arrive(on);
    else boxState.set({ on, arriving: same?.arriving ?? null });
    if (drawing) {
      setDrawing(anchor, drawing);
      // The box on the drawing's draft stands as the box draws it, after this.
      rememberWriting(null, draft);
    }
  };
  /** Opens the box on `anchor` with the user in its field, and adds the pictures `making`
   *  gives once they are made. */
  const openWithMedia = (
    anchor: Anchor | null,
    making: Effect.Effect<readonly Blob[], string>,
  ) => {
    open(anchor, { captured: true });
    const ctx = anchoredCommentBoxCtx(anchor);
    if (draftNow(get)?.suggest) {
      errors.raiseError("Images can’t go in replacement text", {
        subject: ctx,
      });
      return Promise.resolve(false);
    }
    return sessions.upload(
      ctx,
      Effect.acquireUseRelease(
        Effect.sync(() => registry.update(captures, (count) => count + 1)),
        () => making,
        () =>
          Effect.sync(() => registry.update(captures, (count) => count - 1)),
      ),
    );
  };
  /** Every explicit target gesture ends here: the box opens on the target's own draft with
   *  the user in its field. Any visible part of the subject is enough, since the box owns
   *  its attachment; one wholly out of view, as from a stale location, is traveled to
   *  first. */
  const commentOn = ({
    anchor,
    revision,
    element = null,
    point = null,
  }: Target) => {
    if (element && !seenRect(element, new Map())) scrollToElement(element);
    // The caret of a user already writing in the field stays: focus alone, already there,
    // wouldn't put it back.
    if (!get(inField)) clearSelection(getSelection());
    open(anchor, revision ? { revision, point: element } : { point });
  };
  /** Takes the user into the open box's field, brought back into view. */
  const enter = () => {
    const { on } = get(box.atom);
    if (!on) return;
    const intent = retainUserIntent();
    const element = boxElement(get);
    if (element) bringBackSurfaceOf(element);
    arrive(on, intent);
  };
  // Where Resume writing opens the box on the draft `ctx` names: its passage, or for a
  // detached draft its native editor, not a guessed passage.
  const resumeAt = (ctx: string) => {
    const draft = keptDraft(get, ctx);
    if (!draft) return null;
    const start = draft.anchor?.quote
      ? passageStart(targetSegments(resolveAnchor(draft.anchor)))
      : [];
    const input = () => (isOn(ctx) ? get(boxField) : null);
    return {
      where:
        (start.length ? rangeOf(start) : targetAt(get, draft.anchor)) ??
        get(boxField) ??
        document.body,
      input,
      frame: () => input()?.closest<HTMLElement>(".lf-compose-field") ?? null,
      close: () => {
        if (isOn(ctx)) shut();
      },
      // What asked lands the user itself.
      open: () => {
        open(draft.anchor, { revision: draft.revision, focus: false });
        const { on } = get(box.atom);
        if (on) boxState.set({ on, arriving: retainUserIntent() });
      },
      present: () => until(ready),
    };
  };
  yield* registered(() =>
    registerDraftHost(commentContext(""), { destination: resumeAt }),
  );
  // The open draft has a box from the opening, before its field is drawn: a refusal asks
  // where its words stand as it reopens the box (records/draft-delivery.js).
  yield* Atom.mount(
    Atom.make((read) => {
      const draft = read(openDraft);
      return draft === null
        ? Effect.void
        : registered(() =>
            registerDraftEditor(draft, { resume: () => resumeAt(draft) }),
          );
    }),
  );

  // ---------- the draft ----------
  // The draft `ctx` names as an act changes it: a field can say its last words, as an
  // input method's ending does, once its box has gone.
  const draftAt = (ctx: string) =>
    isOn(ctx) ? draftNow(get) : keptDraft(get, ctx);
  /** The words of the draft `ctx` as the user writes them, pictures' Markdown included. */
  const saveWords = (ctx: string, text: string) => {
    const draft = draftAt(ctx);
    if (draft) save(draft, { text });
  };
  // A put-away draft left holding nothing is settled.
  const writeDrawing = (
    ctx: string,
    draft: Draft,
    drawing: DraftDrawing | null,
  ) => {
    save(draft, { drawing });
    if (!isOn(ctx) && !draftHoldsWork(ctx)) clearDraft(ctx);
  };
  // One step of the draft's history, taken back or redone. It changes a drawing that is
  // still the one it left (`from`): another tab's stroke since is not this one's to take
  // away, and the history goes on past the step.
  const replayDrawing = (
    ctx: string,
    from: DraftDrawing | null,
    to: DraftDrawing | null,
  ) => {
    const draft = draftAt(ctx);
    if (!draft || !alike(draft.drawing, from)) return;
    writeDrawing(ctx, draft, to);
    notifications.announce(
      to ? `Drawing, ${counted(to.strokes.length, "stroke")}.` : "No drawing.",
    );
  };
  /** Replace the drawing a passage's draft holds, or take it off with null, leaving the
   *  words. ⌘Z and ⌘⇧Z walk the open box's whole draft in the order it changed, whichever
   *  control changed it (records/editor-sessions.js, `record`). */
  const setDrawing = (anchor: Anchor | null, drawing: DraftDrawing | null) => {
    const ctx = anchoredCommentBoxCtx(anchor);
    const draft = draftAt(ctx);
    if (!draft) return;
    const { drawing: before } = draft;
    writeDrawing(ctx, draft, drawing);
    if (isOn(ctx) && !alike(before, drawing))
      sessions.record(
        ctx,
        () => replayDrawing(ctx, drawing, before),
        () => replayDrawing(ctx, before, drawing),
      );
  };
  /** Suggest turns the draft to replacement text, starting from the passage's own words
   *  where it holds none, and back, leaving them where the user didn't change them. */
  const toggleSuggest = () => {
    closeOptions();
    const draft = draftNow(get);
    if (!draft) return;
    const suggest = !draft.suggest;
    if (suggest && readAttachedMedia(draft.text).paths.length) {
      errors.raiseError("Remove images to suggest");
      return;
    }
    const written = isQuoteAlone(loadDraft(anchoredCommentBoxCtx(draft.anchor)))
      ? ""
      : draft.text;
    const quote = suggest ? draft.anchor?.quote : undefined;
    save(draft, { suggest, text: written || (quote ?? "") });
  };

  // ---------- Other responses ----------
  /** Other responses open on the box as `opening` says, where it has any to show. */
  const openOptions = (opening: OptionsOpen) => {
    if (get(offers)) options.set(opening);
  };
  /** Closes Other responses for an act of the user's on them, and puts the user in the
   *  field. */
  const closeOptions = () => {
    options.set(null);
    const field = get(boxField);
    if (field) focusDestination(field, "return");
  };
  const toggleOptions = (method: OptionsOpen["method"] = "keyboard") =>
    get(options.atom)
      ? closeOptions()
      : openOptions({ focus: "first", method });
  /** The user went outside Other responses, by a press or by focus alone (`byFocus`),
   *  which leaves them open while it is in the box. */
  const leaveOptions = (byFocus: boolean) => {
    if (!byFocus || !heldAt()) options.set(null);
  };

  // ---------- Send ----------
  /** Posts the comment `raw`, holding the widget it is about while its thread is open where
   *  the second send asked (`alternate`), takes the box down, and takes the user to the
   *  thread where the send `lands` them. */
  const send = async (
    raw: string,
    { alternate, lands }: { alternate: boolean; lands: boolean },
    threads: Threads,
  ) => {
    const draft = draftNow(get);
    if (!draft) return;
    const { anchor, revision, suggest, about } = structuredClone(draft);
    const drawing =
      draft.drawing && sentDrawing(structuredClone(draft.drawing));
    const holds = alternate ? anchor?.element : null;
    const ctx = anchoredCommentBoxCtx(anchor);
    // The new card stands where the field did.
    const origin = get(commentOfferAtom)
      ? null
      : (get(placement.atom)?.frame() ?? null);
    const point = pointIn(get, targetAt(get, anchor));
    const from = heldAt();
    const intent = retainUserIntent();
    const sent = sendMessage(
      ctx,
      () => draftNow(get)?.text === raw,
      (attempt) => {
        // Kept under the thread's derived event id, which stays the same before and after
        // the log answers, with the words that find the row again.
        if (point) commitPoint(deriveEventId(attempt), point, wordsOf(point));
        return (
          threads.create({
            ...(drawing
              ? { drawing, ...(raw && { text: raw }) }
              : { text: raw }),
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
        const kept = get(box.atom).on ? null : keptDraft(get, ctx);
        if (kept) open(kept.anchor, { revision: kept.revision });
      },
    );
    if (!sent) return;
    // A send lands the user itself, on the conversation it opens, so the box it takes down
    // hands on no one.
    shut();
    // The thread the send starts is its acknowledgement. The hold says what its press did
    // beyond sending, and names the comment too, since it is the later write to the live
    // region and would otherwise be all a listener heard.
    if (holds) notifications.notice("On hold until the thread is resolved");
    // A later draft or selection keeps its focus. The accepted comment still belongs in an
    // open panel, including when revealing it must widen the panel's filter.
    const available = () =>
      !get(box.atom).on && loadDraft(ctx) === null && !pageSelection();
    if (lands && available() && intent()) {
      // Land where any send leaves the user (`landSent`): on the conversation's card or
      // title, never back on its page target.
      const destination = await threads.open(sent.id, {
        part: "thread",
        focus: true,
        travel: false,
        scroll: windowHoldsCard(),
        intent: restrictUserIntent(intent, available),
        origin,
      });
      const thread = destination && closestAcross(destination, THREAD);
      if (available() && intent() && thread)
        intent.handoff(() => landSent(thread));
    }
    // A send that lands the user nowhere, its conversation unshown or a later gesture
    // taking over, lets them go from the box it took down.
    const at = focused(get);
    if (!get(box.atom).on && from && (at === from || at === document.body))
      blurToReading(from);
  };

  return {
    shown,
    open,
    openWithMedia,
    commentOn,
    enter,
    letGoOfSubject,
    putAway,
    dismiss,
    saveWords,
    setDrawing,
    toggleSuggest,
    openOptions,
    closeOptions,
    toggleOptions,
    leaveOptions,
    send,
  };
});
const openDraft = Atom.make((get) => get(box.atom).on?.draft ?? null);

export class CommentBox extends Context.Service<
  CommentBox,
  Effect.Success<typeof make>
>()("leaf/CommentBox") {
  static readonly layer = Layer.effect(CommentBox, make).pipe(
    Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
  );
}
