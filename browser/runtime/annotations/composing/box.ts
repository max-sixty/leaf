/* What the anchored comment box holds, as state its view, its acts and the page's other
   owners read.

   The box stands open on one passage at a time (`box`), or rests, empty, beside the
   target `c` would open it on (`restingOn`). What it writes is the passage's draft, which
   the draft store keeps (records/drafts.js), so the store is the one copy of the draft's
   words, mode and drawing: the box keeps only what the gesture that opened it named, for
   as long as the store holds nothing newer (`Passage`). Every passage keeps its own
   draft, whether or not its box is up.

   The box stands in the outlet a widget offers for its target (`commentSeatAtom`), else
   at its home, floating over the page or, on a page that draws its own annotations, in
   the floating panel's row. What a move between them keeps of the user's own, the caret,
   undo history, upload and dictation, lives in the draft's editing session
   (records/editor-sessions.js).

   This module alone changes that state, through the operations beside each piece of it;
   every other reads it (`StateReading`). box-acts.js composes them into what the user's
   gestures do. */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  stateOf,
  type StateReading,
} from "../../base/state-atom.js";
import { focused } from "../../dom/focus.js";
import { pageModeStands } from "../../dom/page-modes.js";
import type { UserIntent } from "../../dom/user-intent.js";
import { advertisesKeys, spell } from "../../dom/keyboard/bindings.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { annotationMode, offlineInteractive } from "../../state/context.js";
import { reactionEmoji } from "../../state/registry.js";
import {
  activeDraft,
  alike,
  anchoredCommentBoxPayload,
  draftsAtom,
  isAnchoredCommentBoxDraft,
  loadDraft,
  type AnchoredCommentBoxDraft,
} from "../../records/drafts.js";
import { holdsDraft } from "../../records/comment-field.js";
import type { Leaving } from "../../records/dialog-opening.js";
import type { InputField } from "../../records/editor-sessions.js";
import type { SendFrame } from "../../records/thread/destination.js";
import { anchoredCommentBoxOutlet } from "../../records/thread/outlets.js";
import type { Anchor } from "../../../types/domain.js";
import type { commentTarget } from "./comment-target.js";

// ---------------------------------------------------------------------------
// The box and its draft
// ---------------------------------------------------------------------------

/** The passage the box stands open on, as the gesture that opened it named it. */
export type Passage = Readonly<{
  anchor: Anchor | null;
  // The name of the draft the box writes, which nothing but opening the box changes, so
  // the view keeps its field, and the user's words and caret in it, by this.
  draft: string;
  // The page revision the anchor names, and what the comment is about: "design" for a
  // box opened in Design mode, so it posts with the word that says so however the mode
  // stands when it is sent.
  revision: number | null;
  about: "design" | null;
  // The draft's generation the box opened over. While it stands, the anchor and revision
  // here are the newer ones, so a kept draft reopened on a re-minted anchor posts the
  // rendering last aimed at; a generation written since, here or in another tab, carries
  // its own.
  over: string | null;
  // What a draft started while no box shows it keeps beside its words, as one a picture
  // starts by landing once the box has closed.
  blank: AnchoredCommentBoxDraft;
  // The row inside the target the gesture pointed at, which the box stands level with
  // (readings/pointed-place.js).
  point: Element | null;
  // The outlets that turned the box away as it came to them (box-acts.js, `admits`), by
  // the id each element wears. The box stays at its home for as long as it stands on this
  // target, since an outlet grows as it takes the box, so asking again could loop.
  refused: readonly string[];
}>;
type Standing =
  | { readonly on: Passage; readonly leaving: null }
  | { readonly on: null; readonly leaving: Leaving | null };
const standing = createStateAtom<Standing>({ on: null, leaving: null });
/** Where the box stands, and, once a close has put it away, where that close hands on a
 *  user the box held, which the chrome does once the draw that took it away has committed
 *  (box-view.js, `LeaveBox`). */
export const box: StateReading<Standing> = standing;
/** The box opens on the draft `draft`, under the anchor and revision the gesture names,
 *  as Design mode stands (`about`). Opened again on the draft it stands on, it keeps what
 *  it is about, the outlets that turned it away, and the row it stands level with unless
 *  the gesture points at another (`point`; undefined names none). */
export const openOn = ({
  point,
  about,
  ...opening
}: Omit<Passage, "blank" | "point" | "refused"> & {
  point: Element | null | undefined;
}) => {
  const { on } = standing.peek();
  const same = on?.draft === opening.draft ? on : null;
  const { anchor, revision } = opening;
  const subject = { anchor, revision, about: same ? same.about : about };
  standing.set({
    on: {
      ...opening,
      ...subject,
      blank: anchoredCommentBoxPayload({ ...subject, suggest: false, drawing: null }),
      point: point === undefined ? (same?.point ?? null) : point,
      refused: same?.refused ?? [],
    },
    leaving: null,
  });
};
/** An outlet, by the id its element wears, turns the box away. */
export const turnedAway = (outlet: string) => {
  const { on } = standing.peek();
  if (on)
    standing.set({ on: { ...on, refused: [...on.refused, outlet] }, leaving: null });
};
/** The box goes. */
export const shut = (leaving: Leaving | null) => {
  standing.set({ on: null, leaving });
};

/** A passage's draft as the store keeps it, its words beside the rest, or null. */
export const keptDraft = (ctx: string) => {
  const draft = loadDraft(ctx);
  return draft && isAnchoredCommentBoxDraft(draft.payload)
    ? { ...draft.payload, text: draft.text }
    : null;
};
const draftOn = (on: Passage, stored: ReturnType<typeof activeDraft>) => {
  const kept = stored && isAnchoredCommentBoxDraft(stored.payload) ? stored : null;
  const payload = kept?.payload as ReturnType<typeof keptDraft> | undefined;
  const { anchor, revision } = payload && kept?.attempt !== on.over ? payload : on;
  return {
    anchor,
    revision,
    about: payload ? payload.about : on.about,
    suggest: payload?.suggest ?? false,
    drawing: payload?.drawing ?? null,
  };
};
export type BoxDraft = ReturnType<typeof draftOn>;
const sameDraft = (a: BoxDraft | null, b: BoxDraft | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    (Object.keys(a) as (keyof BoxDraft)[]).every((key) => alike(a[key], b[key])));
/** The draft the open box writes, its words apart, which its readers follow without
 *  hearing each keystroke, or null while no box stands open. It reads the box and the
 *  draft's own state atoms, so a read inside the batch that wrote either sees the write
 *  (base/state-atom.js). */
export const boxDraftAtom = Atom.make((get) => {
  const { on } = get(box.atom);
  return on && draftOn(on, activeDraft(get, on.draft));
}).pipe(Atom.withEquality(sameDraft));
/** The open box's draft as an act reads it now, its words included. */
export const draftNow = () => {
  const draft = readAtom(boxDraftAtom);
  const { on } = box.peek();
  return draft && on && { ...draft, text: activeDraft(readAtom, on.draft)?.text ?? "" };
};
/** The target the open box stands on, read through `get`, or null. */
export const boxAnchor = (get: AtomRead): Anchor | null =>
  get(boxDraftAtom)?.anchor ?? null;

/** Whether the open box holds what a user would miss, its words, pictures or drawing, read
 *  through `get`. */
export const boxHoldsWork = (get: AtomRead) => {
  const { on } = get(box.atom);
  return (
    on !== null && (Boolean(get(boxDraftAtom)?.drawing) || holdsDraft(get, on.draft))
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

const seatFor = (
  get: AtomRead,
  draft: Pick<BoxDraft, "anchor" | "about"> | null,
  on: Passage | null,
) => {
  const offer = draft?.anchor
    ? anchoredCommentBoxOutlet(get, { anchor: draft.anchor, about: draft.about })
    : null;
  return offer && !on?.refused.includes(offer.outlet) ? offer : null;
};
/** The outlet the open box stands in, read through `get`: the one a widget offers for its
 *  target, where placement finds that target exactly (records/thread/outlets.js,
 *  `anchoredCommentBoxOutlet`), which draws the box; null where none does. */
export const commentSeatAtom = Atom.make((get) =>
  seatFor(get, get(boxDraftAtom), get(box.atom).on),
).pipe(Atom.withEquality(alike));
/** The box's home, where it stands while no outlet takes it. A page offline has none. */
export const HOME = offlineInteractive
  ? null
  : annotationMode === "overlay"
    ? "floating"
    : "panel";
/** Where the box stands: in the outlet whose element wears this id, else at its home,
 *  `"floating"` (document-root.ts, `ChromeRoot`) or `"panel"` (panel/panel-view.ts). */
export const commentSeat = Atom.make((get) => get(commentSeatAtom)?.outlet ?? HOME);
export const CommentSeat = UiAtom.share(commentSeat, { name: "CommentSeat" });

type Stood = {
  readonly element: HTMLElement;
  readonly input: InputField;
  readonly seated: boolean;
};
const field = createStateAtom<Stood | null>(null);
/** The open box's nodes, from its field standing until it goes, and whether an outlet
 *  draws them. One box stands at a time. */
export const stood: StateReading<Stood | null> = field;
/** The box's field stands in `at`, until what this gives back runs. */
export const fieldStands = (at: Stood) => {
  field.set(at);
  return () => {
    if (field.peek() === at) field.set(null);
  };
};
/** The floating box's placement, as the box's acts ask it, which the overlay makes for it
 *  and keeps for as long as that box is drawn
 *  (annotation-overlay/composing/floating-response.js). The box's view alone starts it
 *  afresh or lets it go (box-view.js, `FloatingPlace`). */
export type BoxPlacement = Readonly<{
  /** Stands the box beside its target as the page now stands. */
  place: () => void;
  /** Where the box paints, which the card Send opens grows from. */
  frame: () => SendFrame | null;
  ready: () => boolean;
  /** Where it stands the box, by its target or its words, as Floating UI names it
   *  (`bottom-start`), or null while it stands it nowhere. */
  placed: StateReading<string | null>;
}>;
const placing = createStateAtom<BoxPlacement | null>(null);
export const placement: StateReading<BoxPlacement | null> = placing;
/** The overlay places the floating box by `made`, until what this gives back runs. */
export const placedBy = (made: BoxPlacement) => {
  placing.set(made);
  return () => {
    if (placing.peek() === made) placing.set(null);
  };
};
const handoff = createStateAtom<UserIntent | null>(null);
/** Focus on its way into the box: the handoff a gesture marks, from the gesture until
 *  focus lands in the field or the handoff lets go (box-acts.js, `land`). */
export const landing: StateReading<UserIntent | null> = handoff;
export const markLanding = (intent: UserIntent | null) => handoff.set(intent);
/** Whether the box is taking focus, read through `get`: while a handoff is on its way to
 *  it, and while focus stands in its field. */
export const takingFocus = Atom.make((get) => {
  if (get(handoff.atom) !== null) return true;
  const input = get(field.atom)?.input;
  return input !== undefined && focused(get) === input;
});
/** Whether the box is taking the user into the floating panel's row, read through `get`,
 *  which the panel clears for it (panel/panel.js). */
export const entersPanel = Atom.make(
  (get) =>
    HOME === "panel" &&
    get(takingFocus) &&
    get(box.atom).on !== null &&
    get(commentSeatAtom) === null,
);
type Resting = NonNullable<ReturnType<typeof commentTarget>> | null;
const resting = createStateAtom<Resting>(null);
/** The target the box rests beside, the one `c` would open it on
 *  (comment-destination.js, `letBoxRest`). */
export const restingOn: StateReading<Resting> = resting;
export const restOn = (target: Resting) => resting.set(target);

// ---------------------------------------------------------------------------
// What it answers with
// ---------------------------------------------------------------------------

/** Other responses standing open: what they open on, the first choice that stands or, as
 *  `e` opens them, the reactions with none chosen, and how the user opened them, which
 *  decides whether that choice wears its focus ring. */
export type OptionsOpen = {
  readonly focus: "first" | "reaction";
  readonly method: "keyboard" | "mouse" | "touch" | "pen";
};
const offerNow = (get: AtomRead) => {
  const draft = get(boxDraftAtom);
  const suggest = Boolean(
    draft?.anchor?.quote &&
    !draft.about &&
    !draft.drawing &&
    !pageModeStands(get, "design"),
  );
  const stands = suggest || (!offlineInteractive && reactionEmoji().length > 0);
  return { suggest, stands, opens: stands && draft !== null };
};
const offers = Atom.make((get) => offerNow(get).opens);
// Closed again whenever the offer begins or ends.
const options = stateOf(
  Atom.writable<OptionsOpen | null, OptionsOpen | null>(
    (get) => {
      get(offers);
      return null;
    },
    (ctx, next) => ctx.setSelf(next),
  ),
);
/** Other responses open on the box as `opening` says, where it has any to show. */
export const openOptions = (opening: OptionsOpen) => {
  if (readAtom(offers)) options.set(opening);
};
export const closeOptions = () => options.set(null);
/** Other responses on the open box, read through `get`: Suggest, for a comment on quoted
 *  words that carries no drawing and isn't about the interface; whether any stands,
 *  Suggest or a reaction on a live page; and how they stand open, or null. */
export const responseOffer = (get: AtomRead) => ({
  ...offerNow(get),
  open: get(options.atom),
});
/** The keys that make `c`'s press now, each spelled as a chip spells it, read through
 *  `get`: none where the page shows no keys, as on a touchscreen. */
export const commentKeys = (get: AtomRead) => {
  if (!advertisesKeys(get)) return [];
  return (keyReading(get)?.reading.bindings ?? []).flatMap(({ binding, to }) =>
    to.scope === "page" && to.command === "comment.create" ? [spell(binding)] : [],
  );
};
