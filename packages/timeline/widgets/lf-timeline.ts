/* Step through an authored sequence of events, drawn by an Effect UI component
 * (runtime/effect-widget.js) from the authored lanes, which Seat renders inert until
 * the module loads and replaces with the drawing.
 *
 * Previous and Next, the Left and Right arrows, Home and End, a row of the step list
 * and a press on a mark all set the step. The step is tab-local view state, the
 * Model's `current`, never a page event: two readers stepping the same page don't
 * disagree about anything Leaf records. It is kept for the tab (`members`) by the
 * time it stands at, so a revision that adds a step before it keeps the reader at
 * the same moment. A step moves only the playhead, which stands at its new time at
 * once, since a reader steps in runs and a held arrow repeats (browser/AGENTS.md,
 * "Motion is brief and keeps the user oriented"); every other box keeps its place. A step
 * by Previous, Next, Home or End is said aloud (`Announce`).
 *
 * Each event is a visual part `event:<id>`, so a comment names the event however the
 * layout changes. Following a comment to an event steps to it.
 *
 * It steps by its buttons, rows and marks, which are the widget's own presses, by
 * pointer or by Enter and Space. What Leaf adds
 * it reads from outside: the keys the view gives with the step they read
 * (`timelineKeys`), the step a key reached as words for a listener, and the
 * events as visual parts (`lfParts`), which the chart declares once it is in the
 * document, and again after each draw that moves the layout (`DeclareTimeline`).
 *
 * Labels are laid out against the ruler's width and the labels' font, which the
 * ruler reports as it connects and whenever its width or the page's fonts change
 * (`MeasureRuler`); stepping changes states and the playhead, never geometry. */
import {
  Component,
  Effect,
  Html,
  HtmlCommand,
  ListNavigation,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  declare,
  defineWidget,
  drawRoot,
  Kept,
  quietWord,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  type WidgetKeys,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  actionPress,
  offerAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { textWidth } from "/runtime/lib/text-width.js";
import {
  assignRows,
  axisMarks,
  elapsed,
  onCalendar,
  AXIS_EDGE as EDGE,
  AXIS_LABEL_GAP as LABEL_GAP,
  AXIS_LABEL_CHROME as LABEL_CHROME,
} from "/runtime/lib/time-axis.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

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
  readonly events: readonly number[];
};
type TimelineEvent = {
  readonly id: string;
  readonly label: string;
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

const elements = (nodes: readonly SourceNode[] | undefined): SourceElement[] =>
  (nodes ?? []).filter((child): child is SourceElement => typeof child !== "string");

const attrOf = (
  attrs: Readonly<Record<string, string>> | undefined,
  name: string,
): string | null => (attrs && Object.hasOwn(attrs, name) ? attrs[name]! : null);

/** Authored runs, lanes and events, from the widget's `{ attrs, children }` props, become
 *  the timeline's one ordered reading. */
export function readTimeline(source: {
  readonly attrs?: Readonly<Record<string, string>> | undefined;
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
    const held: number[] = [];
    for (const event of elements(lane.children)) {
      if (event.tag !== "lf-event") continue;
      const id = event.attrs.id ?? "";
      const at = time(attrOf(event.attrs, "at")) ?? 0;
      let end = time(attrOf(event.attrs, "end"));
      if (end !== null && end < at) {
        problems.push(`lf-event #${id} ends (${end}) before it starts (${at})`);
        end = null;
      }
      held.push(events.length);
      events.push({
        id,
        label: attrOf(event.attrs, "label") ?? "",
        lane: index,
        at,
        end: end === at ? null : end,
        step: 0,
      });
    }
    lanes.push({
      label,
      abbr: attrOf(lane.attrs, "abbr"),
      run,
      name: run === null ? label : `${runs[run]?.label} · ${label}`,
      row: ++row,
      events: held,
    });
  };
  let bare: SourceElement | null = null;
  for (const child of elements(source.children)) {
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
    for (const lane of elements(child.children))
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
    duration: Math.max(1, ...events.map((event) => event.end ?? event.at)),
  };
}

/** The ruler's width and the labels' widest font determine geometry, independently
 * of the selected step. A label's stroke stands at its event's moment, so the label
 * reads on from its mark where it fits, back from it where it fits, and otherwise
 * toward the roomier side, its words cut short at the ruler's edge. A label moved
 * clear of its mark to show every word would leave its stroke at a time the event
 * isn't, or no stroke at all; the step list below the chart gives every label
 * whole. */
export function timelineLayout(reading: TimelineReading, width: number, font: string) {
  const span = Math.max(1, width - 2 * EDGE);
  const placed = new Map<string, { place: "start" | "flip"; row: number }>();
  const rows = reading.lanes.map((lane) => {
    const labels = lane.events.map((index) => {
      const event = reading.events[index]!;
      const anchor = EDGE + (event.at / reading.duration) * span;
      const wanted = textWidth(event.label, font) + LABEL_CHROME;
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
  });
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

/** A step's index, kept within the steps there are. */
const clamp = (step: number, reading: TimelineReading) =>
  Math.max(0, Math.min(reading.steps.length - 1, step));

/** What listeners hear of a step's events, and what names an event as a part. */
const describe = (reading: TimelineReading, event: TimelineEvent) =>
  `${reading.lanes[event.lane]?.name}: ${event.label}`;

const TimelineProps = Schema.Struct(widgetProps);
type TimelineProps = typeof TimelineProps.Type;
const TimelineModel = Schema.Struct({
  current: Schema.Number,
  focusedStep: Schema.NullOr(Schema.Number),
  ruler: Schema.NullOr(Schema.Struct({ width: Schema.Number, font: Schema.String })),
});

const NO_CHILDREN: readonly SourceNode[] = [];
const StepRow = Html.ref("Timeline.step", "span");

/** The time of the step the timeline stands at, which the tab keeps (`kept: ["time"]`),
 *  and nothing while it has no step. */
export const timeOf = (
  { current }: typeof TimelineModel.Type,
  props: TimelineProps,
) => {
  const reading = readTimeline(props);
  return reading.steps[clamp(current, reading)]?.time;
};

// Previous, Next, Home and End are the presses whose step is said aloud; a row or a
// mark is pressed where the reader already sees the step, and Leaf following a
// comment says where it went itself.
export const TimelineMessage = UiSchema.TaggedEnum({
  PressedStepControl: { step: Schema.Number },
  PickedStep: { step: Schema.Number },
  RevealedEvent: { step: Schema.Number },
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
  listenEvents<TimelineMessage>((send, signal) => {
    let frame = 0;
    const measure = () => {
      if (!node.clientWidth) return;
      const style = getComputedStyle(node);
      send(
        TimelineMessage.MeasuredRuler({
          width: node.clientWidth,
          font: `600 ${style.fontSize} ${style.fontFamily}`,
        }),
      );
    };
    const later = () => {
      frame ||= nextRender(() => {
        frame = 0;
        measure();
      });
    };
    document.fonts.addEventListener("loadingdone", measure, { signal });
    matchMedia("print").addEventListener("change", measure, { signal });
    const sizes = sizeObserver(later);
    sizes.observe(node);
    measure();
    return () => {
      sizes.disconnect();
      cancelRender(frame);
    };
  }),
);

/** The timeline's keys at the step `current`, each row with the step its press goes to
 * (`ListNavigation.target`, staying put at either end), and available only where that
 * step is another, so an empty timeline's keys go nowhere. The Previous and Next rows
 * also drive the widget's own buttons, which stand `aria-disabled` while unavailable.
 * Stepping while focused on a step row moves focus to the destination row via
 * `HtmlCommand.focus`. */
const timelineKeys = (current: number, last: number) => {
  const row = (action: string, title: string, key: string) => {
    const step = ListNavigation.target(key, {
      at: current,
      last,
      orientation: "horizontal",
      loop: "none",
    })!;
    return {
      id: `timeline.${action}`,
      title,
      keys: [key],
      ...(key.startsWith("Arrow") && { repeat: true }),
      when: step >= 0 && step !== current,
      message: TimelineMessage.PressedStepControl({ step }),
    };
  };
  const previous = row("previous", "Previous step", "ArrowLeft");
  const next = row("next", "Next step", "ArrowRight");
  return {
    title: "On a timeline",
    at: "host" as const,
    rows: [
      previous,
      next,
      row("first", "First step", "Home"),
      row("last", "Last step", "End"),
    ],
    previous,
    next,
  };
};
type StepRow = ReturnType<typeof timelineKeys>["previous"];

/** The timeline's events as visual parts (`lfParts`), on `<lf-timeline>`, and the
 * reading's problems as its `error`s. Registers `lfParts` once on mount and announces
 * layout changes when the source or ruler moves. */
const DeclareTimeline = Mount.makeStream(
  "DeclareTimeline",
  {
    args: {
      children: SourceNodes,
      start: Schema.UndefinedOr(Schema.String),
      ruler: TimelineModel.fields.ruler,
    },
  },
  (node: HTMLElement, initial, changes) =>
    Stream.callback<TimelineMessage>((queue) =>
      Effect.gen(function* () {
        const readFrom = (children: readonly SourceNode[], start: string | undefined) =>
          readTimeline({
            attrs: start === undefined ? undefined : { start },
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
                `.lf-timeline-event[data-lf-event="${CSS.escape(event.id)}"]`,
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
          reveal: (id: string) => {
            const event = eventOf(id);
            if (event)
              Queue.offerUnsafe(
                queue,
                TimelineMessage.RevealedEvent({ step: event.step }),
              );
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
        ).pipe(Effect.forkScoped);
      }),
    ),
);

type TimelineUpdate = Component.Update<
  typeof TimelineModel.Type,
  TimelineMessage,
  never,
  TimelineProps
>;

function selectStep($: TimelineUpdate, target: number, announce: boolean) {
  const reading = readTimeline($.props);
  const current = clamp(target, reading);
  const selected = reading.steps[current];
  if (current === $.model.current || !selected) return $.model;
  const step = $.evolve({ current }).run(
    Kept.set(
      { id: $.props.id ?? "", name: "time", scope: $.props.scope },
      selected.time,
    ),
  );
  if (!announce) return step;
  const events = selected.events
    .map((index) => describe(reading, reading.events[index]!))
    .join("; ");
  const announced = step.run(
    Announce.make({
      words: `Step ${current + 1} of ${reading.steps.length}. ${events}`,
    }),
  );
  return $.model.focusedStep !== null
    ? announced.run(HtmlCommand.focus(StepRow.at(current), noop))
    : announced;
}

export const Timeline = Html.component({
  name: "Timeline",
  props: TimelineProps,
  model: TimelineModel,
  message: TimelineMessage,
}).make({
  // The timeline opens at the step whose time the tab kept, or at its first.
  init: ({ props }) => {
    const reading = readTimeline(props);
    return {
      current: Math.max(
        0,
        reading.steps.findIndex((step) => step.time === props.kept?.time),
      ),
      focusedStep: null,
      ruler: null,
    };
  },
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
    RevealedEvent: ($, { step }) => selectStep($, step, false),
  },
  view: (h, model) => {
    const reading = readTimeline(h.props);
    const label = h.props.attrs?.["aria-label"] ?? "Timeline";
    const current = clamp(model.current, reading);
    const steps = timelineKeys(current, reading.steps.length - 1);
    const now = reading.steps[current]?.time ?? 0;
    const along = (ms: number) => String(ms / reading.duration);
    const layout = model.ruler
      ? timelineLayout(reading, model.ruler.width, model.ruler.font)
      : null;
    const position = reading.steps.length
      ? `Step ${current + 1} of ${reading.steps.length} · ${elapsed(now, reading.start)}`
      : "No events";
    const stepButton = (keys: WidgetKeys, action: "previous" | "next", row: StepRow) =>
      actionPress(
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
          quietWord(h, lane.abbr ? lane.label : null),
          lane.abbr
            ? h.span.attr("aria-hidden", "true").children(lane.abbr)
            : lane.label,
          ": ",
        );
    /** A tick or gridline of the time axis, as time-axis.js marks it. */
    const axisMark = (mark: ReturnType<typeof axisMarks>["ruler"][number]) =>
      h.span
        .key(mark.key)
        .class(mark.class)
        .attr("data-lf-major", mark.major ? "" : undefined)
        .attr("data-lf-flip", mark.flip ? "" : undefined)
        .style({ "--lf-axis-at": mark.at })
        .children(mark.label ?? null);
    // A click on a chart mark or label enters the timeline's key scope without adding
    // a stop before its controls in Tab order, unless its author gave it a stop.
    return drawRoot(h, (root) =>
      root
        .attr("tabindex", h.props.attrs?.tabindex ?? "-1")
        .onMount(
          DeclareTimeline({
            children: h.props.children ?? NO_CHILDREN,
            start: h.props.attrs?.start,
            ruler: model.ruler,
          }),
        )
        .children(
          withKeys(h, steps, (keys) => [
            h.div
              .attrs(offerAttributes("div", "lf-timeline-controls"))
              .attr("role", "group")
              .attr("aria-label", label)
              .children(
                stepButton(keys, "previous", steps.previous),
                stepButton(keys, "next", steps.next),
                h.span
                  .attrs(offerAttributes("span", "lf-timeline-position"))
                  .children(position),
              ),
            h.div
              .class("lf-timeline-chart")
              .attr("aria-hidden", "true")
              .attr("data-lf-gen", "1")
              .attr("data-lf-echo", "")
              .style({
                "--lf-timeline-bands": String(reading.bands),
                "--lf-axis-edge": `${EDGE}px`,
              })
              .children(
                reading.runs.map((run) =>
                  h.span
                    .class("lf-timeline-run", "lf-label")
                    .style({ gridRow: String(run.row) })
                    .children(run.label),
                ),
                reading.lanes.map((lane, index) =>
                  h.span
                    .class("lf-timeline-name")
                    .style({
                      gridRow: String(lane.row),
                      "--lf-timeline-rows": String(layout?.rows[index] ?? 1),
                    })
                    .children(lane.label),
                ),
                h.div
                  .class("lf-timeline-ruler")
                  .onMount(MeasureRuler())
                  .children((layout?.axis.ruler ?? []).map(axisMark)),
                h.div
                  .class("lf-timeline-grid")
                  .children((layout?.axis.grid ?? []).map(axisMark)),
                reading.lanes.map((lane, index) =>
                  h.div
                    .class("lf-timeline-lane")
                    .style({
                      gridRow: String(lane.row),
                      "--lf-timeline-rows": String(layout?.rows[index] ?? 1),
                    })
                    .children(
                      lane.events.map((at) => {
                        const event = reading.events[at]!;
                        const placed = layout?.placed.get(event.id);
                        const { state, done } = stateAt(event, now);
                        return h.div
                          .key(event.id)
                          .class("lf-timeline-event")
                          .attr("data-lf-event", event.id)
                          .attr("data-lf-state", state)
                          .on(
                            "click",
                            TimelineMessage.PickedStep({ step: event.step }),
                            {
                              preventDefault: "always",
                            },
                          )
                          .children(
                            h.span
                              .class("lf-timeline-label", "lf-on-axis")
                              .attr("data-lf-place", placed?.place ?? "start")
                              .style({
                                "--lf-timeline-row-index": String(placed?.row ?? 0),
                                "--lf-axis-at": along(event.at),
                              })
                              .children(event.label),
                            h.span
                              .class("lf-timeline-mark", "lf-on-axis")
                              .attr(
                                "data-lf-kind",
                                event.end === null ? "instant" : "span",
                              )
                              .style({
                                "--lf-axis-at": along(event.at),
                                "--lf-timeline-span": along(
                                  (event.end ?? event.at) - event.at,
                                ),
                                "--lf-timeline-done": String(done),
                              }),
                          );
                      }),
                    ),
                ),
                h.div
                  .class("lf-timeline-playhead")
                  .children(
                    h.span
                      .class("lf-timeline-playhead-line", "lf-on-axis")
                      .style({ "--lf-axis-at": along(now) }),
                  ),
              ),
            h.ol
              .class("lf-timeline-steps", "lf-rows")
              .attr("data-lf-gen", "1")
              .attr("data-lf-said", "")
              .style({ "--lf-timeline-columns": String(columns.length) })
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
                      .attr("tabindex", "0")
                      .attr("aria-current", index === current ? "step" : undefined)
                      .attr("data-lf-ahead", index > current ? "" : undefined)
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
                                  quietWord(
                                    h,
                                    run === null ? null : reading.runs[run]?.label,
                                  ),
                                  events.map((event) =>
                                    h.span
                                      .class("lf-timeline-step-event")
                                      .children(
                                        laneName(reading.lanes[event.lane]!),
                                        event.label,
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

export default defineWidget("lf-timeline", Timeline, { kept: ["time"] });
