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
   undo history, upload and dictation, lives in the comment's editing session
   (`COMMENT_SESSION`; records/editor-sessions.js).

   This module alone changes that state, through the operations beside each piece of it;
   every other reads it (`StateReading`). box-acts.js composes them into what the user's
   gestures do. */
import { Atom, UiAtom } from "/vendor/effect-ui.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  type StateReading,
} from "../../base/state-atom.js";
import { pageModeStands } from "../../dom/page-modes.js";
import { advertisesKeys, spell } from "../../dom/keyboard/bindings.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { annotationMode, offlineInteractive } from "../../state/context.js";
import { reactionEmoji } from "../../state/registry.js";
import {
  activeDraft,
  alike,
  commentContext,
  draftContexts,
  draftsAtom,
  isAnchoredCommentBoxDraft,
  loadDraft,
} from "../../records/drafts.js";
import { holdsDraft } from "../../records/comment-field.js";
import type { Leaving } from "../../records/dialog-opening.js";
import type { InputField } from "../../records/editor-sessions.js";
import type { SendFrame } from "../../records/thread/destination.js";
import { anchoredCommentBoxOutlet } from "../../records/thread/outlets.js";
import type { Anchor } from "../../../types/domain.js";
import type { commentTarget } from "./comment-target.js";

/** The comment's editing session, which the box keeps whatever passage it stands on. */
export const COMMENT_SESSION = commentContext("");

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
/** The box opens on `on`, or stands on in it as it changes. */
export const openOn = (on: Passage) => standing.set({ on, leaving: null });
/** An outlet, by the id its element wears, turns the box away. */
export const turnedAway = (outlet: string) => {
  const { on } = standing.peek();
  if (on) openOn({ ...on, refused: [...on.refused, outlet] });
};
/** The box goes, and Other responses with it. */
export const shut = (leaving: Leaving | null) => {
  closeOptions();
  standing.set({ on: null, leaving });
};

/** A passage's draft as the store keeps it, its words beside the rest, or null. */
export const keptDraft = (ctx: string) => {
  const draft = loadDraft(ctx);
  return draft && isAnchoredCommentBoxDraft(draft.payload)
    ? { ...draft.payload, text: draft.text }
    : null;
};
const draftOn = (on: Passage, stored: ReturnType<typeof loadDraft>) => {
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
 *  hearing each keystroke, or null while no box stands open. */
export const boxDraftAtom = Atom.make((get) => {
  const { on } = get(box.atom);
  return on && draftOn(on, activeDraft(get, on.draft));
}).pipe(Atom.withEquality(sameDraft));
/** The open box's draft as it stands now, its words included, for an act, which may run
 *  inside a batch that has yet to rebuild the reading above. */
export const draftNow = () => {
  const { on } = box.peek();
  const stored = on && loadDraft(on.draft);
  return on && { ...draftOn(on, stored), text: stored?.text ?? "" };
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
  get(draftsAtom);
  const at = get(box.atom).on?.draft;
  return draftContexts().flatMap((ctx) => {
    const kept = ctx.startsWith(COMMENT_SESSION) ? keptDraft(ctx) : null;
    return kept?.drawing
      ? [{ anchor: kept.anchor, drawing: kept.drawing, open: ctx === at }]
      : [];
  });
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
/** That outlet now, for an act, as `draftNow` is the draft. */
export const seatNow = () => seatFor(readAtom, draftNow(), box.peek().on);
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
/** The floating box's placement, which the overlay makes for it and keeps for as long as
 *  that box is drawn (annotation-overlay/composing/floating-response.js). */
export type BoxPlacement = Readonly<{
  /** Stands the box beside its target, revealing a target out of view where asked, and
   *  says whether it has room to. */
  place: (options?: { reveal?: boolean }) => boolean;
  /** Has the box wait out of view for room. */
  withhold: () => void;
  /** Lets go of where the box stood, for a new place on its target. */
  restart: () => void;
  /** Lets go of its target too, and of the wait for room there. */
  clear: () => void;
  /** Where the box paints, which the card Send opens grows from. */
  frame: () => SendFrame | null;
  ready: () => boolean;
  /** The box drawn in view again after it waited for room: the user it held goes back
   *  where they were. */
  shown: () => void;
  letGo: () => void;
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
const waiting = createStateAtom(false);
/** Whether the floating box waits out of view for room to stand, keeping its draft,
 *  anchor, side and caret: the box draws itself hidden while it waits, and its keys stand
 *  down. */
export const boxWithheld: StateReading<boolean> = waiting;
/** Its placement has the box wait for room, or stand again. */
export const waitForRoom = (waits: boolean) => waiting.set(waits);
const taking = createStateAtom(false);
/** Whether the box is taking focus, from the handoff that marks it until focus lands or
 *  the handoff lets go, and while focus stands in its field. */
export const takingFocus: StateReading<boolean> = taking;
export const takesFocus = (takes: boolean) => taking.set(takes);
/** Whether the box is taking the user into the floating panel's row, read through `get`,
 *  which the panel clears for it (panel/panel.js). */
export const entersPanel = Atom.make(
  (get) =>
    HOME === "panel" &&
    get(takingFocus.atom) &&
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

/** Other responses standing open: the choice they open on, the first that stands or the
 *  first reaction, as `e` opens them, and how the user opened them, which decides whether
 *  that choice wears its focus ring. */
export type OptionsOpen = {
  readonly focus: "first" | "reaction";
  readonly method: "keyboard" | "mouse" | "touch" | "pen";
};
const options = createStateAtom<OptionsOpen | null>(null);
/** Other responses open on the box as `opening` says, where it has any to show. */
export const openOptions = (opening: OptionsOpen) => {
  if (responseOffer(readAtom).opens) options.set(opening);
};
export const closeOptions = () => options.set(null);
/** Other responses on the open box, read through `get`: Suggest, for a comment on quoted
 *  words that carries no drawing and isn't about the interface; whether any stands,
 *  Suggest or a reaction on a live page; and how they stand open, or null. */
export const responseOffer = (get: AtomRead) => {
  const draft = get(boxDraftAtom);
  const suggest = Boolean(
    draft?.anchor?.quote &&
    !draft.about &&
    !draft.drawing &&
    !pageModeStands(get, "design"),
  );
  const stands = suggest || (!offlineInteractive && reactionEmoji().length > 0);
  const opens = stands && draft !== null;
  return { suggest, stands, opens, open: opens ? get(options.atom) : null };
};
/** The keys that make `c`'s press now, each spelled as a chip spells it, read through
 *  `get`: none where the page shows no keys, as on a touchscreen. */
export const commentKeys = (get: AtomRead) => {
  if (!advertisesKeys(get)) return [];
  return (keyReading(get)?.reading.bindings ?? []).flatMap(({ binding, to }) =>
    to.scope === "page" && to.command === "comment.create" ? [spell(binding)] : [],
  );
};
