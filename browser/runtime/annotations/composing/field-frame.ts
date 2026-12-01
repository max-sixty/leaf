/* The frame every composition box wears (input.js, `wireInput`): the attachment shelf,
   the field's frame around the box's editor, with its Send, its microphone, the key that
   enters its words and the cover an error about it stands on, and a second send beside
   the frame where the box offers one. One Effect UI component draws it
   (`CompositionFrame`), mounted into a seat the box's owner places where its editor
   stood (readings/effect-root.ts, `mountChrome`). Where the owner seats Send elsewhere,
   as a rewrite does at its message's head, a second component draws Send there
   (`SendSeat`). The owner reads what each draws from the box's draft and the page, and
   gives it as props; the components hear the user's presses and tell the owner, which
   decides what each does.

   The editor is not drawn. It is the box's own node, a `leaf-text` holding the user's
   words, caret and undo history, which no draw may rebuild, so the frame adopts it as
   its first child (`Adopt`) and the frame's drawn children stand after it, as the
   response stylesheet expects (`.lf-compose-field > leaf-text`). The frame always draws
   its key and its cover, so Effect UI never empties it of its drawn children, which
   would take the editor with them. What the owner writes on the editor, such as its
   placeholder and whether it takes words, it writes on its own node.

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
import type { Hint, HintView, HintWords } from "../../records/composition-input.js";
import { Adopt, SameNode } from "../../readings/effect-root.js";
import {
  actionPress,
  pressAttributes,
  selectableAttributes,
} from "../../lib/controls.js";
import { NOTICE_PRESS } from "../../transport/notifications.js";
import { counted } from "../../lib/words.js";
import { noop } from "../../lib/effect-helpers.js";
import { restArming } from "../../lib/rest-arming.js";
import { DeclareKeys, DeclaredKeysSchema } from "../../dom/keyboard/scopes.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../../dom/keyboard/key-sequence.js";

/** What Shift+Return does in a box that holds lines, as its hint and Send's preview say it. */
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
  // for `aria-keyshortcuts`, the one its preview shows as a chip, if any, and where
  // Return sends a box that holds lines, the key for a new line, which the preview says
  // too.
  empty: Schema.Boolean,
  keys: Schema.String,
  binding: Schema.NullOr(Schema.String),
  line: Schema.String,
  // Whether an input method holds unfinished words, which a press on Send finishes by
  // taking the focus.
  composing: Schema.Boolean,
});
export type SendProps = typeof SendProps.Type;

const FrameProps = Schema.Struct({
  // The box's own nodes the field holds, which the frame never draws: its editor, then
  // any of its owner's beside the words.
  nodes: Schema.Array(SameNode),
  send: Schema.NullOr(SendProps),
  // Whether the box holds words (`data-lf-words`).
  words: Schema.Boolean,
  // A rewrite's pictures stand in the frame under its words, as its message draws
  // them; a new draft's in a shelf over the frame.
  sentMedia: Schema.Boolean,
  // The microphone: where a dictation stands (dictation.js), and the error it last
  // failed with, if any, `no-speech` where it heard nothing, which the microphone says
  // no more of than Retry; the words it says meanwhile; whether it stands, and whether
  // a press of it would do nothing now; and the keys that press it.
  dictation: Schema.NullOr(
    Schema.Struct({
      phase: Schema.Literals(["idle", "starting", "listening", "stopping"]),
      failure: Schema.NullOr(Schema.String),
      status: Schema.String,
      hidden: Schema.Boolean,
      disabled: Schema.Boolean,
      keys: DeclaredKeysSchema,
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
  drawing: Schema.NullOr(
    Schema.Struct({
      strokes: Schema.Number,
      canvas: SameNode,
      context: Schema.Literals(["pending", "ready", "unavailable"]),
    }),
  ),
  media: Schema.Array(Schema.String),
  // The keys the frame answers while the user stands on it, which take its key as their
  // badge.
  keys: DeclaredKeysSchema,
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
  PointedSend: {},
  ArmedSend: {},
  LeftSend: {},
  // The box's owner attached the picture at `index` to a sent message's pictures, in
  // the props it gave last.
  AttachedPicture: { index: Schema.Number },
});
type Msg = (typeof FrameMessage)["Type"];
/** What the box's owner tells the frame, once it has given the props that draw it. */
export const attachedPicture = (index: number) =>
  FrameMessage.AttachedPicture({ index });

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

/** Send as the box draws it, in its frame or in the seat its owner gives it. Its press
 *  is the send key pressed from the box (input.js, `pressed`), and keeps focus in the
 *  words, unless an input method holds unfinished words, which leaving the box
 *  finishes. */
const sendPress = <M>(h: Html.H<M>, send: SendProps, inFrame: boolean, pressed: M) =>
  actionPress(h, "symbol", `${send.className} lf-compose-submit`.trim(), send.label, {
    action: send.action,
  })
    .attr("data-lf-disc", inFrame ? "" : undefined)
    .attr("data-lf-tone", "accent")
    .attr("aria-disabled", send.disabled ? "true" : "false")
    .attr("data-lf-empty", send.empty ? "" : undefined)
    .attr("hidden", send.hidden ? "" : undefined)
    .attr("aria-keyshortcuts", send.keys)
    // The key that sends from the box is the box's own, which sends rather than pressing
    // Send, so the box says it beside Send, with the key that makes a new line where
    // Return sends (annotations/preview.js).
    .prop("lfPreview", () => ({
      keys: [send.binding === null ? [] : [send.binding]],
      detail: [
        send.line &&
          ((h: Html.H<never>) => [
            `${NEW_LINE} `,
            KeySequence(h, keySequenceModel(neutralSteps([send.line]))),
          ]),
      ],
    }))
    .on("mousedown", () => undefined, send.composing ? {} : keepsFocus)
    .on("click", pressed);

// A drawing's press opens it in the media viewer (records/media.js), which reads what
// the press says of the page behind the ink.
const drawingItem = (
  h: H,
  { strokes, canvas, context }: NonNullable<FrameProps["drawing"]>,
) =>
  h.span
    .key("drawing")
    .class("lf-composer-media-item lf-composer-drawing")
    .children(
      h.button
        .attrs(pressAttributes("picture", "lf-media-open lf-composer-media-open"))
        .attr("data-lf-frame", "")
        .attr("data-lf-media-canvas", "")
        .attr(
          "aria-label",
          `Inspect drawing, ${counted(strokes, "stroke")}${
            context === "unavailable" ? "; page preview unavailable" : ""
          }`,
        )
        .attr("title", "Inspect drawing")
        .attr(
          "data-lf-media-alt",
          context === "ready" ? "Drawing over its frozen page context" : "Drawing",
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
      actionPress(h, "mark", "lf-composer-drawing-undo", "Undo last stroke", {
        action: "undo",
      })
        .attr("data-lf-corner", "")
        .on("mousedown", () => undefined, keepsFocus)
        .on("click", FrameMessage.PressedStrokeUndo()),
      actionPress(h, "mark", "", "Remove drawing", { action: "remove" })
        .attr("data-lf-corner", "")
        .on("mousedown", () => undefined, keepsFocus)
        .on("click", FrameMessage.PressedDrawingRemove()),
    );

// An attached image, which a press opens in the media viewer, with its removal on its
// corner. A sent message's picture is the one its message draws (records/page-markdown.js,
// `pageLinks`), in a paragraph of its own as the message sets it.
const mediaItem = (h: H, url: string, index: number, sent: boolean, key: string) => {
  const label = `View attached image ${index + 1}`;
  const open = h.button
    .attrs(
      pressAttributes(
        "picture",
        sent
          ? "lf-media-open lf-message-media"
          : "lf-media-open lf-composer-media-open",
      ),
    )
    .attr("data-lf-frame", sent ? undefined : "")
    .attr("data-lf-media-url", url)
    .attr("aria-label", label)
    .children(h.img.attr("src", url).attr("alt", ""));
  const remove = actionPress(
    h,
    "mark",
    "lf-composer-media-remove",
    `Remove attached image ${index + 1}`,
    { action: "remove" },
  )
    .attr("data-lf-corner", "")
    .on("click", FrameMessage.PressedMediaRemove({ index }));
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
  return h.div
    .class(sentMedia ? "lf-msg-media" : "lf-composer-media")
    .attr("data-lf-scroll", sentMedia ? undefined : "")
    .attr("role", "group")
    .attr("aria-label", "Attachments")
    .attr("hidden", drawing || media.length ? undefined : "")
    .children(
      drawing ? drawingItem(h, drawing) : null,
      ...media.map((url, index) => mediaItem(h, url, index, sentMedia, keyOf(url))),
    );
};

// The microphone, which says what a press on it does now: start a dictation, stop the
// one listening, wait for one stopping, or try again after one failed. A dictation that
// failed hearing nothing says no more than Retry.
const microphone = (h: H, dictation: NonNullable<FrameProps["dictation"]>) => {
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
  return actionPress(h, "symbol", "lf-compose-dictate", label, { action: "dictate" })
    .attr("hidden", hidden ? "" : undefined)
    .attr("aria-disabled", disabled ? "true" : undefined)
    .attr("data-lf-disc", "")
    .attr("data-lf-tone", state === "failed" ? "negative" : undefined)
    .attr("data-lf-dictation", state ?? undefined)
    .attr("aria-pressed", live ? "true" : "false")
    .attr("aria-description", status || undefined)
    .on("mousedown", () => undefined, keepsFocus)
    .on("click", FrameMessage.PressedDictate())
    .onMount(DeclareKeys({ declared: dictation.keys }));
};

export const CompositionFrame = Html.component({
  name: "CompositionFrame",
  props: FrameProps,
  model: FrameModel,
  message: FrameMessage,
  events: FrameEvent,
}).make({
  init: () => ({ send: "away" as const }),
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
    return h.el("leaf-composition-field").children(
      props.sentMedia ? null : shelf(h, props),
      h.div
        .class("lf-compose-field")
        .attr("data-lf-words", props.words ? "" : undefined)
        .attr("data-lf-send-pointed", model.send === "away" ? undefined : "")
        .attr("data-lf-send-armed", model.send === "armed" ? "" : undefined)
        .onMount(Adopt({ nodes: props.nodes }))
        .children(
          props.sentMedia ? shelf(h, props) : null,
          send
            ? sendPress(h, send, true, FrameMessage.PressedSend()).onMount(ArmSend({}))
            : null,
          dictation ? microphone(h, dictation) : null,
          h.kbd
            .class("lf-key-badge lf-binding-seat lf-compose-key")
            .attr("aria-hidden", "true")
            .onMount(DeclareKeys({ declared: props.keys })),
          h.p
            .class("lf-compose-error")
            .attr("aria-hidden", "true")
            .attr("hidden", error === null ? "" : undefined)
            .prop("lfPreview", () => (error === null ? null : { name: error }))
            .on("pointerdown", FrameMessage.PressedCover(), keepsFocus)
            .children(h.span.children(error ?? "")),
        ),
      alternate
        ? h.button
            .attrs(pressAttributes("word", "lf-compose-alt"))
            .attr("aria-disabled", alternate.disabled ? "true" : "false")
            .on("mousedown", () => undefined, alternate.composing ? {} : keepsFocus)
            .on("click", FrameMessage.PressedAlternate())
            .children(alternate.word)
        : null,
    );
  },
});

const SendSeatMessage = UiSchema.TaggedEnum({ PressedSend: {} });
const SendSeatEvent = UiSchema.TaggedEnum({ RequestedSend: {} });

/** Send where the box's owner seats it apart from the frame, as a rewrite does among
 *  its message's controls. */
export const SendSeat = Html.component({
  name: "SendSeat",
  props: SendProps,
  model: Schema.Struct({}),
  message: SendSeatMessage,
  events: SendSeatEvent,
}).make({
  init: () => ({}),
  update: { PressedSend: ($) => $.emit(SendSeatEvent.RequestedSend()) },
  view: (h) => sendPress(h, h.props, false, SendSeatMessage.PressedSend()),
});

/** Words of a box's owner's own (records/composition-input.js, `Hint`): `view` draws
 *  `data`, which is the view's to draw. */
export const hint = <D>(view: HintView<D>, data: D): Hint => ({
  view: view as HintView<unknown>,
  data,
});
const HintWordsSchema = Schema.declare<HintWords>(
  (value): value is HintWords =>
    typeof value === "string" || (typeof value === "object" && value !== null),
);
const drawHint = (h: Html.H<never>, words: HintWords) =>
  typeof words === "string" ? words : words.view(h, words.data);

const HintProps = Schema.Struct({
  // Whether the placeholder says more than its plain words, which the field draws itself
  // while this one stands out of its slot.
  rich: Schema.Boolean,
  lead: HintWordsSchema,
  words: HintWordsSchema,
  // What entering the box does, the key that enters or sends it, and where Return
  // sends a box that holds lines, the key for a new line.
  entering: Schema.String,
  key: Schema.String,
  line: Schema.String,
});
export type HintProps = typeof HintProps.Type;

/** The box's placeholder as it says more than its plain words (input.js, `paint`),
 *  slotted into the editor's placeholder (text-field.js), which hides it from assistive
 *  technology, as the field reads its words as its `aria-placeholder`. While the
 *  placeholder says only its plain words, the span stands out of the slot, so the field
 *  draws them itself. */
export const BoxHint = Html.component({
  name: "BoxHint",
  props: HintProps,
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({}),
  events: UiSchema.TaggedEnum({}),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { rich, lead, words, entering, key, line } = h.props;
    return h.span
      .class("lf-compose-placeholder")
      .attr("slot", rich ? "placeholder" : undefined)
      .children(
        ...(rich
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
          : []),
      );
  },
});

// The box's own press at rest (input.js, `enters`): its word and the keys that make it.
const RestPressProps = Schema.Struct({
  press: Schema.NullOr(
    Schema.Struct({ word: Schema.String, keys: Schema.Array(Schema.String) }),
  ),
});
export type RestPressProps = typeof RestPressProps.Type;
const RestPressMessage = UiSchema.TaggedEnum({ Pressed: {} });
const RestPressEvent = UiSchema.TaggedEnum({ RequestedPress: {} });

/** The box's own press at rest, at its placeholder's far end, in the field's `end` slot
 *  (text-field.js), as the entering word and its key are, so it stands only while the
 *  box's words do, and reads in their face. Its mousedown keeps the caret and focus
 *  where they are, and the press keeps the notice that offers it
 *  (transport/notifications.js, `NOTICE_PRESS`). A pointer presses it where it reads,
 *  and a key through the press's own command, so it takes no tab stop; a touchscreen,
 *  shown no keys, is shown no press either (input.js, `enters`). With no press, the span
 *  stands hidden out of the slot. */
export const RestPress = Html.component({
  name: "RestPress",
  props: RestPressProps,
  model: Schema.Struct({}),
  message: RestPressMessage,
  events: RestPressEvent,
}).make({
  init: () => ({}),
  update: { Pressed: ($) => $.emit(RestPressEvent.RequestedPress()) },
  view: (h) => {
    const { press } = h.props;
    if (!press) return h.span.attr("hidden", "");
    return h.span
      .attrs(selectableAttributes("button", "lf-compose-press", "inline"))
      .attr("slot", "end")
      .attr("data-lf-hint", "")
      .attr("tabindex", "-1")
      .attr(NOTICE_PRESS, "")
      .on("mousedown", () => undefined, keepsFocus)
      .on("click", RestPressMessage.Pressed())
      .children(
        h.span.class("lf-compose-press-word").children(press.word),
        press.keys.length
          ? KeySequence(h, keySequenceModel(neutralSteps(press.keys)))
          : null,
      );
  },
});
