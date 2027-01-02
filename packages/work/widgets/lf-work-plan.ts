/* A goal's steps stand in the order the server lists them. Only a recorded gate makes a
 * task a prerequisite, and only the update matching this answer can appear beside it. A
 * record belongs to one goal or none, independently of where the queue puts it. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  AgentName,
  type WidgetComponent,
  renderHost,
  Navigate,
  widgetProps,
  nameOf,
  Work,
} from "/runtime/leaf.js";
import { buttonAttributes } from "/runtime/lib/controls.js";
import { statusSvg, stepStatus } from "/runtime/lib/status-mark.js";
import {
  renderInline,
  inlineText,
  joinInline,
  quotedInline,
  type Inline,
} from "/runtime/lib/inline.js";
import {
  gatingTasks,
  goalNames,
  isWaitingWidget,
  promptAction,
  taskSummary,
  type Item,
  type Step,
} from "./plan.js";

const progressText = (step: Step) => `${step.done} of ${step.total} done`;

const WorkPlanReading = UiAtom.share(
  Atom.make((get) => {
    const agent = get(AgentName.atom);
    const { phase, work, unanswered } = get(Work.atom);
    const blocks = get(gatingTasks);
    const tasks = new Map(
      [...work.tasks, ...work.finished].map((row) => [row.record.id, row]),
    );
    const updates = new Map(
      work.tasks.flatMap((row) =>
        row.question ? [[row.question.id, row] as const] : [],
      ),
    );
    const describe = (item: Item, step?: Step) => {
      const { id, source, outcome } = item;
      const task = tasks.get(id);
      const next = updates.get(id);
      const name = nameOf(get, item);
      const act = item.next_actor === "user";
      const needed = blocks.open.get(id);
      // A goal on no list only waits on a step of its own, which says the rest.
      const waits = !task && source.kind === "task";
      const held = !task && !waits && item.next_actor === "agent";
      let status;
      let detail: Inline | null | undefined;
      if (waits) {
        status = null;
      } else if (act) {
        const ended = blocks.ended.get(id);
        detail = ended ? joinInline(ended, " · ") : undefined;
        status = promptAction(source);
      } else if (held) {
        status = needed ? null : `Waiting on ${agent}`;
        detail = needed
          ? joinInline(
              [
                "Waiting on ",
                joinInline(
                  needed.map((gate) => quotedInline(gate, Infinity)),
                  ", ",
                ),
              ],
              "",
            )
          : null;
      } else if (task) {
        ({ status, detail } = taskSummary(task));
      } else {
        status =
          outcome === "dropped" ? "Dropped" : item.answered ? "Answered" : "Done";
        if (item.answered) detail = item.answer?.summary ?? "";
      }
      return {
        id,
        act,
        standing: stepStatus(step ?? { outcome, lead: item }),
        title: name,
        owner: task || waits ? agent : "Me",
        // A goal is marked by the step that speaks for it, whose own row has the word.
        status: step && step.lead !== item ? null : status,
        detail: inlineText(detail) === inlineText(name) ? null : detail,
        progress: step?.total ? progressText(step) : null,
        voice: task?.status?.voice,
        next: next?.status,
      };
    };

    type Line = {
      row: ReturnType<typeof describe>;
      children: Line[];
    };
    const lineFor = (step: Step): Line => ({
      row: describe(step.record, step),
      children: step.steps.map(lineFor),
    });
    // What the agent says of the goal itself, once it has started, parked or ended it.
    const noteOn = ({ record }: Step) => {
      if (record.state === "waiting") return null;
      const { status, detail } = describe(record);
      return joinInline([status, detail], " · ");
    };
    const groups: {
      title: Inline | null;
      goal?: Step;
      note?: Inline | null;
      lines: Line[];
    }[] = work.plan.map((goal) => ({
      title: nameOf(get, goal.record),
      goal,
      note: noteOn(goal),
      lines: goal.steps.map(lineFor),
    }));
    const goals = get(goalNames);
    const other = [
      ...work.questions.flat(),
      ...unanswered.filter(isWaitingWidget),
      ...work.answered,
      ...Array.from(tasks.values())
        .filter((row) => !row.question)
        .map((row) => row.record),
    ].filter((item) => !goals.has(item.id));
    if (other.length)
      groups.push({
        title: groups.length ? "Not in the plan" : null,
        lines: other.map((item) => ({ row: describe(item), children: [] })),
      });
    return { phase, groups, agent };
  }),
  { name: "WorkPlan.reading" },
);

const Message = UiSchema.TaggedEnum({ Open: { id: Schema.String } });
export const WorkPlan = Html.component({
  name: "WorkPlan",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
  reads: { work: WorkPlanReading },
}).make({
  init: () => null,
  update: {
    Open: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
  },
  view: (h) =>
    renderHost(h, (root) => {
      const { phase, groups, agent } = h.reads.work;
      const body = root.attr("role", "region").attr("aria-label", "Plan");
      if (!groups.length)
        return body.children(
          h.p
            .class("lf-rows-empty")
            .children(
              phase === "offline"
                ? "Plan couldn’t be loaded."
                : "No work on this page.",
            ),
        );
      const heading = (title: Inline, step?: Step, note?: Inline | null) =>
        h.div.class("lf-plan-heading").children(
          h.span.class("lf-plan-goal").children(renderInline(h, title)),
          step?.total
            ? h.span.class("lf-plan-count").children(
                h.span
                  .class("lf-plan-meter")
                  .attr("aria-hidden", "true")
                  .children(
                    step.steps
                      .filter((child) => child.outcome !== "dropped")
                      .map((child) =>
                        h.span
                          .attr("data-lf-plan-state", child.outcome ?? child.lead.state)
                          .children(),
                      ),
                  ),
                h.bdi.children(progressText(step)),
              )
            : null,
          note
            ? h.span
                .class("lf-plan-detail lf-plan-note")
                .children(renderInline(h, note))
            : null,
        );
      const show = (line: (typeof groups)[number]["lines"][number]) => {
        const {
          id,
          title,
          act,
          standing,
          owner,
          status,
          detail,
          voice,
          next,
          progress,
        } = line.row;
        const preview =
          detail || progress
            ? h.span
                .class("lf-plan-detail")
                .children(
                  progress && h.bdi.children(progress),
                  progress && detail ? " · " : null,
                  renderInline(h, detail),
                )
            : null;
        const element = act
          ? h.button
              .attrs(buttonAttributes("row", "lf-plan-line"))
              .attr("data-lf-echo", "")
              .attr("disabled", h.props.readonly ? "" : undefined)
              .on("click", Message.Open({ id }))
          : h.div.class("lf-plan-line lf-row-plain");
        return element.attr("data-lf-plan-state", standing).children(
          h.span
            .class("lf-row-lead")
            .attr("aria-hidden", "true")
            .children(statusSvg(h, standing)),
          h.span.class("lf-row-main").children(
            h.span.class("lf-plan-title").children(renderInline(h, title)),
            next
              ? h.span.class("lf-plan-transfer").children(
                  preview,
                  h.span
                    .class("lf-plan-delivery")
                    .attr("data-lf-voice", next.voice)
                    .children(
                      h.span.attr("aria-hidden", "true").children("→ "),
                      next.voice === "agent" ? `${agent} · ` : null,
                      next.text,
                    ),
                )
              : preview,
          ),
          h.span.class("lf-row-end lf-plan-end").children(
            h.span.class("lf-plan-owner").children(owner),
            status
              ? h.span
                  .class("lf-plan-status")
                  .attr("data-lf-voice", voice)
                  .children(
                    status,
                    act ? h.span.attr("aria-hidden", "true").children(" →") : null,
                  )
              : null,
          ),
        );
      };
      const steps = h.ol.class("lf-plan-steps");
      const list = (lines: (typeof groups)[number]["lines"]): typeof steps =>
        steps.children(
          lines.map((line) =>
            h.li
              .key(line.row.id)
              .children(show(line), line.children.length ? list(line.children) : null),
          ),
        );
      return body.children(
        groups.map(({ title, goal, note, lines }) =>
          h.div
            .class("lf-plan-section")
            .children(title ? heading(title, goal, note) : null, list(lines)),
        ),
      );
    }),
});

export default WorkPlan satisfies WidgetComponent;
