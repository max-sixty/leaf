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
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Adopt, SameNode } from "../../readings/effect-root.js";
import { actionPress, pressAttributes } from "../../lib/controls.js";
import { counted } from "../../lib/words.js";
import { restArming } from "../../lib/rest-arming.js";
import { keys } from "../../dom/keyboard/scopes.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../../dom/keyboard/key-sequence.js";
import { retainUserIntent } from "../../dom/user-intent.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import type { Command as KeyRow } from "../../dom/keyboard/bindings.js";

/** What Shift+Return does in a box that holds lines, as its hint and Send's preview say it. */
export const NEW_LINE = "New line";

/** The keys a box declares on a node the frame drew, given that node: where the scope
 *  stands, and its rows. The box's owner makes each once, and the frame declares them
 *  on each node it draws for them (`DeclareKeys`). */
export type DeclaredKeys = (node: HTMLElement) => {
  at: Element;
  title: string;
  rows: readonly KeyRow[];
};
// A function compares as itself (`Equal.equals`).
const DeclaredKeysSchema = Schema.declare<DeclaredKeys>(
  (value): value is DeclaredKeys => typeof value === "function",
);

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
  // for `aria-keyshortcuts`, the one its preview shows as a chip, and where Return
  // sends a box that holds lines, the key for a new line, which the preview says too.
  empty: Schema.Boolean,
  keys: Schema.String,
  binding: Schema.String,
  line: Schema.String,
  // Whether an input method holds unfinished words, which a press on Send finishes by
  // taking the focus.
  composing: Schema.Boolean,
});
export type SendProps = typeof SendProps.Type;

const FrameProps = Schema.Struct({
  editor: SameNode,
  send: Schema.NullOr(SendProps),
  // Whether the box holds words (`data-lf-words`).
  words: Schema.Boolean,
  // A rewrite's pictures stand in the frame under its words, as its message draws
  // them; a new draft's in a shelf over the frame.
  sentMedia: Schema.Boolean,
  // The microphone: where a dictation stands (dictation.js), and the error it last
  // failed with, if any, `no-speech` where it heard nothing, which the microphone says
  // no more of than Retry; the words it says meanwhile; whether it stands; and the keys
  // that press it.
  dictation: Schema.NullOr(
    Schema.Struct({
      phase: Schema.Literals(["idle", "starting", "listening", "stopping"]),
      failure: Schema.NullOr(Schema.String),
      status: Schema.String,
      hidden: Schema.Boolean,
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
  PointedSend: {},
  ArmedSend: {},
  LeftSend: {},
  // The box's owner attached the picture at `index` to a sent message's pictures.
  AttachedPicture: { index: Schema.Number },
});
type Msg = (typeof FrameMessage)["Type"];
/** What the box's owner tells the frame. */
export const attachedPicture = (index: number) =>
  FrameMessage.AttachedPicture({ index });

// A sent message's picture, by its place among them.
const SentPicture = Html.ref("CompositionFrame.sentPicture", "p");
// A picture attached to a sent message stands under its words, where it can arrive out
// of view: it is the attachment's result, so it comes into view once it has its size,
// unless the user has moved on meanwhile.
const RevealPicture = Command.make(
  "RevealPicture",
  { args: { index: Schema.Number } },
  ({ index }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const picture = Option.getOrNull(
        yield* refs.lookup(SentPicture.at(String(index))),
      );
      if (!picture) return Component.noop;
      const mayReveal = retainUserIntent();
      yield* Effect.promise(() =>
        (picture.querySelector("img")?.decode() ?? Promise.resolve()).catch(() => {}),
      );
      if (mayReveal()) scrollIntoView(picture, { block: "nearest" });
      return Component.noop;
    }),
);

// Declares a box's keys on the node the view drew for them, for as long as it stands.
export const DeclareKeys = Mount.make(
  "DeclareKeys",
  { args: { declared: DeclaredKeysSchema } },
  (node: HTMLElement, { declared }) =>
    Effect.sync(() => {
      const { at, title, rows } = declared(node);
      keys(at, title, rows);
      return Component.noop;
    }),
);
type H = Html.H<Msg>;

/** What the user asked of the box, which its owner decides on. */
const FrameEvent = UiSchema.TaggedEnum({
  RequestedSend: { alternate: Schema.Boolean },
  RequestedUncover: {},
  RequestedRemoveMedia: { index: Schema.Number },
  RequestedUndoStroke: {},
  RequestedRemoveDrawing: {},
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
      keys: [[send.binding]],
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
  const { phase, failure, status, hidden } = dictation;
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
    .attr("data-lf-disc", "")
    .attr("data-lf-tone", state === "failed" ? "negative" : undefined)
    .attr("data-lf-dictation", state ?? undefined)
    .attr("aria-pressed", live ? "true" : "false")
    .attr("aria-description", status || undefined)
    .on("mousedown", () => undefined, keepsFocus)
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
    PointedSend: ($) => $.evolve({ send: "pointed" }),
    ArmedSend: ($) => $.evolve({ send: "armed" }),
    LeftSend: ($) => $.evolve({ send: "away" }),
    AttachedPicture: ($, { index }) =>
      $.props.sentMedia ? $.run(RevealPicture.make({ index })) : $,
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
        .onMount(Adopt({ nodes: [props.editor] }))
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
