/* A thread's reply box (`ReplyBox`), which every surface drawing a thread draws: a
   comment box on the thread's reply draft (records/comment-field.js) that saves the
   user's words as they write them, sends them through the thread's actions, shrinks as a
   send's words leave it (`replyShrink`), and tells the surface where ↑ from its empty
   field reaches (`EditLast`) and where the box stood as a send went (`Sent`), which the
   surface lands once it draws the sent turn (reply-landing.js, `landSend`). The reply's
   lifecycle across surfaces and its engagement are replies.js's (the header). */
import { controlAttributes } from "../../lib/controls.js";
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Renderer,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { activeDraftRecord, draftAtom, replyContext, saveDraft } from "../drafts.js";
import { sendMessage } from "../draft-delivery.js";
import { readSendFoot, SendFootSchema } from "./reply-landing.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { runsIf } from "../../dom/keyboard/key-reading.js";
import { createHeightTransition, type HeightTransition } from "../../dom/motion.js";
import { editable } from "../../state/thread/model.js";
import { EditorSessions, sessionAtom, type InputField } from "../editor-sessions.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { ThreadActions } from "./actions.js";
import { CommentField, RestPressSchema, CommentFieldProps } from "../comment-field.js";
import { HintWordsSchema } from "../field-frame.js";
import { WalkStopsSchema } from "../walk-pips.js";
import { landInThread, landSent, wordsSelected } from "./landing.js";

// ---------------------------------------------------------------------------
// The reply box
// ---------------------------------------------------------------------------

// The user's own last words in the thread `key` names, which ↑ from its empty reply box
// rewrites: their latest message with words, by its id, none where the words found cannot
// be rewritten (such as a message being withdrawn) rather than older words.
const lastEditable = Atom.family((key: string) =>
  Atom.make((get) => {
    const thread = threadNamed(key, get(threadStateAtom));
    const last = thread?.msgs.findLast(
      (message) => message.author === "user" && !message.emoji && Boolean(message.text),
    );
    return last && editable(last) ? last.id : null;
  }),
);
const LastEditable = UiAtom.family(lastEditable, { name: "ReplyBox.lastEditable" });
const ReplyDrafts = UiAtom.family(draftAtom, { name: "ReplyBox.draft" });
const uploadingIn = Atom.family((draft: string) =>
  Atom.make((get) => get(sessionAtom(draft)).uploading),
);
const ReplyUploads = UiAtom.family(uploadingIn, { name: "ReplyBox.uploading" });

// The row's height, which a send shrinks as its words leave the box: the send captures
// it as it draws, and the thread plays the shrink once its surface stands the turn it
// drew (answers.js). Typing in the box puts the shrink away.
const SHRINK = Symbol("reply shrink");
type Shrinking = HTMLElement & { [SHRINK]?: HeightTransition };
/** The shrink of the reply row `row` (the header), where a box stands in it. */
export const replyShrink = (row: Element | null | undefined) =>
  (row as Shrinking | null | undefined)?.[SHRINK] ?? null;
// A finger's tap that enters an empty reply quotes the words selected in the thread's
// messages (landing.js), as it has no key to. A mouse's press only places the caret,
// since the user may have copied the words to paste them. They are read as the tap
// begins, since iOS can take the selection before its click, and the tap is cancelled so
// that focus waits for the click, which WebKit otherwise gives to what holds the box.
const quotesOnTap = (row: HTMLElement, signal: AbortSignal) => {
  let words = "";
  const pressed = (event: PointerEvent) => {
    const box = event.target as InputField;
    const enters =
      event.pointerType === "touch" &&
      !event.defaultPrevented &&
      box.matches(TEXT_FIELD);
    words = enters && !box.value ? wordsSelected(box, true) : "";
    if (words) event.preventDefault();
  };
  const clicked = ({ target }: Event) => {
    if (words && (target as Element).matches(TEXT_FIELD))
      landInThread(target as Element, words);
    words = "";
  };
  row.addEventListener("pointerdown", pressed, { signal });
  row.addEventListener("click", clicked, { signal });
};
const RowActs = Mount.make("ReplyBox.row", {}, (row: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const shrink = createHeightTransition(row);
      (row as Shrinking)[SHRINK] = shrink;
      row.addEventListener("input", shrink.cancel);
      return shrink;
    }),
    (shrink) =>
      Effect.sync(() => {
        shrink.cancel();
        row.removeEventListener("input", shrink.cancel);
        delete (row as Shrinking)[SHRINK];
      }),
  ).pipe(
    Effect.andThen(Effect.abortSignal),
    Effect.map((signal) => {
      quotesOnTap(row, signal);
      return Component.noop;
    }),
  ),
);
const RowRef = Renderer.ref<HTMLDivElement>("ReplyBox.row");

// The words go to the reply's draft, which every view of the thread follows.
const SaveReply = Command.make(
  "ReplyBox.save",
  { args: { thread: Schema.String, value: Schema.String } },
  ({ thread, value }) =>
    Effect.sync(() => {
      saveDraft(replyContext(thread), value);
      return Component.noop;
    }),
);

// The new turn is drawn above the box, and the send leaves the user on the thread; the
// surface that draws the turn lands it with the box, from where the box stood as the
// user sent, read before the send draws. A refusal returns the user to whichever
// connected box shows the thread's reply now. Says where the box stood where it sent,
// else null.
class SendReply extends Command.Service<SendReply>()("ReplyBox.send", {
  args: { thread: Schema.String, raw: Schema.String, lands: Schema.Boolean },
  success: Schema.NullOr(Schema.Struct({ foot: SendFootSchema })),
}) {}
const sendLayer = SendReply.toLayer(
  Effect.gen(function* () {
    const { threadActions, keepsWriter } = yield* ThreadActions;
    const sessions = yield* EditorSessions;
    return ({ thread, raw, lands }) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const row = Option.getOrNull(yield* refs.lookup(RowRef));
        const input = row?.querySelector<HTMLElement>(TEXT_FIELD);
        if (!row || !input) return null;
        const ctx = replyContext(thread);
        const foot = readSendFoot(input);
        const shrink = replyShrink(row);
        if (shrink && !shrink.active()) shrink.cancel();
        shrink?.capture();
        const back = () => {
          const shown = sessions.field(ctx);
          const target = input.isConnected ? input : shown?.isConnected ? shown : null;
          // Words selected since the send are no part of the reply it gives back.
          return target && landInThread(target, "");
        };
        const sent = sendMessage(
          ctx,
          () => activeDraftRecord(ctx)?.text === raw,
          (attempt) => threadActions.reply(thread, raw, { attempt }),
          back,
        );
        if (!sent) {
          shrink?.cancel();
          return null;
        }
        if (!lands) return null;
        if (!keepsWriter(input)) landSent(input);
        return { foot };
      });
  }),
);

const ReplyBoxProps = Schema.Struct({
  // The thread the box replies to, by its key.
  thread: Schema.String,
  // What the box says, where the surface says more than the thread's own words, as the
  // floating panel's field does (records/comment-field.js).
  label: Schema.optional(Schema.String),
  hint: Schema.String,
  hintParts: Schema.optional(Schema.NullOr(HintWordsSchema)),
  hintLead: Schema.optional(Schema.NullOr(HintWordsSchema)),
  enters: Schema.optional(
    Schema.NullOr(Schema.Union([Schema.String, RestPressSchema])),
  ),
  pips: Schema.optional(Schema.NullOr(WalkStopsSchema)),
  closed: Schema.optional(Schema.Boolean),
  cornerAtRest: Schema.optional(Schema.Boolean),
  busy: Schema.optional(Schema.Boolean),
  // Marks of the surface's on the box's editor (records/comment-field.js, `marks`).
  marks: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  // Whether the surface lets the thread go on elsewhere as it stops drawing the box, as
  // a seat a widget stops drawing does (the header).
  releases: Schema.optional(Schema.Boolean),
  // What draws the box's focus ring (records/comment-field.js, `ring`).
  ring: CommentFieldProps.fields.ring,
});
const ReplyBoxMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Sending: { raw: Schema.String, lands: Schema.Boolean },
  Sent: { foot: SendFootSchema },
  Pressed: { command: Schema.String },
  PressedRest: {},
  PressedStop: { destination: Schema.String },
  Drafted: {},
});
/** What the reply box tells the surface drawing it: its words or pictures changed,
 *  which moves a floating card's frame; ↑ asks to rewrite the user's last message, by its id; a send
 *  went, from where the box stood, which the surface lands once it draws the sent turn
 *  (reply-landing.js, `readSendFoot`); and a press of the press at its field's end. */
const ReplyBoxEvents = UiSchema.TaggedEnum({
  Changed: {},
  EditLast: { id: Schema.String },
  Sent: { foot: SendFootSchema },
  PressedRest: {},
  PressedStop: { destination: Schema.String },
});

const ReplyBoxNoDeps = Html.component({
  name: "ReplyBox",
  props: ReplyBoxProps,
  model: Schema.Null,
  message: ReplyBoxMessage,
  events: ReplyBoxEvents,
  reads: {
    last: { provider: LastEditable, select: (_model, props) => props.thread },
    draft: {
      provider: ReplyDrafts,
      select: (_model, props) => replyContext(props.thread),
      onChange: () => ReplyBoxMessage.Drafted(),
    },
    uploading: {
      provider: ReplyUploads,
      select: (_model, props) => replyContext(props.thread),
      onChange: () => ReplyBoxMessage.Drafted(),
    },
  },
}).make({
  init: () => null,
  update: {
    Edited: ($, { value }) => $.run(SaveReply.make({ thread: $.props.thread, value })),
    Sending: ($, { raw, lands }) =>
      $.run(
        SendReply.make({ thread: $.props.thread, raw, lands }).pipe(
          Command.map((sent) => (sent ? ReplyBoxMessage.Sent(sent) : Component.noop)),
        ),
      ),
    Sent: ($, { foot }) => $.emit(ReplyBoxEvents.Sent({ foot })),
    Pressed: ($, { command }) => {
      const id = $.reads.last;
      return command === "message.edit.last" && id
        ? $.emit(ReplyBoxEvents.EditLast({ id }))
        : $;
    },
    PressedRest: ($) => $.emit(ReplyBoxEvents.PressedRest()),
    PressedStop: ($, { destination }) =>
      $.emit(ReplyBoxEvents.PressedStop({ destination })),
    Drafted: ($) => $.emit(ReplyBoxEvents.Changed()),
  },
  view: (h) => {
    const props = h.props;
    const ctx = replyContext(props.thread);
    const reading = h.reads.draft;
    const empty = !reading || reading.sending || !reading.text;
    const field: CommentFieldProps = {
      draft: ctx,
      name: "reply",
      label: props.label ?? "Reply",
      hint: props.hint,
      hintParts: props.hintParts ?? null,
      hintLead: props.hintLead ?? null,
      enters: props.enters === undefined ? "" : props.enters,
      ...(props.pips !== undefined && { pips: props.pips }),
      closed: Boolean(props.closed),
      cornerAtRest: props.cornerAtRest ?? true,
      busy: Boolean(props.busy),
      sends: "send",
      sendClass: "lf-thread-send",
      inThread: true,
      mirrored: true,
      releases: Boolean(props.releases),
      ...(props.marks && { marks: props.marks }),
      ...(props.ring && { ring: props.ring }),
      // ↑ from an empty box reaches back to the user's own last words in the thread.
      rows: [
        {
          command: "message.edit.last",
          title: "edit last message",
          keys: ["ArrowUp"],
          does: runsIf(Boolean(empty && h.reads.last)),
        },
      ],
    };
    return h.div
      .attrs(controlAttributes("div", "lf-thread-reply lf-comment-box"))
      .ref(RowRef)
      .onMount(RowActs({}))
      .children(
        CommentField(h, {
          key: ctx,
          props: field,
          onEmit: {
            Edited: ({ value }) => ReplyBoxMessage.Edited({ value }),
            RequestedSend: ({ text, lands }) =>
              ReplyBoxMessage.Sending({ raw: text, lands }),
            PressedKey: ({ command }) => ReplyBoxMessage.Pressed({ command }),
            PressedRest: () => ReplyBoxMessage.PressedRest(),
            PressedStop: ({ destination }) =>
              ReplyBoxMessage.PressedStop({ destination }),
            RequestedUndoStroke: () => undefined,
            RequestedRemoveDrawing: () => undefined,
          },
        }),
      );
  },
});
/** A thread's reply box, keyed by the thread: `ReplyBox(h, { key: thread, props:
 *  { thread, hint, ... }, onEmit })` (the header). */
export const ReplyBox = Component.provide(ReplyBoxNoDeps, [sendLayer]);
