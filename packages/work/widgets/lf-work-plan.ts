/* The plan orders steps. Only a recorded gate makes a task a prerequisite,
 * and only the update matching this answer can appear beside it. A task can
 * belong to several goals or none, independently of where the queue puts it. */
import { Atom, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  Navigate,
  widgetProps,
} from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import {
  drawInline,
  inlineText,
  joinInline,
  quotedInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { agentName, answerWords, nameOf, readWork } from "/runtime/widget-api.js";
import { gatingTasks, outline, type Step } from "./plan.js";

// A question or a task the plan or the lists name.
type Item = ReturnType<typeof readWork>["all"][number];
const marks: { [state: string]: string } = {
  done: "check",
  failed: "cross",
  dropped: "subtract",
  blocked: "waiting",
  on_hold: "pause",
  stalled: "waiting",
  request: "activity",
  running: "activity",
};

const progressText = (step: Step) => `${step.done} of ${step.total} done`;

const WorkPlanReading = UiAtom.share(
  Atom.make((get) => {
    const agent = agentName(get);
    const { phase, work, unanswered, byId } = readWork(get);
    const gates = get(gatingTasks);
    const tasks = new Map(
      [...work.on_agent, ...work.finished].map((row) => [row.record.id, row]),
    );
    const updates = new Map(
      work.on_agent.flatMap((row) =>
        row.question ? [[row.question.id, row] as const] : [],
      ),
    );
    const describe = (item: Item, step?: Step) => {
      const { id, source, state, outcome } = item;
      const task = tasks.get(id);
      const next = updates.get(id);
      const name = nameOf(get, item);
      const act = item.next_actor === "user";
      const needed = gates.open.get(id);
      const held = !task && item.next_actor === "agent";
      let status;
      let detail: Inline | null | undefined;
      if (act) {
        const ended = gates.ended.get(id);
        detail = ended ? joinInline(ended, " · ") : undefined;
        status =
          source.kind === "message"
            ? "Reply"
            : source.kind === "update"
              ? "Send it again"
              : "Answer";
      } else if (held) {
        status = `Waiting on ${agent}`;
        detail = needed
          ? joinInline(
              [
                "Blocked by ",
                joinInline(
                  needed.map((gate) => quotedInline(gate, Infinity)),
                  ", ",
                ),
              ],
              "",
            )
          : null;
      } else if (state === "on_hold") {
        status = "On hold";
        detail = task?.status?.text;
      } else if (task) {
        status = task.status?.text;
        detail = task.detail;
      } else {
        status =
          outcome === "dropped" ? "Dropped" : item.answered ? "Answered" : "Done";
        if (item.answered) detail = answerWords(get, item);
      }
      return {
        id,
        act,
        state: act ? "request" : held ? "blocked" : (outcome ?? state),
        title: name,
        owner: task ? agent : "Me",
        status,
        detail: inlineText(detail) === inlineText(name) ? null : detail,
        progress: step?.total ? progressText(step) : null,
        voice: task?.status?.voice,
        next: next?.status,
      };
    };

    type Line = {
      children?: Line[];
    } & ({ row: ReturnType<typeof describe>; key: string } | { heading: Step });
    const linesFor = (
      steps: readonly Step[],
      occurrences = new Map<string, number>(),
    ): Line[] => {
      const lines: Line[] = [];
      for (const step of steps) {
        const children = linesFor(step.steps, occurrences);
        if (!step.item) {
          lines.push({ heading: step, children });
          continue;
        }
        const item = byId.get(step.item.id);
        if (!item) {
          // Removing a question doesn't remove the work under it.
          lines.push(...children);
          continue;
        }
        const n = occurrences.get(item.id) ?? 0;
        occurrences.set(item.id, n + 1);
        lines.push({ row: describe(item, step), key: `${item.id}:${n}`, children });
      }
      return lines;
    };
    const { sections, goals } = get(outline);
    const groups: { title: string | null; goal?: Step; lines: Line[] }[] = [];
    for (const { goal, steps } of sections) {
      const lines = linesFor(steps);
      if (lines.length)
        groups.push(goal ? { title: goal.title, goal, lines } : { title: null, lines });
    }
    const other = [
      ...work.on_user.flat(),
      ...unanswered.filter(
        (q) => q.source.kind === "widget" && q.next_actor === "agent",
      ),
      ...work.answered,
      ...Array.from(tasks.values())
        .filter((row) => !row.question)
        .map((row) => row.record),
    ].filter((item) => !goals.has(item.id));
    if (other.length)
      groups.push({
        title: groups.length ? "Outside the plan" : null,
        lines: other.map((item) => ({ row: describe(item), key: item.id })),
      });
    return { phase, groups, agent };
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
    Open: ($, { id }) => $.run(Navigate.make({ to: { work: id } })),
  },
  view: (h) =>
    drawRoot(h, (root) => {
      const { phase, groups, agent } = h.reads.work;
      const body = root.attr("role", "region").attr("aria-label", "Work by goal");
      if (!groups.length)
        return body
          .class("lf-work-empty")
          .children(
            phase === "offline"
              ? "Work couldn't be loaded"
              : phase === "ready"
                ? "No work on this page"
                : "Loading work…",
          );
      const heading = (title: string, step?: Step) =>
        h.div.class("lf-plan-heading").children(
          h.span.children(title),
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
                          .attr("data-lf-state", child.outcome ?? child.state)
                          .children(),
                      ),
                  ),
                h.bdi.children(progressText(step)),
              )
            : null,
        );
      const show = (line: (typeof groups)[number]["lines"][number]) => {
        if ("heading" in line) return heading(line.heading.title ?? "", line.heading);
        const { id, title, act, owner, status, detail, state, voice, next, progress } =
          line.row;
        const icon = marks[state];
        const preview =
          detail || progress
            ? h.span
                .class("lf-plan-detail")
                .children(
                  progress && h.bdi.children(progress),
                  progress && detail ? " · " : null,
                  drawInline(h, detail),
                )
            : null;
        const element = act
          ? h.button
              .attrs(pressAttributes("row", "lf-plan-line"))
              .attr("disabled", h.props.exhibit ? "" : undefined)
              .on("click", Message.Open({ id }))
          : h.div.class("lf-plan-line");
        return element.attr("data-lf-state", state).children(
          h.span
            .class("lf-plan-mark")
            .attr("aria-hidden", "true")
            .children(icon ? iconSvg(h, icon, "lf-plan-icon") : null),
          h.span.class("lf-plan-body").children(
            h.span.class("lf-plan-title").children(drawInline(h, title)),
            next
              ? h.span.class("lf-plan-transfer").children(
                  preview,
                  h.span
                    .class("lf-plan-delivery")
                    .attr("data-lf-voice", next.voice)
                    .children(
                      h.span
                        .attr("role", "img")
                        .attr("aria-label", `Handed to ${agent}`)
                        .children("→ "),
                      next.voice === "agent" ? `${agent} · ` : null,
                      next.text,
                    ),
                )
              : preview,
          ),
          h.span.class("lf-plan-owner").children(owner),
          h.span
            .class("lf-plan-status")
            .attr("data-lf-voice", voice)
            .children(
              status,
              act ? h.span.attr("aria-hidden", "true").children(" →") : null,
            ),
        );
      };
      const steps = h.ol.class("lf-plan-steps");
      const list = (lines: (typeof groups)[number]["lines"]): typeof steps =>
        steps.children(
          lines.map((line) =>
            ("key" in line ? h.li.key(line.key) : h.li).children(
              show(line),
              line.children?.length ? list(line.children) : null,
            ),
          ),
        );
      return body.children(
        groups.map(({ title, goal, lines }) =>
          h.div
            .class("lf-plan-section")
            .children(title ? heading(title, goal) : null, list(lines)),
        ),
      );
    }),
});

export default defineWidget("lf-work-plan", WorkPlan);
