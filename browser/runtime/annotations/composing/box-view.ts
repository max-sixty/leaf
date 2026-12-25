/* The anchored comment box, drawn where it stands (`AnchoredCommentBox`): floating over
   the page beside its target (document-root.ts, `ChromeRoot`), in the floating panel's row
   on a page that draws its own annotations (panel/panel-view.ts), or in the outlet a
   widget offers for its target (threads.ts, `ThreadCards`), which the comment's seat names
   (box.js, `commentSeatAtom`). One surface draws the box at a time, and a surface the box
   comes to draws it afresh: Effect UI places a node only in the view that draws it, and a
   widget draws its own outlet (the maintainer's pick).

   The box draws what box.js holds, and says what the user did there (`BoxEvents`), each
   event one entry of the acts (`acts`). It draws its field while it stands open, whose
   editor takes up the words, caret and undo history the last held
   (records/comment-field.js, `CommentField`), so an empty page builds no editor.

   The field keeps Send or Dictate as its primary action. Other responses, Suggest and
   the reactions, are the kit's `Popover` (effect/ui/kit) at the field's end, over it, or
   under it where the box floats under what it is about; opened from the ⋯ in the field's
   corner, Tab in it outside a list item, or `e`; opening them never changes the field's
   size or place. The ⋯ names the options it controls, so the
   kit takes a press on it as its trigger's, and the field is where the kit hands focus
   back as they close. They stay open while the user goes back to the field, and close on
   a press outside them, on Escape from anywhere in the box, and as focus leaves the box.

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
  Command,
  Component,
  type Context,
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
import { anchorKey } from "../../base/anchor-coordinate.js";
import { type AtomRead, readAtom } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { COMMENT_HINT, DRAG_TITLE } from "../../base/voice.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { focusDestination } from "../../dom/focus.js";
import { stepFocus } from "../../dom/keyboard/bindings.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyRow } from "../../dom/keyboard/key-reading.js";
import { KeyScopeHere, KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { contents, noop } from "../../lib/effect-helpers.js";
import { actionSvg } from "../../lib/icon-paths.js";
import { drawInline, inlineText } from "../../lib/inline.js";
import { PRESS } from "../../lib/keys.js";
import { TitleWhereCut } from "../../lib/tooltip.js";
import { resolveAnchor } from "../../readings/anchor-resolution.js";
import { elementById } from "../../readings/passages.js";
import { exactTarget } from "../../readings/resolved-target.js";
import { CommentField, type ShelfDrawing } from "../../records/comment-field.js";
import { leaveCommand } from "../../records/dialog-opening.js";
import { anchoredCommentBoxCtx, draftsAtom } from "../../records/drafts.js";
import type { InputField } from "../../records/editor-sessions.js";
import { reactionAvailable, ThreadActions } from "../../records/thread/actions.js";
import { anchorLabelWith, draftWords } from "../../records/thread/messages.js";
import { offlineInteractive } from "../../state/context.js";
import type { Anchor } from "../../../types/domain.js";
import { Margin } from "../overlay.js";
import { boxChoices, reactOnBox } from "../reactions.js";
import {
  box,
  boxDraftAtom,
  closeOptions,
  commentKeys,
  commentSeatAtom,
  draftNow,
  placement,
  responseOffer,
  restingOn,
  stood,
} from "./box.js";
import {
  admits,
  commentOnTarget,
  leaveOptions,
  refuseSeat,
  saveWords,
  send,
  standBox,
  toggleOptions,
  toggleSuggest,
} from "./box-acts.js";
import { Draw } from "./drawing.js";
import { drawingPicture } from "./drawing-context.js";

/** The ids of the box's Other responses, of the quote its field is described by and of
 *  the field, which Other responses stand over: only one box stands at a time to wear
 *  them. */
const RESPONSE_OPTIONS = "lf-response-options";
const ANCHORED_COMMENT_BOX_QUOTE = "lf-anchored-comment-box-quote";
const COMMENT_FIELD = "lf-comment-field";

// ---------------------------------------------------------------------------
// What the box draws
// ---------------------------------------------------------------------------

// The name of what `anchor` points at, as the box says it, without the section sign a
// heading's name starts with.
const targetName = (get: AtomRead, anchor: Anchor, about: string | null) =>
  inlineText(anchorLabelWith(get, anchor, about)).replace(/^§\s*/, "");
// The face the box rests with beside its resting target: the target's name, the words of
// a draft kept there, since `c` opens the box on them, and the keys that open it.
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
  const label = anchor ? targetName(get, anchor, about) : "";
  const quote = anchor ? inlineText(anchorLabelWith(get, anchor, about)) : "";
  return {
    label,
    quote,
    suggest,
    reactions: offlineInteractive
      ? null
      : {
          does: reactionAvailable(get) ? ("runs" as const) : ("unavailable" as const),
          chips: boxChoices(get, anchor).map(({ emoji, inForce }) => ({
            emoji,
            pressed: Boolean(inForce),
          })),
        },
    draft: on.draft,
    blank: on.blank,
    hint: suggest
      ? "Replacement text"
      : about
        ? "Comment on the design…"
        : COMMENT_HINT,
    alternate: suggest || drawing ? null : (get(commentSeatAtom)?.hold ?? null),
  };
};
const boxAtom = Atom.make((get) => {
  const { on } = get(box.atom);
  const resting = get(restingOn.atom);
  const at = on ?? resting;
  const target = at?.anchor?.element ? elementById(at.anchor.element) : null;
  const placed = get(placement.atom)?.placed;
  return {
    open: openBox(get),
    rest: restFace(get),
    offer: responseOffer(get),
    // What the floating box stands by (`FloatingPlace`): the open box's draft, else the
    // target it rests at.
    subject: on ? on.draft : resting ? anchorKey(resting.anchor) : null,
    // The plane the box paints in, its target's.
    plane: at && (target && inChrome(target) ? "chrome" : "page"),
    // Whether the floating box stands under what it is about.
    under: Boolean(on && placed && get(placed.atom)?.startsWith("bottom")),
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
    const target = draft?.anchor ? exactTarget(resolveAnchor(draft.anchor)) : null;
    return draft?.drawing ? drawingPicture(get, draft.drawing, target) : null;
  }),
  { name: "AnchoredCommentBox.drawing" },
);

// ---------------------------------------------------------------------------
// What the box acts by
// ---------------------------------------------------------------------------

/** What the user did in the box: a press on the box at rest; its field's words, sends and
 *  the drawing's presses in its shelf; and Other responses, opened by the ⋯ with the
 *  pointer or key it names, closed, left, or answered. */
const BoxEvents = UiSchema.TaggedEnum({
  PressedRest: {},
  Edited: { draft: Schema.String, value: Schema.String },
  Sending: { raw: Schema.String, alternate: Schema.Boolean, lands: Schema.Boolean },
  UndidStroke: {},
  RemovedDrawing: {},
  PressedTrigger: { method: Schema.Literals(["keyboard", "mouse", "touch", "pen"]) },
  ClosedOptions: {},
  LeftOptions: {},
  PressedSuggest: {},
  PressedReaction: { emoji: Schema.String },
});
type BoxEvents = (typeof BoxEvents)["Type"];
type Services = {
  readonly threads: Context.Service.Shape<typeof ThreadActions>["threadActions"];
  readonly draw: Context.Service.Shape<typeof Draw>;
};
const acts: {
  readonly [K in BoxEvents["_tag"]]: (
    event: Extract<BoxEvents, { readonly _tag: K }>,
    services: Services,
  ) => unknown;
} = {
  // A press on the box at rest, which leaves focus on its target until the press opens
  // the field.
  PressedRest: () => {
    const target = restingOn.peek();
    if (target) commentOnTarget(target);
  },
  Edited: ({ draft, value }) => saveWords(draft, value),
  Sending: ({ raw, alternate, lands }, { threads }) =>
    void send(raw, { alternate, lands }, threads),
  // Taking the last stroke off returns the user to the words.
  UndidStroke: (_event, { draw }) => {
    draw.undo(draftNow()?.anchor ?? null);
    const input = stood.peek()?.input;
    if (input && !draftNow()?.drawing) focusDestination(input, "return");
  },
  RemovedDrawing: (_event, { draw }) => draw.remove(draftNow()?.anchor ?? null),
  PressedTrigger: ({ method }) => toggleOptions(method),
  ClosedOptions: () => closeOptions(),
  LeftOptions: () => leaveOptions(readAtom),
  PressedSuggest: toggleSuggest,
  PressedReaction: ({ emoji }, { threads }) => reactOnBox(emoji, threads),
};
class Hear extends Command.Service<Hear>()("leaf/AnchoredCommentBox.hear", {
  args: { event: BoxEvents },
}) {}
/** What the user did in the box, done by the acts above, with the page's thread acts that
 *  a send and a reaction post by, for as long as the document's root stands. */
export const boxActsLayer = Hear.toLayer(
  Effect.gen(function* () {
    const { threadActions: threads } = yield* ThreadActions;
    const services = { threads, draw: yield* Draw };
    return ({ event }) =>
      Effect.sync(() =>
        (acts[event._tag] as (event: BoxEvents, services: Services) => unknown)(
          event,
          services,
        ),
      );
  }),
);

/** Whether the box stands open, which the chrome reads to hear a close put the box away
 *  (document-root.js, `ChromeRoot`). The chrome does it rather than the box, since a box
 *  put away from a widget's outlet is drawn afresh at its home, and a view hears no change
 *  to what it read as it was first drawn. */
export const BoxStands = UiAtom.share(
  Atom.make((get) => get(box.atom).on !== null),
  { name: "AnchoredCommentBox.stands", schema: Schema.Boolean },
);
/** Hands on the user whom the close that put the box away let go of. The draw took the
 *  field that held them, so the landing names no layer to blur. */
export const LeaveBox = leaveCommand(
  "AnchoredCommentBox.leave",
  () => box.peek().leaving,
);

// The box's field stands, once its `.lf-anchored-comment-box-draft` wrapper is drawn with
// it: an outlet judges whether it takes the box, and one that turns it away leaves it at
// its home.
const StandBox = Mount.make(
  "AnchoredCommentBox.standBox",
  { args: { inline: Schema.Boolean } },
  (wrapper: HTMLElement, { inline }) =>
    Effect.gen(function* () {
      const element =
        wrapper.closest<HTMLElement>(".lf-anchored-comment-box") ?? wrapper;
      const input = wrapper.querySelector<HTMLElement & InputField>(
        `:scope ${TEXT_FIELD}`,
      );
      if (inline && !admits(element)) refuseSeat(element);
      else if (input)
        yield* Effect.acquireRelease(
          Effect.sync(() => standBox(element, input, inline)),
          (go) => Effect.sync(go),
        );
      return Component.noop;
    }),
);
// The floating box's placement, which the overlay makes for it as the box stands and lets
// go of as it goes. A draw that gives the box another subject has it stand afresh, which
// supersedes a placement still under way, and one that leaves it none lets go of where it
// stood, so the box stands where it stood until the draw that closes or moves it; the same
// subject drawn again changes nothing.
const FloatingPlace = Mount.make(
  "AnchoredCommentBox.float",
  { args: { subject: Schema.NullOr(Schema.String) } },
  (element: HTMLElement, first, changes) =>
    Effect.gen(function* () {
      const { placeComment } = yield* Margin;
      const placement = yield* Effect.acquireRelease(
        Effect.sync(() => placeComment(element)),
        ({ letGo }) => Effect.sync(letGo),
      );
      let standing = first.subject;
      return yield* Stream.runForEach(changes, ({ subject }) =>
        Effect.sync(() => {
          if (subject === standing) return;
          standing = subject;
          if (subject === null) return placement.clear();
          placement.restart();
          placement.place();
        }),
      ).pipe(Effect.as(Component.noop));
    }),
);

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

const BoxMessage = UiSchema.TaggedEnum({
  Did: { event: BoxEvents },
  // A key of Other responses while they stand open.
  PressedKey: { command: Schema.String, binding: Schema.NullOr(Schema.String) },
});
type H = Html.H<(typeof BoxMessage)["Type"]>;
const did = (event: BoxEvents) => BoxMessage.Did({ event });
type Does = NonNullable<OpenBox["reactions"]>["does"];

type Face = { action?: string; glyph?: string; label: string };
// The box's choices share one control grammar of their own: the field's type, border,
// height and floating elevation, without claiming to be target-margin entries, so Suggest
// and the reactions change vocabulary without each inventing a button shape
// (lib/control-faces.js, `response`). A reaction shows its emoji, and Leaf's own actions
// their symbol (icon-paths.js, `ACTIONS`); its label is its accessible name and tooltip.
const responsePress = (h: H, cls: string, { action, glyph, label }: Face) =>
  h.button
    .attrs(pressAttributes("response", `${cls} lf-response-action`))
    .attr("data-lf-behavior", "action")
    .attr("aria-label", label)
    .attr("title", label)
    .children(
      action
        ? actionSvg(h, action, "lf-action-icon")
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

// The keys of Other responses while they stand open. Escape closes them from anywhere
// in the box, over whatever the user is in. A choice's keys work while focus is on one,
// in the scope the list names, so they stand ahead of neither the field's send nor its
// typing: digits react, `e` moves to the reactions, none of them chosen, as it opens the
// options on them, arrows step, and Enter and Space press the choice, as the browser
// presses a button. With none chosen Enter and Space close the options, as they put away a
// reply's reactions (records/thread/reaction-strips.ts).
// Tab is the browser's: it walks the field and the choices in their order and on out of
// the box, which closes them.
const OPTIONS_TITLE = "With other responses open";
const optionKeys = (h: H, reactions: OpenBox["reactions"]) => {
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
  const pressed = ({ command, binding }: { command: string; binding: string | null }) =>
    BoxMessage.PressedKey({ command, binding });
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

// The comment's field (records/comment-field.js), keyed by the passage's draft: what
// the draft's mode says and sends, its drawing in its shelf, and Other responses' ⋯
// beside its words, which follows whether they stand and stand open. It is the field they
// hand focus back to (Dialog's `finalFocus`), described by the quote it is about.
const field = (
  h: H,
  open: OpenBox,
  offer: ReturnType<typeof responseOffer>,
  drawing: ShelfDrawing | null,
  floating: boolean,
) =>
  CommentField(h, {
    key: open.draft,
    props: {
      draft: open.draft,
      blank: { text: "", payload: open.blank },
      // A floating comment box rings its box over it; one in a row or an outlet rings the
      // editor alone (`.lf-response-control`).
      ring: floating ? "over" : "self",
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
      Edited: ({ value }) => did(BoxEvents.Edited({ draft: open.draft, value })),
      RequestedSend: ({ raw, alternate, lands }) =>
        did(BoxEvents.Sending({ raw, alternate, lands })),
      PressedKey: () => undefined,
      PressedRest: () => undefined,
      PressedStop: () => undefined,
      RequestedUndoStroke: () => did(BoxEvents.UndidStroke()),
      RequestedRemoveDrawing: () => did(BoxEvents.RemovedDrawing()),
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
            .attr("aria-controls", RESPONSE_OPTIONS)
            .attr("aria-expanded", offer.open ? "true" : "false")
            .attr("hidden", offer.stands ? undefined : "")
            .on(
              "click",
              ({ pointerType }) =>
                did(
                  BoxEvents.PressedTrigger({
                    method:
                      pointerType === ""
                        ? "keyboard"
                        : pointerType === "touch" || pointerType === "pen"
                          ? pointerType
                          : "mouse",
                  }),
                ),
              { preventDefault: "always" },
            ),
      ),
    },
  });

/** The anchored comment box on the surface drawing it: `AnchoredCommentBox(h, { key, props: {
 *  surface } })`, `surface` saying whether it floats over the page, which the overlay
 *  places (`"floating"`), stands in the floating panel's row (`"panel"`), or stands in a
 *  widget's outlet (`"inline"`). */
export const AnchoredCommentBox = Html.component({
  name: "leaf/AnchoredCommentBox",
  props: Schema.Struct({ surface: Schema.Literals(["floating", "panel", "inline"]) }),
  model: Schema.Null,
  message: BoxMessage,
  reads: { box: BoxReading, drawing: DrawingShelf },
}).make({
  init: () => null,
  update: {
    Did: ($, { event }) => $.run(Hear.make({ event })),
    // A digit presses its reaction as a pointer would, and an arrow steps on.
    PressedKey: ($, { command, binding }) => {
      if (command === "response.close")
        return $.run(Hear.make({ event: BoxEvents.ClosedOptions() }));
      if (command === "response.move" && binding)
        return $.run(StepOption.make({ binding }));
      if (command === "reaction.open")
        return $.run(HtmlCommand.focus(ReactionsRef, noop));
      const chip =
        command === "response.reaction.choose" &&
        $.reads.box.open?.reactions?.chips[Number(binding) - 1];
      return chip
        ? $.run(Hear.make({ event: BoxEvents.PressedReaction({ emoji: chip.emoji }) }))
        : $.model;
    },
  },
  view: (h) => {
    const { surface } = h.props;
    const { open, rest, offer, subject, plane, under } = h.reads.box;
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
      .attr("role", "group")
      .attr("aria-label", open?.label ? `Respond to ${open.label}` : "Respond")
      // The box's place, whose keys work wherever the user is in it
      // (comment-destination.js, `boxKeys`).
      .attr(KEY_SCOPE, "comment-box")
      // A public part a theme restyles (`layer.chrome_restyle`), its ground inside it.
      .attr("part", "comment-box")
      // In flow, as an outlet and the floating panel's row stand it, or floating.
      .attr("data-lf-presentation", floating ? undefined : "inline")
      .attr("data-lf-paint-plane", plane ?? undefined)
      .attr("data-lf-rest", rest ? "" : undefined)
      .attr("data-lf-options", offer.open ? "" : undefined);
    return (floating ? shell.onMount(FloatingPlace({ subject })) : shell).children(
      open
        ? h.div
            .key(`draft:${open.draft}`)
            .class("lf-ui lf-anchored-comment-box-draft")
            .attr("id", "lf-anchored-comment-box-draft")
            .onMount(StandBox({ inline: surface === "inline" }))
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
              field(h, open, offer, h.reads.drawing, floating),
            )
        : null,
      // The field's face while the box rests. `c` is its keyboard route, and the box goes
      // with the focus Tab would take to it, so Tab skips it, and a press on it leaves
      // focus on its target until the press opens the field.
      h.button
        .key("rest")
        .attrs(pressAttributes("response", "lf-anchored-comment-box-rest"))
        .attr("tabindex", "-1")
        .attr("aria-description", rest?.label ? `Comment on ${rest.label}` : undefined)
        .on("mousedown", () => undefined, { preventDefault: "always" })
        .on("click", did(BoxEvents.PressedRest()))
        .onMount(TitleWhereCut({}))
        .children(
          rest
            ? h.span
                .class("lf-compose-placeholder")
                .attr("data-lf-words", rest.words ? "" : undefined)
                .children(
                  h.span
                    .class("lf-compose-placeholder-words")
                    .children(rest.words ? drawInline(h, rest.words) : COMMENT_HINT),
                  h.kbd
                    .class("lf-key-badge")
                    .attr("aria-hidden", "true")
                    .children(rest.key),
                )
            : null,
        ),
      Popover(h, {
        key: "options",
        props: {
          open: offer.open !== null,
          openMethod: offer.open?.method ?? null,
          id: RESPONSE_OPTIONS,
          // At the field's end, where the ⋯ stands while the field is empty and its
          // words stand once they have taken the ⋯'s place: over the field, or under it
          // while the box floats under what it is about.
          anchor: COMMENT_FIELD,
          // Clear of the words above it.
          side: under ? "bottom" : "top",
          align: "end",
          sideOffset: 4,
          collisionPadding: 8,
          // Drawn in the floating box, the box's own CSS anchor carries them. From the top
          // layer they would be placed by script at each scroll, which reads the box where
          // it stood before the scroll, and stay off it by a version's whole scroll.
          ...(floating ? { topLayer: false } : { positionMethod: "fixed" }),
        },
        onEmit: {
          RequestedOpen: () => undefined,
          // The options stay open while the user goes back to the box's field, and go as
          // focus leaves the box (box-acts.js, `leaveOptions`).
          RequestedClose: ({ reason }) =>
            did(
              reason === "focus-out"
                ? BoxEvents.LeftOptions()
                : BoxEvents.ClosedOptions(),
            ),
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
                  offer.open ? optionKeys(h, reactions) : null,
                  responsePress(
                    h,
                    "lf-anchored-comment-box-suggest",
                    open?.suggest
                      ? { action: "comment", label: "Comment" }
                      : { action: "suggest", label: "Suggest" },
                  )
                    .key("suggest")
                    .attr("hidden", offer.suggest ? undefined : "")
                    .on("click", did(BoxEvents.PressedSuggest())),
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
                            .on("click", did(BoxEvents.PressedReaction({ emoji }))),
                        ),
                        reactions.chips.map(({ emoji }) =>
                          KeyScopeHere(h, {
                            key: `keys:${emoji}`,
                            props: { scope: reactionScope(emoji, reactions.does) },
                            onEmit: {
                              Pressed: () => did(BoxEvents.PressedReaction({ emoji })),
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
      floating
        ? h.div.key("grip").class("lf-ui lf-surface-grip").attr("title", DRAG_TITLE)
        : null,
    );
  },
});
