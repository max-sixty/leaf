/* A headless conversation inbox: renders threads and turns itself using only
 * `/runtime/threads.js` (`readThreads`, `OpenThread`, and all five `ThreadAction`
 * verbs: `start`, `reply`, `edit`, `resolve`, `react`), without registering a
 * `PrimaryReader` or `ThreadSeat`.
 *
 * Start, reply, and inline edit live in child components so typing never rebuilds
 * the thread list or sibling turns. Reply drafts and edit counters are keyed by
 * thread so switching threads preserves unsent drafts and restores a refusal only
 * to the thread it was sent from. Inline edit opens a multiline textarea seeded
 * from raw Markdown (`turn.text`), skips unchanged saves, moves focus via
 * `HtmlCommand.focus`, and distinguishes stale-base conflicts from other refusals.
 * `HoldReading` holds a changed reading of the thread list and messages while their
 * growth would move what the reader sees; each of the user's own gestures and
 * "Show updates" release it. */
import {
  Command,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, HoldReading, ShowHeld } from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { OpenThread, ThreadAction, readThreads } from "/runtime/threads.js";

const styles = `@layer lf-base {
  :host { display:block; height:480px; container-type:inline-size; }
  .inbox { height:100%; display:grid; grid-template-rows:auto minmax(0,1fr);
    gap:12px; padding:12px; border:1px solid var(--lf-rule); border-radius:8px; }
  .head { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; }
  .head-meta { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  .head h4 { margin:0; }
  .counts { color:var(--lf-muted); font-size:12px; font-variant-numeric:tabular-nums; }
  .start-form { display:flex; gap:6px; align-items:center; flex:1; min-width:14rem; justify-content:flex-end; }
  .start-form input, .reply-form input { flex:1; min-width:8rem; }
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
  .turns { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; overflow:auto; min-height:0; --lf-holds-height:1; }
  .turn { padding:8px 10px; border:1px solid var(--lf-rule); border-radius:6px; display:flex; flex-direction:column; gap:6px; }
  .turn-head { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; font-size:12px; color:var(--lf-muted); }
  .turn-author { color:var(--lf-ink); font-weight:600; }
  .turn-body { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }
  .turn-foot { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .edit-form { display:flex; flex-direction:column; gap:6px; }
  .edit-form textarea { width:100%; min-height:4rem; resize:vertical; font:inherit; box-sizing:border-box; }
  .edit-actions { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .reply-form { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
  .conflict { margin:0; font-size:12px; color:var(--lf-danger, var(--lf-ink)); }
  .empty { margin:0; color:var(--lf-muted); }
  @container (width < 32.5rem) {
    .panes { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,9rem) minmax(0,1fr); gap:10px; }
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
  rawText: Schema.String,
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

const StartComposerMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Settled: {
    outcome: Schema.Literals(["admitted", "refused", "unrecorded"]),
    text: Schema.String,
    edit: Schema.Number,
  },
});

export const StartComposer = Html.component({
  name: "StartComposer",
  props: Schema.Struct({ commentable: Schema.Boolean }),
  model: Schema.Struct({ draft: Schema.String, edit: Schema.Number }),
  message: StartComposerMessage,
}).make({
  init: () => ({ draft: "", edit: 0 }),
  update: {
    Typed: ($, { text }) => $.evolve({ draft: text, edit: $.model.edit + 1 }),
    Submitted: ($) => {
      const text = $.model.draft.trim();
      if (!text) return $;
      const edit = $.model.edit + 1;
      return $.evolve({ draft: "", edit }).run(
        ThreadAction.make({ action: { kind: "start", text } }).pipe(
          Command.map((outcome) =>
            StartComposerMessage.Settled({ outcome, text, edit }),
          ),
        ),
        ShowHeld.make(),
      );
    },
    Settled: ($, { outcome, text, edit }) => {
      const step =
        outcome !== "admitted" && $.model.edit === edit && !$.model.draft
          ? $.evolve({ draft: text })
          : $;
      return step.run(ShowHeld.make());
    },
  },
  view: (h, model) =>
    h.form
      .attrs(offerAttributes("form", "start-form"))
      .on("submit", StartComposerMessage.Submitted(), { preventDefault: true })
      .children(
        h.input
          .attrs(offerAttributes("input"))
          .attr("type", "text")
          .attr("aria-label", "New inbox thread")
          .attr("placeholder", "Start a new thread…")
          .attr("disabled", h.props.commentable ? undefined : "")
          .prop("value", model.draft)
          .on("input", ({ value }) => StartComposerMessage.Typed({ text: value })),
        h.button
          .attrs(pressAttributes("word", "", "Start"))
          .attr("type", "submit")
          .attr("disabled", h.props.commentable ? undefined : "")
          .children("Start"),
      ),
});

const ReplyComposerMessage = UiSchema.TaggedEnum({
  Typed: { thread: Schema.String, text: Schema.String },
  Submitted: { thread: Schema.String },
  Settled: {
    outcome: Schema.Literals(["admitted", "refused", "unrecorded"]),
    thread: Schema.String,
    text: Schema.String,
    edit: Schema.Number,
  },
});

export const ReplyComposer = Html.component({
  name: "ReplyComposer",
  props: Schema.Struct({ thread: Schema.String, commentable: Schema.Boolean }),
  model: Schema.Struct({
    drafts: Schema.Record(Schema.String, Schema.String),
    edits: Schema.Record(Schema.String, Schema.Number),
  }),
  message: ReplyComposerMessage,
}).make({
  init: () => ({ drafts: {}, edits: {} }),
  update: {
    Typed: ($, { thread, text }) =>
      $.evolve({
        drafts: { ...$.model.drafts, [thread]: text },
        edits: { ...$.model.edits, [thread]: ($.model.edits[thread] ?? 0) + 1 },
      }),
    Submitted: ($, { thread }) => {
      const text = ($.model.drafts[thread] ?? "").trim();
      if (!text) return $;
      const edit = ($.model.edits[thread] ?? 0) + 1;
      return $.evolve({
        drafts: { ...$.model.drafts, [thread]: "" },
        edits: { ...$.model.edits, [thread]: edit },
      }).run(
        ThreadAction.make({ action: { kind: "reply", thread, text } }).pipe(
          Command.map((outcome) =>
            ReplyComposerMessage.Settled({ outcome, thread, text, edit }),
          ),
        ),
        ShowHeld.make(),
      );
    },
    Settled: ($, { outcome, thread, text, edit }) => {
      const step =
        outcome !== "admitted" &&
        ($.model.edits[thread] ?? 0) === edit &&
        !($.model.drafts[thread] ?? "")
          ? $.evolve({ drafts: { ...$.model.drafts, [thread]: text } })
          : $;
      return step.run(ShowHeld.make());
    },
  },
  view: (h, model) => {
    const { thread, commentable } = h.props;
    const draft = model.drafts[thread] ?? "";
    return h.form
      .attrs(offerAttributes("form", "reply-form"))
      .on("submit", ReplyComposerMessage.Submitted({ thread }), {
        preventDefault: true,
      })
      .children(
        h.input
          .attrs(offerAttributes("input"))
          .attr("type", "text")
          .attr("aria-label", "Reply to thread")
          .attr("placeholder", "Write a reply…")
          .attr("disabled", commentable ? undefined : "")
          .prop("value", draft)
          .on("input", ({ value }) =>
            ReplyComposerMessage.Typed({ thread, text: value }),
          ),
        h.button
          .attrs(pressAttributes("word", "", "Reply"))
          .attr("type", "submit")
          .attr("disabled", commentable ? undefined : "")
          .children("Reply"),
      );
  },
});

const EditFieldRef = Html.ref("TurnRow.editField", "textarea");
const EditButtonRef = Html.ref("TurnRow.editButton", "button");

const TurnEditingState = Schema.Struct({
  base: Schema.String,
  original: Schema.String,
  text: Schema.String,
});
const TurnConflict = Schema.Struct({
  base: Schema.String,
  draft: Schema.String,
  reason: Schema.Literals(["refused", "unrecorded"]),
});
const TurnRowMessage = UiSchema.TaggedEnum({
  BeganEdit: {},
  TypedEdit: { text: Schema.String },
  CancelledEdit: {},
  SavedEdit: {},
  EditSettled: {
    outcome: Schema.Literals(["admitted", "refused", "unrecorded"]),
    base: Schema.String,
    draft: Schema.String,
  },
  ToggledReaction: { emoji: Schema.String, on: Schema.Boolean },
  ActionSettled: {},
  Jumped: {},
});

export const TurnRow = Html.component({
  name: "TurnRow",
  props: Schema.Struct({
    thread: Schema.String,
    turn: Turn,
    commentable: Schema.Boolean,
  }),
  model: Schema.Struct({
    editing: Schema.NullOr(TurnEditingState),
    conflict: Schema.NullOr(TurnConflict),
  }),
  message: TurnRowMessage,
}).make({
  init: () => ({ editing: null, conflict: null }),
  update: {
    BeganEdit: ($) => {
      const { turn } = $.props;
      if (turn.contentVersion === null) return $;
      const kept = $.model.conflict ? $.model.conflict.draft : turn.rawText;
      return $.evolve({
        editing: { base: turn.contentVersion, original: turn.rawText, text: kept },
        conflict: null,
      }).run(HtmlCommand.focus(EditFieldRef, noop));
    },
    TypedEdit: ($, { text }) =>
      $.model.editing ? $.evolve({ editing: { ...$.model.editing, text } }) : $,
    CancelledEdit: ($) =>
      $.evolve({ editing: null }).run(HtmlCommand.focus(EditButtonRef, noop)),
    SavedEdit: ($) => {
      const editing = $.model.editing;
      if (!editing) return $;
      const text = editing.text.trim();
      if (!text) return $;
      const closed = $.evolve({ editing: null, conflict: null }).run(
        HtmlCommand.focus(EditButtonRef, noop),
      );
      if (text === editing.original.trim()) return closed;
      const { thread, turn } = $.props;
      return closed.run(
        ThreadAction.make({
          action: {
            kind: "edit",
            thread,
            message: turn.key,
            text,
            base: editing.base,
          },
        }).pipe(
          Command.map((outcome) =>
            TurnRowMessage.EditSettled({
              outcome,
              base: editing.base,
              draft: text,
            }),
          ),
        ),
        ShowHeld.make(),
      );
    },
    EditSettled: ($, { outcome, base, draft }) =>
      (outcome === "admitted"
        ? $
        : $.evolve({ conflict: { base, draft, reason: outcome } })
      ).run(ShowHeld.make()),
    ToggledReaction: ($, { emoji, on }) =>
      $.run(
        ThreadAction.make({
          action: {
            kind: "react",
            thread: $.props.thread,
            message: $.props.turn.key,
            emoji,
            on,
          },
        }).pipe(Command.map(() => TurnRowMessage.ActionSettled())),
        ShowHeld.make(),
      ),
    ActionSettled: ($) => $.run(ShowHeld.make()),
    Jumped: ($) =>
      $.run(
        OpenThread.make({
          thread: $.props.thread,
          message: $.props.turn.key,
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const { turn, commentable } = h.props;
    const { editing, conflict } = model;
    const baseMoved =
      conflict !== null &&
      turn.contentVersion !== null &&
      turn.contentVersion !== conflict.base;
    return h.div.style({ display: "contents" }).children(
      h.div.attrs(offerAttributes("div", "turn-head")).children(
        h.span.class("turn-author").children(turn.label),
        conflict !== null
          ? h.span
              .key("conflict")
              .class("conflict")
              .attr("role", "alert")
              .children(
                baseMoved
                  ? "Couldn't save — message changed (draft kept)"
                  : "Couldn't save — try again (draft kept)",
              )
          : h.span.key("edited").children(turn.edited ? "edited" : ""),
      ),
      editing !== null
        ? h.form
            .attrs(offerAttributes("form", "edit-form"))
            .on("submit", TurnRowMessage.SavedEdit(), { preventDefault: true })
            .children(
              h.textarea
                .ref(EditFieldRef)
                .attrs(offerAttributes("textarea"))
                .attr("aria-label", "Edit message")
                .prop("value", editing.text)
                .on("input", ({ value }) => TurnRowMessage.TypedEdit({ text: value })),
              h.div.class("edit-actions").children(
                h.button
                  .attrs(pressAttributes("word", "", "Save"))
                  .attr("type", "submit")
                  .children("Save"),
                h.button
                  .attrs(pressAttributes("word", "", "Cancel"))
                  .attr("type", "button")
                  .on("click", TurnRowMessage.CancelledEdit())
                  .children("Cancel"),
              ),
            )
        : h.p.class("turn-body").children(turn.text),
      h.div.attrs(offerAttributes("div", "turn-foot")).children(
        turn.author === "user" &&
          turn.contentVersion !== null &&
          commentable &&
          editing === null
          ? h.button
              .key("edit")
              .ref(EditButtonRef)
              .attrs(pressAttributes("word", "", "Edit"))
              .on("click", TurnRowMessage.BeganEdit())
              .children("Edit")
          : null,
        turn.reactions.map((choice) =>
          h.button
            .key(`react:${choice.emoji}`)
            .attrs(pressAttributes("word", "", `React ${choice.emoji}`))
            .attr("aria-label", `React ${choice.emoji}`)
            .attr("aria-pressed", String(choice.inForce))
            .attr("disabled", commentable ? undefined : "")
            .on(
              "click",
              TurnRowMessage.ToggledReaction({
                emoji: choice.emoji,
                on: !choice.inForce,
              }),
            )
            .children(choice.emoji),
        ),
        h.button
          .key("jump")
          .attrs(pressAttributes("word", "", "Jump"))
          .on("click", TurnRowMessage.Jumped())
          .children("Jump"),
      ),
    );
  },
});

const InboxThreads = Schema.Array(InboxThread);
const sameThreads = Schema.toEquivalence(InboxThreads);

const InboxProps = Schema.Struct({
  threads: InboxThreads,
  commentable: Schema.Boolean,
});
const InboxModel = Schema.Struct({
  selected: Schema.NullOr(Schema.String),
  shown: InboxThreads,
  holding: Schema.Boolean,
});
const InboxMessage = UiSchema.TaggedEnum({
  SelectedThread: { key: Schema.String },
  ToggledResolve: { thread: Schema.String, resolved: Schema.Boolean },
  OpenedThread: { thread: Schema.String },
  ClickedUpdates: {},
  HeldThreads: { threads: InboxThreads, pending: Schema.Boolean },
});

const HoldInbox = HoldReading(
  { threads: InboxThreads },
  {
    current: ({ threads }) => threads,
    regions: (mount) => [...mount.querySelectorAll(".list, .turns")],
    moves: (shown, current) => !sameThreads(shown, current),
  },
);

const selectedOf = (threads, selected) =>
  threads.find((thread) => thread.key === selected) ?? threads[0] ?? null;

export const ThreadInbox = Html.component({
  name: "ThreadInbox",
  props: InboxProps,
  model: InboxModel,
  message: InboxMessage,
}).make({
  init: ({ props }) => ({ selected: null, shown: props.threads, holding: false }),
  update: {
    SelectedThread: ($, { key }) =>
      selectedOf($.model.shown, $.model.selected)?.key === key
        ? $
        : $.evolve({ selected: key }),
    ToggledResolve: ($, { thread, resolved }) =>
      $.run(
        ThreadAction.make({
          action: { kind: "resolve", thread, resolved },
        }).pipe(Command.map(() => InboxMessage.ClickedUpdates())),
        ShowHeld.make(),
      ),
    OpenedThread: ($, { thread }) =>
      $.run(OpenThread.make({ thread, part: "thread" }).pipe(Command.asNoop)),
    ClickedUpdates: ($) => $.run(ShowHeld.make()),
    HeldThreads: ($, { threads, pending }) =>
      $.model.holding === pending && sameThreads($.model.shown, threads)
        ? $
        : $.evolve({ shown: threads, holding: pending }),
  },
  view: (h, model) => {
    const { commentable } = h.props;
    const { shown: threads, holding } = model;
    const selected = selectedOf(threads, model.selected);
    const openCount = threads.filter((thread) => !thread.resolved).length;
    const resolvedCount = threads.length - openCount;
    return h.section
      .key("inbox")
      .attrs(offerAttributes("section", "inbox"))
      .attr("aria-label", "Headless thread inbox")
      .onMount(
        HoldInbox({ threads: h.props.threads }).pipe(
          Mount.map(({ shown, pending }) =>
            InboxMessage.HeldThreads({ threads: shown, pending }),
          ),
        ),
      )
      .children(
        h.div.attrs(offerAttributes("div", "head")).children(
          h.div.attrs(offerAttributes("div", "head-meta")).children(
            h.h4.attrs(offerAttributes("h4")).children("Headless inbox"),
            h.span
              .attrs(offerAttributes("span", "counts"))
              .children(`${openCount} open · ${resolvedCount} resolved`),
            holding
              ? h.button
                  .key("show-updates")
                  .attrs(pressAttributes("word", "", "Show updates"))
                  .on("click", InboxMessage.ClickedUpdates())
                  .children("Show updates")
              : null,
          ),
          StartComposer(h, { props: { commentable } }),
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
                .key("detail")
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
                      selected.turns.map((turn) =>
                        h.li
                          .key(`${selected.key}:${turn.key}`)
                          .attrs(offerAttributes("li", "turn"))
                          .attr("data-turn", turn.key)
                          .children(
                            TurnRow(h, {
                              key: `${selected.key}:${turn.key}`,
                              props: {
                                thread: selected.key,
                                turn,
                                commentable,
                              },
                            }),
                          ),
                      ),
                    ),
                  ReplyComposer(h, {
                    props: { thread: selected.key, commentable },
                  }),
                )
            : h.div
                .key("detail-empty")
                .attrs(offerAttributes("div", "detail"))
                .children(
                  h.p
                    .class("empty")
                    .children("Start a thread above to see turns here."),
                ),
        ),
      );
  },
});

/** @param {ReturnType<typeof readThreads>["threads"][number]} thread */
const projectThread = (thread) => {
  const title = thread.root.body.text.trim() || thread.root.text.trim() || thread.key;
  return {
    key: thread.key,
    title,
    resolved: thread.resolved,
    turns: thread.turns.map((turn) => ({
      key: turn.key,
      author: turn.author,
      label: turn.author === "user" ? "You" : (turn.agent ?? "Agent"),
      text: turn.body.text.trim() || turn.text,
      rawText: turn.text ?? turn.body.text,
      edited: Boolean(turn.edited),
      contentVersion: turn.content_version ?? null,
      reactions: (turn.reactions?.choices ?? []).map((choice) => ({
        emoji: choice.emoji,
        inForce: Boolean(choice.inForce),
      })),
    })),
  };
};

defineWidget("lf-thread-inbox", ThreadInbox, {
  shadow: true,
  styles,
  inputs: (_host, { get }) => {
    const reading = readThreads(get);
    return {
      threads: reading.threads.map(projectThread),
      commentable: reading.commentable,
    };
  },
});
