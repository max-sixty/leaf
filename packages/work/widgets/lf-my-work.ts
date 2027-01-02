/* Questions counts destinations, the same ones the `q` walk visits. A question about a
 * choice shares its destination, but takes its own reply. Keep each prompt on a
 * separate press so the reader can go straight to either source. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  AgentName,
  type WidgetComponent,
  renderHost,
  Navigate,
  widgetProps,
  Threads,
  nameOf,
  Work,
} from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { renderInline, inlineText, joinInline } from "/runtime/lib/inline.js";
import {
  gatingTasks,
  goalNames,
  isWaitingWidget,
  promptAction,
  questionContext,
  type Item,
} from "./plan.js";

const MyWorkReading = UiAtom.share(
  Atom.make((get) => {
    const { phase, work, unanswered } = get(Work.atom);
    const goals = get(goalNames);
    const topics = new Map(
      get(Threads.atom).threads.map((thread) => [thread.id, thread.title]),
    );
    const prompt = (item: Item, related: boolean) => ({
      id: item.id,
      name: nameOf(get, item),
      context: questionContext(get, item, goals, topics),
      related,
      action: promptAction(item.source),
    });
    const requests = work.questions.flatMap((group) =>
      group.map((item, i) => prompt(item, i > 0)),
    );

    const blocks = get(gatingTasks);
    const waiting = unanswered
      .filter(isWaitingWidget)
      .map((q) => ({ id: q.id, name: nameOf(get, q), tasks: blocks.open.get(q.id) }));
    const finished = work.answered.map((question) => ({
      id: question.id,
      name: nameOf(get, question),
      answer: question.answer?.summary ?? "",
      dropped: question.outcome === "dropped",
    }));
    return {
      phase,
      count: work.questions.length,
      requests,
      waiting,
      finished,
      agent: get(AgentName.atom),
    };
  }),
  { name: "MyWork.reading" },
);

const Message = UiSchema.TaggedEnum({ Open: { id: Schema.String } });
export const MyWork = Html.component({
  name: "MyWork",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
  reads: { work: MyWorkReading },
}).make({
  init: () => null,
  update: {
    Open: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
  },
  view: (h) =>
    renderHost(h, (root) => {
      const { phase, count, requests, waiting, finished, agent } = h.reads.work;
      const empty = (text: string) => h.p.class("lf-rows-empty").children(text);
      const body = root.attr("role", "region").attr("aria-label", "Questions");
      if (phase !== "ready")
        return body.children(empty("Questions couldn’t be loaded."));
      return body.children(
        h.div
          .class("lf-work-heading")
          .children(
            h.span.children("Questions"),
            count
              ? h.span
                  .class("lf-tag")
                  .attr("data-lf-tone", "ok")
                  .children(String(count))
              : null,
          ),
        count
          ? h.div.class("lf-rows").children(
              requests.map(({ id, name, action, context, related }, index) =>
                h.button
                  .key(id)
                  .attrs(buttonAttributes("row", "lf-my-work-request"))
                  .attr("data-lf-echo", "")
                  .attr("data-lf-related", related ? "" : undefined)
                  .attr("disabled", h.props.readonly ? "" : undefined)
                  .on("click", Message.Open({ id }))
                  .children(
                    context &&
                      inlineText(context) !== inlineText(requests[index - 1]?.context)
                      ? h.span
                          .class("lf-row-main lf-my-work-context")
                          .children(renderInline(h, context))
                      : null,
                    h.span.class("lf-row-main").children(renderInline(h, name)),
                    h.span
                      .class("lf-row-end lf-my-work-action")
                      .children(
                        action,
                        h.span.attr("aria-hidden", "true").children(" →"),
                      ),
                  ),
              ),
            )
          : empty("No questions."),
        waiting.length
          ? h.details
              .key("waiting")
              .class("lf-work-fold")
              .attr("data-lf-open-key", "waiting")
              .children(
                h.summary
                  .class("lf-disclosure-marker lf-work-summary")
                  .children(`Questions waiting on ${agent} · ${waiting.length}`),
                waiting.map(({ id, name, tasks }) =>
                  h.div
                    .key(id)
                    .class("lf-my-work-record lf-row-plain")
                    .children(
                      h.div
                        .class("lf-row-main")
                        .children(
                          h.span.children(renderInline(h, name)),
                          tasks
                            ? h.span
                                .class("lf-my-work-context")
                                .children(renderInline(h, joinInline(tasks, " · ")))
                            : null,
                        ),
                    ),
                ),
              )
          : null,
        finished.length
          ? h.details
              .key("done")
              .class("lf-work-fold")
              .attr("data-lf-open-key", "done")
              .children(
                h.summary
                  .class("lf-disclosure-marker lf-work-summary")
                  .children(`Done · ${finished.length}`),
                finished.map(({ id, name, answer, dropped }) =>
                  h.div
                    .key(id)
                    .class("lf-my-work-record lf-row-plain")
                    .children(
                      h.div
                        .class("lf-row-main")
                        .children(
                          h.span
                            .class("lf-my-work-context")
                            .children(renderInline(h, name)),
                          answer
                            ? renderInline(h, answer)
                            : h.i.children(dropped ? "Dropped" : "Answered"),
                        ),
                    ),
                ),
              )
          : null,
      );
    }),
});

export default MyWork satisfies WidgetComponent;
