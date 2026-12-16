/* On Me counts destinations, the same ones the m walk visits. A question about a
 * choice shares its destination, but takes its own reply. Keep each prompt on a
 * separate press so the reader can go straight to either source. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  Navigate,
  widgetProps,
} from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import {
  drawInline,
  inlineText,
  joinInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { readThreads } from "/runtime/threads.js";
import {
  agentName,
  answerWords,
  nameOf,
  readObligations,
} from "/runtime/widget-api.js";
import { gatingTasks, outline } from "./plan.js";

type Question = ReturnType<typeof readObligations>["all"][number];

const MyWorkReading = UiAtom.share(
  Atom.make((get) => {
    const { phase, work, unanswered } = readObligations(get);
    const { goals } = get(outline);
    const topics = new Map(
      readThreads(get).threads.map((thread) => [thread.id, thread.title]),
    );
    const prompt = (question: Question, related: boolean) => {
      const { id, source, thread } = question;
      const name = nameOf(get, question);
      const namePlain = inlineText(name);
      const label = source.kind === "widget" ? nameOf(get, source.id) : "";
      const context: Inline | null =
        (inlineText(label) !== namePlain && label) ||
        goals.get(id) ||
        (thread && topics.get(thread)) ||
        null;
      return {
        id,
        name,
        context: context && inlineText(context) !== namePlain ? context : null,
        related,
        action:
          source.kind === "message"
            ? "Reply"
            : source.kind === "update"
              ? "Review resend"
              : "Answer",
      };
    };
    const requests = work.questions.flatMap((group) =>
      group.map((question, i) => prompt(question, i > 0)),
    );

    const gates = get(gatingTasks);
    const waiting = unanswered
      .filter((q) => q.source.kind === "widget" && q.next_actor === "agent")
      .map((q) => ({ id: q.id, name: nameOf(get, q), tasks: gates.open.get(q.id) }));
    const finished = work.answered.map((obligation) => ({
      id: obligation.id,
      name: nameOf(get, obligation),
      answer: answerWords(get, obligation),
      withdrawn: obligation.outcome === "dropped",
    }));
    return {
      phase,
      count: work.questions.length,
      requests,
      waiting,
      finished,
      agent: agentName(get),
    };
  }),
  { name: "MyWork.reading" },
);

const Message = UiSchema.TaggedEnum({ Open: { id: Schema.String } });
const MyWork = Html.component({
  name: "MyWork",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
  reads: { work: MyWorkReading },
}).make({
  init: () => null,
  update: {
    Open: ($, { id }) => $.run(Navigate.make({ to: { obligation: id } })),
  },
  view: (h) =>
    drawRoot(h, (root) => {
      const { phase, count, requests, waiting, finished, agent } = h.reads.work;
      const empty = (text: string) => h.div.class("lf-work-empty").children(text);
      const body = root.attr("role", "region").attr("aria-label", "On Me");
      if (phase !== "ready")
        return body.children(
          empty(
            phase === "offline" ? "On Me is unavailable offline" : "Loading On Me…",
          ),
        );
      return body.children(
        h.div
          .class("lf-work-heading")
          .children(
            h.span.children("On Me"),
            count
              ? h.span
                  .class("lf-chip")
                  .attr("data-lf-tone", "ok")
                  .children(String(count))
              : null,
          ),
        count
          ? h.div.class("lf-rows").children(
              requests.map(({ id, name, action, context, related }, index) =>
                h.button
                  .key(id)
                  .attrs(pressAttributes("row", "lf-my-work-request"))
                  .attr("data-lf-related", related ? "" : undefined)
                  .attr("disabled", h.props.exhibit ? "" : undefined)
                  .on("click", Message.Open({ id }))
                  .children(
                    context &&
                      inlineText(context) !== inlineText(requests[index - 1]?.context)
                      ? h.span
                          .class("lf-row-main lf-my-work-context")
                          .children(drawInline(h, context))
                      : null,
                    h.span.class("lf-row-main").children(drawInline(h, name)),
                    h.span
                      .class("lf-row-end lf-my-work-action")
                      .children(
                        action,
                        h.span.attr("aria-hidden", "true").children(" →"),
                      ),
                  ),
              ),
            )
          : empty("Nothing waiting on me"),
        waiting.length
          ? h.details
              .key("waiting")
              .attr("data-lf-open-key", "waiting")
              .children(
                h.summary
                  .class("lf-disclosure-marker lf-work-summary")
                  .children(`Questions waiting on ${agent} · ${waiting.length}`),
                waiting.map(({ id, name, tasks }) =>
                  h.div
                    .key(id)
                    .class("lf-my-work-record")
                    .children(
                      h.span.children(drawInline(h, name)),
                      h.span
                        .class("lf-my-work-context")
                        .children(
                          tasks
                            ? drawInline(h, joinInline(tasks, " · "))
                            : "Awaiting a reply",
                        ),
                    ),
                ),
              )
          : null,
        finished.length
          ? h.details
              .key("done")
              .attr("data-lf-open-key", "done")
              .children(
                h.summary
                  .class("lf-disclosure-marker lf-work-summary")
                  .children(`Done · ${finished.length}`),
                finished.map(({ id, name, answer, withdrawn }) =>
                  h.div
                    .key(id)
                    .class("lf-my-work-record")
                    .children(
                      h.span.class("lf-my-work-context").children(drawInline(h, name)),
                      answer
                        ? drawInline(h, answer)
                        : h.i.children(withdrawn ? "Withdrawn" : "Answered"),
                    ),
                ),
              )
          : null,
      );
    }),
});

export default defineWidget("lf-my-work", MyWork);
