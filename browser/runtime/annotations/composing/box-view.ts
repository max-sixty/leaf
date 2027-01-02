/* The anchored comment box, drawn where it stands (`AnchoredCommentBox`): floating over
   the page beside its target (document-root.ts, `ChromeRoot`), in the floating panel's row
   on a page that draws its own annotations (panel/panel-view.ts), or in the outlet a
   widget offers for its target (annotations/thread-widgets.ts, `ThreadCards`), which the comment's seat names
   (box.js, `commentOfferAtom`). One surface draws the box at a time, and a surface the box
   comes to draws it afresh: Effect UI places a node only in the view that draws it, and a
   widget draws its own outlet (the maintainer's pick).

   The box draws what box.js holds, and says what the user did there (`BoxMessage`),
   which `BoxAct` does. It draws its field while it stands open, whose
   editor takes up the words, caret and undo history the last held
   (records/comment-field.js, `CommentField`), so an empty page builds no editor.

   The field keeps Send or Dictate as its primary action. Other responses, Suggest and
   the reactions, are the row every box opens from its ⋯ (records/field-options.ts), over
   the field's end, or under it where the box floats under what it is about; opened from
   the ⋯, Tab in the field, or `e`. They stay open while the user goes back to the field.
   A choice, like Escape, closes them and puts the user in the field (box.js,
   `closeOptions`). A press outside them, and focus leaving the box, close them as the
   kit asks, and leave the user where it took them.

   The ⋯ stands beside Dictate only while the field is empty, and the draft's first word
   takes its place, so the field spans the box in every state and nothing moves as the
   user starts typing (response.css). Max chose this over a bordered button beside the
   field, which keeps part of the box from the words and ends a sent card's message short
   of its Reply field, over hiding that button at the first key, which widens the field
   under the caret, and over no button at all, which leaves a mouse or finger no way to
   Suggest or a reaction. Rejected too: a ⋯ over the field's end, in the head row the
   floating frame reserves, which only the floating presentation has. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect.js";
import type { AtomRead } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { COMMENT_HINT } from "../../base/voice.js";
import { gripView } from "./grip-view.js";
import { focusDestination } from "../../dom/focus.js";
import { stepFocus } from "../../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import { runsIf, type KeyRow } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { buttonAttributes, buttonView } from "../../lib/controls.js";
import { keepsFocus, noop } from "../../lib/effect-helpers.js";
import { actionSvg } from "../../shared/symbols.js";
import { inlineText } from "../../lib/inline.js";
import { PRESS } from "../../lib/keys.js";
import { addressableLabelWith } from "../../readings/addressable-names.js";
import { resolveAnchor } from "../../readings/anchor-resolution.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { declareOffFlowSurface } from "../../readings/off-flow.js";
import { elementById } from "../../readings/passages.js";
import { exactTarget } from "../../readings/resolved-target.js";
import {
  CommentField,
  type ShelfDrawing,
} from "../../records/comment-field.js";
import { leaveCommand } from "../../records/dialog-opening.js";
import {
  OpenMethod,
  optionsPress,
  optionsRow,
} from "../../records/field-options.js";
import {
  reactionAvailable,
  ThreadActions,
} from "../../records/thread/actions.js";
import { anchorLabelWith } from "../../records/thread/messages.js";
import { runtimeAtoms } from "../../state/context.js";
import { sourceNodeById } from "../../state/widget-output.js";
import type { Anchor } from "../../../types/domain.js";
import { Margin } from "../overlay.js";
import { boxChoices, reactHere } from "../reactions.js";
import {
  box,
  boxAnchor,
  boxDraftAtom,
  boxField,
  boxHold,
  boxSubject,
  CommentBox,
  placement,
  responseOffer,
  standsBy,
} from "./box.js";
import { Draw } from "./drawing.js";
import { drawingPicture } from "./drawing-context.js";
import { commentOnWords, offeredWords } from "./page-selection.js";
import { quotedWords } from "../../shared/thread-readings.js";

/** The ids of the box's Other responses, of the quote its field is described by and of
 *  the field, which Other responses stand over: only one box stands at a time to wear
 *  them. */
const RESPONSE_OPTIONS = "lf-response-options";
const OPTIONS_LABEL = "Other responses";
const ANCHORED_COMMENT_BOX_QUOTE = "lf-anchored-comment-box-quote";
const COMMENT_FIELD = "lf-comment-field";

// ---------------------------------------------------------------------------
// What the box draws
// ---------------------------------------------------------------------------

// The name of what `anchor` points at, as the box says it, without the section sign a
// heading's name starts with.
const targetName = (label: string) => label.replace(/^§\s*/, "");
// What the box's own line says the comment is about: the words it quotes, else the name
// of the thing alone, without the kind of thing it is (`quote`).
const aboutWith = (get: AtomRead, anchor: Anchor, quote: string) =>
  anchor.quote || anchor.part || !anchor.element
    ? targetName(quote)
    : inlineText(
        addressableLabelWith(get, sourceNodeById(get, anchor.element)),
      ) || targetName(quote);
const offeredQuote = (get: AtomRead) => {
  const words = get(offeredWords);
  return words && `“${quotedWords(words)}”`;
};
// The open box: the draft it writes and what its field says and sends, which the draft's
// mode decides; the quote the field is described by; the reactions a live page offers,
// each pressed where it stands on the target; and the second send an outlet's hold
// offers, which a suggestion and a drawing's comment hold nothing with (`$events`,
// comment).
const openBox = (get: AtomRead) => {
  const { on } = get(box.atom);
  const draft = get(boxDraftAtom);
  if (!on || !draft) return null;
  const { anchor, about, suggest, drawing } = draft;
  const quote = anchor ? inlineText(anchorLabelWith(get, anchor, about)) : "";
  return {
    label: targetName(quote),
    about: anchor && aboutWith(get, anchor, quote),
    quote,
    suggest,
    reactions: get(runtimeAtoms.hostAvailable)
      ? {
          does: runsIf(reactionAvailable(get)),
          chips: boxChoices(get, anchor).map(({ emoji, inForce }) => ({
            emoji,
            pressed: Boolean(inForce),
          })),
        }
      : null,
    draft: on.draft,
    blank: on.blank,
    hint: suggest
      ? "Replacement text"
      : about
        ? "Comment on the design…"
        : COMMENT_HINT,
    alternate: suggest || drawing ? null : boxHold(get),
  };
};
const boxAtom = Atom.make((get) => {
  const { on } = get(box.atom);
  const target = on?.anchor?.element ? elementById(on.anchor.element) : null;
  const placed = get(placement.atom)?.placed;
  return {
    open: openBox(get),
    offer: responseOffer(get),
    subject: standsBy(get),
    // Words the user has selected since, which a press takes the comment to.
    offered: on && offeredQuote(get),
    // The plane the box paints in, its target's.
    plane: on && (target && inChrome(target) ? "chrome" : "page"),
    // Whether the floating box stands under what it is about.
    under: Boolean(on && placed && get(placed.atom)?.at.startsWith("bottom")),
  };
}).pipe(Atom.withEquality(Equal.equals));
type OpenBox = NonNullable<ReturnType<typeof openBox>>;
const BoxReading = UiAtom.share(boxAtom, { name: "AnchoredCommentBox" });

// The comment's drawing as its field's shelf draws it: a picture of the ink over the page
// behind it, made once for each drawing and target (drawing-context.js,
// `drawingPicture`), which says how far it has got with the page as it settles.
const DrawingShelf = UiAtom.share(
  Atom.make((get): ShelfDrawing | null => {
    const draft = get(boxDraftAtom);
    const target = draft?.anchor
      ? exactTarget(resolveAnchor(draft.anchor))
      : null;
    return draft?.drawing ? drawingPicture(get, draft.drawing, target) : null;
  }),
  { name: "AnchoredCommentBox.drawing" },
);

// ---------------------------------------------------------------------------
// What the box acts by
// ---------------------------------------------------------------------------

/** What the user did in the box: its field's words, sends and the drawing's presses in
 *  its shelf; and Other responses, opened by the ⋯ with the pointer or key it names,
 *  walked, closed, left, or answered. */
const BoxMessage = UiSchema.TaggedEnum({
  Edited: { draft: Schema.String, value: Schema.String },
  Sending: {
    raw: Schema.String,
    alternate: Schema.Boolean,
    lands: Schema.Boolean,
  },
  UndidStroke: {},
  RemovedDrawing: {},
  PressedTrigger: { method: OpenMethod },
  ClosedOptions: {},
  LeftOptions: { byFocus: Schema.Boolean },
  PressedSuggest: {},
  PressedReaction: { emoji: Schema.String },
  SteppedOption: { binding: Schema.String },
  ReachedReactions: {},
  PressedSubject: {},
  LetGoOfSubject: {},
  TookOffered: {},
});
/** What the surface drawing the box lands the user on, once they let go of what the
 *  comment is about: the page's own box. */
const BoxEvent = UiSchema.TaggedEnum({ WentToPage: {} });
/** Does what the user did, but for the steps the view takes itself. */
export class BoxAct extends Command.Service<BoxAct>()(
  "leaf/AnchoredCommentBox.act",
  {
    args: { message: BoxMessage },
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const { threadActions: threads } = yield* ThreadActions;
      const comment = yield* CommentBox;
      const draw = yield* Draw;
      const get: AtomRead = (atom) => registry.get(atom);
      const act = (message: (typeof BoxMessage)["Type"]): unknown => {
        switch (message._tag) {
          case "Edited":
            return comment.saveWords(message.draft, message.value);
          case "Sending":
            return comment.send(message.raw, message, threads);
          // Taking the last stroke off returns the user to the words.
          case "UndidStroke": {
            draw.undo(boxAnchor(get));
            const input = get(boxField);
            return input && !get(boxDraftAtom)?.drawing
              ? focusDestination(input, "return")
              : null;
          }
          case "RemovedDrawing":
            return draw.remove(boxAnchor(get));
          case "PressedTrigger":
            return comment.toggleOptions(message.method);
          case "ClosedOptions":
            return comment.closeOptions();
          case "LeftOptions":
            return comment.leaveOptions(message.byFocus);
          case "PressedSuggest":
            return comment.toggleSuggest();
          case "PressedSubject": {
            const subject = boxSubject(get);
            return subject && scrollIntoView(subject, { block: "center" });
          }
          case "LetGoOfSubject":
            return comment.letGoOfSubject();
          case "TookOffered":
            return commentOnWords(comment, get(offeredWords));
          case "PressedReaction":
            return reactHere(message.emoji, boxAnchor(get), {
              threads,
              comment,
              get,
            });
          default:
            return undefined;
        }
      };
      return ({ message }) => Effect.sync(() => void act(message));
    }),
  );
}

/** Whether the box stands open, which the chrome reads to hear a close put the box away
 *  (document-root.js, `ChromeRoot`). The chrome does it rather than the box, since a box
 *  put away from a widget's outlet is drawn afresh at its home, and a view hears no change
 *  to what it read as it was first drawn. */
export const IsBoxOpen = UiAtom.share(
  Atom.make((get) => get(box.atom).on !== null),
  { name: "AnchoredCommentBox.stands", schema: Schema.Boolean },
);
/** Hands on the user whom the close that put the box away let go of. The draw took the
 *  field that held them, so the landing names no layer to blur. */
export const LeaveBox = leaveCommand("AnchoredCommentBox.leave", () => {
  const at = box.peek();
  return at.on ? null : at.leaving;
});

// The overlay places the floating box for as long as it stands. A draw that gives the box
// another subject, or none, tells the placement, so the box stands where it stood until
// then.
const FloatingPlace = Mount.make(
  "AnchoredCommentBox.float",
  { args: { subject: Schema.NullOr(Schema.String) } },
  (element: HTMLElement, _first, changes) =>
    Effect.gen(function* () {
      const { placeComment } = yield* Margin;
      const stand = yield* placeComment(element);
      return yield* Stream.runForEach(changes, ({ subject }) =>
        Effect.sync(() => stand(subject)),
      ).pipe(Effect.as(Component.noop));
    }),
);

// In the panel's row the box stands clear of the page, and what it is about comes into
// view over it as the on-screen keyboard rises (readings/off-flow.js).
const KeepsSubject = Mount.make(
  "AnchoredCommentBox.subject",
  { args: {} },
  (element: HTMLElement) =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const get: AtomRead = (atom) => registry.get(atom);
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          declareOffFlowSurface(element, {
            subject: () => boxSubject(get),
            bringBack: noop,
          }),
        ),
        (release) => Effect.sync(release),
      );
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

type H = Html.H<(typeof BoxMessage)["Type"]>;
type Does = NonNullable<OpenBox["reactions"]>["does"];

type Face = { action?: string; glyph?: string; label: string };
// The box's choices share one control grammar of their own: the field's type, border,
// height and floating elevation, without claiming to be target-margin entries, so Suggest
// and the reactions change vocabulary without each inventing a button shape
// (shared/control-faces.js, `response`). A reaction shows its emoji, and Leaf's own actions
// their symbol (symbols.js, `ACTIONS`); its label is its accessible name and tooltip.
const responsePress = (h: H, cls: string, { action, glyph, label }: Face) =>
  h.button
    .attrs(buttonAttributes("response", `${cls} lf-response-action`))
    .attr("data-lf-behavior", "action")
    .attr("aria-label", label)
    .attr("title", label)
    .children(
      action
        ? actionSvg(h, action, "lf-action-symbol")
        : h.span
            .class("lf-response-action-glyph")
            .attr("aria-hidden", "true")
            .children(glyph ?? ""),
    );

const reactionScope = (emoji: string, does: Does) => ({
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
const ReactionsRef = Html.ref("AnchoredCommentBox.reactions", "span");
// Moves focus one choice on through Other responses (bindings.ts, `stepFocus`), or, from
// the reactions as `e` leaves the user there, onto one of them.
const StepOption = Command.make(
  "AnchoredCommentBox.stepOption",
  { args: { binding: Schema.String } },
  ({ binding }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const options = Option.getOrNull(yield* refs.lookup(OptionsRef));
      const reactions = Option.getOrNull(yield* refs.lookup(ReactionsRef));
      const list = reactions?.matches(":focus") ? reactions : options;
      if (list)
        stepFocus(
          [...list.querySelectorAll(".lf-response-action:not([hidden])")],
          binding,
        );
      return Component.noop;
    }),
);

// The keys of Other responses while they stand open, beside the row's own Escape
// (records/field-options.ts). A choice's keys work while focus is on one, in the scope
// the list names, so they stand ahead of neither the field's send nor its typing: digits
// react, `e` moves to the reactions, none of them chosen, as it opens the options on
// them, arrows step, and Enter and Space press the choice, as the browser presses a
// button. With none chosen Enter and Space close the options, as they put away a reply's
// reactions (records/thread/reaction-strips.ts).
// Tab is the browser's: it walks the field and the choices in their order and on out of
// the box, which closes them.
const choiceKeys = (h: H, reactions: OpenBox["reactions"]) => {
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
    {
      command: "response.close",
      listed: "never",
      keys: PRESS,
      title: "close",
      does: "runs",
    },
  ];
  // A digit presses its reaction as a pointer would, and an arrow steps on.
  const pressed = ({
    command,
    binding,
  }: {
    command: string;
    binding: string | null;
  }) => {
    if (command === "response.close") return BoxMessage.ClosedOptions();
    if (command === "reaction.open") return BoxMessage.ReachedReactions();
    if (command === "response.move" && binding)
      return BoxMessage.SteppedOption({ binding });
    const chip =
      command === "response.reaction.choose"
        ? reactions?.chips[Number(binding) - 1]
        : null;
    return chip ? BoxMessage.PressedReaction({ emoji: chip.emoji }) : undefined;
  };
  return KeyScopeRows(h, {
    key: "choice-keys",
    props: {
      scope: {
        scope: CHOICES,
        title: "With other responses open",
        stands: "around",
        rows: choices,
      },
    },
    onEmit: { Pressed: pressed },
  });
};
// The scope the open list names, where a choice's keys work.
const CHOICES = "response-choices";

// The comment's field (records/comment-field.js), keyed by the passage's draft: what
// the draft's mode says and sends, its drawing in its shelf, and Other responses' ⋯
// beside its words, which follows whether they stand and stand open. It is described by
// the quote it is about.
const field = (
  h: H,
  open: OpenBox,
  offer: ReturnType<typeof responseOffer>,
  drawing: ShelfDrawing | null,
  surface: "floating" | "panel" | "inline",
) =>
  CommentField(h, {
    key: open.draft,
    props: {
      draft: open.draft,
      blank: { text: "", payload: open.blank },
      // A floating comment box is the card's edge, which its ring stands over. The panel's
      // row draws its own.
      ring:
        surface === "floating"
          ? "over"
          : surface === "panel"
            ? "surface"
            : "box",
      name: "comment",
      label: open.label ? `Comment on ${open.label}` : "Comment",
      hint: open.hint,
      sends: open.suggest ? "suggest" : "comment",
      refusesMedia: open.suggest ? "Images can’t go in replacement text" : null,
      alternate: open.alternate,
      drawing,
      marks: {
        id: COMMENT_FIELD,
        class: "lf-ui lf-response-control",
        "aria-describedby": ANCHORED_COMMENT_BOX_QUOTE,
        "data-final-focus": RESPONSE_OPTIONS,
      },
    },
    onEmit: {
      Edited: ({ value }) => BoxMessage.Edited({ draft: open.draft, value }),
      RequestedSend: ({ text, alternate, lands }) =>
        BoxMessage.Sending({ raw: text, alternate, lands }),
      PressedKey: () => undefined,
      PressedRest: () => undefined,
      PressedStop: () => undefined,
      RequestedUndoStroke: () => BoxMessage.UndidStroke(),
      RequestedRemoveDrawing: () => BoxMessage.RemovedDrawing(),
    },
    slots: {
      trailing: optionsPress(h, {
        id: RESPONSE_OPTIONS,
        label: OPTIONS_LABEL,
        open: offer.open !== null,
        hidden: !offer.stands,
        withWords: false,
        onPress: (method) => BoxMessage.PressedTrigger({ method }),
      }),
    },
  });

// What the comment is about, over its words in the panel's row, where the box stands
// away from it: a press brings it into view, and the ✕ lets go of it, so the comment goes
// on about the page. While other words stand selected the line offers those instead.
const aboutLine = (h: H, about: string, offered: string | null) =>
  h.div
    .key("about")
    .class("lf-comment-about")
    .children(
      offered
        ? h.button
            .key("offered")
            .attrs(buttonAttributes("inline", "lf-comment-about-place"))
            .on("click", BoxMessage.TookOffered())
            .children("Comment on ", h.bdi.children(offered), " instead")
        : h.button
            .key("place")
            .attrs(buttonAttributes("inline", "lf-comment-about-place"))
            .attr("aria-label", `Show ${about} on the page`)
            .on("mousedown", () => undefined, keepsFocus)
            .on("click", BoxMessage.PressedSubject())
            .children(h.bdi.children(about)),
      buttonView(
        h,
        "symbol",
        "lf-comment-about-drop",
        "Comment on the page instead",
        { key: "drop", action: "close" },
        (press) =>
          press
            .on("mousedown", () => undefined, keepsFocus)
            .on("click", BoxMessage.LetGoOfSubject()),
      ),
    );

/** The anchored comment box on the surface drawing it: `AnchoredCommentBox(h, { key, props: {
 *  surface } })`, `surface` saying whether it floats over the page, which the overlay
 *  places (`"floating"`), stands in the floating panel's row (`"panel"`), or stands in a
 *  widget's outlet (`"inline"`). */
export const AnchoredCommentBox = Html.component({
  name: "leaf/AnchoredCommentBox",
  props: Schema.Struct({
    surface: Schema.Literals(["floating", "panel", "inline"]),
  }),
  model: Schema.Null,
  message: BoxMessage,
  events: BoxEvent,
  reads: { box: BoxReading, drawing: DrawingShelf },
}).make({
  init: () => null,
  update: ($, message) => {
    if (message._tag === "SteppedOption")
      return $.run(StepOption.make({ binding: message.binding }));
    if (message._tag === "ReachedReactions")
      return $.run(HtmlCommand.focus(ReactionsRef, noop));
    const acted = $.run(BoxAct.make({ message }));
    return message._tag === "LetGoOfSubject"
      ? acted.emit(BoxEvent.WentToPage())
      : acted;
  },
  view: (h) => {
    const { surface } = h.props;
    const { open, offer, subject, offered, plane, under } = h.reads.box;
    const floating = surface === "floating";
    const reactions = open?.reactions ?? null;
    // `e` opens the options on this list, and moves the user there while they stand open.
    const reactionList = h.span
      .key("reactions")
      .ref(ReactionsRef)
      .class("lf-react-palette")
      .attr("role", "group")
      .attr("tabindex", "-1")
      .attr("aria-label", "Reactions for this selection or element");
    const shell = h.div
      .class("lf-ui lf-anchored-comment-box lf-target-paint")
      // Leaf's own where it stands in a widget (readings/passages.js, `leafSurface`).
      .attr("data-lf-runtime", "")
      // A surface of Leaf's that floats over the page and that the user types in is a
      // dialog, as the thread's card is and the panel's page search is. NVDA keeps one
      // mode, for reading or for typing, for the page and one for each dialog, and
      // resets a mode only as focus lands inside its own part. Typing in a box that were
      // part of the page would leave the page in the mode for typing once focus went on
      // to the card or the page's root, its reading keys dead.
      .attr("role", floating && open ? "dialog" : "group")
      .attr("aria-label", open?.label ? `Respond to ${open.label}` : "Respond")
      // The box's place, whose keys work wherever the user is in it
      // (comment-destination.js, `boxKeys`).
      .attr(KEY_SCOPE, "comment-box")
      // A public part a theme restyles (server/source/css.ts, `restyleChromeCss`), its
      // ground inside it.
      .attr("part", "comment-box")
      // In flow, as an outlet and the floating panel's row stand it, or floating.
      .attr("data-lf-presentation", floating ? undefined : "inline")
      .attr("data-lf-paint-plane", plane ?? undefined);
    const standing = floating
      ? shell.onMount(FloatingPlace({ subject }))
      : surface === "panel"
        ? shell.onMount(KeepsSubject({}))
        : shell;
    return standing.children(
      open
        ? h.div
            .key(`draft:${open.draft}`)
            .class("lf-ui lf-anchored-comment-box-draft")
            .attr("id", "lf-anchored-comment-box-draft")
            .children(
              // Never shown: the words the field's description reads (`field`). lf-ui on
              // the element itself, since "which section is this in" is asked as
              // `[id]:not(.lf-ui)` of the element rather than of its ancestors.
              h.blockquote
                .key("quote")
                .class("lf-ui")
                .attr("id", ANCHORED_COMMENT_BOX_QUOTE)
                .attr("hidden", "")
                .children(open.quote),
              surface === "panel" && open.about
                ? aboutLine(h, open.about, offered)
                : null,
              field(h, open, offer, h.reads.drawing, surface),
            )
        : null,
      optionsRow(
        h,
        {
          id: RESPONSE_OPTIONS,
          field: COMMENT_FIELD,
          label: OPTIONS_LABEL,
          open: offer.open?.method ?? null,
          // Clear of the words above it.
          side: under ? "bottom" : "top",
          withWords: false,
          floating,
          onClose: () => BoxMessage.ClosedOptions(),
          onLeave: (byFocus) => BoxMessage.LeftOptions({ byFocus }),
        },
        (row, popover) =>
          row
            .ref(OptionsRef)
            .attr(KEY_SCOPE, CHOICES)
            .children(
              offer.open ? choiceKeys(h, reactions) : null,
              responsePress(
                h,
                "lf-anchored-comment-box-suggest",
                open?.suggest
                  ? { action: "comment", label: "Comment" }
                  : { action: "suggest", label: "Suggest" },
              )
                .key("suggest")
                .attr("hidden", offer.suggest ? undefined : "")
                .on("click", BoxMessage.PressedSuggest()),
              reactions
                ? (offer.open?.focus === "reaction"
                    ? popover.initialFocus(reactionList)
                    : reactionList
                  ).children(
                    reactions.chips.map(({ emoji, pressed }) =>
                      responsePress(h, "lf-react", {
                        glyph: emoji,
                        label: emoji,
                      })
                        .key(`react:${emoji}`)
                        .attr("aria-pressed", pressed ? "true" : "false")
                        .attr("data-lf-emoji", emoji)
                        .attr(
                          "aria-disabled",
                          reactions.does === "runs" ? undefined : "true",
                        )
                        .attr(KEY_SCOPE, `reaction-chip:${emoji}`)
                        .on("click", BoxMessage.PressedReaction({ emoji })),
                    ),
                    reactions.chips.map(({ emoji }) =>
                      KeyScopeRows(h, {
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
      // Floating, the box is carried by its edge (annotation-overlay/surface-grip.js),
      // which its placement hears (`FloatingPlace`).
      floating ? gripView(h) : null,
    );
  },
});
