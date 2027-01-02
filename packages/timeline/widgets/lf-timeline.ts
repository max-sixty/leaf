/* Step through an authored sequence of events, drawn by an Effect UI component
 * (runtime/leaf.js) from the authored lanes, which WidgetHost renders inert until
 * the module loads and replaces with the drawing.
 *
 * It opens whole: every mark is filled and no playhead stands. Previous and Next, the
 * Left and Right arrows, Home and End, a row of the step list and a press on a mark all
 * set the step. Next goes from the whole picture to the first step, and Previous from
 * the first step back to the whole picture. The step is tab-local view state, kept in
 * `TimelineKept`, never a page event: two readers stepping the same page don't
 * disagree about anything Leaf records. It is kept for the tab by the time it
 * stands at, so a revision that adds a step before it keeps the reader at the same
 * moment, and one that removes that moment shows the whole picture. A step moves only
 * the playhead, which stands at its new time at once, since a reader steps in runs and
 * a held arrow repeats (browser/AGENTS.md, "Motion is brief and keeps the user
 * oriented"); every other box keeps its place. A step by Previous, Next, Home or End is
 * said aloud (`Announce`).
 *
 * Each event is a visual part `event:<id>`, so a comment names the event however the
 * layout changes. Following a comment to an event steps to it.
 *
 * It steps by its buttons, rows and marks, which are the widget's own presses, by
 * pointer or by Enter and Space. What Leaf adds
 * it reads from outside: the keys the view gives with the step they read
 * (`timelineKeys`), the step a key reached as words for a listener, and the
 * events as visual parts (`lfParts`), which the chart declares once on mount
 * (`DeclareTimeline`), announcing layout changes when the source or ruler changes.
 *
 * Labels are laid out against the ruler's width and the labels' font, which the
 * ruler reports as it connects and whenever its width or the page's fonts change
 * (`MeasureRuler`); stepping changes states and the playhead, never geometry. */
import {
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  declare,
  type WidgetComponent,
  renderHost,
  Kept,
  Leaf,
  Tell,
  srOnly,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  type WidgetKeys,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import {
  buttonView,
  controlAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { nextPass, noop, observeSize } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { paper } from "/runtime/lib/paper.js";
import { clamp } from "/runtime/lib/rect.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { textWidth } from "/runtime/lib/text-width.js";
import {
  assignRows,
  axisLeft,
  axisMarks,
  drawAxisMarks,
  elapsed,
  onCalendar,
  AXIS_EDGE as EDGE,
  AXIS_LABEL_GAP as LABEL_GAP,
} from "/runtime/lib/time-axis.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { counted } from "/runtime/lib/text-format.js";

// What a mark's label adds to the width of its words: its padding and its stroke.
const LABEL_CHROME = 12;

type TimelineRun = {
  readonly label: string;
  readonly abbr: string | null;
  readonly row: number;
};
type TimelineLane = {
  readonly label: string;
  readonly abbr: string | null;
  readonly run: number | null;
  readonly name: string;
  readonly row: number;
  readonly lines: readonly (readonly number[])[];
};
type TimelineEvent = {
  readonly id: string;
  readonly label: string;
  readonly length: string | null;
  readonly lane: number;
  readonly at: number;
  readonly end: number | null;
  step: number;
};
// Runs, lanes and events refer to one another by their index in the reading.
type TimelineReading = {
  readonly runs: readonly TimelineRun[];
  readonly lanes: readonly TimelineLane[];
  readonly events: readonly TimelineEvent[];
  readonly steps: readonly {
    readonly time: number;
    readonly events: readonly number[];
  }[];
  readonly bands: number;
  readonly start: string | null;
  readonly duration: number;
  readonly problems: readonly string[];
};

const time = (value: string | null) =>
  value == null || value === "" ? null : Number(value);

const attrOf = (attrs: Readonly<Record<string, string>>, name: string): string | null =>
  Object.hasOwn(attrs, name) ? attrs[name]! : null;

const lengthOf = (ms: number) => elapsed(ms < 60_000 ? Number(ms.toPrecision(3)) : ms);

const wholeLabel = ({ label, length }: TimelineEvent) =>
  length === null ? label : `${label} · ${length}`;

/** Authored runs, lanes and events, from the widget's `{ attrs, children }` props, become
 *  the timeline's one ordered reading. */
export function readTimeline(source: {
  readonly attrs: Readonly<Record<string, string>>;
  readonly children?: readonly SourceNode[] | undefined;
}): TimelineReading {
  const problems: string[] = [];
  const runs: TimelineRun[] = [];
  const lanes: TimelineLane[] = [];
  const events: TimelineEvent[] = [];
  // Grid row 1 holds the ruler; a run's name takes the row above its lanes.
  let row = 1;
  const readLane = (lane: SourceElement, run: number | null) => {
    const index = lanes.length;
    const label = attrOf(lane.attrs, "label") ?? "";
    const first = events.length;
    for (const event of elementChildren(lane.children)) {
      if (event.tag !== "lf-event") continue;
      const id = event.attrs.id ?? "";
      const label = attrOf(event.attrs, "label") ?? "";
      const at = time(attrOf(event.attrs, "at")) ?? 0;
      let end = time(attrOf(event.attrs, "end"));
      if (end !== null && end < at) {
        problems.push(`lf-event #${id} ends (${end}) before it starts (${at})`);
        end = null;
      }
      events.push({
        id,
        label,
        length: end === null || end === at ? null : lengthOf(end - at),
        lane: index,
        at,
        end: end === at ? null : end,
        step: 0,
      });
    }
    const held = events.slice(first);
    const lineOf = assignRows(
      held.filter((event) => event.end !== null),
      (span) => span.at,
      (span) => span.end!,
    );
    const lines: number[][] = [[]];
    held.forEach((event, at) =>
      (lines[lineOf.get(event.id) ?? 0] ??= []).push(first + at),
    );
    lanes.push({
      label,
      abbr: attrOf(lane.attrs, "abbr"),
      run,
      name: run === null ? label : `${runs[run]?.label} · ${label}`,
      row: ++row,
      lines,
    });
  };
  let bare: SourceElement | null = null;
  for (const child of elementChildren(source.children)) {
    if (child.tag === "lf-lane") {
      readLane(child, null);
      bare ??= child;
    }
    if (child.tag !== "lf-run") continue;
    const run = runs.length;
    runs.push({
      label: attrOf(child.attrs, "label") ?? "",
      abbr: attrOf(child.attrs, "abbr"),
      row: ++row,
    });
    for (const lane of elementChildren(child.children))
      if (lane.tag === "lf-lane") readLane(lane, run);
  }
  if (runs.length && bare)
    problems.push(
      `lf-lane "${attrOf(bare.attrs, "label")}" stands beside lf-run elements; put it in a run`,
    );
  // A start off the calendar is reported, and the timeline reads elapsed time.
  let start = attrOf(source.attrs, "start");
  if (start !== null && !onCalendar(start)) {
    problems.push(
      `lf-timeline start "${start}" is not a date and time on the calendar`,
    );
    start = null;
  }
  const steps: { time: number; events: number[] }[] = [];
  const order = events
    .map((_, index) => index)
    .toSorted(
      (a, b) => events[a]!.at - events[b]!.at || events[a]!.lane - events[b]!.lane,
    );
  for (const index of order) {
    const event = events[index]!;
    const previous = steps.at(-1);
    if (previous?.time === event.at) previous.events.push(index);
    else steps.push({ time: event.at, events: [index] });
    event.step = steps.length - 1;
  }
  return {
    runs,
    lanes,
    bands: row - 1,
    events,
    steps,
    problems,
    start,
    duration: Math.max(0, ...events.map((event) => event.end ?? event.at)) || 60_000,
  };
}

/** The ruler's width and the labels' widest font determine geometry, independently
 * of the selected step. A label's stroke stands at its event's moment, so the label
 * reads on from its mark where it fits, back from it where it fits, and otherwise
 * toward the roomier side, its words cut short at the ruler's edge. A label moved
 * clear of its mark to show every word would leave its stroke at a time the event
 * isn't, or no stroke at all; the step list below the chart gives every label
 * whole. `rows` is how many rows of labels each line of each lane takes. */
export function timelineLayout(reading: TimelineReading, width: number, font: string) {
  const span = Math.max(1, width - 2 * EDGE);
  const placed = new Map<string, { place: "start" | "flip"; row: number }>();
  const rowsOf = (line: readonly number[]) => {
    const labels = line.map((index) => {
      const event = reading.events[index]!;
      const anchor = EDGE + (event.at / reading.duration) * span;
      const wanted = textWidth(wholeLabel(event), font) + LABEL_CHROME;
      const ahead = width - anchor;
      const place: "start" | "flip" =
        wanted <= ahead || ahead >= anchor ? "start" : "flip";
      const size = Math.min(wanted, place === "start" ? ahead : anchor);
      const left = place === "start" ? anchor : anchor - size;
      return { id: event.id, left, size, place };
    });
    const rowOf = assignRows(
      labels,
      (label) => label.left,
      (label) => label.left + label.size + LABEL_GAP,
    );
    for (const label of labels)
      placed.set(label.id, {
        place: label.place,
        row: rowOf.get(label.id)!,
      });
    return 1 + Math.max(0, ...rowOf.values());
  };
  const rows = reading.lanes.map((lane) => lane.lines.map(rowsOf));
  const axis = axisMarks(
    0,
    reading.duration,
    reading.duration,
    span / reading.duration,
    reading.start,
  );
  return { rows, placed, axis };
}

function stateAt(event: TimelineEvent, now: number) {
  if (event.at > now) return { state: "future", done: 0 };
  if (event.at === now) return { state: "current", done: 0 };
  const done =
    event.end === null ? 1 : Math.min(1, (now - event.at) / (event.end - event.at));
  return { state: done < 1 ? "running" : "past", done };
}

/** What listeners hear of a step's events, and what names an event as a part. */
const describe = (reading: TimelineReading, event: TimelineEvent) =>
  `${reading.lanes[event.lane]?.name}: ${wholeLabel(event)}`;

/** What names a step to another widget: its first event. */
const idOf = (reading: TimelineReading, step: TimelineReading["steps"][number]) =>
  reading.events[step.events[0]!]!.id;

const TimelineProps = Schema.Struct(widgetProps);
type TimelineProps = typeof TimelineProps.Type;
export const TimelineKept = Kept.atom({
  key: "time",
  schema: Schema.NullOr(Schema.Number),
  defaultValue: () => null,
});
const TimelineModel = Schema.Struct({
  focusedStep: Schema.NullOr(Schema.Number),
  ruler: Schema.NullOr(Schema.Struct({ width: Schema.Number, font: Schema.String })),
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

const NO_CHILDREN: readonly SourceNode[] = [];
const StepRow = Html.ref("Timeline.step", "span");
const StepReach = Html.ref("Timeline.step-reach", "span");

// Previous, Next, Home and End are the presses whose step is said aloud; a row or a
// mark is pressed where the reader already sees the step, and Leaf following a
// comment says where it went itself.
export const TimelineMessage = UiSchema.TaggedEnum({
  PressedStepControl: { step: Schema.Number },
  PickedStep: { step: Schema.Number },
  /** Another widget asks for the step an event stands at, or for none. */
  Asked: { event: Schema.String },
  RevealedEvent: { trip: Schema.Number, key: Schema.String },
  FocusedStep: { step: Schema.Number },
  BlurredStep: { step: Schema.Number },
  MeasuredRuler: { width: Schema.Number, font: Schema.String },
});
type TimelineMessage = typeof TimelineMessage.Type;

/** Reports the ruler's width and the labels' font as the ruler connects and whenever
 * they change. Size deliveries defer to the next render pass (`nextRender`), since
 * stacking colliding labels onto another row grows `<lf-timeline>` and its ancestors
 * and would otherwise trigger a ResizeObserver loop error. Chromium lays the page out
 * for paper before it prints but runs no size observer there; it does report the print
 * media change, at the paper's width. */
const MeasureRuler = Mount.makeStream("MeasureRuler", {}, (node: HTMLElement) =>
  Stream.mergeAll(
    [
      Stream.succeed(undefined),
      Stream.fromEventListener(document.fonts, "loadingdone"),
      Stream.fromEventListener(paper, "change"),
      observeSize(node).pipe(Stream.tap(() => nextPass)),
    ],
    { concurrency: "unbounded" },
  ).pipe(
    Stream.filter(() => node.clientWidth > 0),
    Stream.map(() => {
      const style = getComputedStyle(node);
      return TimelineMessage.MeasuredRuler({
        width: node.clientWidth,
        font: `600 ${style.fontSize} ${style.fontFamily}`,
      });
    }),
  ),
);

/** The timeline's keys at the step `current`, each row with the step its press goes to,
 * and available only where that step is another. Step -1 is the whole picture, which
 * stands before the first step and is all an empty timeline has. The Previous and Next
 * rows also drive the widget's own buttons, which stand `aria-disabled` while unavailable.
 * Stepping while focused on a step row (`onRow`) moves focus to the destination row and
 * brings it into view, since a key pressed at a control out of sight lets go of it. */
const timelineKeys = (current: number, last: number, onRow: boolean) => {
  const row = (action: string, title: string, key: string, to: number) => {
    const step = clamp(to, -1, last);
    return {
      id: `timeline.${action}`,
      title,
      keys: [key],
      ...(key.startsWith("Arrow") && { repeat: true }),
      when: step !== current,
      travels: onRow,
      message: TimelineMessage.PressedStepControl({ step }),
    };
  };
  const previous = row("previous", "Previous step", "ArrowLeft", current - 1);
  const next = row("next", "Next step", "ArrowRight", current + 1);
  return {
    title: "On a timeline",
    at: "host" as const,
    rows: [
      previous,
      next,
      row("first", "First step", "Home", 0),
      row("last", "Last step", "End", last),
    ],
    previous,
    next,
  };
};
type StepRow = ReturnType<typeof timelineKeys>["previous"];

/** The timeline's events as visual parts (`lfParts`), on `<lf-timeline>`, and the
 * reading's problems as its `error`s. Registers `lfParts` once on mount and announces
 * layout changes when the source or ruler moves. */
const DeclareTimeline = Mount.make(
  "DeclareTimeline",
  {
    args: {
      children: SourceNodes,
      start: Schema.UndefinedOr(Schema.String),
      ruler: TimelineModel.fields.ruler,
    },
  },
  (node: HTMLElement, initial, changes) =>
    Effect.gen(function* () {
      const readFrom = (children: readonly SourceNode[], start: string | undefined) =>
        readTimeline({
          attrs: start === undefined ? {} : { start },
          children,
        });
      let current = readFrom(initial.children, initial.start);
      let byId = new Map(current.events.map((event) => [event.id, event]));
      const eventOf = (id: string) => byId.get(id.slice("event:".length));
      const report = (problems: readonly string[]) => {
        for (const problem of problems) reportFailure(node, new Error(problem));
      };
      const lfParts: NonNullable<Element["lfParts"]> = {
        read: () =>
          current.events.flatMap((event) => {
            const element = node.querySelector(
              `.lf-timeline-event[data-lf-timeline-event="${CSS.escape(event.id)}"]`,
            );
            if (!element) return [];
            const surface = element.querySelector(
              event.end === null ? ".lf-timeline-label" : ".lf-timeline-mark",
            );
            return [
              {
                id: `event:${event.id}`,
                element,
                surface,
                label: describe(current, event),
              },
            ];
          }),
        label: (id: string) => {
          const event = eventOf(id);
          return event ? describe(current, event) : null;
        },
      };
      report(current.problems);
      const undeclare = declare(node, { lfParts });
      yield* Effect.addFinalizer(() => Effect.sync(undeclare));
      let lastChildren = initial.children;
      let lastStart = initial.start;
      yield* Stream.runForEach(Stream.drop(changes, 1), ({ children, start }) =>
        Effect.sync(() => {
          if (children !== lastChildren || start !== lastStart) {
            lastChildren = children;
            lastStart = start;
            current = readFrom(children, start);
            byId = new Map(current.events.map((event) => [event.id, event]));
            report(current.problems);
          }
          layoutChanged(node);
        }),
      );
      return Component.noop;
    }),
);

type TimelineUpdate = Component.Update<
  typeof TimelineModel.Type,
  TimelineMessage,
  never,
  TimelineProps,
  {},
  TimelineMessage,
  {
    readonly time: { readonly provider: typeof TimelineKept };
    readonly leaf: { readonly provider: typeof Leaf; readonly optional: true };
  }
>;

const stepPlace = ({ steps, start }: TimelineReading, index: number) =>
  `Step ${index + 1} of ${steps.length} · ${elapsed(steps[index]!.time, start)}`;

function selectStep($: TimelineUpdate, target: number, announce: boolean) {
  const reading = readTimeline($.props);
  const selected = reading.steps[target];
  const time = selected?.time ?? null;
  if (time === $.reads.time) return $.model;
  const step = $.run(TimelineKept.set($.props, time));
  if (!announce) return step;
  const count = reading.steps.length;
  if (!selected)
    return step.run(
      Announce.make({ words: `Whole timeline. ${counted(count, "step")}` }),
    );
  const events = selected.events
    .map((index) => describe(reading, reading.events[index]!))
    .join("; ");
  const announced = step.run(
    Announce.make({ words: `${stepPlace(reading, target)}. ${events}` }),
  );
  return $.model.focusedStep !== null
    ? announced
        .run(HtmlCommand.focus(StepRow.at(target), noop))
        .run(HtmlCommand.scrollIntoView(StepRow.at(target), noop, { block: "nearest" }))
        .run(
          HtmlCommand.scrollIntoView(StepReach.at(target), noop, { block: "nearest" }),
        )
    : announced;
}

export const Timeline = Html.component({
  name: "Timeline",
  props: TimelineProps,
  model: TimelineModel,
  message: TimelineMessage,
  reads: {
    time: {
      provider: TimelineKept,
      select: (_model, props) => props,
    },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show"
          ? TimelineMessage.RevealedEvent({ trip: ask.id, key: ask.key })
          : ask?._tag === "Invoke" && ask.command === "--set"
            ? TimelineMessage.Asked({ event: ask.value })
            : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({
    focusedStep: null,
    ruler: null,
    shown: null,
  }),
  update: {
    MeasuredRuler: ($, { width, font }) => {
      const ruler = $.model.ruler;
      return ruler?.width === width && ruler.font === font
        ? $.model
        : $.evolve({ ruler: { width, font } });
    },
    FocusedStep: ($, { step }) =>
      $.model.focusedStep === step ? $.model : $.evolve({ focusedStep: step }),
    BlurredStep: ($, { step }) =>
      $.model.focusedStep === step ? $.evolve({ focusedStep: null }) : $.model,
    PressedStepControl: ($, { step }) => selectStep($, step, true),
    PickedStep: ($, { step }) => selectStep($, step, false),
    Asked: ($, { event: id }) => {
      const event = readTimeline($.props).events.find((each) => each.id === id);
      return event || !id ? selectStep($, event?.step ?? -1, false) : $.model;
    },
    RevealedEvent: ($, { trip, key }) => {
      const event = readTimeline($.props).events.find(
        ({ id }) => `event:${id}` === key,
      );
      return $.combine(
        ($) => $.evolve({ shown: { id: trip, at: event ? key : null } }),
        ($) => (event ? selectStep($, event.step, false) : $),
      );
    },
  },
  view: (h, model) => {
    const reading = readTimeline(h.props);
    const label = h.props.attrs.label ?? "Timeline";
    const current = reading.steps.findIndex((step) => step.time === h.reads.time);
    const step = reading.steps[current];
    const stop = model.focusedStep ?? Math.max(current, 0);
    const steps = timelineKeys(
      current,
      reading.steps.length - 1,
      model.focusedStep !== null,
    );
    const along = (ms: number) => String(ms / reading.duration);
    const layout = model.ruler
      ? timelineLayout(reading, model.ruler.width, model.ruler.font)
      : null;
    const position = step
      ? stepPlace(reading, current)
      : reading.steps.length
        ? counted(reading.steps.length, "step")
        : "No events";
    const stepButton = (keys: WidgetKeys, action: "previous" | "next", row: StepRow) =>
      buttonView(
        h,
        "symbol",
        `lf-timeline-${action}`,
        undefined,
        { action, key: action },
        (press) =>
          keys
            .control(press, row.id)
            .attr("aria-disabled", row.when ? undefined : "true")
            .on("click", row.message),
      );
    // Compared runs each take a column of the step list, named once in the list's
    // head, so a row shows every run at its moment without repeating a run's name. A
    // run number on each row would keep one column at any width, but the reader
    // would look each number up in the chart. A timeline of bare lanes has one column.
    // The head is hidden from listeners, who hear each cell's run as its quiet word.
    // The list names a run or lane by its short form (`abbr`) where the author gives
    // one, since the chart above names it in full, and the legend under it says each
    // form's label (`forms`); listeners hear the full name. The
    // author declares the short form because letters taken from labels collide, as
    // Job A's and Job B's would.
    const columns = reading.runs.length ? reading.runs.map((_, run) => run) : [null];
    const forms = [
      ...new Map(
        [...reading.runs, ...reading.lanes].flatMap(({ abbr, label }) =>
          abbr ? [[`${abbr}=${label}`, { abbr, label }] as const] : [],
        ),
      ).values(),
    ];
    /** A step's lane name. A short form is hidden from listeners, who hear the label
     * as its quiet word. */
    const laneName = (lane: TimelineLane) =>
      h.span
        .class("lf-timeline-step-lane")
        .children(
          srOnly(h, lane.abbr ? lane.label : null),
          lane.abbr
            ? h.span.attr("aria-hidden", "true").children(lane.abbr)
            : lane.label,
          ": ",
        );
    const lengthAfter = ({ length }: TimelineEvent) =>
      length === null ? null : [" · ", h.bdi.children(length)];
    const eventMark = (event: TimelineEvent) => {
      const placed = layout?.placed.get(event.id);
      const { state, done } = stateAt(event, step?.time ?? Infinity);
      const x = axisLeft(event.at / reading.duration, EDGE);
      return h.div
        .key(event.id)
        .class("lf-timeline-event")
        .attr("data-lf-timeline-event", event.id)
        .attr("data-lf-timeline-state", state)
        .on("click", TimelineMessage.PickedStep({ step: event.step }), {
          preventDefault: "always",
        })
        .children(
          h.span
            .class("lf-timeline-label", "lf-timeline-on-axis")
            .attr("data-lf-timeline-place", placed?.place ?? "start")
            .style({
              "--lf-timeline-row-index": String(placed?.row ?? 0),
              "--lf-timeline-x": x,
            })
            .children(
              h.span.class("lf-timeline-words").children(event.label),
              lengthAfter(event),
            ),
          h.span
            .class("lf-timeline-mark", "lf-timeline-on-axis")
            .attr("data-lf-timeline-kind", event.end === null ? "instant" : "span")
            .style({
              "--lf-timeline-x": x,
              "--lf-timeline-span": along((event.end ?? event.at) - event.at),
              "--lf-timeline-done": String(done),
            }),
        );
    };
    // A click on a chart mark or label enters the timeline's key scope without adding
    // a stop before its controls in Tab order, unless its author gave it a stop.
    return renderHost(h, (root) =>
      root
        .attr("tabindex", h.props.attrs.tabindex ?? "-1")
        .onMount(
          DeclareTimeline({
            children: h.props.children ?? NO_CHILDREN,
            start: h.props.attrs.start,
            ruler: model.ruler,
          }),
        )
        .children(
          withKeys(h, steps, (keys) => [
            Tell(h, {
              key: "choice",
              props: {
                outputs: {
                  choice: {
                    value: step ? idOf(reading, step) : "",
                    options: reading.steps.map((each) => ({
                      value: idOf(reading, each),
                      label: each.events
                        .map((index) => reading.events[index]!.label)
                        .join(", "),
                    })),
                    disabled: false,
                  },
                },
              },
            }),
            h.div
              .attrs(controlAttributes("div", "lf-timeline-controls"))
              .attr("role", "group")
              .attr("aria-label", label)
              .children(
                stepButton(keys, "previous", steps.previous),
                stepButton(keys, "next", steps.next),
                h.span
                  .attrs(controlAttributes("span", "lf-timeline-position"))
                  .children(position),
              ),
            h.div
              .class("lf-timeline-chart")
              .attr("aria-hidden", "true")
              .attr("data-lf-gen", "1")
              .attr("data-lf-echo", "")
              .style({
                "--lf-timeline-bands": String(reading.bands),
                "--lf-timeline-edge": `${EDGE}px`,
              })
              .children(
                reading.runs.map((run) =>
                  h.span
                    .class("lf-timeline-run", "lf-label")
                    .style({ gridRow: String(run.row) })
                    .children(run.label),
                ),
                reading.lanes.map((lane) =>
                  h.span
                    .class("lf-timeline-name")
                    .style({ gridRow: String(lane.row) })
                    .children(lane.label),
                ),
                h.div
                  .class("lf-timeline-ruler")
                  .onMount(MeasureRuler())
                  .children(drawAxisMarks(h, layout?.axis.ruler ?? [])),
                h.div
                  .class("lf-timeline-grid")
                  .children(drawAxisMarks(h, layout?.axis.grid ?? [])),
                reading.lanes.map((lane, index) =>
                  h.div
                    .class("lf-timeline-lane")
                    .style({ gridRow: String(lane.row) })
                    .children(
                      lane.lines.map((line, row) =>
                        h.div
                          .class("lf-timeline-line")
                          .style({
                            "--lf-timeline-rows": String(
                              layout?.rows[index]?.[row] ?? 1,
                            ),
                          })
                          .children(line.map((at) => eventMark(reading.events[at]!))),
                      ),
                    ),
                ),
                step &&
                  h.div.class("lf-timeline-playhead").children(
                    h.span
                      .class("lf-timeline-playhead-line", "lf-timeline-on-axis")
                      .style({
                        "--lf-timeline-x": axisLeft(step.time / reading.duration, EDGE),
                      }),
                  ),
              ),
            h.ol
              .class("lf-timeline-steps", "lf-rows")
              .attr("data-lf-gen", "1")
              .attr("data-lf-scroll", "")
              .attr("data-lf-scroll-fade", "end")
              .attr("data-lf-said", "")
              .style({
                "--lf-timeline-columns": String(columns.length),
                "--lf-timeline-time-chars": String(
                  Math.max(
                    0,
                    ...reading.steps.map(
                      ({ time }) => elapsed(time, reading.start).length,
                    ),
                  ),
                ),
              })
              .children(
                reading.runs.length
                  ? h.li
                      .class("lf-timeline-steps-head")
                      .attr("aria-hidden", "true")
                      .children(
                        reading.runs.map((run, column) =>
                          h.span
                            .class("lf-timeline-steps-run", "lf-label")
                            .style({ gridColumn: String(column + 2) })
                            .children(run.abbr ?? run.label),
                        ),
                      )
                  : null,
                reading.steps.map((step, index) =>
                  h.li.key(String(step.time)).children(
                    h.span
                      .ref(StepRow.at(index))
                      .attrs(selectableAttributes("button", "lf-timeline-step", "row"))
                      .attr("data-lf-said", "")
                      .attr("tabindex", index === stop ? "0" : "-1")
                      .attr("aria-current", index === current ? "step" : undefined)
                      .on("focus", TimelineMessage.FocusedStep({ step: index }))
                      .on("blur", TimelineMessage.BlurredStep({ step: index }))
                      .on("click", TimelineMessage.PickedStep({ step: index }), {
                        preventDefault: "always",
                      })
                      .children(
                        h.span
                          .class("lf-timeline-step-time", "lf-row-lead")
                          .children(elapsed(step.time, reading.start)),
                        columns.map((run, column) => {
                          const events = step.events
                            .map((at) => reading.events[at]!)
                            .filter((event) => reading.lanes[event.lane]?.run === run);
                          return events.length
                            ? h.span
                                .class("lf-timeline-step-cell", "lf-row-main")
                                .style(
                                  run === null
                                    ? {}
                                    : { gridColumn: String(column + 2) },
                                )
                                .children(
                                  srOnly(
                                    h,
                                    run === null ? null : reading.runs[run]?.label,
                                  ),
                                  events[0] === reading.events[step.events[0]!]
                                    ? h.span
                                        .ref(StepReach.at(index))
                                        .class("lf-timeline-step-reach")
                                    : null,
                                  events.map((event) =>
                                    h.span
                                      .class("lf-timeline-step-event")
                                      .children(
                                        laneName(reading.lanes[event.lane]!),
                                        event.label,
                                        lengthAfter(event),
                                      ),
                                  ),
                                )
                            : null;
                        }),
                      ),
                  ),
                ),
              ),
            // The short forms the step list names lanes and runs by, each with its
            // label, for every reader, since the list shows only the short form.
            // Listeners hear the label in each cell already.
            forms.length
              ? h.dl
                  .class("lf-timeline-forms")
                  .attr("data-lf-gen", "1")
                  .attr("aria-hidden", "true")
                  .children(
                    forms.map(({ abbr, label }) =>
                      h.div
                        .key(`${abbr}=${label}`)
                        .children(h.dt.children(abbr), h.dd.children(label)),
                    ),
                  )
              : null,
          ]),
        ),
    );
  },
});

export default Timeline satisfies WidgetComponent;
