/* The frame every comment box wears (comment-field.js, `CommentField`): the attachment
   shelf, the field's frame around the box's editor, with its Send, its microphone, the
   key that enters its words and the cover an error about it stands on, and a second
   send beside the frame where the box offers one (`CompositionFrame`). The box reads
   what it draws from its draft and the page, and gives it as props; the frame hears the
   user's presses and tells the box, which decides what each does.

   The box draws its editor, a `leaf-text`, into the frame's `words` slot, first in the
   field, and its owner's nodes beside the words, such as the comment box's ⋯, into
   `trailing`, so the frame's own children stand after them, as the response stylesheet
   expects (`.lf-compose-field > leaf-text`).

   A drawing's thumbnail is its own canvas too (drawing-context.js, `drawingThumbnail`),
   which the owner makes once per drawing and the shelf adopts in the drawing's press;
   what the press says of the page behind the ink follows the canvas's context, which
   the owner gives as a prop.

   Send takes presses only once the pointer has rested on it, where it stands over the
   words' last line (`ArmSend`, lib/rest-arming.js); the frame says where the pointer
   stands (`data-lf-send-pointed`, `data-lf-send-armed`), which response.css reads. */
import {
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { Adopt } from "../readings/effect-root.js";
import { asReadingRegion } from "../readings/reading-regions.js";
import { actionPress } from "../lib/controls.js";
import { counted } from "../lib/words.js";
import { noop } from "../lib/effect-helpers.js";
import { isNode } from "../lib/shadow-tree.js";
import { restArming } from "../lib/rest-arming.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { KeyScope } from "../dom/keyboard/key-reading.js";
import { KeyScopeHere } from "../dom/keyboard/key-scopes.js";
import { PRESS } from "../lib/keys.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { spell } from "../dom/keyboard/bindings.js";

/** What Shift+Return does in a box that holds lines, as its hint and Send's tooltip say it. */
export const NEW_LINE = "New line";

/** How far a drawing's thumbnail has got with the page behind its ink. */
export type ThumbnailContext = "pending" | "ready" | "unavailable";

const SendProps = Schema.Struct({
  // The word Send says and the symbol it shows, as `offerAction` names them.
  label: Schema.String,
  action: Schema.String,
  className: Schema.String,
  // Whether a press would send now (`aria-disabled`), and whether Send stands.
  disabled: Schema.Boolean,
  hidden: Schema.Boolean,
  // Whether the box is empty (`data-lf-empty`), and the keys that send it: all of them
  // for `aria-keyshortcuts`, the one its tooltip shows as a chip, if any, and where
  // Return sends a box that holds lines, the key for a new line, which the tooltip says
  // too.
  empty: Schema.Boolean,
  keys: Schema.String,
  binding: Schema.NullOr(Schema.String),
  line: Schema.String,
  // Whether an input method holds unfinished words, which a press on Send finishes by
  // taking the focus.
  composing: Schema.Boolean,
  // The editing session the box names, which Send names too, so it is found from Send
  // even once a draw has taken it out of the box (records/editor-sessions.js,
  // `sessionAt`).
  session: Schema.NullOr(Schema.String),
});
export type SendProps = typeof SendProps.Type;

/** A drawing's thumbnail in the shelf: its strokes, the canvas its owner made for it
 *  (drawing-context.js, `drawingThumbnail`), how far that has got with the page behind
 *  its ink, and what it says of that. */
export const ShelfDrawing = Schema.Struct({
  strokes: Schema.Number,
  canvas: Schema.declare(isNode),
  context: Schema.Literals(["pending", "ready", "unavailable"]),
  detail: Schema.optional(Schema.String),
});
export type ShelfDrawing = typeof ShelfDrawing.Type;

export const FrameProps = Schema.Struct({
  send: Schema.NullOr(SendProps),
  // Whether the box holds words (`data-lf-words`).
  words: Schema.Boolean,
  // A rewrite's pictures stand in the frame under its words, as its message draws
  // them; a new draft's in a shelf over the frame.
  sentMedia: Schema.Boolean,
  // The microphone: where a dictation stands (records/dictation.js), and the error it last
  // failed with, if any, `no-speech` where it heard nothing, which the microphone says
  // no more of than Retry; the words it says meanwhile; and whether it stands, and
  // whether a press of it would do nothing now, which its key says too.
  dictation: Schema.NullOr(
    Schema.Struct({
      phase: Schema.Literals(["idle", "starting", "listening", "stopping"]),
      failure: Schema.NullOr(Schema.String),
      status: Schema.String,
      hidden: Schema.Boolean,
      disabled: Schema.Boolean,
    }),
  ),
  error: Schema.NullOr(Schema.String),
  alternate: Schema.NullOr(
    Schema.Struct({
      word: Schema.String,
      disabled: Schema.Boolean,
      composing: Schema.Boolean,
    }),
  ),
  drawing: Schema.NullOr(ShelfDrawing),
  media: Schema.Array(Schema.String),
  // How many times the user attached pictures that may come into view as they arrive:
  // a sent message's newest picture comes into view as this moves (`AttachedPicture`).
  revealed: Schema.Number,
  // The keys of the box's words, which the editor carries the name of (`box.scope`), and
  // whether Escape leaves the box for a thread it belongs to (`frameScope`).
  keys: Schema.Struct({ box: KeyScope, leaves: Schema.Boolean }),
  // Declarative focus face worn by `.lf-compose-field` when it owns the box's focus ring
  // (`""` for comment boxes, `"over"` for floating bars, `null` when an enclosing surface
  // such as `.lf-fp-field` or `lf-options` owns the ring, or inline `.lf-response-control`
  // rings itself).
  focusFace: Schema.NullOr(Schema.Literals(["", "over"])),
});
export type FrameProps = typeof FrameProps.Type;

const FrameModel = Schema.Struct({
  // Where the pointer stands as to Send: away, come onto it, or rested on it.
  send: Schema.Literals(["away", "pointed", "armed"]),
});

const FrameMessage = UiSchema.TaggedEnum({
  PressedSend: {},
  PressedAlternate: {},
  PressedCover: {},
  PressedMediaRemove: { index: Schema.Number },
  PressedStrokeUndo: {},
  PressedDrawingRemove: {},
  PressedDictate: {},
  PressedKey: { command: Schema.String },
  PressedLeave: {},
  PressedEnter: {},
  PointedSend: {},
  ArmedSend: {},
  LeftSend: {},
  // The box's owner attached the picture at `index` to a sent message's pictures, in
  // the props it gave last (`revealed`).
  AttachedPicture: { index: Schema.Number },
});
type Msg = (typeof FrameMessage)["Type"];

// A sent message's picture, by its place among them.
const SentPicture = Html.ref("CompositionFrame.sentPicture", "p");
type H = Html.H<Msg>;

/** What the user asked of the box, which its owner decides on. */
const FrameEvent = UiSchema.TaggedEnum({
  RequestedSend: { alternate: Schema.Boolean },
  RequestedUncover: {},
  RequestedRemoveMedia: { index: Schema.Number },
  RequestedUndoStroke: {},
  RequestedRemoveDrawing: {},
  RequestedDictate: {},
  // A key of the box's words (`keys.box`), and the frame's own: leaving the box, and
  // entering its words from the frame.
  RequestedKey: { command: Schema.String },
  RequestedLeave: {},
  RequestedEnter: {},
});
export type FrameEventType = (typeof FrameEvent)["Type"];

// A press that keeps the caret and focus where they are, as the frame's marks do.
const keepsFocus = { preventDefault: "always" } as const;

// Send takes presses once the pointer has rested on it (the header). It hears the
// pointer over the frame it stands in, and the words typed there, which put it away
// until the pointer comes back.
export const ArmSend = Mount.makeStream(
  "ArmSend",
  { args: {} },
  (send: HTMLElement): Stream.Stream<Msg, never, never> =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const frame = send.parentElement;
        if (!frame) return;
        const arming = restArming(() => send, {
          point: () => Queue.offerUnsafe(queue, FrameMessage.PointedSend()),
          arm: () => Queue.offerUnsafe(queue, FrameMessage.ArmedSend()),
          unpoint: () => Queue.offerUnsafe(queue, FrameMessage.LeftSend()),
        });
        const listening = new AbortController();
        const { signal } = listening;
        frame.addEventListener("pointermove", arming.move, { signal });
        frame.addEventListener("pointerleave", arming.move, { signal });
        // A press on the words puts Send away, so a second press of a double-click
        // selects rather than sends.
        frame.addEventListener(
          "pointerdown",
          (event) => {
            if (!event.composedPath().includes(send)) arming.reset();
          },
          { signal },
        );
        frame.addEventListener("input", arming.reset, { signal });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            listening.abort();
            arming.reset();
          }),
        );
      }),
    ),
);

/** The submit control's state is the same in a field and in a message heading. */
const submitAttributes = (send: SendProps) =>
  ({
    "aria-label": send.label,
    "aria-disabled": send.disabled ? "true" : "false",
    "data-lf-tone": "accent",
    "data-lf-empty": send.empty ? "" : undefined,
    hidden: send.hidden ? "" : undefined,
    "aria-keyshortcuts": send.keys,
    "data-lf-session": send.session ?? undefined,
  }) as const;

// A box's Send says the box's own send key, which the field answers, and, where Return
// sends, the key for a new line.
const sendSays = (h: H, send: SendProps) => ({
  keys: send.binding === null ? [] : [[spell(send.binding)]],
  detail: [
    send.line
      ? h.span.children(
          `${NEW_LINE} `,
          KeySequence(h, keySequenceModel(neutralSteps([send.line]))),
        )
      : null,
  ],
});

// A drawing's press opens it in the media viewer (records/media.js), which reads what
// the press says of the page behind the ink.
const drawingItem = (
  h: H,
  { strokes, canvas, context, detail }: NonNullable<FrameProps["drawing"]>,
) =>
  h.span
    .key("drawing")
    .class("lf-composer-media-item lf-composer-drawing")
    .children(
      actionPress(
        h,
        "picture",
        "lf-media-open lf-composer-media-open",
        undefined,
        { key: "drawing", name: "Inspect drawing", detail: [detail?.trim()] },
        (press) =>
          press
            .attr("data-lf-frame", "")
            .attr("data-lf-media-canvas", "")
            .attr(
              "aria-label",
              `Inspect drawing, ${counted(strokes, "stroke")}${
                context === "unavailable" ? "; page preview unavailable" : ""
              }`,
            )
            .attr(
              "data-lf-media-alt",
              context === "ready" ? "Drawing over page preview" : "Drawing",
            )
            .attr(
              "data-lf-media-caption",
              context === "ready"
                ? ""
                : context === "pending"
                  ? "Drawing only; page preview was not ready when opened."
                  : "Drawing only; page preview unavailable.",
            )
            .onMount(Adopt({ nodes: [canvas] }))
            .children(
              h.span
                .class("lf-drawing-context-status")
                .attr("hidden", context === "unavailable" ? undefined : "")
                .children("Page preview unavailable"),
            ),
      ),
      actionPress(
        h,
        "mark",
        "lf-composer-drawing-undo",
        "Undo last stroke",
        { key: "undo-stroke", action: "undo" },
        (press) =>
          press
            .attr("data-lf-corner", "")
            .on("mousedown", () => undefined, keepsFocus)
            .on("click", FrameMessage.PressedStrokeUndo()),
      ),
      actionPress(
        h,
        "mark",
        "",
        "Remove drawing",
        { key: "remove-drawing", action: "remove" },
        (press) =>
          press
            .attr("data-lf-corner", "")
            .on("mousedown", () => undefined, keepsFocus)
            .on("click", FrameMessage.PressedDrawingRemove()),
      ),
    );

// An attached image, which a press opens in the media viewer, with its removal on its
// corner. A sent message's picture is the one its message draws (records/page-markdown.js,
// `pageLinks`), in a paragraph of its own as the message sets it.
const mediaItem = (
  h: H,
  url: string,
  index: number,
  total: number,
  sent: boolean,
  key: string,
) => {
  const numbered = total > 1;
  const open = actionPress(
    h,
    "picture",
    sent ? "lf-media-open lf-message-media" : "lf-media-open lf-composer-media-open",
    undefined,
    { key: `open:${key}`, name: "View image" },
    (press) =>
      press
        .attr("data-lf-frame", sent ? undefined : "")
        .attr("data-lf-media-url", url)
        .attr(
          "aria-label",
          numbered ? `View image, ${index + 1} of ${total}` : "View image",
        )
        .children(h.img.attr("src", url).attr("alt", "")),
  );
  const remove = actionPress(
    h,
    "mark",
    "lf-composer-media-remove",
    numbered ? `Remove image, ${index + 1} of ${total}` : "Remove image",
    { key: `remove:${key}`, name: "Remove image", action: "remove" },
    (press) =>
      press
        .attr("data-lf-corner", "")
        .on("click", FrameMessage.PressedMediaRemove({ index })),
  );
  return (sent ? h.p.ref(SentPicture.at(String(index))) : h.span)
    .key(key)
    .class("lf-composer-media-item")
    .children(open, remove);
};

// What the draft carries beside its words: the drawing a stroke attached, then each
// attached image. Each shows itself rather than its transport and each comes off with
// its own control, so nothing rides along with a comment unseen or beyond the user's
// reach. The drawing also takes back its last stroke here: the route a pointer or a
// finger has to that, wherever the composer stands. Each is keyed by what it shows, an
// image by its picture and how many of the same came before it, so a picture coming or
// going leaves the others' presses, and the focus on one, where they were.
const shelf = (h: H, { drawing, media, sentMedia }: FrameProps) => {
  const seen = new Map<string, number>();
  const keyOf = (url: string) => {
    const before = seen.get(url) ?? 0;
    seen.set(url, before + 1);
    return `image:${before}:${url}`;
  };
  const items = h.div
    .class(sentMedia ? "lf-msg-media" : "lf-composer-media")
    .attr("role", "group")
    .attr("aria-label", "Attachments")
    .attr("hidden", drawing || media.length ? undefined : "")
    .children(
      drawing ? drawingItem(h, drawing) : null,
      media.map((url, index) =>
        mediaItem(h, url, index, media.length, sentMedia, keyOf(url)),
      ),
    );
  // A composer's shelf scrolls its attachments sideways (response.css); a sent
  // message's holds them in flow.
  return sentMedia ? items : items.pipe(asReadingRegion({ name: "" }));
};

// The frame's keys (comment-field.js). The box's words carry `keys.box`, the keys
// its owner reads from the box, such as Send's. The frame carries Escape's way back to
// the thread the box belongs to, where it has one, from the words and from the frame's
// controls alike, and, while the user stands on the frame itself rather than in its
// words, as a walk's stop at a kept comment leaves them, `c` or Enter into the words with
// the caret after them. The microphone carries its own press. Each reports only while
// the user is in it, so a page of boxes reports the one the user is in.
const frameScope = (box: string, leaves: boolean): KeyScope => ({
  scope: `${box}.frame`,
  title: "In a text box",
  stands: "around",
  rows: [
    {
      command: "text.leave",
      title: leaves ? "back to thread" : "back",
      description: "Keeps what is typed",
      keys: ["Escape"],
      does: leaves ? "runs" : "unavailable",
    },
    {
      command: "text.enter",
      title: "write",
      keys: ["c", "Enter"],
      does: "runs",
      itself: true,
    },
  ],
});
const microphoneScope = (
  box: string,
  { phase, hidden, disabled }: NonNullable<FrameProps["dictation"]>,
): KeyScope => ({
  scope: `${box}.mic`,
  title: "Dictation",
  stands: "around",
  rows: [
    {
      command: "text.dictate",
      title: phase === "idle" ? "dictate" : "stop dictation",
      keys: PRESS,
      does: hidden || disabled ? "unavailable" : "runs",
    },
  ],
});

// The microphone, which says what a press on it does now: start a dictation, stop the
// one listening, wait for one stopping, or try again after one failed. A dictation that
// failed hearing nothing says no more than Retry.
const microphone = (
  h: H,
  dictation: NonNullable<FrameProps["dictation"]>,
  scope: string,
) => {
  const { phase, failure, status, hidden, disabled } = dictation;
  const live = phase === "starting" || phase === "listening";
  const state =
    phase !== "idle"
      ? phase
      : failure !== null && failure !== "no-speech"
        ? "failed"
        : null;
  const label = live
    ? "Stop dictation"
    : phase === "stopping"
      ? "Finishing dictation"
      : failure !== null
        ? "Retry dictation"
        : "Dictate";
  return actionPress(
    h,
    "symbol",
    "lf-compose-dictate",
    label,
    { key: "dictate", action: "dictate" },
    (press) =>
      press
        .attr("hidden", hidden ? "" : undefined)
        .attr("aria-disabled", disabled ? "true" : undefined)
        .attr("data-lf-disc", "")
        .attr("data-lf-tone", state === "failed" ? "negative" : undefined)
        .attr("data-lf-dictation", state ?? undefined)
        .attr("aria-pressed", live ? "true" : "false")
        .attr("aria-description", status || undefined)
        .on("mousedown", () => undefined, keepsFocus)
        .attr(KEY_SCOPE, scope)
        .on("click", FrameMessage.PressedDictate()),
  );
};

export const CompositionFrame = Html.component({
  name: "CompositionFrame",
  props: FrameProps,
  model: FrameModel,
  message: FrameMessage,
  events: FrameEvent,
  // The box's editor, which its owner draws, and its owner's nodes beside the words, as
  // the comment box's ⋯ and a rewrite's foot.
  slots: ["words", "trailing"],
}).make({
  init: () => ({ send: "away" as const }),
  onPropsChange: (props, previous) =>
    props.revealed === previous.revealed
      ? undefined
      : FrameMessage.AttachedPicture({ index: props.media.length - 1 }),
  update: {
    PressedSend: ($) => $.emit(FrameEvent.RequestedSend({ alternate: false })),
    PressedAlternate: ($) => $.emit(FrameEvent.RequestedSend({ alternate: true })),
    PressedCover: ($) => $.emit(FrameEvent.RequestedUncover()),
    PressedMediaRemove: ($, { index }) =>
      $.emit(FrameEvent.RequestedRemoveMedia({ index })),
    PressedStrokeUndo: ($) => $.emit(FrameEvent.RequestedUndoStroke()),
    PressedDrawingRemove: ($) => $.emit(FrameEvent.RequestedRemoveDrawing()),
    // A press asks for a dictation only of a microphone that stands and would act.
    PressedDictate: ($) => {
      const mic = $.props.dictation;
      return mic && !mic.hidden && !mic.disabled
        ? $.emit(FrameEvent.RequestedDictate())
        : $;
    },
    PressedKey: ($, { command }) => $.emit(FrameEvent.RequestedKey({ command })),
    PressedLeave: ($) => $.emit(FrameEvent.RequestedLeave()),
    PressedEnter: ($) => $.emit(FrameEvent.RequestedEnter()),
    PointedSend: ($) => $.evolve({ send: "pointed" }),
    ArmedSend: ($) => $.evolve({ send: "armed" }),
    LeftSend: ($) => $.evolve({ send: "away" }),
    // A sent message's pictures stand under its words, where a new one can arrive out
    // of view: it is the attachment's result, so it comes into view. The owner decoded
    // the picture before attaching it, so it draws at its size.
    AttachedPicture: ($, { index }) =>
      $.props.sentMedia
        ? $.run(
            HtmlCommand.scrollIntoView(SentPicture.at(String(index)), noop, {
              block: "nearest",
            }),
          )
        : $,
  },
  view: (h, model) => {
    const props = h.props;
    const { send, dictation, error, alternate } = props;
    const { box, leaves } = props.keys;
    const frame = frameScope(box.scope, leaves);
    const mic = dictation && microphoneScope(box.scope, dictation);
    return h.el("leaf-composition-field").children(
      KeyScopeHere(h, {
        key: "keys:box",
        props: { scope: box },
        onEmit: { Pressed: ({ command }) => FrameMessage.PressedKey({ command }) },
      }),
      KeyScopeHere(h, {
        key: "keys:frame",
        props: { scope: frame },
        onEmit: {
          Pressed: ({ command }) =>
            command === "text.leave"
              ? FrameMessage.PressedLeave()
              : FrameMessage.PressedEnter(),
        },
      }),
      mic
        ? KeyScopeHere(h, {
            key: "keys:mic",
            props: { scope: mic },
            onEmit: { Pressed: () => FrameMessage.PressedDictate() },
          })
        : null,
      props.sentMedia ? null : shelf(h, props),
      h.div
        .class("lf-compose-field")
        .attr(KEY_SCOPE, frame.scope)
        .attr("data-lf-focus-face", props.focusFace ?? undefined)
        .attr("data-lf-words", props.words ? "" : undefined)
        .attr("data-lf-send-pointed", model.send === "away" ? undefined : "")
        .attr("data-lf-send-armed", model.send === "armed" ? "" : undefined)
        .children(
          h.slots.words,
          h.slots.trailing,
          props.sentMedia ? shelf(h, props) : null,
          send
            ? actionPress(
                h,
                "symbol",
                `${send.className} lf-compose-submit`.trim(),
                send.label,
                { key: "send", action: send.action, ...sendSays(h, send) },
                (press) =>
                  press
                    .attrs(submitAttributes(send))
                    .attr("data-lf-disc", "")
                    .on("mousedown", () => undefined, send.composing ? {} : keepsFocus)
                    .on("click", FrameMessage.PressedSend())
                    .onMount(ArmSend({})),
              )
            : null,
          dictation && mic ? microphone(h, dictation, mic.scope) : null,
          h.kbd
            .class("lf-key-badge lf-binding-seat lf-compose-key")
            .attr("aria-hidden", "true"),
          h.p
            .class("lf-compose-error")
            .attr("aria-hidden", "true")
            .attr("hidden", error === null ? "" : undefined)
            .attr("title", error ?? undefined)
            .on("pointerdown", FrameMessage.PressedCover(), keepsFocus)
            .children(h.span.children(error ?? "")),
        ),
      alternate
        ? actionPress(
            h,
            "word",
            "lf-compose-alt",
            undefined,
            { key: "alternate" },
            (press) =>
              press
                .attr("aria-disabled", alternate.disabled ? "true" : "false")
                .on("mousedown", () => undefined, alternate.composing ? {} : keepsFocus)
                .on("click", FrameMessage.PressedAlternate())
                .children(alternate.word),
          )
        : null,
    );
  },
});

/** How a box's owner draws words of its own in the placeholder, as the panel's field
 *  draws a held key's chip, from the words' data: one function for the owner's life,
 *  which draws no handler. */
export type HintView<D> = (h: Html.H<never>, data: D) => View.Input<never>;
/** Words of the owner's own, which the placeholder draws with `view` and compares as
 *  `data`, so equal words draw nothing. Made with `hint`, which checks that the two go
 *  together. */
export type Hint = { readonly view: HintView<unknown>; readonly data: unknown };
/** Words a box's placeholder says: plain words, or the owner's own. */
export type HintWords = string | Hint;

/** Words of a box's owner's own (`Hint`): `view` draws `data`, which is the view's to
 *  draw. */
export const hint = <D>(view: HintView<D>, data: D): Hint => ({
  view: view as HintView<unknown>,
  data,
});
export const HintWordsSchema = Schema.declare<HintWords>(
  (value): value is HintWords =>
    typeof value === "string" || (typeof value === "object" && value !== null),
);
const drawHint = (h: Html.H<never>, words: HintWords) =>
  typeof words === "string" ? words : words.view(h, words.data);

const HintProps = Schema.Struct({
  // Whether the placeholder says more than its plain words, which the field draws itself
  // while this one stands out of its slot.
  rich: Schema.Boolean,
  // Whether this span owns `data-lf-reflow="text"` directly (false on empty panel fields
  // that may host a `slot="start"` walk strip, where `leaf-text` owns the allowance).
  reflow: Schema.Boolean,
  lead: HintWordsSchema,
  words: HintWordsSchema,
  // What entering the box does, the key that enters or sends it, and where Return
  // sends a box that holds lines, the key for a new line.
  entering: Schema.String,
  key: Schema.String,
  line: Schema.String,
});
export type HintProps = typeof HintProps.Type;

/** The box's placeholder as it says more than its plain words (comment-field.js),
 *  slotted into the editor's placeholder (text-field.js), which hides it from assistive
 *  technology, as the field reads its words as its `aria-placeholder`. While the
 *  placeholder says only its plain words, the span stands out of the slot, so the field
 *  draws them itself. It declares `data-lf-reflow="text"` while no `slot="start"` pips
 *  stand beside it, so its words may rewrap inside it while controls elsewhere stay put;
 *  while interactive walk pips occupy `slot="start"`, the enclosing `leaf-text` declares
 *  `data-lf-reflow="controls"` instead. */
export const BoxHint = Html.component({
  name: "BoxHint",
  props: HintProps,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { rich, reflow, lead, words, entering, key, line } = h.props;
    return h.span
      .class("lf-compose-placeholder")
      .attr("data-lf-reflow", reflow ? "text" : undefined)
      .attr("slot", rich ? "placeholder" : undefined)
      .children(
        rich
          ? [
              h.span.class("lf-compose-placeholder-lead").children(drawHint(h, lead)),
              h.span.class("lf-compose-placeholder-words").children(drawHint(h, words)),
              h.span.class("lf-compose-placeholder-enters").children(entering),
              h.kbd.class("lf-key-badge").children(key),
              line
                ? h.span
                    .class("lf-compose-placeholder-line")
                    .children(
                      `· ${NEW_LINE} `,
                      h.kbd.class("lf-key-badge").children(line),
                    )
                : null,
            ]
          : [],
      );
  },
});
