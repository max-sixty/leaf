/* A headless conversation inbox: renders threads and turns itself using only
 * `/runtime/threads.js` (`readThreads`, `OpenThread`, and all five `ThreadAction`
 * verbs: `start`, `reply`, `edit`, `resolve`, `react`), without registering a
 * `PrimaryReader` or `ThreadCards`.
 *
 * Start, reply, and inline edit live in child components so typing never rebuilds
 * the thread list or sibling turns. Reply drafts are keyed by thread so switching
 * threads preserves unsent drafts and restores a refusal only to the thread it was
 * sent from. A refused send comes back ahead of anything typed in its box since
 * (`giveBack`), as Leaf's own boxes give refused words back, so no words are lost.
 * Inline edit opens a multiline textarea seeded from raw Markdown (`turn.text`),
 * skips unchanged saves, moves focus via `HtmlCommand.focus`, and distinguishes
 * stale-base conflicts from other refusals. A turn's row is drawn only while its
 * thread is selected, so each row hands its edit to the inbox (`Kept`) whenever the
 * edit opens, closes, is refused or loses focus, as it does when the user picks
 * another thread, and a row drawn again resumes it.
 * `HoldReading` holds a changed reading of the thread list and messages while their
 * growth would move what the reader sees; each of the user's own gestures and
 * "Show updates" release it. The page's theme.css styles what the view draws. */
import {
  Atom,
  Command,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  HoldReading,
  widgetProps,
} from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { OpenThread, ThreadAction, readThreads } from "/runtime/threads.js";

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

const StartBoxMessage = UiSchema.TaggedEnum({
  Typed: { text: Schema.String },
  Submitted: {},
  Settled: {
    outcome: Schema.Literals(["admitted", "refused", "unrecorded"]),
    text: Schema.String,
  },
});

const InboxActionEvent = UiSchema.TaggedEnum({
  Acted: {},
});

// Refused words back in their box, ahead of what the user has typed there since.
// The boxes are single-line, so a space joins the two.
const giveBack = (refused, draft) => (draft ? `${refused} ${draft}` : refused);

export const StartBox = Html.component({
  name: "StartBox",
  props: Schema.Struct({ commentable: Schema.Boolean }),
  model: Schema.Struct({ draft: Schema.String }),
  message: StartBoxMessage,
  events: InboxActionEvent,
}).make({
  init: () => ({ draft: "" }),
  update: {
    Typed: ($, { text }) => $.evolve({ draft: text }),
    Submitted: ($) => {
      const text = $.model.draft.trim();
      if (!text) return $;
      return $.evolve({ draft: "" })
        .emit(InboxActionEvent.Acted())
        .run(
          ThreadAction.make({ action: { kind: "start", text } }).pipe(
            Command.map((outcome) => StartBoxMessage.Settled({ outcome, text })),
          ),
        );
    },
    Settled: ($, { outcome, text }) =>
      (outcome === "admitted"
        ? $
        : $.evolve({ draft: giveBack(text, $.model.draft) })
      ).emit(InboxActionEvent.Acted()),
  },
  view: (h, model) =>
    h.form
      .attrs(offerAttributes("form", "start-form"))
      .on("submit", StartBoxMessage.Submitted(), { preventDefault: true })
      .children(
        h.input
          .attrs(offerAttributes("input"))
          .attr("type", "text")
          .attr("aria-label", "New inbox thread")
          .attr("placeholder", "Start a new thread…")
          .attr("disabled", h.props.commentable ? undefined : "")
          .prop("value", model.draft)
          .on("input", ({ value }) => StartBoxMessage.Typed({ text: value })),
        h.button
          .attrs(pressAttributes("word", "", "Start"))
          .attr("type", "submit")
          .attr("disabled", h.props.commentable ? undefined : "")
          .children("Start"),
      ),
});

const ReplyBoxMessage = UiSchema.TaggedEnum({
  Typed: { thread: Schema.String, text: Schema.String },
  Submitted: { thread: Schema.String },
  Settled: {
    outcome: Schema.Literals(["admitted", "refused", "unrecorded"]),
    thread: Schema.String,
    text: Schema.String,
  },
});

export const ReplyBox = Html.component({
  name: "ReplyBox",
  props: Schema.Struct({ thread: Schema.String, commentable: Schema.Boolean }),
  model: Schema.Struct({
    drafts: Schema.Record(Schema.String, Schema.String),
  }),
  message: ReplyBoxMessage,
  events: InboxActionEvent,
}).make({
  init: () => ({ drafts: {} }),
  update: {
    Typed: ($, { thread, text }) =>
      $.evolve({ drafts: { ...$.model.drafts, [thread]: text } }),
    Submitted: ($, { thread }) => {
      const text = ($.model.drafts[thread] ?? "").trim();
      if (!text) return $;
      return $.evolve({ drafts: { ...$.model.drafts, [thread]: "" } })
        .emit(InboxActionEvent.Acted())
        .run(
          ThreadAction.make({ action: { kind: "reply", thread, text } }).pipe(
            Command.map((outcome) =>
              ReplyBoxMessage.Settled({ outcome, thread, text }),
            ),
          ),
        );
    },
    Settled: ($, { outcome, thread, text }) =>
      (outcome === "admitted"
        ? $
        : $.evolve({
            drafts: {
              ...$.model.drafts,
              [thread]: giveBack(text, $.model.drafts[thread] ?? ""),
            },
          })
      ).emit(InboxActionEvent.Acted()),
  },
  view: (h, model) => {
    const { thread, commentable } = h.props;
    const draft = model.drafts[thread] ?? "";
    return h.form
      .attrs(offerAttributes("form", "reply-form"))
      .on("submit", ReplyBoxMessage.Submitted({ thread }), {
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
          .on("input", ({ value }) => ReplyBoxMessage.Typed({ thread, text: value })),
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
const TurnEdit = Schema.Struct({
  editing: Schema.NullOr(TurnEditingState),
  conflict: Schema.NullOr(TurnConflict),
});
const NO_EDIT = { editing: null, conflict: null };
const TurnRowMessage = UiSchema.TaggedEnum({
  BeganEdit: {},
  TypedEdit: { text: Schema.String },
  LeftEdit: {},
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
const TurnRowEvent = UiSchema.TaggedEnum({
  Acted: {},
  Kept: { edit: TurnEdit },
});

// The row's edit, handed to the inbox so the row resumes it when drawn again.
const keep = ($, edit) => $.evolve(edit).emit(TurnRowEvent.Kept({ edit }));

export const TurnRow = Html.component({
  name: "TurnRow",
  props: Schema.Struct({
    thread: Schema.String,
    turn: Turn,
    commentable: Schema.Boolean,
    kept: TurnEdit,
  }),
  model: TurnEdit,
  message: TurnRowMessage,
  events: TurnRowEvent,
}).make({
  init: ({ props }) => props.kept,
  update: {
    BeganEdit: ($) => {
      const { turn } = $.props;
      if (turn.contentVersion === null) return $;
      const kept = $.model.conflict ? $.model.conflict.draft : turn.rawText;
      return keep($, {
        editing: { base: turn.contentVersion, original: turn.rawText, text: kept },
        conflict: null,
      }).run(HtmlCommand.focus(EditFieldRef, noop));
    },
    TypedEdit: ($, { text }) =>
      $.model.editing ? $.evolve({ editing: { ...$.model.editing, text } }) : $,
    LeftEdit: ($) => ($.model.editing ? keep($, $.model) : $),
    CancelledEdit: ($) =>
      keep($, { editing: null, conflict: $.model.conflict }).run(
        HtmlCommand.focus(EditButtonRef, noop),
      ),
    SavedEdit: ($) => {
      const editing = $.model.editing;
      if (!editing) return $;
      const text = editing.text.trim();
      if (!text) return $;
      const closed = keep($, NO_EDIT).run(HtmlCommand.focus(EditButtonRef, noop));
      if (text === editing.original.trim()) return closed;
      const { thread, turn } = $.props;
      return closed.emit(TurnRowEvent.Acted()).run(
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
      );
    },
    EditSettled: ($, { outcome, base, draft }) =>
      (outcome === "admitted"
        ? $
        : keep($, {
            editing: $.model.editing,
            conflict: { base, draft, reason: outcome },
          })
      ).emit(TurnRowEvent.Acted()),
    ToggledReaction: ($, { emoji, on }) =>
      $.emit(TurnRowEvent.Acted()).run(
        ThreadAction.make({
          action: {
            kind: "react",
            thread: $.props.thread,
            message: $.props.turn.key,
            emoji,
            on,
          },
        }).pipe(Command.map(() => TurnRowMessage.ActionSettled())),
      ),
    ActionSettled: ($) => $.emit(TurnRowEvent.Acted()),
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
                  ? "Not saved — message changed (draft kept)"
                  : "Not saved — try again (draft kept)",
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
                .on("input", ({ value }) => TurnRowMessage.TypedEdit({ text: value }))
                .on("focusout", TurnRowMessage.LeftEdit()),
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
  // The widget's own element, which the inbox draws (`drawRoot`).
  root: widgetProps.root,
});
const InboxModel = Schema.Struct({
  selected: Schema.NullOr(Schema.String),
  shown: InboxThreads,
  holding: Schema.Boolean,
  release: Schema.Number,
  // Each turn's edit by `thread:turn`, kept while its row isn't drawn.
  edits: Schema.Record(Schema.String, TurnEdit),
});
const InboxMessage = UiSchema.TaggedEnum({
  SelectedThread: { key: Schema.String },
  KeptEdit: { key: Schema.String, edit: TurnEdit },
  ToggledResolve: { thread: Schema.String, resolved: Schema.Boolean },
  OpenedThread: { thread: Schema.String },
  RequestedUpdates: {},
  HeldThreads: { threads: InboxThreads, pending: Schema.Boolean },
});

const HoldInbox = HoldReading(
  { threads: InboxThreads, release: Schema.Number },
  {
    current: ({ threads }) => threads,
    release: ({ release }) => release,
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
  init: ({ props }) => ({
    selected: null,
    shown: props.threads,
    holding: false,
    release: 0,
    edits: {},
  }),
  update: {
    SelectedThread: ($, { key }) =>
      selectedOf($.model.shown, $.model.selected)?.key === key
        ? $
        : $.evolve({ selected: key }),
    KeptEdit: ($, { key, edit }) => {
      const { [key]: _, ...edits } = $.model.edits;
      return $.evolve({
        edits: edit.editing || edit.conflict ? { ...edits, [key]: edit } : edits,
      });
    },
    ToggledResolve: ($, { thread, resolved }) =>
      $.evolve({ release: $.model.release + 1 }).run(
        ThreadAction.make({
          action: { kind: "resolve", thread, resolved },
        }).pipe(Command.map(() => InboxMessage.RequestedUpdates())),
      ),
    OpenedThread: ($, { thread }) =>
      $.run(OpenThread.make({ thread, part: "thread" }).pipe(Command.asNoop)),
    RequestedUpdates: ($) => $.evolve({ release: $.model.release + 1 }),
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
    return drawRoot(h, (root) =>
      root
        .attr("role", "region")
        .attr("aria-label", "Headless thread inbox")
        .onMount(
          HoldInbox({ threads: h.props.threads, release: model.release }).pipe(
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
                    .on("click", InboxMessage.RequestedUpdates())
                    .children("Show updates")
                : null,
            ),
            StartBox(h, {
              props: { commentable },
              onEmit: { Acted: () => InboxMessage.RequestedUpdates() },
            }),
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
                            .on(
                              "click",
                              InboxMessage.SelectedThread({ key: thread.key }),
                            )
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
                                  kept:
                                    model.edits[`${selected.key}:${turn.key}`] ??
                                    NO_EDIT,
                                },
                                onEmit: {
                                  Acted: () => InboxMessage.RequestedUpdates(),
                                  Kept: ({ edit }) =>
                                    InboxMessage.KeptEdit({
                                      key: `${selected.key}:${turn.key}`,
                                      edit,
                                    }),
                                },
                              }),
                            ),
                        ),
                      ),
                    ReplyBox(h, {
                      props: { thread: selected.key, commentable },
                      onEmit: { Acted: () => InboxMessage.RequestedUpdates() },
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

const InboxReading = UiAtom.share(
  Atom.make((get) => {
    const reading = readThreads(get);
    return {
      threads: reading.threads.map(projectThread),
      commentable: reading.commentable,
    };
  }),
  { name: "ThreadInbox.reading" },
);

const ThreadInboxWidget = Html.component({
  name: "ThreadInboxWidget",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { reading: InboxReading },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => ThreadInbox(h, { props: { ...h.reads.reading, root: h.props.root } }),
});

export default defineWidget("lf-thread-inbox", ThreadInboxWidget);
