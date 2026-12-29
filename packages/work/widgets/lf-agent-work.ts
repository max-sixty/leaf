/* The work reading puts active tasks first. Keep its order, including
 * replies and tasks outside the plan. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  agentName,
  answerWords,
  nameOf,
  readWork,
  sourceById,
} from "/runtime/widget-api.js";
import {
  defineWidget,
  drawRoot,
  Navigate,
  widgetProps,
} from "/runtime/effect-widget.js";
import { OpenThread } from "/runtime/threads.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { drawInline, inlineText } from "/runtime/lib/inline.js";
import type { Work as PageWork } from "./plan.js";

type Row = PageWork["tasks"][number];

const Work = UiAtom.share(
  Atom.make((get) => {
    const agent = agentName(get);
    const { phase, work } = readWork(get);
    const describe = (row: Row) => {
      const { record: item, question, status } = row;
      const { id, thread, source } = item;
      const subject = "subject" in source ? source.subject : source;
      const { state, outcome, reason } = item;
      const title = nameOf(get, item);
      const running = state === "running" && reason === null;
      const detail =
        state === "on_hold"
          ? "detail" in item && item.detail
            ? status?.text
            : null
          : row.detail;
      return {
        id,
        title,
        // Only the current answer has words. Earlier updates to the same widget
        // and a pending answer without an event have no attributable value.
        answer: question?.source.kind === "widget" ? answerWords(get, question) : "",
        detail: inlineText(detail) === inlineText(title) ? null : detail,
        status: state === "on_hold" ? "On hold" : status?.text,
        voice: status?.voice,
        tone: running
          ? "active"
          : outcome === "failed"
            ? "failed"
            : reason || state === "stalled" || state === "on_hold"
              ? "held"
              : undefined,
        time: running ? item.start?.ts : (item.end ?? item.answer)?.event?.ts,
        thread,
        message: item.answer?.event?.id ?? item.message,
        linked:
          thread !== null || (subject.kind !== "page" && !!sourceById(get, subject.id)),
      };
    };
    const open = work.tasks.map(describe);
    const results = work.finished.map(describe);
    return { agent, phase, open, results };
  }),
  { name: "AgentWork" },
);

const Message = UiSchema.TaggedEnum({
  Show: { id: Schema.String },
  Conversation: {
    thread: Schema.String,
    message: Schema.NullOr(Schema.String),
  },
});

const AgentWork = Html.component({
  name: "AgentWork",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
  reads: { work: Work },
}).make({
  init: () => null,
  update: {
    Show: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
    Conversation: ($, { thread, message }) =>
      $.run(OpenThread.make({ thread, ...(message && { message }) })),
  },
  view: (h) =>
    drawRoot(h, (root) => {
      const { agent, phase, open, results } = h.reads.work;
      const line = (row: (typeof open)[number]) => {
        const { id, title, answer, status, detail, time, thread, message } = row;
        const holder = row.linked
          ? h.button
              .attrs(pressAttributes("row", "lf-agent-line"))
              .attr("data-lf-echo", "")
              .attr("disabled", h.props.exhibit ? "" : undefined)
              .on(
                "click",
                thread
                  ? Message.Conversation({ thread, message })
                  : Message.Show({ id }),
              )
          : h.div.class("lf-agent-line");
        return holder
          .key(id)
          .attr("data-lf-tone", row.tone)
          .children(
            h.span
              .class("lf-agent-status")
              .attr("data-lf-voice", row.voice)
              .children(status),
            h.span
              .class("lf-agent-task")
              .children(
                h.span.class("lf-agent-title").children(drawInline(h, title)),
                answer
                  ? h.span.class("lf-agent-answer").children(drawInline(h, answer))
                  : null,
                detail
                  ? h.span.class("lf-agent-detail").children(drawInline(h, detail))
                  : null,
              ),
            h.span
              .class("lf-agent-meta")
              .children(
                time ? h.el("lf-age").attr("datetime", time) : null,
                row.linked ? h.span.attr("aria-hidden", "true").children("→") : null,
              ),
          );
      };
      const empty =
        phase === "offline"
          ? "Tasks couldn't be loaded"
          : `Nothing waiting on ${agent}`;
      return root
        .attr("role", "region")
        .attr("aria-label", "Tasks")
        .children(
          h.div
            .class("lf-work-heading")
            .children(
              h.span.children("Tasks"),
              open.length
                ? h.span
                    .class("lf-tag")
                    .attr("data-lf-tone", "accent")
                    .children(String(open.length))
                : null,
            ),
          open.length ? open.map(line) : h.p.class("lf-rows-empty").children(empty),
          results[0] ? h.div.class("lf-agent-latest").children(line(results[0])) : null,
          results.length > 1
            ? h.details
                .key("earlier")
                .class("lf-work-fold")
                .attr("data-lf-open-key", "earlier")
                .children(
                  h.summary
                    .class("lf-disclosure-marker lf-work-summary")
                    .children(`Earlier results · ${results.length - 1}`),
                  results.slice(1).map(line),
                )
            : null,
        );
    }),
});

export default defineWidget("lf-agent-work", AgentWork);
