/* A headless conversation inbox: renders threads and turns itself using only
 * `/runtime/threads.js` (`readThreads`, `OpenThread`, and all five `ThreadAction`
 * verbs: `start`, `reply`, `edit`, `resolve`, `react`), without registering a
 * `PrimaryReader` or `ThreadSeat`.
 *
 * Start and reply keep refusal-safe drafts keyed by edit count so a refused delivery
 * restores unsent words unless the user has typed since. Inline edit captures the
 * turn's `content_version` when opened and passes it as `base`, surfacing a conflict
 * notice if another tab or agent edited the turn in between. Resolve and react pass
 * desired states rather than toggles. */
import { Command, Component, Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget } from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { OpenThread, ThreadAction, readThreads } from "/runtime/threads.js";

const styles = `@layer lf-base {
  :host { display:block; height:480px; container-type:inline-size; }
  .inbox { height:100%; display:grid; grid-template-rows:auto minmax(0,1fr);
    gap:12px; padding:12px; border:1px solid var(--lf-rule); border-radius:8px; }
  .head { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; }
  .head-meta { display:flex; gap:8px; align-items:baseline; }
  .head h4 { margin:0; }
  .counts { color:var(--lf-muted); font-size:12px; font-variant-numeric:tabular-nums; }
  .start-form { display:flex; gap:6px; align-items:center; flex:1; min-width:14rem; justify-content:flex-end; }
  .start-form input, .reply-form input, .edit-form input { flex:1; min-width:8rem; }
  .panes { display:grid; grid-template-columns:minmax(0,13rem) minmax(0,1fr); gap:16px; min-height:0; }
  .list, .detail { min-width:0; min-height:0; overflow:auto; --lf-holds-height:1; }
  .list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; }
  .list button { width:100%; min-width:0; text-align:start; display:flex; flex-direction:column; gap:2px; }
  .list-title { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .list-meta { color:var(--lf-muted); font-size:12px; }
  .detail { display:grid; grid-template-rows:auto minmax(0,1fr) auto; gap:10px; }
  .detail-head { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between;
    padding-bottom:8px; border-bottom:1px solid var(--lf-rule); }
  .detail-actions { display:flex; flex-wrap:wrap; gap:6px; }
  .turns { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; overflow:auto; min-height:0; }
  .turn { padding:8px 10px; border:1px solid var(--lf-rule); border-radius:6px; display:flex; flex-direction:column; gap:6px; }
  .turn-head { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; font-size:12px; color:var(--lf-muted); }
  .turn-author { color:var(--lf-ink); font-weight:600; }
  .turn-body { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }
  .turn-foot { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .edit-form, .reply-form { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .conflict { margin:0; font-size:12px; color:var(--lf-danger, var(--lf-ink)); }
  .empty { margin:0; color:var(--lf-muted); }
  @container (width < 520px) {
    .panes { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(8rem,auto) minmax(0,1fr); gap:10px; }
  }
}
`;

const ReactionChoice = Schema.Struct({
  emoji: Schema.String,
  inForce: Schema.Boolean,
});
const Turn = Schema.Struct({
  key: Schema.String,
  author: Schema.String,
  label: Schema.String,
  text: Schema.String,
  edited: Schema.Boolean,
  contentVersion: Schema.NullOr(Schema.String),
  reactions: Schema.Array(ReactionChoice),
});
const InboxThread = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  resolved: Schema.Boolean,
  turns: Schema.Array(Turn),
});
const EditingState = Schema.Struct({
  thread: Schema.String,
  message: Schema.String,
  base: Schema.String,
  text: Schema.String,
});
const EditConflict = Schema.Struct({
  thread: Schema.String,
  message: Schema.String,
  draft: Schema.String,
});

const InboxProps = Schema.Struct({
  threads: Schema.Array(InboxThread),
  commentable: Schema.Boolean,
});
const InboxModel = Schema.Struct({
  selected: Schema.NullOr(Schema.String),
  startDraft: Schema.String,
  startEdit: Schema.Number,
  replyDraft: Schema.String,
  replyEdit: Schema.Number,
  editing: Schema.NullOr(EditingState),
  conflict: Schema.NullOr(EditConflict),
});

const InboxMessage = UiSchema.TaggedEnum({
  SelectedThread: { key: Schema.String },
  TypedStart: { text: Schema.String },
  SubmittedStart: {},
  StartDeclined: { text: Schema.String, edit: Schema.Number },
  TypedReply: { text: Schema.String },
  SubmittedReply: { thread: Schema.String },
  ReplyDeclined: { text: Schema.String, edit: Schema.Number },
  BeganEdit: {
    thread: Schema.String,
    message: Schema.String,
    base: Schema.String,
    text: Schema.String,
  },
  TypedEdit: { text: Schema.String },
  CancelledEdit: {},
  SavedEdit: {},
  EditSettled: {
    outcome: Schema.Literals(["admitted", "refused", "unrecorded"]),
    thread: Schema.String,
    message: Schema.String,
    draft: Schema.String,
  },
  ToggledResolve: { thread: Schema.String, resolved: Schema.Boolean },
  ToggledReaction: {
    thread: Schema.String,
    message: Schema.String,
    emoji: Schema.String,
    on: Schema.Boolean,
  },
  OpenedThread: { thread: Schema.String, message: Schema.optional(Schema.String) },
});

const selectedOf = (threads, selected) =>
  threads.find((thread) => thread.key === selected) ?? threads[0] ?? null;

export const ThreadInbox = Html.component({
  name: "ThreadInbox",
  props: InboxProps,
  model: InboxModel,
  message: InboxMessage,
}).make({
  init: () => ({
    selected: null,
    startDraft: "",
    startEdit: 0,
    replyDraft: "",
    replyEdit: 0,
    editing: null,
    conflict: null,
  }),
  update: {
    SelectedThread: ($, { key }) =>
      $.evolve({ selected: key, replyDraft: "", editing: null, conflict: null }),
    TypedStart: ($, { text }) =>
      $.evolve({ startDraft: text, startEdit: $.model.startEdit + 1 }),
    SubmittedStart: ($) => {
      const text = $.model.startDraft.trim();
      if (!text) return $;
      const edit = $.model.startEdit + 1;
      return $.evolve({ startDraft: "", startEdit: edit }).run(
        ThreadAction.make({ action: { kind: "start", text } }).pipe(
          Command.map((outcome) =>
            outcome === "admitted"
              ? Component.noop
              : InboxMessage.StartDeclined({ text, edit }),
          ),
        ),
      );
    },
    StartDeclined: ($, { text, edit }) =>
      $.model.startEdit === edit && !$.model.startDraft
        ? $.evolve({ startDraft: text })
        : $,
    TypedReply: ($, { text }) =>
      $.evolve({ replyDraft: text, replyEdit: $.model.replyEdit + 1 }),
    SubmittedReply: ($, { thread }) => {
      const text = $.model.replyDraft.trim();
      if (!text) return $;
      const edit = $.model.replyEdit + 1;
      return $.evolve({ replyDraft: "", replyEdit: edit }).run(
        ThreadAction.make({ action: { kind: "reply", thread, text } }).pipe(
          Command.map((outcome) =>
            outcome === "admitted"
              ? Component.noop
              : InboxMessage.ReplyDeclined({ text, edit }),
          ),
        ),
      );
    },
    ReplyDeclined: ($, { text, edit }) =>
      $.model.replyEdit === edit && !$.model.replyDraft
        ? $.evolve({ replyDraft: text })
        : $,
    BeganEdit: ($, { thread, message, base, text }) => {
      const kept =
        $.model.conflict?.thread === thread && $.model.conflict?.message === message
          ? $.model.conflict.draft
          : text;
      return $.evolve({
        editing: { thread, message, base, text: kept },
        conflict: null,
      });
    },
    TypedEdit: ($, { text }) =>
      $.model.editing ? $.evolve({ editing: { ...$.model.editing, text } }) : $,
    CancelledEdit: ($) => $.evolve({ editing: null }),
    SavedEdit: ($) => {
      const editing = $.model.editing;
      if (!editing) return $;
      const text = editing.text.trim();
      if (!text) return $;
      return $.evolve({ editing: null, conflict: null }).run(
        ThreadAction.make({
          action: {
            kind: "edit",
            thread: editing.thread,
            message: editing.message,
            text,
            base: editing.base,
          },
        }).pipe(
          Command.map((outcome) =>
            InboxMessage.EditSettled({
              outcome,
              thread: editing.thread,
              message: editing.message,
              draft: text,
            }),
          ),
        ),
      );
    },
    EditSettled: ($, { outcome, thread, message, draft }) =>
      outcome === "admitted" ? $ : $.evolve({ conflict: { thread, message, draft } }),
    ToggledResolve: ($, { thread, resolved }) =>
      $.run(
        ThreadAction.make({
          action: { kind: "resolve", thread, resolved },
        }).pipe(Command.asNoop),
      ),
    ToggledReaction: ($, { thread, message, emoji, on }) =>
      $.run(
        ThreadAction.make({
          action: { kind: "react", thread, message, emoji, on },
        }).pipe(Command.asNoop),
      ),
    OpenedThread: ($, { thread, message }) =>
      $.run(
        OpenThread.make(
          message ? { thread, message } : { thread, part: "thread" },
        ).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const { threads, commentable } = h.props;
    const selected = selectedOf(threads, model.selected);
    const openCount = threads.filter((thread) => !thread.resolved).length;
    const resolvedCount = threads.length - openCount;
    const editing = model.editing;
    return h.section
      .key("inbox")
      .attrs(offerAttributes("section", "inbox"))
      .attr("aria-label", "Headless thread inbox")
      .children(
        h.div.attrs(offerAttributes("div", "head")).children(
          h.div
            .attrs(offerAttributes("div", "head-meta"))
            .children(
              h.h4.attrs(offerAttributes("h4")).children("Headless inbox"),
              h.span
                .attrs(offerAttributes("span", "counts"))
                .children(`${openCount} open · ${resolvedCount} resolved`),
            ),
          h.form
            .attrs(offerAttributes("form", "start-form"))
            .on("submit", InboxMessage.SubmittedStart(), { preventDefault: true })
            .children(
              h.input
                .attrs(offerAttributes("input"))
                .attr("type", "text")
                .attr("aria-label", "New inbox thread")
                .attr("placeholder", "Start a new thread…")
                .attr("disabled", commentable ? undefined : "")
                .prop("value", model.startDraft)
                .on("input", ({ value }) => InboxMessage.TypedStart({ text: value })),
              h.button
                .attrs(pressAttributes("word", "", "Start"))
                .attr("type", "submit")
                .attr("disabled", commentable ? undefined : "")
                .children("Start"),
            ),
        ),
        h.div.attrs(offerAttributes("div", "panes")).children(
          h.ul
            .attrs(offerAttributes("ul", "list"))
            .attr("aria-label", "Inbox threads")
            .children(
              threads.length
                ? threads.map((thread) =>
                    h.li
                      .key(thread.key)
                      .attrs(offerAttributes("li"))
                      .children(
                        h.button
                          .attrs(pressAttributes("word", "", thread.title))
                          .attr(
                            "aria-current",
                            selected?.key === thread.key ? "true" : undefined,
                          )
                          .on("click", InboxMessage.SelectedThread({ key: thread.key }))
                          .children(
                            h.span.class("list-title").children(thread.title),
                            h.span
                              .class("list-meta")
                              .children(
                                `${thread.resolved ? "Resolved" : "Open"} · ${thread.turns.length} ${thread.turns.length === 1 ? "turn" : "turns"}`,
                              ),
                          ),
                      ),
                  )
                : [
                    h.li
                      .key("empty")
                      .attrs(offerAttributes("li"))
                      .children(h.p.class("empty").children("No conversations yet.")),
                  ],
            ),
          selected
            ? h.div
                .key(`detail:${selected.key}`)
                .attrs(offerAttributes("div", "detail"))
                .children(
                  h.div.attrs(offerAttributes("div", "detail-head")).children(
                    h.strong.children(selected.title),
                    h.div.attrs(offerAttributes("div", "detail-actions")).children(
                      h.button
                        .attrs(pressAttributes("word", "", "Open in Leaf"))
                        .on(
                          "click",
                          InboxMessage.OpenedThread({ thread: selected.key }),
                        )
                        .children("Open in Leaf"),
                      h.button
                        .attrs(
                          pressAttributes(
                            "word",
                            "",
                            selected.resolved ? "Reopen" : "Resolve",
                          ),
                        )
                        .attr("disabled", commentable ? undefined : "")
                        .on(
                          "click",
                          InboxMessage.ToggledResolve({
                            thread: selected.key,
                            resolved: !selected.resolved,
                          }),
                        )
                        .children(selected.resolved ? "Reopen" : "Resolve"),
                    ),
                  ),
                  h.ol
                    .attrs(offerAttributes("ol", "turns"))
                    .attr("aria-label", "Messages")
                    .children(
                      selected.turns.map((turn) => {
                        const isEditing =
                          editing !== null &&
                          editing.thread === selected.key &&
                          editing.message === turn.key;
                        const hasConflict =
                          model.conflict !== null &&
                          model.conflict.thread === selected.key &&
                          model.conflict.message === turn.key;
                        return h.li
                          .key(turn.key)
                          .attrs(offerAttributes("li", "turn"))
                          .attr("data-turn", turn.key)
                          .children(
                            h.div
                              .attrs(offerAttributes("div", "turn-head"))
                              .children(
                                h.span.class("turn-author").children(turn.label),
                                hasConflict
                                  ? h.span
                                      .key("conflict")
                                      .class("conflict")
                                      .attr("role", "alert")
                                      .children(
                                        "Couldn't save — message changed (draft kept)",
                                      )
                                  : h.span
                                      .key("edited")
                                      .children(turn.edited ? "edited" : ""),
                              ),
                            isEditing
                              ? h.form
                                  .attrs(offerAttributes("form", "edit-form"))
                                  .on("submit", InboxMessage.SavedEdit(), {
                                    preventDefault: true,
                                  })
                                  .children(
                                    h.input
                                      .attrs(offerAttributes("input"))
                                      .attr("type", "text")
                                      .attr("aria-label", "Edit message")
                                      .prop("value", editing.text)
                                      .on("input", ({ value }) =>
                                        InboxMessage.TypedEdit({ text: value }),
                                      ),
                                    h.button
                                      .attrs(pressAttributes("word", "", "Save"))
                                      .attr("type", "submit")
                                      .children("Save"),
                                    h.button
                                      .attrs(pressAttributes("word", "", "Cancel"))
                                      .attr("type", "button")
                                      .on("click", InboxMessage.CancelledEdit())
                                      .children("Cancel"),
                                  )
                              : h.p.class("turn-body").children(turn.text),
                            h.div.attrs(offerAttributes("div", "turn-foot")).children(
                              turn.author === "user" &&
                                turn.contentVersion !== null &&
                                commentable &&
                                !isEditing
                                ? h.button
                                    .key("edit")
                                    .attrs(pressAttributes("word", "", "Edit"))
                                    .on(
                                      "click",
                                      InboxMessage.BeganEdit({
                                        thread: selected.key,
                                        message: turn.key,
                                        base: turn.contentVersion,
                                        text: turn.text,
                                      }),
                                    )
                                    .children("Edit")
                                : null,
                              ...turn.reactions.map((choice) =>
                                h.button
                                  .key(`react:${choice.emoji}`)
                                  .attrs(
                                    pressAttributes(
                                      "word",
                                      "",
                                      `React ${choice.emoji}`,
                                    ),
                                  )
                                  .attr("aria-label", `React ${choice.emoji}`)
                                  .attr("aria-pressed", String(choice.inForce))
                                  .attr("disabled", commentable ? undefined : "")
                                  .on(
                                    "click",
                                    InboxMessage.ToggledReaction({
                                      thread: selected.key,
                                      message: turn.key,
                                      emoji: choice.emoji,
                                      on: !choice.inForce,
                                    }),
                                  )
                                  .children(choice.emoji),
                              ),
                              h.button
                                .key("jump")
                                .attrs(pressAttributes("word", "", "Jump"))
                                .on(
                                  "click",
                                  InboxMessage.OpenedThread({
                                    thread: selected.key,
                                    message: turn.key,
                                  }),
                                )
                                .children("Jump"),
                            ),
                          );
                      }),
                    ),
                  h.form
                    .attrs(offerAttributes("form", "reply-form"))
                    .on(
                      "submit",
                      InboxMessage.SubmittedReply({ thread: selected.key }),
                      { preventDefault: true },
                    )
                    .children(
                      h.input
                        .attrs(offerAttributes("input"))
                        .attr("type", "text")
                        .attr("aria-label", "Reply to thread")
                        .attr("placeholder", "Write a reply…")
                        .attr("disabled", commentable ? undefined : "")
                        .prop("value", model.replyDraft)
                        .on("input", ({ value }) =>
                          InboxMessage.TypedReply({ text: value }),
                        ),
                      h.button
                        .attrs(pressAttributes("word", "", "Reply"))
                        .attr("type", "submit")
                        .attr("disabled", commentable ? undefined : "")
                        .children("Reply"),
                    ),
                )
            : h.p.class("empty").children("Select a conversation to read."),
        ),
      );
  },
});

const threadTitle = (thread) =>
  thread.title ||
  thread.root.body.text
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ||
  "Untitled thread";

defineWidget("lf-thread-inbox", ThreadInbox, {
  shadow: true,
  styles,
  inputs: () => {
    const reading = readThreads();
    return {
      commentable: reading.commentable,
      threads: reading.threads.map((thread) => ({
        key: thread.key,
        title: threadTitle(thread),
        resolved: Boolean(thread.resolved),
        turns: thread.turns.map((turn) => ({
          key: turn.key,
          author: turn.author,
          label: turn.author === "user" ? "Me" : (turn.agent ?? turn.author),
          text: turn.body.text.trim(),
          edited: Boolean(turn.edited),
          contentVersion: turn.content_version ?? null,
          reactions: (turn.reactions?.choices ?? []).map((choice) => ({
            emoji: choice.emoji,
            inForce: Boolean(choice.inForce),
          })),
        })),
      })),
    };
  },
});
