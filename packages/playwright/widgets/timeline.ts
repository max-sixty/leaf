/* A recording's time axis: one horizontal scale shared by a ruler, labeled lanes
 * and a playhead. Every mark's left edge is its recorded time. An interval is a bar
 * from its recorded start to its recorded end; an instant is a hairline. Labels
 * annotate marks and never stand for time: an input label starts at its first
 * call, and calls too close to label separately share one label listing them in
 * order, while each keeps its own bar. Lane heights depend only on the recording,
 * so zoom, playback and selection never move anything below the timeline.
 *
 * The track is a native horizontal scroller whose width is the zoom factor times
 * its box. Native scrolling pans, so wheel and touch keep their meanings: vertical
 * input scrolls the page, horizontal input pans time. Ctrl/Cmd+wheel and pinch zoom
 * about the pointer. A mouse press on the ruler or empty lane space scrubs; a tap
 * seeks; the playhead handle scrubs under any pointer. A press on a mark picks it.
 *
 * The owner draws the timeline from its Model with `Timeline`, which holds the
 * window it shows (`TimelineFrame`: zoom, the time at its left edge, and the width
 * and type `FollowTimeline` measured), and changes that window with the functions
 * below. `FollowTimeline`, the Mount on the track's scroller, scrolls the track to the
 * window's left time once each draw commits, measures the track, and hears every
 * gesture on it: what a press means depends on where along the track it lands, which a
 * view handler's payload can't say. `PanOverview`, the Mount on the overview of the
 * whole recording, moves the window a drag on it names. Each tells the owner what
 * happened as a `TimelineEvent`, and a scrub holds the page still (`lf-hold`) while it
 * lasts. The owner owns which capture is shown; this module owns only geometry, labels
 * and gestures. Times are milliseconds from the recording's origin. */
import {
  Effect,
  Html,
  Mount,
  Positioning,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { ReadingRegions } from "/runtime/effect-widget.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { textWidth as measure } from "/runtime/lib/text-width.js";
import { hold } from "/runtime/lib/widget-events.js";
import { counted } from "/runtime/lib/words.js";
import {
  assignRows,
  axisMarks,
  AXIS_EDGE as EDGE,
  AXIS_LABEL_CHROME as LABEL_CHROME,
  AXIS_LABEL_GAP as LABEL_GAP,
  AXIS_TICK_SPACING as TICK_SPACING,
} from "/runtime/lib/time-axis.js";

const TipSchema = Schema.Struct({
  name: Schema.String,
  detail: Schema.Array(Schema.String),
});
const BarFields = {
  id: Schema.String,
  label: Schema.String,
  tip: TipSchema,
  start: Schema.Number,
  end: Schema.Number,
};
type Bar = { readonly start: number; readonly end: number };
const TimelineMarksSchema = Schema.Struct({
  signature: Schema.String,
  duration: Schema.Number,
  moments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      number: Schema.Number,
      time: Schema.Number,
      tip: TipSchema,
    }),
  ),
  inputs: Schema.Array(
    Schema.Struct({ ...BarFields, send: Schema.NullOr(Schema.Number) }),
  ),
  calls: Schema.Array(Schema.Struct({ ...BarFields, error: Schema.Boolean })),
  captures: Schema.Array(
    Schema.Struct({ id: Schema.String, time: Schema.Number, image: Schema.Boolean }),
  ),
});
export type Tip = typeof TipSchema.Type;
/** Every mark of one scope at its own recorded time. The owner builds it once per
 *  scope of a recording, so a draw that changes only the selection or the playhead
 *  keeps its labels. */
export type TimelineMarks = typeof TimelineMarksSchema.Type;
export type InputMark = TimelineMarks["inputs"][number];
export type CallMark = TimelineMarks["calls"][number];
export type MomentMark = TimelineMarks["moments"][number];
export type CaptureMark = TimelineMarks["captures"][number];
/** The window the timeline shows: its zoom, the time at its left edge, and the width
 *  and label type its Mount measured, zero and empty until then. Width changes rescale
 *  the track; the left time, not the pixel offset, is the reader's place. */
export type TimelineFrame = {
  readonly zoom: number;
  readonly start: number;
  readonly width: number;
  readonly font: string;
};
type LabelItem = {
  readonly id: string;
  readonly label: string;
  readonly tip: Tip;
  readonly at: number;
};
type LabelCluster = {
  x: number;
  items: [LabelItem, ...LabelItem[]];
  from: number;
  to: number;
  compact: boolean;
  text: string;
  width: number;
  flip: boolean;
  spread: boolean;
};

export const PointedTip = Schema.Struct({
  name: Schema.String,
  detail: Schema.Array(Schema.String),
  at: Positioning.Rect,
});

/** What `FollowTimeline` tells its owner: what a gesture asked, the size it measured,
 *  and where the reader panned. */
export const TIMELINE_EVENTS = {
  MeasuredTimeline: { width: Schema.Number, font: Schema.String },
  PannedTimeline: { start: Schema.Number },
  SeekedTimeline: { time: Schema.Number },
  PickedMark: {
    lane: Schema.Literals(["input", "moments", "calls"]),
    id: Schema.String,
    time: Schema.Number,
  },
  ZoomedTimeline: { factor: Schema.Number, anchor: Schema.Number },
  // A drag on the overview, at a fraction of its width.
  PannedOverview: { at: Schema.Number },
  SeparatedMarks: { from: Schema.Number, to: Schema.Number, gap: Schema.Number },
  // The mark the pointer is on, as its tooltip shows it: what it says, and the box it
  // stands by, the mark's own width and its lane's height; null on none.
  PointedMark: { tip: Schema.NullOr(PointedTip) },
};
const TimelineEvent = UiSchema.TaggedEnum(TIMELINE_EVENTS);
type TimelineEvent = typeof TimelineEvent.Type;

const CLUSTER_WIDTH = 168;

// Geometry -----------------------------------------------------------------------

type Scale = {
  readonly duration: number;
  readonly zoom: number;
  readonly width: number;
};
const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));
const trackWidth = (scale: Scale) => scale.width * scale.zoom;
const span = (scale: Scale) => Math.max(1, trackWidth(scale) - 2 * EDGE);
const fraction = (duration: number, time: number) =>
  clamp(time / Math.max(1, duration), 0, 1);
const timeToPx = (scale: Scale, time: number) =>
  EDGE + fraction(scale.duration, time) * span(scale);
const pxToTime = (scale: Scale, px: number) =>
  clamp(((px - EDGE) / span(scale)) * scale.duration, 0, scale.duration);
const pxPerMs = (scale: Scale) => span(scale) / Math.max(1, scale.duration);
// The window's left time for a scroll to `left`, a pixel offset on the track, as the
// scroller clamps and rounds it.
// The window's left edge as a time and back, the one exact inverse of the other: the
// edge's time is negative while the scroller shows the axis's start inset, so a left
// time names one scroll offset.
const leftTime = (scale: Scale, px: number) =>
  ((px - EDGE) / span(scale)) * Math.max(1, scale.duration);
const leftPx = (scale: Scale, time: number) =>
  EDGE + (time / Math.max(1, scale.duration)) * span(scale);
const startAt = (scale: Scale, left: number) =>
  leftTime(scale, Math.round(clamp(left, 0, trackWidth(scale) - scale.width)));
// The scroll offset a left time stands at, as the scroller clamps it: none at the
// whole recording.
const leftOf = (scale: Scale, time: number) =>
  clamp(leftPx(scale, time), 0, Math.max(0, trackWidth(scale) - scale.width));
const scaleOf = (duration: number, { zoom, width }: TimelineFrame) => ({
  duration,
  zoom,
  width,
});

/** The deepest zoom: the narrowest window spans 10 ms of recording, within the widest
 *  box Chrome lays out (33.5M px). A timeline not yet measured, such as one in a closed
 *  disclosure, is bounded by its recording alone until its first measure clamps the
 *  zoom to its box. */
export const maxZoom = (duration: number, width: number) =>
  Math.max(1, Math.min(duration / 10, 16e6 / Math.max(1, width)));

/** The frame zoomed by `factor` about `anchor`, or else about the playhead `time`
 *  where the window shows it, or else the window's middle. */
export function zoomed(
  duration: number,
  frame: TimelineFrame,
  time: number,
  factor: number,
  anchor: number | null = null,
): TimelineFrame {
  const scale = scaleOf(duration, frame);
  const left = leftOf(scale, frame.start);
  const shown = timeToPx(scale, time) - left;
  const about =
    anchor ??
    (shown >= 0 && shown <= frame.width
      ? time
      : pxToTime(scale, left + frame.width / 2));
  const offset = timeToPx(scale, about) - left;
  const zoom = clamp(frame.zoom * factor, 1, maxZoom(duration, frame.width));
  const next = { ...scale, zoom };
  return { ...frame, zoom, start: startAt(next, timeToPx(next, about) - offset) };
}

/** The frame whose window centres on the fraction `at` of the whole recording, as a
 *  drag on the overview names it, its left edge clamped and rounded as the scroller
 *  holds it. */
export function panned(
  duration: number,
  frame: TimelineFrame,
  at: number,
): TimelineFrame {
  const scale = scaleOf(duration, frame);
  return { ...frame, start: startAt(scale, at * trackWidth(scale) - scale.width / 2) };
}

/** The whole recording. */
export const fitted = (frame: TimelineFrame): TimelineFrame => ({
  ...frame,
  zoom: 1,
  start: 0,
});

/** The frame keeping `time` in view: `center` for navigation, `page` for playback. */
export function revealed(
  duration: number,
  frame: TimelineFrame,
  time: number,
  mode: "center" | "page",
): TimelineFrame {
  if (frame.zoom === 1 || !frame.width) return frame;
  const scale = scaleOf(duration, frame);
  const x = timeToPx(scale, time);
  const left = leftOf(scale, frame.start);
  const { width } = frame;
  if (mode === "page") {
    if (x < left || x > left + width * 0.9)
      return { ...frame, start: startAt(scale, x - width * 0.1) };
  } else if (x < left + EDGE || x > left + width - EDGE)
    return { ...frame, start: startAt(scale, x - width / 2) };
  return frame;
}

/** Zoomed until neighbouring marks `gap` apart stand at least a label apart, but
 *  never so far that the marks from `from` to `to` no longer fit the window, with
 *  them in its middle; a second press zooms further. */
export function separated(
  duration: number,
  frame: TimelineFrame,
  from: number,
  to: number,
  gap: number,
): TimelineFrame {
  const scale = scaleOf(duration, frame);
  const perMs = span(scale) / frame.zoom / Math.max(1, duration);
  const range = Math.max(1, to - from);
  const whole = (0.8 * frame.width) / (range * perMs);
  const apart = 48 / (Math.max(1, gap) * perMs);
  const zoom = Math.max(
    frame.zoom,
    Math.min(
      maxZoom(duration, frame.width),
      whole > frame.zoom * 1.05 ? Math.min(apart, whole) : apart,
    ),
  );
  const next = { ...scale, zoom };
  return {
    ...frame,
    zoom,
    start: startAt(next, timeToPx(next, (from + to) / 2) - frame.width / 2),
  };
}

/** The frame at a new measured `width`, which keeps the window's left time and
 *  clamps the zoom to the box. */
export const measured = (
  duration: number,
  frame: TimelineFrame,
  width: number,
  font: string,
): TimelineFrame => ({
  ...frame,
  width,
  font,
  zoom: Math.min(frame.zoom, maxZoom(duration, width)),
});

// Labels -------------------------------------------------------------------------

// What a mark says to the pointer on it: its name, then its time and what else the
// recording says of it. A time keeps its unit on its line. The trace draws the tooltip
// under the lane the mark stands in, which the user reads along, so it covers none of
// the mark's neighbours (`PointedMark`).
const kept = (text: string) => text.replace(/(\d) s\b/g, "$1\u00a0s");
const formatTip = ({ name, detail }: Tip): Tip => ({
  name: kept(name),
  detail: detail.map(kept),
});
// The marks one label holds: how many, then each one's words on a line of its own.
const clusterTip = (items: readonly { readonly tip: Tip }[], kind: string): Tip =>
  items.length === 1 && items[0]
    ? items[0].tip
    : {
        name: `${items.length} ${kind}`,
        detail: items.map(({ tip }) => [tip.name, ...tip.detail].join(" · ")),
      };
const moreTip = (cluster: LabelCluster, lane: "input" | "moments"): Tip => ({
  name: counted(
    cluster.items.length - 1,
    `more ${lane === "moments" ? "moment" : "input"}`,
  ),
  detail: [
    cluster.spread
      ? "Zoom to separate them"
      : `At this time; ${lane === "moments" ? "the Moments list" : "Shift with Left and Right"} reaches each`,
  ],
});
const clusterGap = (cluster: LabelCluster): number => {
  let previous = cluster.from;
  return Math.min(
    ...cluster.items.slice(1).map((item) => {
      const apart = item.at - previous;
      previous = item.at;
      return apart > 0 ? apart : Infinity;
    }),
  );
};
type MarkTips = {
  readonly input: Map<string, Tip>;
  readonly moments: Map<string, Tip>;
  readonly calls: Map<string, Tip>;
};
const tipsOf = new WeakMap<TimelineMarks, MarkTips>();
const markTips = (marks: TimelineMarks): MarkTips => {
  let hit = tipsOf.get(marks);
  if (!hit) {
    hit = {
      input: new Map(marks.inputs.map((mark) => [mark.id, mark.tip])),
      moments: new Map(marks.moments.map((mark) => [mark.id, mark.tip])),
      calls: new Map(marks.calls.map((mark) => [mark.id, mark.tip])),
    };
    tipsOf.set(marks, hit);
  }
  return hit;
};

type Labels = { readonly input: LabelCluster[]; readonly moments: LabelCluster[] };
const NO_LABELS: Labels = { input: [], moments: [] };

// Labels are laid out in pixels, so they follow zoom and width. Every lane but the
// calls' keeps one row, so a label never changes a lane's height. Marks too close to
// label separately share one label, which starts at the first and lists them in time
// order; each keeps its own mark.
function layoutLabels(marks: TimelineMarks, scale: Scale, font: string): Labels {
  const perMs = pxPerMs(scale);
  const end = span(scale);
  // A crowded label lists its first mark and a count of the rest.
  const fit = (current: LabelCluster, compact = false) => {
    const full = current.items.map((item) => item.label).join(" ");
    current.compact =
      current.items.length > 1 && (compact || measure(full, font) > CLUSTER_WIDTH);
    current.text = current.compact
      ? `${current.items[0].label} +${current.items.length - 1}`
      : full;
    current.width = measure(current.text, font) + LABEL_CHROME;
    current.flip = current.x + current.width > end;
    current.spread = current.to > current.from;
  };
  const cluster = (items: readonly LabelItem[]) => {
    const clusters: LabelCluster[] = [];
    for (const item of items) {
      const x = item.at * perMs;
      let current = clusters.at(-1);
      if (current && x < current.x + current.width + LABEL_GAP) {
        current.items.push(item);
        current.to = item.at;
      } else
        clusters.push(
          (current = {
            x,
            items: [item],
            from: item.at,
            to: item.at,
            compact: false,
            text: "",
            width: 0,
            flip: false,
            spread: false,
          }),
        );
      fit(current);
    }
    // A label that would run past the end of the time scale points back: its staff
    // still stands on its time, at the label's right edge. One that would then meet
    // its neighbour joins that neighbour's label instead. A label near the end first
    // shortens to its first mark and a count.
    clusters.forEach((current) => fit(current));
    for (const current of [...clusters].reverse()) {
      const index = clusters.indexOf(current);
      if (current.flip && current.items.length > 1) {
        const full = current.width;
        fit(current, true);
        if (current.width >= full) fit(current);
      }
      const previous = clusters[index - 1];
      if (!current.flip || !previous) continue;
      const previousEnd = previous.flip ? previous.x : previous.x + previous.width;
      if (current.x - current.width >= previousEnd + LABEL_GAP) continue;
      previous.items.push(...current.items);
      previous.to = current.to;
      clusters.splice(index, 1);
      fit(previous);
    }
    return clusters;
  };
  return {
    input: cluster(marks.inputs.map((input) => ({ ...input, at: input.start }))),
    moments: cluster(
      marks.moments
        .map((moment) => ({ ...moment, at: moment.time, label: String(moment.number) }))
        .toSorted((a, b) => a.at - b.at),
    ),
  };
}

// The labels and call rows of the last frame each recording scope drew at, so a draw
// that changes only the playhead or the selection lays out nothing.
const laidOut = new WeakMap<TimelineMarks, { key: string; labels: Labels }>();
const labelsOf = (marks: TimelineMarks, scale: Scale, font: string) => {
  if (!scale.width || !font) return NO_LABELS;
  const key = `${scale.zoom}:${scale.width}:${font}`;
  const hit = laidOut.get(marks);
  if (hit?.key === key) return hit.labels;
  const labels = layoutLabels(marks, scale, font);
  laidOut.set(marks, { key, labels });
  return labels;
};
// Rows depend only on the recording, so they are shared by every draw of its marks.
const rowsOf = new WeakMap<TimelineMarks, Map<string, number>>();
const callRows = (marks: TimelineMarks) => {
  let rows = rowsOf.get(marks);
  if (!rows) {
    rows = assignRows(
      marks.calls,
      (call) => call.start,
      (call) => call.end,
    );
    rowsOf.set(marks, rows);
  }
  return rows;
};

// A label may run until the next label in its lane begins.
function labelRoom(
  clusters: readonly LabelCluster[],
  index: number,
  cluster: LabelCluster,
) {
  if (cluster.flip) {
    const previous = clusters[index - 1];
    if (!previous) return "none";
    const previousEnd = previous.flip ? previous.x : previous.x + previous.width;
    return layoutPx(Math.max(12, cluster.x - previousEnd - LABEL_GAP));
  }
  const next = clusters[index + 1];
  if (!next) return "none";
  const nextStart = next.flip ? next.x - next.width : next.x;
  return layoutPx(Math.max(12, nextStart - cluster.x - LABEL_GAP));
}

// Drawing ------------------------------------------------------------------------

/** What `Timeline` draws: the scope's marks, the playhead `time`, the window, the
 *  selected capture and its call, with the capture's own time (`at`), which marks the
 *  calls under way there, the numbers of the moments it stands on, comma-joined, and
 *  whether the timeline is quoted, which takes no input. */
export type TimelineProps = {
  readonly marks: TimelineMarks;
  readonly time: number;
  readonly frame: TimelineFrame;
  readonly quoted: boolean;
  readonly action: string | null;
  readonly capture: string | null;
  readonly at: number;
  readonly moments: string;
};

const fractionOf = (marks: TimelineMarks) => (value: number) =>
  String(fraction(marks.duration, value));
const lengthOf = (marks: TimelineMarks) => (start: number, end: number) =>
  String(Math.max(0, fraction(marks.duration, end) - fraction(marks.duration, start)));

// Each name in a label is its own mark's target; a count zooms to its marks.
function labelWords<Msg>(
  h: Html.H<Msg>,
  cluster: LabelCluster,
  current: (id: string) => boolean,
) {
  const word = (item: LabelItem) =>
    h.span
      .class("lf-trace-word")
      .attr("data-lf-word", item.id)
      .attr("data-lf-current", current(item.id) ? "" : undefined)
      .children(item.label);
  if (!cluster.compact)
    return cluster.items.flatMap((item, index) =>
      index ? [" ", word(item)] : [word(item)],
    );
  const rest = cluster.items.slice(1);
  return [
    word(cluster.items[0]),
    " ",
    h.span
      .class("lf-trace-more")
      .attrs({
        "data-lf-more": "",
        "data-lf-current": rest.some((item) => current(item.id)) ? "" : undefined,
      })
      .children(`+${rest.length}`),
  ];
}

// The lane names, which only the recording's lanes change.
function LaneNames<Msg>(h: Html.H<Msg>, marks: TimelineMarks) {
  const callRowCount = 1 + Math.max(0, ...callRows(marks).values());
  const lanes: [lane: string, name: string, about: string][] = [];
  if (marks.moments.length)
    lanes.push(["moments", "Moments", "Authored results, at their capture times"]);
  if (marks.inputs.length)
    lanes.push([
      "input",
      "Input",
      "Each bar is the recorded input call; its notch is the Action checkpoint, taken just before the input is sent. Key-down and hold times are not recorded.",
    ]);
  if (marks.calls.length)
    lanes.push(["calls", "Calls", "Other recorded calls, start to end"]);
  lanes.push([
    "captures",
    "Captures",
    "Dark ticks have an image; light ticks are checkpoints without one",
  ]);
  return h.div
    .class("lf-trace-lane-names")
    .attr("aria-hidden", "true")
    .children(
      h.span.class("lf-trace-lane-name lf-trace-lane-name-ruler"),
      lanes.map(([lane, name, about]) =>
        h.span
          .key(lane)
          .class(`lf-trace-lane-name lf-trace-lane-name-${lane}`)
          .attr("title", about)
          .attr("style", `--lf-trace-rows: ${lane === "calls" ? callRowCount : 1}`)
          .children(name),
      ),
    );
}

// The ruler's ticks or the gridlines, near the window the timeline shows, so deep zoom
// stays cheap.
function AxisMarks<Msg>(
  h: Html.H<Msg>,
  part: "ruler" | "grid",
  duration: number,
  zoom: number,
  start: number,
  width: number,
) {
  const scale = { duration, zoom, width };
  const left = leftOf(scale, start);
  const axis = width
    ? axisMarks(
        pxToTime(scale, left - TICK_SPACING),
        pxToTime(scale, left + width + TICK_SPACING),
        duration,
        pxPerMs(scale),
      )
    : { ruler: [], grid: [] };
  return h.div
    .class(part === "ruler" ? "lf-trace-ruler" : "lf-trace-grid")
    .attr("aria-hidden", part === "grid" ? "true" : undefined)
    .children(
      axis[part].map((mark) =>
        h.span
          .key(mark.key)
          .class(mark.class)
          .attrs({
            "data-lf-major": mark.major ? "" : undefined,
            "data-lf-flip": mark.flip ? "" : undefined,
            style: `--lf-axis-at: ${mark.at}`,
          })
          .children(mark.label ?? ""),
      ),
    );
}

function MomentsLane<Msg>(
  h: Html.H<Msg>,
  _moments: TimelineMarks["moments"],
  marks: TimelineMarks,
  zoom: number,
  width: number,
  font: string,
  current: string,
) {
  const labels = labelsOf(marks, { duration: marks.duration, zoom, width }, font);
  const shown = new Set(current ? current.split(",") : []);
  const at = fractionOf(marks);
  return h.div.class("lf-trace-lane lf-trace-lane-moments").children(
    labels.moments.map((cluster, index) =>
      h.span
        .key(`moment-${index}`)
        .class("lf-trace-moment-pin lf-on-axis")
        .attrs({
          "data-lf-flip": cluster.flip ? "" : undefined,
          "data-lf-pick": "moments",
          "data-lf-id": cluster.items[0].id,
          "data-lf-cluster": String(index),
          "data-lf-current": cluster.items.some((item) => shown.has(item.id))
            ? ""
            : undefined,
          style: `--lf-axis-at: ${at(cluster.items[0].at)}; max-inline-size: ${labelRoom(labels.moments, index, cluster)}`,
        })
        .children(
          h.span
            .class("lf-trace-moment-flag")
            .children(labelWords(h, cluster, (id) => shown.has(id))),
        ),
    ),
  );
}

// The calls under way at the capture's own time stand out.
const under = (bar: Bar, time: number) => bar.start <= time && time <= bar.end;

function InputLane<Msg>(
  h: Html.H<Msg>,
  inputs: TimelineMarks["inputs"],
  marks: TimelineMarks,
  zoom: number,
  width: number,
  font: string,
  action: string | null,
  time: number,
) {
  const labels = labelsOf(marks, { duration: marks.duration, zoom, width }, font);
  const at = fractionOf(marks);
  const length = lengthOf(marks);
  return h.div.class("lf-trace-lane lf-trace-lane-input").children(
    labels.input.map((cluster, index) =>
      h.span
        .key(`label-${index}`)
        .class("lf-trace-input-label lf-on-axis")
        .attrs({
          "data-lf-flip": cluster.flip ? "" : undefined,
          "data-lf-pick": "input",
          "data-lf-id": cluster.items[0].id,
          "data-lf-cluster": String(index),
          style: `--lf-axis-at: ${at(cluster.items[0].at)}; max-inline-size: ${labelRoom(labels.input, index, cluster)}`,
        })
        .children(labelWords(h, cluster, (id) => id === action)),
    ),
    inputs.flatMap((input) =>
      input.send === null
        ? []
        : [
            h.span
              .key(`send-${input.id}`)
              .class("lf-trace-input-send lf-on-axis")
              .attrs({
                "data-lf-pick": "input",
                "data-lf-id": input.id,
                "data-lf-current": input.id === action ? "" : undefined,
                style: `--lf-axis-at: ${at(input.send)}`,
              }),
          ],
    ),
    inputs.map((input) =>
      h.span
        .key(`bar-${input.id}`)
        .class("lf-trace-bar lf-trace-input-bar lf-on-axis")
        .attrs({
          "data-lf-pick": "input",
          "data-lf-id": input.id,
          "data-lf-current": input.id === action ? "" : undefined,
          "data-lf-active": under(input, time) ? "" : undefined,
          style: `--lf-axis-at: ${at(input.start)}; --d: ${length(input.start, input.end)}`,
        }),
    ),
  );
}

function CallsLane<Msg>(
  h: Html.H<Msg>,
  calls: TimelineMarks["calls"],
  marks: TimelineMarks,
  action: string | null,
  time: number,
) {
  const rows = callRows(marks);
  const at = fractionOf(marks);
  const length = lengthOf(marks);
  return h.div
    .class("lf-trace-lane lf-trace-lane-calls")
    .attr("style", `--lf-trace-rows: ${1 + Math.max(0, ...rows.values())}`)
    .children(
      calls.map((call) =>
        h.span
          .key(call.id)
          .class("lf-trace-bar lf-trace-call-bar lf-on-axis")
          .attrs({
            "data-lf-pick": "calls",
            "data-lf-id": call.id,
            "data-lf-current": call.id === action ? "" : undefined,
            "data-lf-active": under(call, time) ? "" : undefined,
            "data-lf-error": call.error ? "" : undefined,
            style: `--lf-axis-at: ${at(call.start)}; --d: ${length(call.start, call.end)}; --row: ${rows.get(call.id) ?? 0}`,
          })
          .children(h.span.class("lf-trace-call-name").children(call.label)),
      ),
    );
}

function CapturesLane<Msg>(
  h: Html.H<Msg>,
  captures: TimelineMarks["captures"],
  marks: TimelineMarks,
  capture: string | null,
) {
  const at = fractionOf(marks);
  return h.div.class("lf-trace-lane lf-trace-lane-captures").children(
    captures.map((mark) =>
      h.span
        .key(mark.id)
        .class("lf-trace-capture lf-on-axis")
        .attrs({
          "data-lf-image": mark.image ? "" : undefined,
          "data-lf-current": mark.id === capture ? "" : undefined,
          style: `--lf-axis-at: ${at(mark.time)}`,
        }),
    ),
  );
}

/** The timeline's box and everything in it, with the Mounts on its scroller and its
 *  overview; the owner adds its own attributes. Its lanes and ruler are drawn again only when what
 *  they show changes, so a playhead moving between captures redraws the playhead
 *  alone. `h.lazy` tells its calls apart by their first argument, so each lane's
 *  comes first: the marks it draws. */
export function Timeline<Msg>(h: Html.H<Msg | TimelineEvent>, props: TimelineProps) {
  const { marks, time, frame, quoted, action, capture, moments } = props;
  const { zoom, start, width, font } = frame;
  const at = fractionOf(marks);
  return h.div
    .class("lf-trace-timeline")
    .attr("style", `--lf-trace-zoom: ${zoom}`)
    .children(
      h.lazy(LaneNames, marks),
      // The scroller's own Mount follows the window, so it holds its scroll edges from a
      // part's layer beside that Mount.
      ReadingRegions(h, {
        key: "scroller",
        view: (regions) =>
          regions
            .region(h.div, { name: "" })
            .class("lf-trace-scroller")
            .onMount(FollowTimeline({ marks, zoom, start, width, font, quoted }))
            .children(
              // A different recording, scope or time scale is a new drawing: its marks are
              // replaced rather than carried to new positions.
              h.div
                .key(marks.signature)
                .class("lf-trace-track")
                .attr("style", `--lf-axis-edge: ${EDGE}px`)
                .children(
                  h.lazy(AxisMarks, "ruler", marks.duration, zoom, start, width),
                  h.lazy(AxisMarks, "grid", marks.duration, zoom, start, width),
                  marks.moments.length
                    ? h.lazy(
                        MomentsLane,
                        marks.moments,
                        marks,
                        zoom,
                        width,
                        font,
                        moments,
                      )
                    : null,
                  marks.inputs.length
                    ? h.lazy(
                        InputLane,
                        marks.inputs,
                        marks,
                        zoom,
                        width,
                        font,
                        action,
                        props.at,
                      )
                    : null,
                  marks.calls.length
                    ? h.lazy(CallsLane, marks.calls, marks, action, props.at)
                    : null,
                  h.lazy(CapturesLane, marks.captures, marks, capture),
                  h.div
                    .class("lf-trace-playhead lf-on-axis")
                    .attr("aria-hidden", "true")
                    .attr("style", `--lf-axis-at: ${at(time)}`)
                    .children(
                      h.span
                        .class("lf-trace-playhead-handle")
                        .attr(
                          "title",
                          quoted
                            ? "Selected recorded time"
                            : "Drag to scrub the recording",
                        ),
                    ),
                ),
            ),
      }),
      h.div
        .class("lf-trace-overview")
        .pipe((overview) =>
          zoom > 1 && !quoted ? overview.onMount(PanOverview()) : overview,
        )
        .attrs({
          "data-lf-zoomed": zoom > 1 ? "" : undefined,
          style: `--lf-trace-time: ${at(time)}`,
        })
        .attr("title", "Whole recording; drag to move the zoomed window")
        .children(
          h.span.class("lf-trace-overview-window"),
          h.span.class("lf-trace-overview-time"),
        ),
    );
}

// Gestures -------------------------------------------------------------------------

/** The overview's Mount, issued while the window shows part of the recording and takes
 *  input: a drag on the overview of the whole recording says where along it the pointer
 *  stands (`PannedOverview`), and the owner moves the window there (`panned`). */
const PanOverview = Mount.makeStream(
  "PanTimelineOverview",
  {},
  (overview: HTMLElement) =>
    listenEvents<TimelineEvent>((send, signal) => {
      const pan = (moved: PointerEvent) => {
        const box = overview.getBoundingClientRect();
        send(
          TimelineEvent.PannedOverview({ at: (moved.clientX - box.left) / box.width }),
        );
      };
      overview.addEventListener(
        "pointerdown",
        (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          overview.setPointerCapture(event.pointerId);
          pan(event);
          const end = () => {
            overview.removeEventListener("pointermove", pan);
            overview.removeEventListener("pointerup", end);
            overview.removeEventListener("pointercancel", end);
          };
          overview.addEventListener("pointermove", pan);
          overview.addEventListener("pointerup", end);
          overview.addEventListener("pointercancel", end);
        },
        { signal },
      );
    }),
);

/** The timeline's Mount, on the track's scroller: it scrolls the track to the window's
 *  left time once each draw commits, measures the track, and says what the reader did
 *  on it. A scrub holds the page still from the scroller (`lf-hold`). A quoted
 *  timeline takes no input. */
const FollowTimeline = Mount.makeStream(
  "FollowTimeline",
  {
    args: {
      marks: TimelineMarksSchema,
      zoom: Schema.Number,
      start: Schema.Number,
      width: Schema.Number,
      font: Schema.String,
      quoted: Schema.Boolean,
    },
  },
  (node: HTMLElement, initial, changes) =>
    Stream.callback<TimelineEvent>((queue) =>
      Effect.gen(function* () {
        const send = (event: TimelineEvent) => Queue.offerUnsafe(queue, event);
        let args = initial;
        // The width and font last reported, the offset a scroll of ours goes to, the
        // pointer a scrub follows, and where a finger landed.
        let width = -1;
        let font = "";
        let expected: number | null = null;
        let scrubbing: number | null = null;
        let release: (() => void) | null = null;
        let touched: { target: Element; clientX: number } | null = null;
        const scale = () => ({
          duration: args.marks.duration,
          zoom: args.zoom,
          width: node.clientWidth,
        });
        const trackX = (clientX: number) =>
          clientX - node.getBoundingClientRect().left + node.scrollLeft;
        const eventTime = (clientX: number) => pxToTime(scale(), trackX(clientX));
        const measureBox = () => {
          const at = node.clientWidth;
          if (!at) {
            if (width === 0) return;
            width = 0;
            send(TimelineEvent.MeasuredTimeline({ width: 0, font }));
            return;
          }
          // Labels are set in the track's family at the labels' weight; their box adds
          // padding, a border and the 2px staff.
          const style = getComputedStyle(node);
          const nextFont = `600 ${style.fontSize} ${style.fontFamily}`;
          if (at === width && nextFont === font) return;
          width = at;
          font = nextFont;
          send(TimelineEvent.MeasuredTimeline({ width: at, font: nextFont }));
        };
        const follow = () => {
          if (!node.clientWidth || node.clientWidth !== width) return;
          const max = node.scrollWidth - node.clientWidth;
          const left = Math.round(Math.min(max, leftOf(scale(), args.start)));
          if (left === Math.round(node.scrollLeft)) return;
          expected = left;
          node.scrollTo({ left, behavior: "instant" });
        };

        const scrolled = (event: Event) => {
          if (event.target !== node) return;
          // A clamp from a width change waits for the resize to restore the place.
          if (!width || node.clientWidth !== width) return;
          if (expected !== null && Math.abs(node.scrollLeft - expected) < 1.5) {
            expected = null;
            return;
          }
          send(
            TimelineEvent.PannedTimeline({ start: leftTime(scale(), node.scrollLeft) }),
          );
        };
        const wheel = (event: WheelEvent) => {
          // Pinch arrives as Ctrl+wheel; Cmd+wheel is the macOS mouse equivalent.
          if (!(event.ctrlKey || event.metaKey) || args.quoted) return;
          event.preventDefault();
          send(
            TimelineEvent.ZoomedTimeline({
              factor: Math.exp(-event.deltaY / 200),
              anchor: eventTime(event.clientX),
            }),
          );
        };
        // A press beside a thin mark in its lane still takes that mark, computed from
        // the lane's bars on the current scale without measuring every bar's DOM box.
        const nearMark = (
          target: Element,
          clientX: number,
        ): { lane: "input" | "calls"; id: string } | null => {
          const lane = target.closest(".lf-trace-lane-input")
            ? ("input" as const)
            : target.closest(".lf-trace-lane-calls")
              ? ("calls" as const)
              : null;
          if (!lane) return null;
          const current = scale();
          if (!current.width) return null;
          const x = trackX(clientX);
          const bars = lane === "input" ? args.marks.inputs : args.marks.calls;
          let best: string | null = null;
          let distance = 8;
          for (const bar of bars) {
            const left = timeToPx(current, bar.start);
            const right = Math.max(left + 2, timeToPx(current, bar.end));
            const away = Math.max(left - x, x - right, 0);
            if (away < distance) [best, distance] = [bar.id, away];
          }
          return best === null ? null : { lane, id: best };
        };
        const clusterOf = (
          pick: Element,
          lane: "input" | "moments",
        ): LabelCluster | null => {
          const raw = pick.getAttribute("data-lf-cluster");
          if (raw === null) return null;
          const labels = labelsOf(
            args.marks,
            { duration: args.marks.duration, zoom: args.zoom, width: args.width },
            args.font,
          );
          return labels[lane][Number(raw)] ?? null;
        };
        const tipFor = (mark: Element): Tip | null => {
          const pick = mark.closest("[data-lf-pick]");
          const lane = pick?.getAttribute("data-lf-pick");
          if (!pick || (lane !== "input" && lane !== "moments" && lane !== "calls"))
            return null;
          if (mark.hasAttribute("data-lf-more")) {
            if (lane === "calls") return null;
            const cluster = clusterOf(pick, lane);
            return cluster ? moreTip(cluster, lane) : null;
          }
          const word = mark.getAttribute("data-lf-word");
          if (word !== null) return markTips(args.marks)[lane].get(word) ?? null;
          if (lane !== "calls" && pick.hasAttribute("data-lf-cluster")) {
            const cluster = clusterOf(pick, lane);
            return cluster
              ? clusterTip(cluster.items, lane === "moments" ? "moments" : "inputs")
              : null;
          }
          const id = pick.getAttribute("data-lf-id");
          return id !== null ? (markTips(args.marks)[lane].get(id) ?? null) : null;
        };
        // Chrome adjusts a tap's target, and its pointer and click events, toward a
        // nearby larger target such as the label above a thin bar. The touch point is
        // where the finger landed, so the tap acts on the element under it.
        const landed = (event: TouchEvent) => {
          const touch = event.touches[0];
          if (!touch || event.touches.length > 1) {
            touched = null;
            return;
          }
          const target = document.elementFromPoint(touch.clientX, touch.clientY);
          touched =
            target && node.contains(target) ? { target, clientX: touch.clientX } : null;
        };
        const endScrub = () => {
          scrubbing = null;
          release?.();
          release = null;
        };
        const pressed = (event: PointerEvent) => {
          if (args.quoted || event.button !== 0) return;
          const target = event.target;
          if (!(target instanceof Element)) return;
          const track = target.closest<HTMLElement>(".lf-trace-track");
          if (!track) return;
          const handle = target.closest(".lf-trace-playhead-handle");
          // A finger pans the track natively; only the handle scrubs under touch.
          if (event.pointerType === "touch" && !handle) return;
          if (
            !handle &&
            (target.closest("[data-lf-pick]") || nearMark(target, event.clientX))
          )
            return;
          event.preventDefault();
          track.setPointerCapture(event.pointerId);
          scrubbing = event.pointerId;
          // The user holds the recording until the pointer lets go, so no revision or
          // undo replaces it under a scrub.
          release = hold(node);
          // Each position the pointer reaches seeks once.
          let at = event.clientX;
          const seek = (x: number) =>
            send(TimelineEvent.SeekedTimeline({ time: eventTime((at = x)) }));
          seek(at);
          const moved = (move: PointerEvent) => {
            if (move.pointerId === scrubbing) seek(move.clientX);
          };
          const ended = (end: PointerEvent) => {
            if (end.pointerId !== scrubbing) return;
            track.removeEventListener("pointermove", moved);
            track.removeEventListener("pointerup", ended);
            track.removeEventListener("pointercancel", ended);
            if (end.clientX !== at) seek(end.clientX);
            endScrub();
          };
          track.addEventListener("pointermove", moved);
          track.addEventListener("pointerup", ended);
          track.addEventListener("pointercancel", ended);
        };
        const tapped = (event: MouseEvent) => {
          if (args.quoted) return;
          if (
            !(event.target instanceof Element) ||
            !event.target.closest(".lf-trace-track")
          )
            return;
          // A mouse's press on the track scrubbed at pointerdown, so its click is the
          // track's too.
          event.preventDefault();
          const pointerType = event instanceof PointerEvent ? event.pointerType : "";
          const touch = pointerType === "touch" ? touched : null;
          touched = null;
          const target = touch?.target ?? event.target;
          const clientX = touch?.clientX ?? event.clientX;
          const time = eventTime(clientX);
          const pick = target.closest("[data-lf-pick]");
          if (pick) {
            const lane = pick.getAttribute("data-lf-pick");
            if (lane !== "input" && lane !== "moments" && lane !== "calls") return;
            if (lane !== "calls" && target.closest("[data-lf-more]")) {
              const cluster = clusterOf(pick, lane);
              const gap = cluster ? clusterGap(cluster) : Infinity;
              if (cluster?.spread && Number.isFinite(gap)) {
                send(
                  TimelineEvent.SeparatedMarks({
                    from: cluster.from,
                    to: cluster.to,
                    gap,
                  }),
                );
                return;
              }
            }
            const id =
              target.closest("[data-lf-word]")?.getAttribute("data-lf-word") ??
              pick.getAttribute("data-lf-id");
            if (id !== null) send(TimelineEvent.PickedMark({ lane, id, time }));
            return;
          }
          const near = nearMark(target, clientX);
          if (near) {
            send(TimelineEvent.PickedMark({ lane: near.lane, id: near.id, time }));
            return;
          }
          // A mouse press already scrubbed; a tap seeks once.
          if (pointerType === "touch" || event.detail === 0)
            send(TimelineEvent.SeekedTimeline({ time }));
        };

        const lifetime = new AbortController();
        const { signal } = lifetime;
        node.addEventListener("scroll", scrolled, { capture: true, signal });
        node.addEventListener("wheel", wheel, { passive: false, signal });
        node.addEventListener("touchstart", landed, { passive: true, signal });
        node.addEventListener("pointerdown", pressed, { signal });
        node.addEventListener("click", tapped, { signal });
        const off = () => send(TimelineEvent.PointedMark({ tip: null }));
        node.addEventListener(
          "pointerover",
          (event) => {
            if (event.pointerType === "touch") return;
            const mark =
              event.target instanceof Element
                ? event.target.closest("[data-lf-word], [data-lf-more], [data-lf-pick]")
                : null;
            const lane = mark?.closest(".lf-trace-lane");
            const tip = mark ? tipFor(mark) : null;
            if (!mark || !lane || !tip || event.buttons) return off();
            const { x, width } = mark.getBoundingClientRect();
            const { y, height } = lane.getBoundingClientRect();
            send(
              TimelineEvent.PointedMark({
                tip: { ...formatTip(tip), at: { x, y, width, height } },
              }),
            );
          },
          { passive: true, signal },
        );
        for (const type of ["pointerleave", "pointerdown"])
          node.addEventListener(type, off, { passive: true, signal });
        node.addEventListener("scroll", off, { capture: true, passive: true, signal });
        const remeasure = () => {
          measureBox();
          follow();
        };
        document.fonts.addEventListener("loadingdone", remeasure, { signal });
        matchMedia("print").addEventListener("change", remeasure, { signal });
        // A width change rescales the track inside the size delivery, so the window's
        // left time holds before the frame paints; the labels it lays out don't size
        // the scroller.
        const sizes = sizeObserver(remeasure);
        sizes.observe(node);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            lifetime.abort();
            sizes.disconnect();
            endScrub();
          }),
        );
        measureBox();
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            args = next;
            follow();
          }),
        );
      }),
    ),
);
