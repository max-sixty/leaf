/* One reply draft and send lifecycle shared by every view of a thread.

   Each surface drawing a thread draws its reply box (`ReplyBox`), a comment box on the
   thread's reply draft (`reply:<key>`, annotations/composing/comment-field.js), which
   presents the reply's editing session while it stands (records/editor-sessions.js), so
   a thread moving from one surface to another, diff seat, margin card or floating
   panel, carries its caret, undo history and dictation from the box that goes to the
   one that comes. A surface its thread leaves outside a thread pass, as a seat a widget
   stops drawing or the floating panel whose thread the page takes, releases its box
   (`releases`, `releaseReplyIn`), so the next pass continues the reply where the thread
   now stands (records/thread/presentation.js), and puts back there a user who was
   writing in it. A surface put away, as a closed margin card's is, waits for the next
   surface on its thread instead.

   A reply send draws its turn in the gesture that makes it. Its provisional result
   masks the words while the user's writing there still owes a refusal; acceptance ends
   that writing, and it begins again when the user comes back to the box or types in it.
   The user writing a reply is the reply's engagement (records/editor-sessions.js),
   which only their own act begins, as that module says: words typed, a press in the
   box, a Tab into its row, or a command that takes them there (`c`, Enter on a thread,
   or Dictate; `beginReplyAt`, landing.js). Everything that asks whether the user is
   writing reads it (`replyIsEditing`), a margin card's news as a margin's entry
   (annotations/annotation-overlay/thread-preview.js, `endNewsMoves`); the line the card
   keeps asks only whether the user is typing words in its reply box (`keptLine`), not
   the engagement, which stands through a send until the server accepts it. Rejected:
   beginning on every `focusin`, which made an opening's caret a session nobody began
   and kept a resolved thread's card standing over its empty box.
   The send preserves the panel's narrowing and, whichever control sent it, leaves the
   box for the conversation's card, seat or view (`landSent`, landing.js, which
   says why the user chose that over keeping the caret in the box): `c` or Enter on
   the thread opens the box again for the next message. A refusal gives the words back
   to the box, and the user with them while they have done nothing since the send
   (records/draft-delivery.js, `sendMessage`). A saved draft preserves words independently of the
   editor. External settlement retains a reply the user is
   editing; deliberate Resolve leaves that editing place and closes the editor. Native
   Tab preserves the row's engagement independently of focus.

   ↑ from the empty box reaches back to the user's own last words in the thread, to
   rewrite them where they stand (message-edit.js); the box tells the surface drawing
   it which message that is (`EditLast`), since only the surface knows where it draws
   the thread's messages. */
import { offerAttributes } from "../../lib/controls.js";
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
import {
  activeDraftRecord,
  draftAtom,
  isReply,
  loadDraft,
  replyContext,
  saveDraft,
  threadDraft,
} from "../drafts.js";
import { sendMessage } from "../draft-delivery.js";
import { sendLanding } from "./reply-landing.js";
import { SAY_ROW } from "./selectors.js";
import { getService } from "../../base/document-context.js";
import { type AtomRead, readAtom } from "../../base/state-atom.js";
import { TEXT_FIELD } from "../../dom/control-selectors.js";
import { createHeightTransition, type HeightTransition } from "../../dom/motion.js";
import { editable, threadKey } from "../../state/thread/model.js";
import { EditorSessions, engagedAtom, sessionAt } from "../editor-sessions.js";
import { threadNamed, threadStateAtom } from "./state.js";
import { ThreadActions } from "./actions.js";
import {
  CommentField,
  type CommentFieldProps,
} from "../../annotations/composing/comment-field.js";
import { HintWordsSchema } from "../../annotations/composing/field-frame.js";

import type { InputField } from "../editor-sessions.js";
import type { createThreadActions } from "./actions.js";
import type { ThreadRecord } from "./thread-card.js";
import type { landInThread, landSent } from "./landing.js";

export type ReplyCommands = {
  actions: {
    reply: (
      key: string,
      text: string,
      options: { attempt: string },
    ) => ReturnType<ReturnType<typeof createThreadActions>["reply"]>;
  };
  landSent: typeof landSent;
  landInThread: typeof landInThread;
};

const sessions = () => getService(EditorSessions);
// The reply draft the box or Send `node` stands in names (editor-sessions.js,
// `sessionAt`), or null for any other.
const replyAt = (node: Element | null) => {
  const context = sessionAt(node);
  return context !== null && isReply(context) ? context : null;
};
// The reply box a drawing of a thread holds.
const replyFieldIn = (node: Element | null | undefined) =>
  node?.querySelector<InputField>(`${SAY_ROW} ${TEXT_FIELD}`) ?? null;

// The thread the reply box under `node` draws leaves it for another surface, as the
// floating panel's does when the page takes its thread.
export const releaseReplyIn = (node: Element) => {
  const field = replyFieldIn(node);
  const context = replyAt(field);
  if (field && context) sessions().release(context, field);
};
export const replyThreadKey = (node: Element | null) => {
  const context = replyAt(node);
  return context === null ? null : (threadDraft(context)?.name ?? null);
};

// Revision admission asks about every reply the user is writing, including one they
// left by Tab. Persisted words alone are no such reply.
export const replyDraftsHold = (retains: (input: Element | undefined) => boolean) =>
  [...readAtom(engagedAtom)].some(
    (context) =>
      isReply(context) &&
      loadDraft(context) !== null &&
      !retains(sessions().field(context) ?? undefined),
  );

// Writing a reply is the reply's engagement, not the saved draft and not focus.
// Native Tab walks its controls and the surrounding page without ending it.
function dismissContext(context: string) {
  sessions().end(context);
  sessions().cancelDictation(context);
}
export const dismissReply = (key: string) => dismissContext(replyContext(key));
export const dismissReplyAt = (node: Element | null) => {
  const context = replyAt(node);
  if (context !== null) dismissContext(context);
};

// Maps a focused reply control on a retiring surface to its counterpart on the thread's
// replacement surface: the box, or its Send, which names the reply even once a draw has
// taken it out of the box. The box takes up what the last held as it presents the
// reply's session.
export function replyControlDestination(node: Element | null) {
  if (!node || replyAt(node) === null) return null;
  const part = node.matches(TEXT_FIELD)
    ? "input"
    : node.matches("button.lf-compose-submit")
      ? "send"
      : null;
  if (!part) return null;
  return (thread: Element | null) => {
    const field = replyFieldIn(thread);
    if (!field) return null;
    return part === "input"
      ? field
      : (field
          .closest(".lf-compose-seat")
          ?.querySelector<HTMLElement>("button.lf-compose-submit") ?? null);
  };
}

// A command that takes the user into a box says so as it lands (landing.js, `landInThread`).
export const beginReplyAt = (node: Element | null) => {
  const context = replyAt(node);
  if (context !== null) sessions().engage(context);
};

// null means this is not a reply composition. False is the useful third state: a row
// opened by the runtime but never edited, whose empty focus is a landing rather than
// a composition the next live revision must preserve.
export const replyCompositionHasDraft = (node: Element | null) => {
  const context = replyAt(node);
  return context ? loadDraft(context) !== null : null;
};

// Writing belongs to the reply's engagement, including Send and native Tab browsing.
// Persisted words alone never reopen an editor after settlement or reload.
export const repliesTo = (editing: ReadonlySet<string>, key: string) =>
  editing.has(replyContext(key));
export const replyIsEditing = (get: AtomRead, key: string) =>
  repliesTo(get(engagedAtom), key);

// Whether a thread stands on the page (margin entry, walk stop, current location): open,
// being replied to, or holding an unsent reply or rewrite draft.
export const standsOnPage = (
  thread: ThreadRecord,
  replies: ReadonlySet<string>,
  drafted: ReadonlySet<string>,
) =>
  !thread.resolved || repliesTo(replies, threadKey(thread)) || drafted.has(thread.id);

// ---------------------------------------------------------------------------
// The reply box
// ---------------------------------------------------------------------------

// The user's own last words in the thread `key` names, which ↑ from its empty reply box
// rewrites: their latest message with words, none where the words found cannot be
// rewritten, as a message still sending can't, rather than older words.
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

// The row's height, which a send shrinks as its words leave the box: the send captures
// it as it draws, and the thread plays the shrink once its surface stands the turn it
// drew (answers.js). Typing in the box puts the shrink away.
const SHRINK = Symbol("reply shrink");
type Shrinking = HTMLElement & { [SHRINK]?: HeightTransition };
/** The shrink of the reply row `row` (the header), where a box stands in it. */
export const replyShrink = (row: Element | null | undefined) =>
  (row as Shrinking | null | undefined)?.[SHRINK] ?? null;
const ShrinksAfterSend = Mount.make("ReplyBox.shrinks", {}, (row: HTMLElement) =>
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
  ).pipe(Effect.as(Component.noop)),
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
// landing shows the turn with the box, read before the send draws, unless the surface
// lands the send itself, as the floating panel's view does. A refusal returns the user
// to whichever connected box shows the thread's reply now. Says whether it sent.
class SendReply extends Command.Service<SendReply>()("ReplyBox.send", {
  args: { thread: Schema.String, raw: Schema.String, landed: Schema.Boolean },
  success: Schema.Boolean,
}) {}
const sendLayer = SendReply.toLayer(
  Effect.gen(function* () {
    const { commands } = yield* ThreadActions;
    const sessions = yield* EditorSessions;
    return ({ thread, raw, landed }) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const row = Option.getOrNull(yield* refs.lookup(RowRef));
        const input = row?.querySelector<HTMLElement>(TEXT_FIELD);
        if (!row || !input) return false;
        const ctx = replyContext(thread);
        const land = sendLanding(input);
        const shrink = replyShrink(row);
        if (shrink && !shrink.active()) shrink.cancel();
        shrink?.capture();
        const back = () => {
          const shown = sessions.field(ctx);
          const target = input.isConnected ? input : shown?.isConnected ? shown : null;
          return target && commands.reply.landInThread(target);
        };
        const sent = sendMessage(
          ctx,
          () => activeDraftRecord(ctx)?.text === raw,
          (attempt) => commands.reply.actions.reply(thread, raw, { attempt }),
          back,
        );
        if (!sent) {
          shrink?.cancel();
          return false;
        }
        commands.reply.landSent(input);
        if (!landed) land();
        return true;
      });
  }),
);

const ReplyBoxProps = Schema.Struct({
  // The thread the box replies to, by its key.
  thread: Schema.String,
  // What the box says, where the surface says more than the thread's own words, as the
  // floating panel's field does (comment-field.js).
  label: Schema.optional(Schema.String),
  hint: Schema.String,
  hintParts: Schema.optional(Schema.NullOr(HintWordsSchema)),
  hintLead: Schema.optional(Schema.NullOr(HintWordsSchema)),
  enters: Schema.optional(
    Schema.NullOr(
      Schema.Union([
        Schema.String,
        Schema.Struct({ word: Schema.String, keys: Schema.Array(Schema.String) }),
      ]),
    ),
  ),
  closed: Schema.optional(Schema.Boolean),
  cornerAtRest: Schema.optional(Schema.Boolean),
  busy: Schema.optional(Schema.Boolean),
  // Marks of the surface's on the box's editor (comment-field.js, `marks`).
  marks: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  // Whether the surface lets the thread go on elsewhere as it stops drawing the box, as
  // a seat a widget stops drawing does (the header).
  releases: Schema.optional(Schema.Boolean),
  // Whether the surface lands a send itself (`Sent`), as the floating panel's view does.
  lands: Schema.optional(Schema.Boolean),
  // What draws the box's focus ring (comment-field.js, `ring`): the box's own frame, or a
  // surface around it, as the floating panel's field.
  ring: Schema.optional(Schema.Literals(["box", "surface"])),
});
const ReplyBoxMessage = UiSchema.TaggedEnum({
  Edited: { value: Schema.String },
  Sending: { raw: Schema.String },
  Sent: { sent: Schema.Boolean },
  Pressed: { command: Schema.String },
  PressedRest: {},
  Drafted: {},
});
/** What the reply box tells the surface drawing it: its words changed, which moves a
 *  floating card's frame; ↑ asks to rewrite the user's last message, by its id; a send
 *  went, for a surface that lands it itself (`lands`); and a press of the press at its
 *  field's end. */
export const ReplyBoxEvents = UiSchema.TaggedEnum({
  Changed: {},
  EditLast: { id: Schema.String },
  Sent: {},
  PressedRest: {},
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
  },
}).make({
  init: () => null,
  update: {
    Edited: ($, { value }) =>
      $.run(SaveReply.make({ thread: $.props.thread, value })).emit(
        ReplyBoxEvents.Changed(),
      ),
    Sending: ($, { raw }) =>
      $.run(
        SendReply.make({
          thread: $.props.thread,
          raw,
          landed: Boolean($.props.lands),
        }).pipe(Command.map((sent) => ReplyBoxMessage.Sent({ sent }))),
      ),
    Sent: ($, { sent }) => (sent && $.props.lands ? $.emit(ReplyBoxEvents.Sent()) : $),
    Pressed: ($, { command }) => {
      const id = $.reads.last;
      return command === "message.edit.last" && id
        ? $.emit(ReplyBoxEvents.EditLast({ id }))
        : $;
    },
    PressedRest: ($) => $.emit(ReplyBoxEvents.PressedRest()),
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
      enters: props.enters ?? "",
      closed: Boolean(props.closed),
      cornerAtRest: props.cornerAtRest ?? true,
      busy: Boolean(props.busy),
      sends: "send",
      sendClass: "lf-thread-send",
      inThread: true,
      engages: true,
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
          does: empty && h.reads.last ? "runs" : "unavailable",
        },
      ],
    };
    return h.div
      .attrs(offerAttributes("div", "lf-thread-reply lf-comment-box"))
      .ref(RowRef)
      .onMount(ShrinksAfterSend({}))
      .children(
        CommentField(h, {
          key: ctx,
          props: field,
          onEmit: {
            Edited: ({ value }) => ReplyBoxMessage.Edited({ value }),
            RequestedSend: ({ raw }) => ReplyBoxMessage.Sending({ raw }),
            PressedKey: ({ command }) => ReplyBoxMessage.Pressed({ command }),
            PressedRest: () => ReplyBoxMessage.PressedRest(),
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
