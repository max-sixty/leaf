/* Compiled from box.ts by build/typescript.mjs; edit that file. */ /* What the anchored comment box holds, as state its view, its acts and the page's other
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

  createStateAtom,
  readAtom,
  stateOf,

} from "../../base/state-atom.js";
import { focused } from "../../dom/focus.js";
import { pageModeStands } from "../../dom/page-modes.js";

import { advertisesKeys, spell } from "../../dom/keyboard/bindings.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import { annotationMode, offlineInteractive } from "../../state/context.js";
import { reactionEmoji } from "../../state/registry.js";
import {
  activeDraft,
  alike,
  commentContext,
  draftsAtom,
  isAnchoredCommentBoxDraft,
  loadDraft,
} from "../../records/drafts.js";
import { holdsDraft } from "../../records/comment-field.js";



import { anchoredCommentBoxOutlet } from "../../records/thread/outlets.js";



/** The comment's editing session, which the box keeps whatever passage it stands on. */
export const COMMENT_SESSION = commentContext("");

// ---------------------------------------------------------------------------
// The box and its draft
// ---------------------------------------------------------------------------

/** The passage the box stands open on, as the gesture that opened it named it. */


























const standing = createStateAtom          ({ on: null, leaving: null });
/** Where the box stands, and, once a close has put it away, where that close hands on a
 *  user the box held, which the chrome does once the draw that took it away has committed
 *  (box-view.js, `LeaveBox`). */
export const box                         = standing;
/** The box opens on the draft `draft`, under the anchor and revision the gesture names,
 *  as Design mode stands (`about`). Opened again on the draft it stands on, it keeps what
 *  it is about, the outlets that turned it away, and the row it stands level with unless
 *  the gesture points at another (`point`; undefined names none). */
export const openOn = ({
  point,
  about,
  ...opening
}                                                                            ) => {
  const { on } = standing.peek();
  const same = on?.draft === opening.draft ? on : null;
  standing.set({
    on: {
      ...opening,
      about: same ? same.about : about,
      point: point === undefined ? (same?.point ?? null) : point,
      refused: same?.refused ?? [],
    },
    leaving: null,
  });
};
/** An outlet, by the id its element wears, turns the box away. */
export const turnedAway = (outlet        ) => {
  const { on } = standing.peek();
  if (on)
    standing.set({ on: { ...on, refused: [...on.refused, outlet] }, leaving: null });
};
/** The box goes. */
export const shut = (leaving                ) => {
  standing.set({ on: null, leaving });
};

/** A passage's draft as the store keeps it, its words beside the rest, or null. */
export const keptDraft = (ctx        ) => {
  const draft = loadDraft(ctx);
  return draft && isAnchoredCommentBoxDraft(draft.payload)
    ? { ...draft.payload, text: draft.text }
    : null;
};
const draftOn = (on         , stored                                ) => {
  const kept = stored && isAnchoredCommentBoxDraft(stored.payload) ? stored : null;
  const payload = kept?.payload                                            ;
  const { anchor, revision } = payload && kept?.attempt !== on.over ? payload : on;
  return {
    anchor,
    revision,
    about: payload ? payload.about : on.about,
    suggest: payload?.suggest ?? false,
    drawing: payload?.drawing ?? null,
  };
};

const sameDraft = (a                 , b                 ) =>
  a === b ||
  (a !== null &&
    b !== null &&
    (Object.keys(a)                      ).every((key) => alike(a[key], b[key])));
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
export const boxAnchor = (get          )                =>
  get(boxDraftAtom)?.anchor ?? null;

/** Whether the open box holds what a user would miss, its words, pictures or drawing, read
 *  through `get`. */
export const boxHoldsWork = (get          ) => {
  const { on } = get(box.atom);
  return (
    on !== null && (Boolean(get(boxDraftAtom)?.drawing) || holdsDraft(get, on.draft))
  );
};

/** Every passage's draft that holds a drawing, box up or not, read through `get`: each is
 *  ink the user drew and has neither sent nor taken back, so the page shows all of it.
 *  `open` says the box stands on it. */
export function heldDrawings(get          ) {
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
  get          ,
  draft                                           ,
  on                ,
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






const field = createStateAtom              (null);
/** The open box's nodes, from its field standing until it goes, and whether an outlet
 *  draws them. One box stands at a time. */
export const stood                             = field;
/** The box's field stands in `at`, until what this gives back runs. */
export const fieldStands = (at       ) => {
  field.set(at);
  return () => {
    if (field.peek() === at) field.set(null);
  };
};
/** The floating box's placement, as the box's acts ask it, which the overlay makes for it
 *  and keeps for as long as that box is drawn
 *  (annotation-overlay/composing/floating-response.js). The box's view alone starts it
 *  afresh or lets it go (box-view.js, `FloatingPlace`). */







const placing = createStateAtom                     (null);
export const placement                                    = placing;
/** The overlay places the floating box by `made`, until what this gives back runs. */
export const placedBy = (made              ) => {
  placing.set(made);
  return () => {
    if (placing.peek() === made) placing.set(null);
  };
};
const handoff = createStateAtom                   (null);
/** Focus on its way into the box: the handoff a gesture marks, from the gesture until
 *  focus lands in the field or the handoff lets go (box-acts.js, `land`). */
export const landing                                  = handoff;
export const markLanding = (intent                   ) => handoff.set(intent);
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

const resting = createStateAtom         (null);
/** The target the box rests beside, the one `c` would open it on
 *  (comment-destination.js, `letBoxRest`). */
export const restingOn                        = resting;
export const restOn = (target         ) => resting.set(target);

// ---------------------------------------------------------------------------
// What it answers with
// ---------------------------------------------------------------------------

/** Other responses standing open: the choice they open on, the first that stands or the
 *  first reaction, as `e` opens them, and how the user opened them, which decides whether
 *  that choice wears its focus ring. */




const offerNow = (get          ) => {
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
  Atom.writable                                        (
    (get) => {
      get(offers);
      return null;
    },
    (ctx, next) => ctx.setSelf(next),
  ),
);
/** Other responses open on the box as `opening` says, where it has any to show. */
export const openOptions = (opening             ) => {
  if (readAtom(offers)) options.set(opening);
};
export const closeOptions = () => options.set(null);
/** Other responses on the open box, read through `get`: Suggest, for a comment on quoted
 *  words that carries no drawing and isn't about the interface; whether any stands,
 *  Suggest or a reaction on a live page; and how they stand open, or null. */
export const responseOffer = (get          ) => ({
  ...offerNow(get),
  open: get(options.atom),
});
/** The keys that make `c`'s press now, each spelled as a chip spells it, read through
 *  `get`: none where the page shows no keys, as on a touchscreen. */
export const commentKeys = (get          ) => {
  if (!advertisesKeys(get)) return [];
  return (keyReading(get)?.reading.bindings ?? []).flatMap(({ binding, to }) =>
    to.scope === "page" && to.command === "comment.create" ? [spell(binding)] : [],
  );
};
