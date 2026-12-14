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
  type DrawnKeys,
  drawRoot,
  Kept,
  quietWord,
  type SourceElement,
  type SourceNode,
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
import { sizeObserver } from "/runtime/lib/frame-pass.js";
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

const Named = { label: Schema.String, abbr: Schema.NullOr(Schema.String) };
// Runs, lanes and events refer to one another by their index in the reading, so it is
// plain data that compares by value.
const TimelineReading = Schema.Struct({
  runs: Schema.Array(Schema.Struct({ ...Named, row: Schema.Number })),
  lanes: Schema.Array(
    Schema.Struct({
      ...Named,
      run: Schema.NullOr(Schema.Number),
      name: Schema.String,
      row: Schema.Number,
      events: Schema.Array(Schema.Number),
    }),
  ),
  events: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      lane: Schema.Number,
      at: Schema.Number,
      end: Schema.NullOr(Schema.Number),
      step: Schema.Number,
    }),
  ),
  steps: Schema.Array(
    Schema.Struct({ time: Schema.Number, events: Schema.Array(Schema.Number) }),
  ),
  bands: Schema.Number,
  start: Schema.NullOr(Schema.String),
  duration: Schema.Number,
  problems: Schema.Array(Schema.String),
});
type TimelineReading = typeof TimelineReading.Type;
type TimelineEvent = TimelineReading["events"][number];
type TimelineLane = TimelineReading["lanes"][number];
type TimelineRun = TimelineReading["runs"][number];

const time = (value: string | null) =>
  value == null || value === "" ? null : Number(value);

type SourceLike = {
  readonly tag: string;
  readonly id: string;
  readonly attr: (name: string) => string | null;
  readonly children: readonly SourceLike[];
};

const fromDom = (el: Element): SourceLike => ({
  tag: el.localName,
  id: el.id,
  attr: (name) => el.getAttribute(name),
  get children() {
    return [...el.children].map(fromDom);
  },
});

const fromSourceElement = (node: SourceElement): SourceLike => ({
  tag: node.tag,
  id: node.attrs.id ?? "",
  attr: (name) => (Object.hasOwn(node.attrs, name) ? node.attrs[name]! : null),
  get children() {
    return node.children
      .filter((child): child is SourceElement => typeof child !== "string")
      .map(fromSourceElement);
  },
});

/** Authored runs, lanes and events become the timeline's one ordered reading. Accepts
 *  either a DOM host element or single-tree `{ attrs, children }` props. */
export function readTimeline(
  source:
    | Element
    | {
        readonly attrs?: Readonly<Record<string, string>> | undefined;
        readonly children?: readonly SourceNode[] | undefined;
      },
): TimelineReading {
  const root: SourceLike =
    source instanceof Element
      ? fromDom(source)
      : {
          tag: "lf-timeline",
          id: source.attrs?.id ?? "",
          attr: (name) =>
            source.attrs && Object.hasOwn(source.attrs, name)
              ? source.attrs[name]!
              : null,
          children: (source.children ?? [])
            .filter((child): child is SourceElement => typeof child !== "string")
            .map(fromSourceElement),
        };
  const problems: string[] = [];
  const runs: TimelineRun[] = [];
  const lanes: TimelineLane[] = [];
  const events: (Omit<TimelineEvent, "step"> & { step: number })[] = [];
  // Grid row 1 holds the ruler; a run's name takes the row above its lanes.
  let row = 1;
  const readLane = (lane: SourceLike, run: number | null) => {
    const index = lanes.length;
    const label = lane.attr("label") ?? "";
    const held: number[] = [];
    for (const event of lane.children) {
      if (event.tag !== "lf-event") continue;
      const at = time(event.attr("at")) ?? 0;
      let end = time(event.attr("end"));
      if (end !== null && end < at) {
        problems.push(`lf-event #${event.id} ends (${end}) before it starts (${at})`);
        end = null;
      }
      held.push(events.length);
      events.push({
        id: event.id,
        label: event.attr("label") ?? "",
        lane: index,
        at,
        end: end === at ? null : end,
        step: 0,
      });
    }
    lanes.push({
      label,
      abbr: lane.attr("abbr"),
      run,
      name: run === null ? label : `${runs[run]?.label} · ${label}`,
      row: ++row,
      events: held,
    });
  };
  let bare: SourceLike | null = null;
  for (const child of root.children) {
    if (child.tag === "lf-lane") {
      readLane(child, null);
      bare ??= child;
    }
    if (child.tag !== "lf-run") continue;
    const run = runs.length;
    runs.push({
      label: child.attr("label") ?? "",
      abbr: child.attr("abbr"),
      row: ++row,
    });
    for (const lane of child.children) if (lane.tag === "lf-lane") readLane(lane, run);
  }
  if (runs.length && bare)
    problems.push(
      `lf-lane "${bare.attr("label")}" stands beside lf-run elements; put it in a run`,
    );
  // A start off the calendar is reported, and the timeline reads elapsed time.
  let start = root.attr("start");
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

const readingCache = new WeakMap<
  readonly SourceNode[],
  Map<string | undefined, TimelineReading>
>();
function readingOf(props: TimelineProps): TimelineReading {
  const children = props.children;
  const start = props.attrs?.start;
  if (children) {
    let byStart = readingCache.get(children);
    if (!byStart) {
      byStart = new Map();
      readingCache.set(children, byStart);
    }
    let cached = byStart.get(start);
    if (!cached) {
      cached = readTimeline(props);
      byStart.set(start, cached);
    }
    return cached;
  }
  return readTimeline(props);
}

const StepRow = Html.ref("Timeline.step", "span");

/** The time of the step the timeline stands at, which the tab keeps (`kept: ["time"]`),
 *  and nothing while it has no step. */
export const timeOf = (
  { current }: typeof TimelineModel.Type,
  props: TimelineProps,
) => {
  const reading = readingOf(props);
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
 * they change. Labels follow it in the same frame, so a timeline first shown in a
 * closed tab places them before it paints. Chromium lays the page out for paper
 * before it prints but runs no size observer there; it does report the print media
 * change, at the paper's width. */
const MeasureRuler = Mount.makeStream("MeasureRuler", {}, (node: HTMLElement) =>
  listenEvents<TimelineMessage>((send, signal) => {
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
    document.fonts.addEventListener("loadingdone", measure, { signal });
    matchMedia("print").addEventListener("change", measure, { signal });
    const sizes = sizeObserver(measure);
    sizes.observe(node);
    measure();
    return () => sizes.disconnect();
  }),
);

/** The step each of the timeline's keys goes to from `current`, staying put at either
 * end (`ListNavigation.target`). */
const destinations = (current: number, last: number) => {
  const to = (key: string) =>
    ListNavigation.target(key, {
      at: current,
      last,
      orientation: "horizontal",
      loop: "none",
    })!;
  return {
    previous: to("ArrowLeft"),
    next: to("ArrowRight"),
    first: to("Home"),
    last: to("End"),
  };
};

/** The timeline's keys at the step `current`, which the view draws. Previous and Next
 * press the widget's own buttons, which wear their keys on their corners, and stand
 * unavailable at either end, as the view marks the buttons `aria-disabled`. Home and End
 * send the step their press goes to; stepping while focused on a step row moves focus to
 * the destination row via `HtmlCommand.focus`. */
const timelineKeys = (
  current: number,
  to: ReturnType<typeof destinations>,
): DrawnKeys<TimelineMessage> => ({
  title: "On a timeline",
  at: "host",
  rows: [
    {
      id: "timeline.previous",
      title: "Previous step",
      keys: ["ArrowLeft"],
      repeat: true,
      when: current > 0,
      message: TimelineMessage.PressedStepControl({ step: to.previous }),
    },
    {
      id: "timeline.next",
      title: "Next step",
      keys: ["ArrowRight"],
      repeat: true,
      when: current < to.last,
      message: TimelineMessage.PressedStepControl({ step: to.next }),
    },
    {
      id: "timeline.first",
      title: "First step",
      keys: ["Home"],
      when: current > 0,
      message: TimelineMessage.PressedStepControl({ step: to.first }),
    },
    {
      id: "timeline.last",
      title: "Last step",
      keys: ["End"],
      when: current < to.last,
      message: TimelineMessage.PressedStepControl({ step: to.last }),
    },
  ],
});

/** The timeline's events as visual parts (`lfParts`), on `<lf-timeline>`, and the
 * reading's problems as its `error`s. It declares them on each draw that moves the
 * ruler, so Leaf reads them again (effect-widget.js, `declare`). */
const DeclareTimeline = Mount.makeStream(
  "DeclareTimeline",
  {
    args: {
      reading: TimelineReading,
      ruler: TimelineModel.fields.ruler,
    },
  },
  (node: HTMLElement, { reading: initial }, changes) =>
    Stream.callback<TimelineMessage>((queue) =>
      Effect.gen(function* () {
        let current = initial;
        let byId = new Map(current.events.map((event) => [event.id, event]));
        const eventOf = (id: string) => byId.get(id.slice("event:".length));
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
        let reported: TimelineReading | null = null;
        let undeclare: (() => void) | null = null;
        const apply = (reading: TimelineReading) => {
          if (reading !== reported) {
            reported = reading;
            current = reading;
            byId = new Map(reading.events.map((event) => [event.id, event]));
            for (const problem of reading.problems)
              node.dispatchEvent(
                new ErrorEvent("error", {
                  error: new Error(problem),
                  bubbles: true,
                  composed: true,
                }),
              );
          }
          const prev = undeclare;
          undeclare = declare(node, { lfParts });
          prev?.();
        };
        apply(initial);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            undeclare?.();
            undeclare = null;
          }),
        );
        yield* Stream.runForEach(Stream.drop(changes, 1), ({ reading }) =>
          Effect.sync(() => apply(reading)),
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
  const reading = readingOf($.props);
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
    const reading = readingOf(props);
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
    const reading = readingOf(h.props);
    const label = h.props.attrs?.["aria-label"] ?? "Timeline";
    const current = clamp(model.current, reading);
    const to = destinations(current, reading.steps.length - 1);
    const now = reading.steps[current]?.time ?? 0;
    const along = (ms: number) => String(ms / reading.duration);
    const layout = model.ruler
      ? timelineLayout(reading, model.ruler.width, model.ruler.font)
      : null;
    const position = reading.steps.length
      ? `Step ${current + 1} of ${reading.steps.length} · ${elapsed(now, reading.start)}`
      : "No events";
    const stepButton = (
      keys: WidgetKeys,
      action: "previous" | "next",
      step: number,
      available: boolean,
    ) =>
      actionPress(
        h,
        "symbol",
        `lf-timeline-${action}`,
        undefined,
        { action, key: action },
        (press) =>
          keys
            .control(press, `timeline.${action}`)
            .attr("aria-disabled", available ? undefined : "true")
            .on("click", TimelineMessage.PressedStepControl({ step }))
            .children(keys.badge(h.span, `timeline.${action}`)),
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
        .onMount(DeclareTimeline({ reading, ruler: model.ruler }))
        .children(
          withKeys(h, timelineKeys(current, to), (keys) => [
            h.div
              .attrs(offerAttributes("div", "lf-timeline-controls"))
              .attr("role", "group")
              .attr("aria-label", label)
              .children(
                stepButton(keys, "previous", to.previous, current > 0),
                stepButton(keys, "next", to.next, current < to.last),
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
