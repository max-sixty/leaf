/* Work by goal. Each column reads its own list. A shared row and arrow mean that
 * the answer's event is the very update the agent owes, never just that they name
 * the same widget. Until admission supplies the event, both stand separately. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import { defineWidget, Navigate, widgetProps } from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { markdownWords } from "/runtime/lib/markdown.js";
import {
  agentName,
  answerWords,
  nameOf,
  readWork,
  readObligations,
} from "/runtime/widget-api.js";
import { gatingTasks, planIndex } from "./plan.js";

type Row = ReturnType<typeof readWork>["on_agent"][number];

const WorkPlanReading = UiAtom.share(
  Atom.make((get) => {
    const agent = agentName(get);
    const { phase, on_user, on_agent, done, plan } = readWork(get);
    const { byId, unanswered } = readObligations(get);
    const index = planIndex(plan);
    const gates = get(gatingTasks);
    const work = (row: Row) => {
      const { id, obligation, workflow, status } = row;
      const name = nameOf(get, obligation);
      return {
        id,
        name,
        status,
        detail:
          obligation.state === "running"
            ? (obligation.start?.text ?? workflow?.detail)
            : row.result,
        done: obligation.state === "done",
      };
    };
    const updates = new Map(
      on_agent.flatMap((row) =>
        row.question ? [[row.question.id, row] as const] : [],
      ),
    );
    const questions = [
      ...on_user.flatMap(({ obligation, also }) => [
        obligation,
        ...also.map((id) => byId.get(id)!),
      ]),
      ...unanswered.filter(
        (q) => q.source.kind === "widget" && q.next_actor === "agent",
      ),
      ...done.filter((row) => row.owner === "user").map((row) => row.obligation),
    ].map((q) => {
      const update = updates.get(q.id);
      const name = nameOf(get, q);
      return {
        id: q.id,
        name: q.source.kind === "message" ? markdownWords(name).trim() : name,
        act: q.next_actor === "user",
        tasks: gates.get(q.id),
        note:
          q.next_actor === "agent"
            ? `Waiting on ${agent}`
            : q.outcome === "dropped"
              ? "Withdrawn"
              : q.answered
                ? answerWords(get, q) || "Answered"
                : "",
        handoff: update ? work(update) : null,
      };
    });
    const tasks = [
      ...on_agent.filter((row) => !row.question),
      ...done.filter((row) => row.owner === "agent"),
    ].map(work);
    const position = ({ id }: { id: string }) => index.get(id)?.position ?? index.size;
    const rows = [...questions, ...tasks].sort((a, b) => position(a) - position(b));
    const groups = Map.groupBy(rows, ({ id }) => index.get(id)?.group);
    return {
      agent,
      phase,
      groups: Array.from(groups, ([goal, entries]) => ({
        title:
          goal?.title ??
          (goal === null ? "Plan" : index.size ? "Not in the plan" : "Page"),
        mine: entries.filter((entry) => "handoff" in entry),
        theirs: entries.filter((entry) => "status" in entry),
      })),
    };
  }),
  { name: "WorkPlan.reading" },
);

const Message = UiSchema.TaggedEnum({ Open: { id: Schema.String } });
const WorkPlan = Html.component({
  name: "WorkPlan",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
  reads: { work: WorkPlanReading },
}).make({
  init: () => null,
  update: {
    Open: ($, { id }) => $.run(Navigate.make({ to: { obligation: id } })),
  },
  view: (h) => {
    const { agent, phase, groups } = h.reads.work;
    const body = h.div
      .attr("data-lf-gen", "1")
      .attr("role", "region")
      .attr("aria-label", "Work by goal");
    if (!groups.length)
      return body
        .class("lf-work-empty")
        .children(
          phase === "offline"
            ? "Work is unavailable offline"
            : phase === "ready"
              ? "No work on this page"
              : "Loading work…",
        );
    type Group = (typeof groups)[number];
    const request = ({ id, name, act, note, tasks }: Group["mine"][number]) =>
      act
        ? h.button
            .key(id)
            .attrs(pressAttributes("row", "lf-plan-request"))
            .attr("disabled", h.props.exhibit ? "" : undefined)
            .on("click", Message.Open({ id }))
            .children(
              name,
              h.span.class("lf-plan-action").attr("aria-hidden", "true").children(" ↗"),
            )
        : h.div
            .key(id)
            .class("lf-plan-record")
            .children(
              name,
              " ",
              h.span.class("lf-plan-value").children(note),
              tasks ? h.span.class("lf-plan-detail").children(tasks.join(" · ")) : null,
            );
    const task = (
      { id, name, status, detail, done }: Group["theirs"][number],
      linked = false,
    ) =>
      h.div
        .key(id)
        .class("lf-plan-task")
        .attr("data-lf-done", done ? "" : undefined)
        .children(
          linked ? null : name,
          status
            ? h.span
                .class("lf-plan-status")
                .attr("data-lf-voice", status.voice)
                .children(linked ? status.text : ` · ${status.text}`)
            : null,
          detail && detail !== name
            ? h.span.class("lf-plan-detail").children(detail)
            : null,
        );
    return body.children(
      h.div
        .class("lf-plan-columns")
        .children(
          h.span.children("Goal"),
          h.span.children("Me"),
          h.span.children(agent),
        ),
      groups.map(({ title, mine, theirs }) =>
        h.div.class("lf-plan-goal").children(
          h.div.class("lf-plan-name").children(title),
          h.div.class("lf-plan-people").children(
            mine.map((question) =>
              question.handoff
                ? h.div
                    .key(question.id)
                    .class("lf-plan-transfer")
                    .children(
                      request(question),
                      h.span
                        .class("lf-plan-arrow")
                        .attr("role", "img")
                        .attr("aria-label", "Handed to " + agent)
                        .children("→"),
                      task(question.handoff, true),
                    )
                : null,
            ),
            h.div
              .class("lf-plan-mine")
              .children(mine.filter((q) => !q.handoff).map(request)),
            h.div.class("lf-plan-theirs").children(theirs.map((row) => task(row))),
          ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-work-plan", WorkPlan);
