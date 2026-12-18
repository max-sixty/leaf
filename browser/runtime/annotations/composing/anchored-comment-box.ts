/* The anchored comment box, drawn where it stands (`AnchoredCommentBox`): floating over the
   page beside its target (document-root.ts, `ChromeRoot`), in the floating panel's row on
   a page that draws its own annotations (panel/panel-view.ts), or in the outlet a widget
   offers for its target (threads.ts, `ThreadCards`), which the comment's seat names
   (`commentSeatAtom`). One surface draws the box at a time, and a surface the box comes
   to draws it afresh: Effect UI places a node only in the view that draws it, and a
   widget draws its own outlet (the maintainer's pick).

   The box draws what the comment holds, which this module keeps as state atoms, each
   set by the one module that decides it: the anchored comment box (selection.js), the response
   surface (surface.js) or the reactions (reactions.js). It holds whether the box stands
   for a target, and only for its target before Comment opens; what it answers; the face
   it rests with beside the target `c` would open it on; the quote its field is
   described by; Suggest and the reactions under Other responses, and whether they stand
   open. The views that draw a box read only this module, so they load none of the
   anchored comment box's behavior. Its presses are the surface's to act on (`CommentBox`).

   A close puts the box away in the record of what it stands for (`boxSubject`), which
   the response surface alone writes: put away, the record names where the close hands
   on a user the box held (`BoxLanding`), and every write that stands the box again
   names none. Once the draw that took the box away has committed, the chrome hands them
   on (document-root.js, `ChromeRoot`; `LeaveBox`), unless a newer gesture or the close's
   own act has placed them, as every view that closes a layer does
   (records/dialog-opening.js, `handOn`). The chrome does it rather than the box, since
   a box put away from a widget's outlet is drawn afresh at its home, and a view hears
   no change to what it read as it was first drawn.

   What the box holds of the user's own lives in the comment's session (selection.js,
   `standBox`): the field each box wires as it stands takes up the words, caret and undo
   history the last held, and the user with them where they were writing there
   (records/comment-field.js, `CommentField`). The floating comment box's placement is the
   overlay's, made for that box as it stands and let go as it goes (`FloatingPlace`); it
   alone decides whether the box waits for room (`boxWithheld`), which the box draws, and
   it carries the box by the grip the box draws (annotation-overlay/surface-grip.js).

   Other responses are the kit's `Popover` (effect/ui/kit) over the field's end, opened
   from the ⋯ in the field, Tab in it, or `e`, as the anchored comment box says (selection.ts,
   `setResponseOptions`). The ⋯ names the options it controls, so the kit takes a press on
   it as its trigger's, and the field is where the kit hands focus back as they close.
   They stay open while the user goes back to the field, and close on a press outside
   them, on Escape from anywhere in the box, and as focus leaves the box. */
import {
  AtomRegistry,
  Command,
  Component,
  Context,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Popover,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Atom } from "/vendor/effect-ui.js";
import { COMMENT_HINT, DRAG_TITLE } from "../../base/voice.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { KeyScopeHere, KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import type { KeyRow } from "../../dom/keyboard/key-reading.js";
import { contents, noop } from "../../lib/effect-helpers.js";
import { PRESS } from "../../lib/keys.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { annotationMode, offlineInteractive } from "../../state/context.js";
import { actionSvg } from "../../lib/icon-paths.js";
import { TitleWhereCut } from "../../lib/tooltip.js";
import { reactionAvailable } from "../../records/thread/actions.js";
import { pendingPlacement } from "../../records/thread/anchor-placement.js";
import { anchorLabelWith, draftWords } from "../../records/thread/messages.js";
import { drawInline, InlineSchema, inlineText } from "../../lib/inline.js";
import { anchoredCommentBoxOutlet } from "../../records/thread/outlets.js";
import { threadList } from "../../records/thread/state.js";
import { resolveAnchor } from "../../readings/anchor-resolution.js";
import { followFiling } from "../../readings/passages.js";
import { spellingOf } from "../../readings/quote-search.js";
import { sameSegments, targetSegments } from "../../readings/resolved-target.js";
import { reactionEmoji } from "../../state/registry.js";
import { emojiChoices, reactionsAt } from "../../state/thread/model.js";
import type { Anchor, DraftDrawing } from "../../../types/domain.js";
import type { ThreadDraft } from "../../records/thread/anchor-placement.js";
import type { Thread } from "../../records/thread/placement.js";
import type { AnchoredCommentBoxParts } from "./selection.js";
import type { createCommentTarget } from "./comment-target.js";
import type { ReactionCommands } from "../reactions.js";
import {
  advertisesKeys,
  savedReadingSettled,
  spell,
  stepFocus,
} from "../../dom/keyboard/bindings.js";
import { keyReading } from "../../dom/keyboard/shown-keys.js";
import {
  alike,
  commentContext,
  anchoredCommentBoxCtx,
  draftContexts,
  draftsAtom,
  isAnchoredCommentBoxDraft,
  loadDraft,
} from "../../records/drafts.js";
import { exactTarget } from "../../readings/resolved-target.js";
import { CommentField, type ShelfDrawing } from "../../records/comment-field.js";
import { handOn } from "../../records/dialog-opening.js";
import { handBack, letGo } from "../../dom/focus-layers.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import type { FocusDestination } from "../../dom/focus-targets.js";
import type { UserIntent } from "../../dom/user-intent.js";
import { drawingThumbnail } from "./drawing-context.js";

/** The comment's editing session, which the anchored comment box keeps whatever passage the box
 *  stands on (selection.js; records/editor-sessions.js). */
export const COMMENT_SESSION = commentContext("");

// ---------------------------------------------------------------------------
// What the comment holds
// ---------------------------------------------------------------------------

/** The ids of the box's Other responses and of the quote its field is described by,
 *  which only one box stands at a time to wear. */
const RESPONSE_OPTIONS = "lf-response-options";
const ANCHORED_COMMENT_BOX_DRAFT = "lf-anchored-comment-box-draft";
/** The id of the field the user writes the comment in, which Other responses stand
 *  over (selection.ts, `standBox`). */
const COMMENT_FIELD = "lf-comment-field";
const ANCHORED_COMMENT_BOX_QUOTE = "lf-anchored-comment-box-quote";

// What the page's threads draw of the comment box (`anchoredCommentBoxDraft`): whether it is
// open, where it stands, what it is about and its drawing. Each is a state atom, which
// its readers follow: the box, the threads' presenter and the keys whose rows it
// decides. The anchored comment box alone sets them (selection.js). A stored draft read again, as
// another tab's write is, holds new objects for the same anchor and drawing, so those
// two compare by content (`alike`), and words alone change none of them.
export const anchoredCommentBoxOpen = createStateAtom(false);
// Whether the comment box has opened on this page, which draws its field from then on:
// a field on the page builds its editor, which a page nobody comments on is spared, and
// once drawn the field stays, unshown while the box is put away, so the box the user
// comes back to is the one they left. The anchored comment box alone sets it (selection.js).
export const anchoredCommentBoxOpened = createStateAtom(false);
export const pendingAnchor = createStateAtom<Anchor | null>(null, { equals: alike });
export const pendingAbout = createStateAtom<"design" | null>(null);
export const pendingDrawing = createStateAtom<DraftDrawing | null>(null, {
  equals: alike,
});
export const anchoredCommentBoxAbout = (get: AtomRead) => get(pendingAbout.atom);
export const anchoredCommentBoxDraft = (get: AtomRead): ThreadDraft => ({
  open: get(anchoredCommentBoxOpen.atom),
  anchor: get(pendingAnchor.atom),
  about: get(pendingAbout.atom),
  drawing: get(pendingDrawing.atom),
});
/** A passage's draft as the box keeps it, its words beside the rest, or null. */
export const anchoredCommentBoxRecord = (ctx: string) => {
  const draft = loadDraft(ctx);
  return draft && isAnchoredCommentBoxDraft(draft.payload)
    ? { ...draft.payload, text: draft.text }
    : null;
};
/** Every passage's draft that holds a drawing, box up or not, read through `get`: each is
 *  ink the user drew and has neither sent nor taken back, so the page shows all of it.
 *  The open box's drawing is the one it holds now; `open` says the box stands on it. */
export function heldDrawings(get: AtomRead) {
  get(draftsAtom);
  const at = anchoredCommentBoxCtx(get(pendingAnchor.atom));
  const held = [];
  for (const ctx of draftContexts()) {
    if (!ctx.startsWith(COMMENT_SESSION)) continue;
    const record = anchoredCommentBoxRecord(ctx);
    const drawing = ctx === at ? get(pendingDrawing.atom) : record?.drawing;
    if (!record || !drawing) continue;
    held.push({
      anchor: record.anchor,
      drawing,
      open: get(anchoredCommentBoxOpen.atom) && ctx === at,
    });
  }
  return held;
}

/** Where a close of the box hands on the user it held (surface.js, `putAway`), once the
 *  draw that took the box away has committed: back to the first of `places` that takes
 *  focus, else onto the page beside `from` (dom/focus-layers.js, `handBack`, `letGo`),
 *  while the gesture that closed it is still their latest (`intent`). */
export type BoxLanding = {
  readonly places: readonly (FocusDestination | null)[] | null;
  readonly from: Element | null;
  readonly intent: UserIntent;
};
const BoxLandingSchema = Schema.declare(
  (value): value is BoxLanding => typeof value === "object" && value !== null,
);
// What the box draws besides its draft, each a state atom its one writer sets: what the
// box stands for, which the response surface sets (surface.js, `showBox`): the target,
// open or not, compared by content as the draft's anchor is, or none, with where the
// close that put the box away hands on the user (`BoxLanding`); whether the draft
// suggests replacement text rather than comments, whether Suggest is offered, and
// whether Other responses stands open, with the choice it opens on, which the anchored
// comment box sets (selection.js); the plane its target paints in, which the surface
// sets. Its resting face and its reactions it derives from what their owners hold here
// (`restingOn`, `reactionCommands`, `standingReactions`).
export const boxSubject = createStateAtom<{
  readonly anchor: Anchor | null;
  readonly leaving: BoxLanding | null;
}>(
  { anchor: null, leaving: null },
  { equals: (a, b) => a.leaving === b.leaving && alike(a.anchor, b.anchor) },
);
/** The target the box stands for, read through `get`: open or not, or none. */
export const boxAnchor = (get: AtomRead) => get(boxSubject.atom).anchor;
export const suggesting = createStateAtom(false);
export const suggestOffered = createStateAtom(false);
export const optionsOpen = createStateAtom<OptionsOpen | null>(null);
// The commands the page's reactions post and take back by, once the page offers them,
// which the reactions hold (reactions.js, `buildReactBox`): the box offers reactions
// while they stand.
export const reactionCommands = createStateAtom<ReactionCommands | null>(null);
// Whether the anchored comment box stands, once the response surface that acts for the box has
// mounted (surface.js), so a surface draws no box before something can act on it.
export const anchoredCommentBoxStands = createStateAtom(false);
// The outlets that turned the box away as it came to them (surface.js, `admits`), by
// the id each element wears, which the anchored comment box keeps for as long as the box stays
// open on its target (selection.js, `refuseSeat`).
export const refusedSeats = createStateAtom<ReadonlySet<string>>(new Set());
type RestingTarget = NonNullable<ReturnType<ReturnType<typeof createCommentTarget>>>;
// The target the box rests beside, the one `c` would open it on, which the response
// surface decides (surface.js, `letBoxRest`).
export const restingOn = createStateAtom<RestingTarget | null>(null);
// The plane the box's target paints in, which the surface sets as the box comes to a
// target (surface.js, `showBox`, `letBoxRest`).
export const boxPlane = createStateAtom<"chrome" | "page" | null>(null);
// Whether the floating box waits out of view for room to stand, keeping its draft,
// anchor, side and caret, which its placement alone sets
// (annotation-overlay/composing/floating-response.js, `withholdBox`, `stoodAgain`): the
// box draws itself hidden while it waits, and its keys stand down (surface.js).
export const boxWithheld = createStateAtom(false);
// The reactions `e` raised in the margin, which the reactions hold (reactions.js) from the
// press until their view ends them: the anchor they react on, the element it stands on,
// where the user stood as `e` raised them, and, once a close has marked them closing,
// whether that close hands the user back.
export type MarginReactions = {
  readonly key: number;
  readonly anchor: Anchor;
  readonly target: Element;
  readonly from: Element | null;
  readonly closing: null | { readonly back: boolean };
};
export const marginReactions = createStateAtom<MarginReactions | null>(null);
/** The contribution the reactions stand in the margin by, which the margin shows in
 *  place of the cluster's choices while they stand (`standingReactions`). */
export const MARGIN_REACTIONS = "responses";
/** The reactions standing in the margin, read through `get`: the ones `e` raised until a
 *  close marks them closing, while the box stands for no other target and theirs is on
 *  the page. Their contribution, their keys and the margin's choices follow this, and
 *  the box stands aside while it holds; none of them reads the margin to know it. */
export const standingReactions = Atom.make((get) => {
  const reactions = get(marginReactions.atom);
  if (!reactions || reactions.closing) return null;
  const box = boxAnchor(get);
  if (box && !sameAnchor(box, reactions.anchor)) return null;
  followFiling(get);
  return reactions.target.isConnected ? reactions : null;
});

/** The outlet the open comment box stands in, read through `get`: the one a widget
 *  offers for its target, where placement finds that target exactly
 *  (records/thread/outlets.js, `anchoredCommentBoxOutlet`), which draws the box; null where none
 *  does, and the box floats, or stands in the floating panel's row. */
export const commentSeatAtom = Atom.make((get) => {
  const anchor = get(anchoredCommentBoxOpen.atom) ? boxAnchor(get) : null;
  const offer = anchor
    ? anchoredCommentBoxOutlet(get, { anchor, about: get(pendingAbout.atom) })
    : null;
  return offer && !get(refusedSeats.atom).has(offer.outlet) ? offer : null;
}).pipe(Atom.withEquality(alike));

// Whether a thread stands on the box's target, both read from the page as it stands. A
// quote stands only on the words it resolves to, so an edit beside them, which changes
// the context its anchor recorded, leaves its emoji pressed there, and a quote that
// resolves nowhere stands nowhere. Any other target stands by its anchor's record.
const wordsOf = (anchor: Anchor) => targetSegments(resolveAnchor(anchor));
const standsOn = (anchor: Anchor) => {
  if (!anchor.quote) return ({ anchor: its }: Thread) => sameAnchor(its, anchor);
  const words = wordsOf(anchor);
  const spelling = spellingOf(anchor.quote);
  // Only a reaction whose quote is spelled alike can stand on the same words, which
  // spares resolving the rest.
  return ({ anchor: its }: Thread) =>
    its?.quote !== undefined &&
    spellingOf(its.quote) === spelling &&
    words.length > 0 &&
    sameSegments(words, wordsOf(its));
};
/** The name of what `anchor` points at, as the box says it, read through `get`, without
 *  the section sign a heading's name starts with. */
const targetName = (get: AtomRead, anchor: Anchor, about: string | null) =>
  inlineText(anchorLabelWith(get, anchor, about)).replace(/^§\s*/, "");
/** Other responses on the box's target, read through `get`: whether any stands, Suggest
 *  where the anchored comment box offers it or a reaction once the page offers them, and whether
 *  they would open now, which takes a target. */
export const responseOffer = (get: AtomRead) => {
  const stands =
    get(suggestOffered.atom) ||
    (get(reactionCommands.atom) !== null && reactionEmoji().length > 0);
  return { stands, opens: stands && boxAnchor(get) !== null };
};
/** The box's chips on `anchor`, read through `get`: every reaction the page offers, each
 *  in force where it stands on the target, as a reply's strip wears them. */
export const boxChoices = (get: AtomRead, anchor: Anchor | null) =>
  emojiChoices(
    reactionEmoji(),
    anchor && reactionAvailable(get)
      ? reactionsAt(threadList(get), standsOn(anchor))
      : [],
  );

// ---------------------------------------------------------------------------
// What the box draws
// ---------------------------------------------------------------------------

const Does = Schema.Literals(["pending", "runs", "unavailable"]);
// Other responses standing open: the choice they open on, the first that stands or the
// first reaction, as `e` opens them, and how the user opened them, which decides whether
// that choice wears its focus ring.
const OptionsOpen = Schema.Struct({
  focus: Schema.Literals(["first", "reaction"]),
  method: Schema.Literals(["keyboard", "mouse", "touch", "pen"]),
});
export type OptionsOpen = typeof OptionsOpen.Type;
const BoxReading = Schema.Struct({
  // What the box answers, as its group names it, and whether a target stands with the
  // anchored comment box closed, so only its target is chosen and Comment is the press.
  label: Schema.String,
  targetOnly: Schema.Boolean,
  open: Schema.Boolean,
  // The plane the box paints in, its target's.
  plane: Schema.NullOr(Schema.Literals(["chrome", "page"])),
  // Whether the floating box waits for room (`boxWithheld`).
  withheld: Schema.Boolean,
  // The face the box rests with (surface.js, `letBoxRest`).
  rest: Schema.NullOr(
    Schema.Struct({ label: Schema.String, words: InlineSchema, key: Schema.String }),
  ),
  // The words the field is described by, the open draft's target, quiet where the page
  // shows it.
  quote: Schema.Struct({ words: Schema.String, quiet: Schema.Boolean }),
  // Suggest, where it stands, and whether the draft suggests already, which its press
  // takes back.
  suggest: Schema.Struct({ offered: Schema.Boolean, suggesting: Schema.Boolean }),
  // Other responses' trigger, which stands while any of them does and takes a press
  // while they would open (`responseOffer`), and whether they stand open.
  trigger: Schema.Struct({ hidden: Schema.Boolean, disabled: Schema.Boolean }),
  optionsOpen: Schema.NullOr(OptionsOpen),
  // The reactions, once the page offers them: each emoji, whether it stands on the
  // target, and what a press of it does now.
  reactions: Schema.NullOr(
    Schema.Struct({
      does: Does,
      chips: Schema.Array(
        Schema.Struct({ emoji: Schema.String, pressed: Schema.Boolean }),
      ),
    }),
  ),
  // Whether the reactions stand in the margin, which the box stands aside for
  // (`standingReactions`).
  raised: Schema.Boolean,
  // Whether the field is drawn (`anchoredCommentBoxOpened`).
  drawn: Schema.Boolean,
  // The comment's field (records/comment-field.js): the draft it writes, the passage's, and
  // what it says and sends, which the draft's mode decides; why it takes no picture,
  // as a suggestion takes none; and the second send an outlet's hold offers, which a
  // suggestion and a drawing's comment hold nothing with (`$events`, comment).
  field: Schema.Struct({
    draft: Schema.String,
    label: Schema.String,
    hint: Schema.String,
    sends: Schema.String,
    refusesMedia: Schema.NullOr(Schema.String),
    alternate: Schema.NullOr(Schema.String),
  }),
});
type BoxReading = typeof BoxReading.Type;

/** The keys that make `c`'s press now, each spelled as a chip spells it, read through
 *  `get`: none where the page shows no keys, as on a touchscreen. */
export const commentKeys = (get: AtomRead) => {
  if (!advertisesKeys(get)) return [];
  return (keyReading(get)?.reading.bindings ?? []).flatMap(({ binding, to }) =>
    to.scope === "page" && to.command === "comment.create" ? [spell(binding)] : [],
  );
};
// The face the box rests with beside its resting target: the target's name, the words
// of a draft kept there, since `c` opens the box on them, and the keys that open it,
// where any do.
const restFace = (get: AtomRead) => {
  const target = get(restingOn.atom);
  const key = target ? commentKeys(get).join(" ") : "";
  if (!target || !key) return null;
  const ctx = anchoredCommentBoxCtx(target.anchor);
  const draft = get(draftsAtom).find(({ context }) => context === ctx);
  return {
    label: targetName(get, target.anchor, null),
    words: draft ? draftWords(draft, get) : "",
    key,
  };
};
const readBox = (get: AtomRead): BoxReading => {
  const offer = responseOffer(get);
  const anchor = boxAnchor(get);
  const draft = anchoredCommentBoxDraft(get);
  const open = draft.open;
  const label = anchor ? targetName(get, anchor, draft.about) : "";
  // The box is named for the target of the draft it writes, which stands while the
  // user's location moves on to another target.
  const named = draft.anchor ? targetName(get, draft.anchor, draft.about) : label;
  // The quote says the open draft's target; the page shows a target it finds, unless the
  // comment is about the interface.
  const quoted =
    open && draft.anchor
      ? inlineText(anchorLabelWith(get, draft.anchor, draft.about))
      : "";
  const resolved = pendingPlacement(get);
  const located = Boolean(resolved && resolved.status !== "outdated");
  const settled = savedReadingSettled(get);
  const available = reactionAvailable(get);
  return {
    label: label ? `Respond to ${label}` : "Respond",
    targetOnly: Boolean(anchor && !open),
    open,
    plane: get(boxPlane.atom),
    withheld: get(boxWithheld.atom),
    rest: restFace(get),
    quote: { words: quoted, quiet: !quoted || (located && !draft.about) },
    suggest: { offered: get(suggestOffered.atom), suggesting: get(suggesting.atom) },
    trigger: { hidden: !offer.stands, disabled: !offer.opens },
    optionsOpen: get(optionsOpen.atom),
    reactions: get(reactionCommands.atom)
      ? {
          does: !settled ? "pending" : available ? "runs" : "unavailable",
          chips: boxChoices(get, anchor).map(({ emoji, inForce }) => ({
            emoji,
            pressed: Boolean(inForce),
          })),
        }
      : null,
    raised: get(standingReactions) !== null,
    drawn: get(anchoredCommentBoxOpened.atom),
    field: {
      draft: anchoredCommentBoxCtx(draft.anchor),
      label: named ? `Comment on ${named}` : "Comment",
      hint: get(suggesting.atom)
        ? "Replacement text"
        : draft.about
          ? "Comment on the interface…"
          : COMMENT_HINT,
      sends: get(suggesting.atom) ? "suggest" : "comment",
      refusesMedia: get(suggesting.atom)
        ? "Images can be added to comments, not replacement text"
        : null,
      alternate:
        get(suggesting.atom) || draft.drawing
          ? null
          : (get(commentSeatAtom)?.hold ?? null),
    },
  };
};
const boxAtom = Atom.make(readBox).pipe(Atom.withEquality(Equal.equals));

// The comment's drawing as its field's shelf draws it: a thumbnail of the ink over the
// page behind it, made once for each drawing and target (drawing-context.js,
// `drawingThumbnail`), which says how far it has got with the page as it settles. Each
// new picture carries a number of its own, so a reader of the shelf tells its ink from
// the last picture's.
let thumbnails = 0;
const drawingShelf = Atom.make((get): ShelfDrawing | null => {
  const drawing = get(pendingDrawing.atom);
  if (!drawing) return null;
  const anchor = get(pendingAnchor.atom);
  const target = anchor ? exactTarget(resolveAnchor(anchor)) : null;
  const made: ShelfDrawing = {
    strokes: drawing.strokes.length,
    context: "pending",
    canvas: drawingThumbnail(drawing, target, (context, detail) =>
      get.setSelf({ ...made, context, ...(detail && { detail }) }),
    ),
  };
  (made.canvas as HTMLElement).dataset.lfDrawingVersion = String(++thumbnails);
  return made;
});
const DrawingShelf = UiAtom.share(drawingShelf, { name: "AnchoredCommentBox.drawing" });
const AnchoredCommentBoxReading = UiAtom.share(boxAtom, {
  name: "AnchoredCommentBox",
  schema: BoxReading,
});

// The comment box's home, where it stands while no outlet takes it, by the document's
// configuration: floating over a page Leaf annotates, and in the floating panel's row on
// a page that draws its own annotations. A page offline has none.
const home = offlineInteractive
  ? null
  : annotationMode === "overlay"
    ? "floating"
    : "panel";

/** Where the comment box stands: in the outlet whose element wears this id
 *  (`commentSeatAtom`), which draws the box (threads.ts, `ThreadCards`), else at its
 *  home, `"floating"` (document-root.ts, `ChromeRoot`) or `"panel"`
 *  (panel/panel-view.ts), or nowhere, before the anchored comment box stands. */
export const commentSeat = Atom.make((get) =>
  get(anchoredCommentBoxStands.atom) ? (get(commentSeatAtom)?.outlet ?? home) : null,
);
export const CommentSeat = UiAtom.share(commentSeat, {
  name: "CommentSeat",
  schema: Schema.NullOr(Schema.String),
});

// ---------------------------------------------------------------------------
// What the box acts by
// ---------------------------------------------------------------------------

/** What the boxes act by, which the application provides from the response surface
 *  (surface.js, `box`) and the reactions (reactions.js, `reactOnBox`): a box's field
 *  standing, the floating comment box's placement, and the box's presses. */
export class CommentBox extends Context.Service<
  CommentBox,
  Readonly<{
    admits: (element: HTMLElement) => boolean;
    refuseSeat: (element: HTMLElement) => unknown;
    standBox: (
      box: AnchoredCommentBoxParts,
      inline: boolean,
    ) => { placed: () => void; go: () => void };
    floatBox: (element: HTMLElement) => { shown: () => void; letGo: () => void };
    pressComment: () => unknown;
    pressRest: () => unknown;
    pressSuggest: () => unknown;
    closeOptions: () => unknown;
    leaveOptions: (get: AtomRead) => unknown;
    toggleOptions: (method: OptionsOpen["method"]) => unknown;
    react: (emoji: string) => unknown;
    // The comment's words as the user writes them, and its sends, the second one's
    // where `alternate` (selection.js).
    save: (value: string) => unknown;
    send: (raw: string, alternate: boolean) => unknown;
    undoStroke: () => unknown;
    removeDrawing: () => unknown;
  }>
>()("leaf/CommentBox") {}

const Press = Schema.Literals([
  "comment",
  "rest",
  "suggest",
  "react",
  "close-options",
  "leave-options",
  "options",
  "save",
  "send",
  "alternate",
  "undo-stroke",
  "remove-drawing",
]);
class PressBox extends Command.Service<PressBox>()("AnchoredCommentBox.press", {
  args: { press: Press, words: Schema.String },
}) {}
const pressLayer = PressBox.toLayer(
  Effect.gen(function* () {
    const box = yield* CommentBox;
    const registry = yield* AtomRegistry.AtomRegistry;
    return ({ press, words }) =>
      Effect.sync(() => {
        if (press === "comment") box.pressComment();
        else if (press === "rest") box.pressRest();
        else if (press === "suggest") box.pressSuggest();
        else if (press === "close-options") box.closeOptions();
        else if (press === "leave-options")
          box.leaveOptions((atom) => registry.get(atom));
        else if (press === "options") box.toggleOptions(words as OptionsOpen["method"]);
        else if (press === "save") box.save(words);
        else if (press === "send" || press === "alternate")
          box.send(words, press === "alternate");
        else if (press === "undo-stroke") box.undoStroke();
        else if (press === "remove-drawing") box.removeDrawing();
        else box.react(words);
      });
  }),
);
const pressing = (press: typeof Press.Type, words = "") =>
  PressBox.make({ press, words });

/** Where the close that last put the box away hands on the user it held, which the
 *  chrome follows (document-root.js, `ChromeRoot`), read from the record of what the box
 *  stands for (`boxSubject`). */
export const BoxLeaving = UiAtom.share(
  Atom.make((get) => get(boxSubject.atom).leaving),
  { name: "AnchoredCommentBox.leaving", schema: Schema.NullOr(BoxLandingSchema) },
);
/** Hands on the user a close of the box held, as `landing` says, once the draw that
 *  took the box away has committed (records/dialog-opening.js, `handOn`). Either way
 *  the landing takes focus off a field the draw hid, so it names no layer to blur. A
 *  user a newer gesture, or the close's own act, has placed stays where they were
 *  placed. */
export const LeaveBox = Command.make(
  "AnchoredCommentBox.leave",
  { args: { landing: BoxLandingSchema } },
  ({ landing }) =>
    Effect.gen(function* () {
      if (landing.intent())
        yield* handOn(readAtom, null, () => {
          if (landing.places) handBack(...landing.places);
          else letGo(landing.from);
        });
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// The box's own nodes
// ---------------------------------------------------------------------------

// The box's field stands in its `.lf-anchored-comment-box-draft` wrapper while the box is open: the
// comment's field (records/comment-field.js), with Other responses' trigger beside its words,
// which takes up what the comment held as the last box went, as it presents the
// comment's editing session. An outlet judges whether it takes the box as the box comes
// to it, and one that turns it away leaves it at its home (surface.js, `admits`); one
// that takes it stands it for those waiting on where the box is, and the anchored comment box takes
// the user into it where they were writing in the last (selection.js, `standBox`).
const StandBox = Mount.make(
  "AnchoredCommentBox.standBox",
  { args: { inline: Schema.Boolean, draft: Schema.NullOr(Schema.String) } },
  (wrapper: HTMLElement, args, changes) =>
    Effect.gen(function* () {
      const box = yield* CommentBox;
      const element =
        wrapper.closest<HTMLElement>(".lf-anchored-comment-box") ?? wrapper;
      if (args.inline && !box.admits(element)) {
        box.refuseSeat(element);
        return Component.noop;
      }
      let stood: { input: Element; go: () => void } | null = null;
      const stand = (draft: string | null) => {
        const input = draft
          ? wrapper.querySelector<AnchoredCommentBoxParts["input"]>(
              `:scope ${TEXT_FIELD}`,
            )
          : null;
        const trigger = wrapper.querySelector<HTMLElement>(".lf-response-trigger");
        if (stood?.input === input) return;
        stood?.go();
        stood = null;
        if (!input || !trigger) return;
        const { placed, go } = box.standBox({ element, input, trigger }, args.inline);
        stood = { input, go };
        placed();
      };
      yield* Effect.addFinalizer(() => Effect.sync(() => stood?.go()));
      stand(args.draft);
      yield* Stream.runForEach(changes, ({ draft }) => Effect.sync(() => stand(draft)));
      return Component.noop;
    }),
);

// The comment's field (records/comment-field.js), keyed by the passage's draft, in the comment's
// editing session, which the anchored comment box keeps for the page's life, so the field each box
// draws takes up the caret and history the last held (selection.js, `standBox`): what
// the draft's mode says and sends, its drawing in its shelf, and Other responses' ⋯
// beside its words, which follows whether its options stand, would open, and stand
// open. It is the field Other responses stand over and hand focus back to
// (`COMMENT_FIELD`, Dialog's `finalFocus`), described by the quote it is about.
const field = (
  h: H,
  box: BoxReading,
  drawing: ShelfDrawing | null,
  ring: "over" | "self",
) =>
  CommentField(h, {
    key: box.field.draft,
    props: {
      draft: box.field.draft,
      session: COMMENT_SESSION,
      // A floating comment box rings its box over it; one in a row or an outlet rings the
      // editor alone (`.lf-response-control`).
      ring,
      name: "comment",
      label: box.field.label,
      hint: box.field.hint,
      sends: box.field.sends,
      refusesMedia: box.field.refusesMedia,
      alternate: box.field.alternate,
      drawing,
      marks: {
        id: COMMENT_FIELD,
        class: "lf-ui lf-response-control",
        "aria-describedby": ANCHORED_COMMENT_BOX_QUOTE,
        "data-final-focus": RESPONSE_OPTIONS,
      },
    },
    onEmit: {
      Edited: ({ value }) => BoxMessage.Edited({ value }),
      RequestedSend: ({ raw, alternate }) => BoxMessage.Sending({ raw, alternate }),
      PressedKey: () => undefined,
      PressedRest: () => undefined,
      PressedStop: () => undefined,
      RequestedUndoStroke: () => BoxMessage.UndidStroke(),
      RequestedRemoveDrawing: () => BoxMessage.RemovedDrawing(),
    },
    slots: {
      trailing: actionPress(
        h,
        "symbol",
        "lf-response-trigger",
        "Other responses",
        { key: "trigger", action: "more" },
        (press) =>
          press
            .attr("data-lf-disc", "")
            // The kit's popover takes a press on the control naming it as its
            // trigger's, not a press outside it.
            .attr("aria-controls", RESPONSE_OPTIONS)
            .attr("aria-expanded", box.optionsOpen !== null ? "true" : "false")
            .attr("hidden", box.trigger.hidden ? "" : undefined)
            .attr("aria-disabled", box.trigger.disabled ? "true" : undefined)
            .on(
              "click",
              ({ pointerType }) =>
                BoxMessage.PressedTrigger({
                  method:
                    pointerType === ""
                      ? "keyboard"
                      : pointerType === "touch" || pointerType === "pen"
                        ? pointerType
                        : "mouse",
                }),
              { preventDefault: "always" },
            ),
      ),
    },
  });

// The floating comment box, which the overlay places beside its target while it stands.
// Its placement decides when the box waits for room (`boxWithheld`), and the box draws
// that; once a draw that shows the box again has committed, the placement puts back the
// user it held while the box waited (floating-response.js, `shown`), since only a drawn
// field takes focus.
const FloatingPlace = Mount.make(
  "AnchoredCommentBox.float",
  { args: { withheld: Schema.Boolean } },
  (element: HTMLElement, _first, changes) =>
    Effect.gen(function* () {
      const box = yield* CommentBox;
      const placement = yield* Effect.acquireRelease(
        Effect.sync(() => box.floatBox(element)),
        ({ letGo }) => Effect.sync(letGo),
      );
      return yield* Stream.runForEach(changes, ({ withheld }) =>
        Effect.sync(() => {
          if (!withheld) placement.shown();
        }),
      ).pipe(Effect.as(Component.noop));
    }),
);

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

const BoxMessage = UiSchema.TaggedEnum({
  PressedComment: {},
  PressedRest: {},
  PressedSuggest: {},
  PressedReaction: { emoji: Schema.String },
  ClosedOptions: {},
  LeftOptions: {},
  PressedOptionKey: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
  // The ⋯ in the field, pressed by the pointer or key it names.
  PressedTrigger: { method: Schema.Literals(["keyboard", "mouse", "touch", "pen"]) },
  // The field's words and its sends and the drawing's presses in its shelf.
  Edited: { value: Schema.String },
  Sending: { raw: Schema.String, alternate: Schema.Boolean },
  UndidStroke: {},
  RemovedDrawing: {},
});

type H = Html.H<(typeof BoxMessage)["Type"]>;
// A press that keeps the caret and focus where they are.
const keepsFocus = { preventDefault: "always" } as const;

type Face = {
  action?: string;
  glyph?: string;
  label: string;
  collapse: boolean;
  behavior?: string;
};
// The box's presses share one control grammar of their own: the field's type, border,
// height and floating elevation, without claiming to be target-margin entries, so
// Comment, Suggest and the reactions change vocabulary without each inventing a button
// shape (lib/control-faces.js, `response`). A reaction shows its emoji, and Leaf's own
// actions their symbol (icon-paths.js, `ACTIONS`), followed by the label unless the
// action is collapsed, whose label is only its accessible name and its tooltip.
const responsePress = (h: H, cls: string, face: Face) =>
  h.button
    .attrs(pressAttributes("response", `${cls} lf-response-action`))
    .attr("data-lf-behavior", face.behavior ?? "action")
    .attr("aria-label", face.label)
    .attr("title", face.collapse ? face.label : undefined)
    .children(
      face.action
        ? actionSvg(h, face.action, "lf-action-icon")
        : h.span
            .class("lf-response-action-glyph")
            .attr("aria-hidden", "true")
            .children(face.glyph ?? ""),
      face.collapse
        ? null
        : h.span
            .class("lf-response-action-space")
            .attr("aria-hidden", "true")
            .children(" "),
      face.collapse
        ? null
        : h.span.class("lf-response-action-label").children(face.label),
    );

const reactionScope = (emoji: string, does: typeof Does.Type) => ({
  scope: `reaction-chip:${emoji}`,
  title: null,
  stands: "around" as const,
  rows: [
    {
      command: "reaction.press",
      keys: [],
      title: `toggle ${emoji} reaction`,
      does,
    },
  ],
});

const OptionsRef = Html.ref("AnchoredCommentBox.options", "div");
const FirstReactionRef = Html.ref("AnchoredCommentBox.firstReaction", "button");
// Moves focus one choice on through Other responses (bindings.ts, `stepFocus`).
const StepOption = Command.make(
  "AnchoredCommentBox.stepOption",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const options = Option.getOrNull(yield* refs.lookup(OptionsRef));
      if (options)
        stepFocus(
          [...options.querySelectorAll(".lf-response-action:not([hidden])")],
          binding,
        );
      return Component.noop;
    }),
);

// The keys of Other responses while they stand open. Escape closes them from anywhere
// in the box, over whatever the user is in. A choice's keys work while focus is on one,
// in the scope the list names, so they stand ahead of neither the field's send nor its
// typing: digits react, `e` moves to the first reaction, as it opens the options on it,
// arrows step, and Enter and Space press the choice, as the browser presses a button. Tab is the browser's: it walks the field and the choices in
// their order and on out of the box, which closes them.
const OPTIONS_TITLE = "With other responses open";
const optionKeys = (h: H, reactions: BoxReading["reactions"]) => {
  const count = Math.min(reactions?.chips.length ?? 0, 9);
  const choices: KeyRow[] = [
    ...(count
      ? [
          {
            command: "response.reaction.choose",
            keys: Array.from({ length: count }, (_, at) => String(at + 1)),
            label: count > 1 ? `1–${count}` : "1",
            description: (reactions?.chips ?? [])
              .slice(0, 9)
              .map(({ emoji }, at) => `${at + 1} ${emoji}`)
              .join(", "),
            title: "react",
            does: reactions?.does ?? "unavailable",
          },
        ]
      : []),
    ...(count
      ? [
          // The page's `e` (reactions.ts, `openKeys`), which here moves the user to
          // the reactions already open, so `?` and the key hints show one `e`.
          {
            command: "reaction.open",
            keys: ["e"],
            description: "On the selection or the focused item",
            title: "reactions",
            does: "runs" as const,
          },
        ]
      : []),
    {
      command: "response.move",
      keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      title: "move",
      repeat: true,
      does: "runs",
    },
    { command: "response.activate", keys: PRESS, title: "choose", does: "browser" },
  ];
  const pressed = ({ command, binding }: { command: string; binding: string | null }) =>
    BoxMessage.PressedOptionKey({ command, binding });
  return [
    KeyScopeRows(h, {
      key: "options-keys",
      props: {
        scope: {
          scope: "response-options",
          title: OPTIONS_TITLE,
          stands: "over",
          rows: [
            {
              command: "response.close",
              keys: ["Escape"],
              title: "close",
              does: "runs",
            },
          ],
        },
      },
      onEmit: { Pressed: pressed },
    }),
    KeyScopeRows(h, {
      key: "choice-keys",
      props: {
        scope: {
          scope: CHOICES,
          title: OPTIONS_TITLE,
          stands: "around",
          rows: choices,
        },
      },
      onEmit: { Pressed: pressed },
    }),
  ];
};
// The scope the open list names, where a choice's keys work.
const CHOICES = "response-choices";

/** The anchored comment box on the surface drawing it: `AnchoredCommentBox(h, { key, props: {
 *  surface } })`, `surface` saying whether it floats over the page, which the overlay
 *  places (`"floating"`), stands in the floating panel's row (`"panel"`), or stands in a
 *  widget's outlet (`"inline"`). */
const AnchoredCommentBoxNoDeps = Html.component({
  name: "leaf/AnchoredCommentBox",
  props: Schema.Struct({ surface: Schema.Literals(["floating", "panel", "inline"]) }),
  model: Schema.Null,
  message: BoxMessage,
  reads: { box: AnchoredCommentBoxReading, drawing: DrawingShelf },
}).make({
  init: () => null,
  update: {
    PressedComment: ($) => $.run(pressing("comment")),
    PressedRest: ($) => $.run(pressing("rest")),
    PressedSuggest: ($) => $.run(pressing("suggest")),
    PressedReaction: ($, { emoji }) => $.run(pressing("react", emoji)),
    ClosedOptions: ($) => $.run(pressing("close-options")),
    LeftOptions: ($) => $.run(pressing("leave-options")),
    // Other responses open by the ⋯ only where they would (`responseOffer`).
    PressedTrigger: ($, { method }) =>
      $.reads.box.trigger.disabled ? $.model : $.run(pressing("options", method)),
    Edited: ($, { value }) => $.run(pressing("save", value)),
    Sending: ($, { raw, alternate }) =>
      $.run(pressing(alternate ? "alternate" : "send", raw)),
    UndidStroke: ($) => $.run(pressing("undo-stroke")),
    RemovedDrawing: ($) => $.run(pressing("remove-drawing")),
    // A digit presses its reaction as a pointer would, and an arrow steps on.
    PressedOptionKey: ($, { command, binding }) => {
      if (command === "response.close") return $.run(pressing("close-options"));
      if (command === "response.move" && binding)
        return $.run(StepOption.make({ binding }));
      if (command === "reaction.open")
        return $.run(HtmlCommand.focus(FirstReactionRef, noop));
      const chip =
        command === "response.reaction.choose" &&
        $.reads.box.reactions?.chips[Number(binding) - 1];
      return chip ? $.run(pressing("react", chip.emoji)) : $.model;
    },
  },
  view: (h) => {
    const { surface } = h.props;
    const inline = surface === "inline";
    const box = h.reads.box;
    const { reactions } = box;
    const restLabel = box.rest?.label ?? "";
    const shell = h.div
      .class("lf-ui lf-anchored-comment-box lf-target-paint")
      // Leaf's own where it stands in a widget (readings/passages.js, `leafSurface`).
      .attr("data-lf-runtime", "")
      .attr("role", "group")
      .attr("aria-label", box.label)
      // The anchored comment box's place, whose keys work wherever the user is in the box
      // (surface.js, `anchoredCommentBoxKeys`).
      .attr(KEY_SCOPE, "comment-box")
      // A public part a theme restyles (`layer.chrome_restyle`), its ground inside it.
      .attr("part", "comment-box")
      // In flow, as an outlet and the floating panel's row stand it, or floating.
      .attr("data-lf-presentation", surface === "floating" ? undefined : "inline")
      .attr("data-lf-target-only", box.targetOnly ? "" : undefined)
      .attr("data-lf-paint-plane", box.plane ?? undefined)
      .attr("data-lf-rest", box.rest ? "" : undefined)
      // Floating, hidden while it waits for room (annotation-chrome.css).
      .attr("data-lf-withheld", surface === "floating" && box.withheld ? "" : undefined)
      .attr("data-lf-margin-raised", box.raised ? "1" : undefined);
    return (
      surface === "floating"
        ? shell.onMount(FloatingPlace({ withheld: box.withheld }))
        : shell
    ).children(
      h.div
        .key("draft")
        .class("lf-ui lf-anchored-comment-box-draft")
        .attr("id", ANCHORED_COMMENT_BOX_DRAFT)
        .attr("data-lf-open", box.open ? "" : undefined)
        .onMount(StandBox({ inline, draft: box.open ? box.field.draft : null }))
        .children(
          // Never shown: the words the field's description reads (`field`). lf-ui on
          // the element itself, since "which section is this in" is asked as
          // `[id]:not(.lf-ui)` of the element rather than of its ancestors.
          h.blockquote
            .key("quote")
            .class(box.quote.quiet ? "lf-ui lf-quiet" : "lf-ui")
            .attr("id", ANCHORED_COMMENT_BOX_QUOTE)
            .attr("hidden", "")
            .children(box.quote.words),
          box.drawn
            ? field(h, box, h.reads.drawing, surface === "floating" ? "over" : "self")
            : null,
        ),
      responsePress(h, "lf-anchored-comment-box-comment", {
        action: "comment",
        label: "Comment",
        collapse: false,
        behavior: "disclosure",
      })
        .key("comment")
        .attr("id", "lf-comment-button")
        .attr("aria-expanded", "false")
        .on("click", BoxMessage.PressedComment()),
      // The field's face while the box rests (surface.js, `letBoxRest`). `c` is its keyboard
      // route, and the box goes with the focus Tab would take to it, so Tab skips it, and
      // a press on it leaves focus on its target until the press opens the field.
      h.button
        .key("rest")
        .attrs(pressAttributes("response", "lf-anchored-comment-box-rest"))
        .attr("tabindex", "-1")
        .attr("aria-description", restLabel ? `Comment on ${restLabel}` : undefined)
        .on("mousedown", () => undefined, keepsFocus)
        .on("click", BoxMessage.PressedRest())
        .onMount(TitleWhereCut({}))
        .children(
          box.rest
            ? h.span
                .class("lf-compose-placeholder")
                .attr("data-lf-words", box.rest.words ? "" : undefined)
                .children(
                  h.span
                    .class("lf-compose-placeholder-words")
                    .children(
                      box.rest.words ? drawInline(h, box.rest.words) : COMMENT_HINT,
                    ),
                  h.kbd
                    .class("lf-key-badge")
                    .attr("aria-hidden", "true")
                    .children(box.rest.key),
                )
            : null,
        ),
      Popover(h, {
        key: "options",
        props: {
          open: box.optionsOpen !== null,
          openMethod: box.optionsOpen?.method ?? null,
          id: RESPONSE_OPTIONS,
          // Over the field's end, where the ⋯ stands while the field is empty and its
          // words stand once they have taken the ⋯'s place.
          anchor: COMMENT_FIELD,
          side: "top",
          align: "end",
          sideOffset: 4,
          collisionPadding: 8,
          positionMethod: "fixed",
        },
        onEmit: {
          RequestedOpen: () => undefined,
          // The options stay open while the user goes back to the box's field, and go as
          // focus leaves the box (selection.ts, `leaveResponseOptions`).
          RequestedClose: ({ reason }) =>
            reason === "focus-out"
              ? BoxMessage.LeftOptions()
              : BoxMessage.ClosedOptions(),
          Settled: () => undefined,
        },
        view: (popover) =>
          popover.portal(h.div)?.children(
            popover.positioner(h.div).children(
              popover
                .popup(
                  h.div
                    .ref(OptionsRef)
                    .class("lf-response-options")
                    .attr(KEY_SCOPE, CHOICES)
                    .attr("aria-label", "Other responses"),
                )
                .children(
                  optionKeys(h, reactions),
                  responsePress(h, "lf-anchored-comment-box-suggest", {
                    action: box.suggest.suggesting ? "comment" : "suggest",
                    label: box.suggest.suggesting ? "Comment" : "Suggest",
                    collapse: true,
                  })
                    .key("suggest")
                    .attr("hidden", box.suggest.offered ? undefined : "")
                    .on("click", BoxMessage.PressedSuggest()),
                  reactions
                    ? h.span
                        .key("reactions")
                        .class("lf-react-palette")
                        .attr("role", "group")
                        .attr("aria-label", "Reactions for this selection or element")
                        .children(
                          reactions.chips.map(({ emoji, pressed }, at) => {
                            const chip = responsePress(h, "lf-react", {
                              glyph: emoji,
                              label: emoji,
                              collapse: true,
                            })
                              .key(`react:${emoji}`)
                              .attr("aria-pressed", pressed ? "true" : "false")
                              .attr("data-lf-emoji", emoji)
                              .attr(
                                "aria-disabled",
                                reactions.does === "runs" ? undefined : "true",
                              )
                              .attr(KEY_SCOPE, `reaction-chip:${emoji}`)
                              .on("click", BoxMessage.PressedReaction({ emoji }));
                            if (at > 0) return chip;
                            // `e` opens the options on their first reaction, and moves
                            // the user there while they stand open.
                            const first = chip.ref(FirstReactionRef);
                            return box.optionsOpen?.focus === "reaction"
                              ? popover.initialFocus(first)
                              : first;
                          }),
                          reactions.chips.map(({ emoji }) =>
                            KeyScopeHere(h, {
                              key: `keys:${emoji}`,
                              props: { scope: reactionScope(emoji, reactions.does) },
                              onEmit: {
                                Pressed: () => BoxMessage.PressedReaction({ emoji }),
                              },
                            }),
                          ),
                        )
                    : null,
                ),
            ),
          ) ?? contents(h, []),
      }),
      // Floating, the box is carried by its edge (annotation-overlay/surface-grip.js),
      // which its placement hears (`FloatingPlace`).
      surface === "floating"
        ? h.div.key("grip").class("lf-ui lf-surface-grip").attr("title", DRAG_TITLE)
        : null,
    );
  },
});
/** The anchored comment box (`AnchoredCommentBoxNoDeps`), whose presses the surface acts on
 *  (`CommentBox`). */
export const AnchoredCommentBox = Component.provide(AnchoredCommentBoxNoDeps, [
  pressLayer,
]);
