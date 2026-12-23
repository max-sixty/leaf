/* The frame every comment box wears (comment-field.js, `CommentField`): the field's
   frame around the box's editor, with its Send, its microphone, the key that enters its
   words and the cover an error about it stands on, and a second send beside the frame
   where the box offers one (`CompositionFrame`). The box reads what it draws from its
   draft and the page, and gives it as props; the frame hears the user's presses and
   tells the box, which decides what each does.

   The frame's corner key is the one the key hints lend its scope while that key reaches
   the box from where the user is (readings/key-badges/command-hints.js, `lentFace`),
   which the box reads and gives as `lent`, worn unless something stands over it, when
   a chip takes its place.

   The box draws its editor, a `leaf-text`, into the frame's `words` slot, first in the
   field, and its owner's nodes beside the words, such as the comment box's ⋯, into
   `trailing`, so the frame's own children stand after them, as the response stylesheet
   expects (`.lf-compose-field > leaf-text`). What the draft holds beside its words, the
   box's shelf, goes into `shelf`, which the frame stands where its owner says
   (`shelf`): over the field; under it; or, for a rewrite, in the field under its
   words, as its message draws its pictures.

   Send takes presses only once the pointer has rested on it, where it stands over the
   words' last line (`ArmSend`, lib/rest-arming.js); the frame says where the pointer
   stands (`data-lf-send-pointed`, `data-lf-send-armed`), which response.css reads. */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { actionPress } from "../lib/controls.js";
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

const SendProps = Schema.Struct({
  // The word Send says and the symbol it shows, as `offerAction` names them.
  label: Schema.String,
  action: Schema.String,
  className: Schema.String,
  // Whether a press would send (`aria-disabled`), whether one waits for a picture to
  // land (`aria-busy`), and whether Send stands.
  disabled: Schema.Boolean,
  sending: Schema.Boolean,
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

/** Where a box's shelf stands, so the words the user writes hold still as pictures
 *  arrive: over the field, in a surface that keeps the field's foot where it is; under
 *  it, in a surface that keeps its head, as a widget's field in a page's flow does; or,
 *  for a rewrite, in the field under its words, as its message draws its pictures. */
export const ShelfPlace = Schema.Literals(["over", "under", "message"]);
export type ShelfPlace = typeof ShelfPlace.Type;

const FrameProps = Schema.Struct({
  send: Schema.NullOr(SendProps),
  // Whether the box holds words (`data-lf-words`).
  words: Schema.Boolean,
  // Where the box's shelf stands (`ShelfPlace`).
  shelf: ShelfPlace,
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
      sending: Schema.Boolean,
      composing: Schema.Boolean,
    }),
  ),
  // The keys of the box's words, which the editor carries the name of (`box.scope`), and
  // whether Escape leaves the box for a thread it belongs to (`frameScope`).
  keys: Schema.Struct({ box: KeyScope, leaves: Schema.Boolean }),
  // The key the frame is lent to wear at its corner (`.lf-compose-key`), and whether it
  // is withheld, or null where it is lent none.
  lent: Schema.NullOr(Schema.Struct({ key: Schema.String, withheld: Schema.Boolean })),
  // Declarative focus face worn by `.lf-compose-field` when it owns the box's focus ring
  // (`""` for comment boxes, `"over"` for floating comment boxes, `null` when an enclosing surface
  // such as `.lf-fp-field` or `lf-options` owns the ring, or inline `.lf-response-control`
  // rings itself).
  focusFace: Schema.NullOr(Schema.Literals(["", "over"])),
});
type FrameProps = typeof FrameProps.Type;

const FrameModel = Schema.Struct({
  // Where the pointer stands as to Send: away, come onto it, or rested on it.
  send: Schema.Literals(["away", "pointed", "armed"]),
});

const FrameMessage = UiSchema.TaggedEnum({
  PressedSend: {},
  PressedAlternate: {},
  PressedCover: {},
  PressedDictate: {},
  PressedKey: { command: Schema.String },
  PressedLeave: {},
  PressedEnter: {},
  PointedSend: {},
  ArmedSend: {},
  LeftSend: {},
});
type Msg = (typeof FrameMessage)["Type"];
type H = Html.H<Msg>;

/** What the user asked of the box, which its owner decides on. */
const FrameEvent = UiSchema.TaggedEnum({
  RequestedSend: { alternate: Schema.Boolean },
  RequestedUncover: {},
  RequestedDictate: {},
  // A key of the box's words (`keys.box`), and the frame's own: leaving the box, and
  // entering its words from the frame.
  RequestedKey: { command: Schema.String },
  RequestedLeave: {},
  RequestedEnter: {},
});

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
    "aria-busy": send.sending ? "true" : undefined,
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

// The frame's keys (comment-field.js). The box's words carry `keys.box`, the keys
// its owner reads from the box, such as Send's. The frame carries Escape's way back to
// the thread the box belongs to, where it has one, from the words and from the frame's
// controls alike, and, while the user stands on the frame itself rather than in its
// words, as a walk's stop at a kept comment leaves them, `c` or Enter into the words with
// the caret after them. The microphone carries its own press. Each reports only while
// the user is in it, so a page of boxes reports the one the user is in.
/** The scope of the frame of the box whose words' scope is `box`. */
export const frameScopeOf = (box: string) => `${box}.frame`;
const frameScope = (box: string, leaves: boolean): KeyScope => ({
  scope: frameScopeOf(box),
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
  // What the draft holds beside its words, the box's editor, which its owner draws, and
  // its owner's nodes beside the words, as the comment box's ⋯ and a rewrite's foot.
  slots: ["shelf", "words", "trailing"],
}).make({
  init: () => ({ send: "away" as const }),
  update: {
    PressedSend: ($) => $.emit(FrameEvent.RequestedSend({ alternate: false })),
    PressedAlternate: ($) => $.emit(FrameEvent.RequestedSend({ alternate: true })),
    PressedCover: ($) => $.emit(FrameEvent.RequestedUncover()),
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
      props.shelf === "over" ? h.slots.shelf : null,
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
          props.shelf === "message" ? h.slots.shelf : null,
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
            .attr("aria-hidden", "true")
            .attr("data-lf-withheld", props.lent?.withheld ? "" : undefined)
            .children(props.lent?.key ?? ""),
          h.p
            .class("lf-compose-error")
            .attr("aria-hidden", "true")
            .attr("hidden", error === null ? "" : undefined)
            .attr("title", error ?? undefined)
            .on("pointerdown", FrameMessage.PressedCover(), keepsFocus)
            .children(h.span.children(error ?? "")),
        ),
      props.shelf === "under" ? h.slots.shelf : null,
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
                .attr("aria-busy", alternate.sending ? "true" : undefined)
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
