/* A recording's timeline: a ruler, a lane each for its moments, input, other calls and
 * captures, and the playhead, on one time scale. It draws the window of time its owner
 * holds and tells the owner what the user asks of it: a press on a mark picks it, a
 * press or drag elsewhere scrubs, and Ctrl or Cmd with the wheel zooms about the
 * pointer. The track is a native horizontal scroller, so a finger or a wheel pans it. */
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
import { asReadingRegion } from "/runtime/effect-widget.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { hold } from "/runtime/lib/widget-events.js";
import {
  assignRows,
  axisMarks,
  AXIS_EDGE as EDGE,
  AXIS_TICK_SPACING as SPACING,
} from "/runtime/lib/time-axis.js";

type Mark = {
  readonly id: string;
  readonly label: string;
  readonly start: number;
  /** What its tooltip says. */
  readonly name: string;
  readonly detail: readonly string[];
};
type Bar = Mark & { readonly end: number };
export type TimelineMarks = {
  readonly duration: number;
  readonly moments: readonly Mark[];
  readonly input: readonly (Bar & { readonly sent: number | null })[];
  readonly calls: readonly (Bar & { readonly failed: boolean })[];
  readonly captures: readonly {
    readonly id: string;
    readonly start: number;
    readonly image: boolean;
  }[];
};
const Lane = Schema.Literals(["moments", "input", "calls"]);
type Lane = typeof Lane.Type;
const isLane = Schema.is(Lane);
export const PointedMark = Schema.Struct({
  lane: Lane,
  id: Schema.String,
  at: Positioning.Rect,
});
export const TIMELINE_EVENTS = {
  MeasuredTimeline: { width: Schema.Number },
  PannedTimeline: { start: Schema.Number },
  SeekedTimeline: { time: Schema.Number },
  PickedMark: { lane: Lane, id: Schema.String, time: Schema.Number },
  /** Zoomed about `anchor`, a time, or the playhead where none is named. */
  ZoomedTimeline: { factor: Schema.Number, anchor: Schema.NullOr(Schema.Number) },
  PointedMark: { mark: Schema.NullOr(PointedMark) },
};
const Event = UiSchema.TaggedEnum(TIMELINE_EVENTS);
type Event = typeof Event.Type;

/** The window shown: `start` is the time at its left edge, `width` its pixels. */
export type TimelineWindow = {
  readonly duration: number;
  readonly width: number;
  readonly zoom: number;
  readonly start: number;
};
const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));
const spanOf = ({ width, zoom }: TimelineWindow) =>
  Math.max(1, width * zoom - 2 * EDGE);
const pxOf = (view: TimelineWindow, time: number) =>
  EDGE + (time / view.duration) * spanOf(view);
const timeAt = (view: TimelineWindow, px: number) =>
  ((px - EDGE) / spanOf(view)) * view.duration;
const leftOf = (view: TimelineWindow) =>
  clamp(pxOf(view, view.start), 0, view.width * (view.zoom - 1));
const scrolledTo = (view: TimelineWindow, left: number): TimelineWindow => ({
  ...view,
  start: timeAt(view, clamp(left, 0, view.width * (view.zoom - 1))),
});

/** The deepest zoom shows 10 ms, in a track no wider than a browser lays out. */
export const maxZoom = ({ duration, width }: TimelineWindow) =>
  Math.max(1, Math.min(duration / 10, 16e6 / Math.max(1, width)));
export function zoomed(view: TimelineWindow, factor: number, about: number) {
  const next = { ...view, zoom: clamp(view.zoom * factor, 1, maxZoom(view)) };
  const x = clamp(pxOf(view, about) - leftOf(view), 0, view.width);
  return scrolledTo(next, pxOf(next, about) - x);
}
/** The window moved, where `time` is out of it, to stand `time` at `place` of its width. */
export function revealed(view: TimelineWindow, time: number, place: number) {
  const x = pxOf(view, time);
  const from = x - leftOf(view);
  return from < 0 || from > view.width * 0.95
    ? scrolledTo(view, x - view.width * place)
    : view;
}

const on = (duration: number, time: number) => `--lf-axis-at: ${time / duration}`;
const picks = (lane: Lane, { id }: Mark, current: boolean) => ({
  "data-lf-pick": lane,
  "data-lf-id": id,
  "data-lf-current": current ? "" : undefined,
});
/* A mark's words run as far as the next mark in the lane, and show whole or not at all.
 * Where `flips`, the last mark's run back from it if that leaves more room, sharing the
 * gap there with the words before. */
const labels = <Msg>(
  h: Html.H<Msg>,
  lane: Lane,
  marks: readonly Mark[],
  duration: number,
  current: (id: string) => boolean,
  flips: boolean,
) => {
  const last = marks.at(-1)?.start ?? 0;
  const before = last - (marks.at(-2)?.start ?? 0);
  const back = flips && before / 2 > duration - last;
  return marks.map((mark, at) => {
    const flip = back && at === marks.length - 1;
    const room = flip ? before / 2 : (marks[at + 1]?.start ?? duration) - mark.start;
    const shared = back && at === marks.length - 2 ? room / 2 : room;
    return h.span
      .key(`label-${mark.id}`)
      .class("lf-trace-label lf-on-axis")
      .attrs(picks(lane, mark, current(mark.id)))
      .attrs({
        "data-lf-flip": flip ? "" : undefined,
        style: `${on(duration, mark.start)}; --d: ${shared / duration}`,
      })
      .children(h.span.children(mark.label));
  });
};

function MomentsLane<Msg>(
  h: Html.H<Msg>,
  { moments, duration }: TimelineMarks,
  current: string,
) {
  const standing = new Set(current.split(","));
  return h.div.class("lf-trace-lane lf-trace-lane-moments").children(
    moments.map((mark) =>
      h.span
        .key(mark.id)
        .class("lf-trace-moment-pin lf-on-axis")
        .attrs(picks("moments", mark, standing.has(mark.id)))
        .attr("style", on(duration, mark.start)),
    ),
    labels(h, "moments", moments, duration, (id) => standing.has(id), false),
  );
}

const barStyle = (duration: number, { start, end }: Bar) =>
  `${on(duration, start)}; --d: ${(end - start) / duration}`;
function InputLane<Msg>(
  h: Html.H<Msg>,
  { input, duration }: TimelineMarks,
  current: string | null,
) {
  return h.div.class("lf-trace-lane lf-trace-lane-input").children(
    input.flatMap((mark) => {
      const attrs = picks("input", mark, mark.id === current);
      return [
        h.span
          .key(mark.id)
          .class("lf-trace-bar lf-trace-input-bar lf-on-axis")
          .attrs(attrs)
          .attr("style", barStyle(duration, mark)),
        mark.sent === null
          ? null
          : h.span
              .key(`sent-${mark.id}`)
              .class("lf-trace-input-send lf-on-axis")
              .attrs(attrs)
              .attr("style", on(duration, mark.sent)),
      ];
    }),
    labels(h, "input", input, duration, (id) => id === current, true),
  );
}

const rowsOf = ({ calls }: TimelineMarks) =>
  assignRows(
    calls,
    (call) => call.start,
    (call) => call.end,
  );
const rowCount = (rows: ReadonlyMap<string, number>) =>
  `--lf-trace-rows: ${1 + Math.max(0, ...rows.values())}`;
function CallsLane<Msg>(h: Html.H<Msg>, marks: TimelineMarks, current: string | null) {
  const rows = rowsOf(marks);
  return h.div
    .class("lf-trace-lane lf-trace-lane-calls")
    .attr("style", rowCount(rows))
    .children(
      marks.calls.map((mark) =>
        h.span
          .key(mark.id)
          .class("lf-trace-bar lf-trace-call-bar lf-on-axis")
          .attrs(picks("calls", mark, mark.id === current))
          .attrs({
            "data-lf-error": mark.failed ? "" : undefined,
            style: `${barStyle(marks.duration, mark)}; --row: ${rows.get(mark.id)}`,
          })
          .children(h.span.children(mark.label)),
      ),
    );
}

function CapturesLane<Msg>(
  h: Html.H<Msg>,
  { captures, duration }: TimelineMarks,
  current: string | null,
) {
  return h.div.class("lf-trace-lane lf-trace-lane-captures").children(
    captures.map(({ id, start, image }) =>
      h.span
        .key(id)
        .class("lf-trace-capture lf-on-axis")
        .attrs({
          "data-lf-image": image ? "" : undefined,
          "data-lf-current": id === current ? "" : undefined,
          style: on(duration, start),
        }),
    ),
  );
}

function LaneNames<Msg>(h: Html.H<Msg>, marks: TimelineMarks) {
  const lanes = (
    [
      ["moments", "Moments", "Authored results, at their capture times"],
      [
        "input",
        "Input",
        "Each bar is the recorded input call; its notch is the Action checkpoint, taken just before the input is sent. Key-down and hold times are not recorded.",
      ],
      ["calls", "Calls", "Other recorded calls, start to end"],
      [
        "captures",
        "Captures",
        "Dark ticks have an image; light ticks are checkpoints without one",
      ],
    ] as const
  ).filter(([lane]) => marks[lane].length);
  return h.div
    .class("lf-trace-lane-names")
    .attrs({ "aria-hidden": "true", style: rowCount(rowsOf(marks)) })
    .children(
      lanes.map(([lane, name, about]) =>
        h.span.class(`lf-trace-lane-${lane}`).attr("title", about).children(name),
      ),
    );
}

/* The ruler or the gridlines near the window, so deep zoom draws few. */
function AxisMarks<Msg>(
  h: Html.H<Msg>,
  part: "ruler" | "grid",
  duration: number,
  zoom: number,
  start: number,
  width: number,
) {
  const view = { duration, zoom, start, width };
  const left = leftOf(view);
  const marks = width
    ? axisMarks(
        Math.max(0, timeAt(view, left - SPACING)),
        Math.min(duration, timeAt(view, left + width + SPACING)),
        duration,
        spanOf(view) / duration,
      )[part]
    : [];
  return h.div
    .class(`lf-trace-${part}`)
    .attr("aria-hidden", "true")
    .children(
      marks.map((mark) =>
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

/** The timeline with its playhead at `time`, the point `capture` selected and the `call`
 *  and `moments` (their ids, comma-joined) that stand there. */
export function Timeline<Msg>(
  h: Html.H<Msg | Event>,
  {
    marks,
    view,
    time,
    quoted,
    call,
    capture,
    moments,
  }: {
    readonly marks: TimelineMarks;
    readonly view: TimelineWindow;
    readonly time: number;
    readonly quoted: boolean;
    readonly call: string | null;
    readonly capture: string | null;
    readonly moments: string;
  },
) {
  const { duration, zoom, start, width } = view;
  return h.div.class("lf-trace-timeline").children(
    h.lazy(LaneNames, marks),
    h.div
      .pipe(asReadingRegion({ name: "" }))
      .class("lf-trace-scroller")
      .onMount(FollowTimeline({ duration, zoom, start, quoted }))
      .children(
        h.div
          .class("lf-trace-track")
          .attr("style", `--lf-axis-edge: ${EDGE}px; --lf-trace-zoom: ${zoom}`)
          .children(
            h.lazy(AxisMarks, "ruler", duration, zoom, start, width),
            h.lazy(AxisMarks, "grid", duration, zoom, start, width),
            marks.moments.length ? h.lazy(MomentsLane, marks, moments) : null,
            marks.input.length ? h.lazy(InputLane, marks, call) : null,
            marks.calls.length ? h.lazy(CallsLane, marks, call) : null,
            h.lazy(CapturesLane, marks, capture),
            h.div
              .class("lf-trace-playhead lf-on-axis")
              .attrs({ "aria-hidden": "true", style: on(duration, time) })
              .children(h.span.class("lf-trace-playhead-handle")),
          ),
      ),
  );
}

/* Scrolls the track to the window after each draw, and says what the user did on it. */
const FollowTimeline = Mount.makeStream(
  "FollowTimeline",
  {
    args: {
      duration: Schema.Number,
      zoom: Schema.Number,
      start: Schema.Number,
      quoted: Schema.Boolean,
    },
  },
  (node: HTMLElement, initial, changes) =>
    Stream.callback<Event>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const send = (event: Event) => void Queue.offerUnsafe(queue, event);
        let args = initial;
        let width = -1;
        let endScrub = () => {};
        const view = () => ({ ...args, width });
        const settled = () => width > 0 && node.clientWidth === width;
        const follow = () => {
          const left = leftOf(view());
          if (settled() && Math.abs(node.scrollLeft - left) >= 1)
            node.scrollTo({ left, behavior: "instant" });
        };
        const measure = () => {
          if (node.clientWidth !== width) {
            width = node.clientWidth;
            send(Event.MeasuredTimeline({ width }));
          }
          follow();
        };
        const timeOf = (clientX: number) =>
          clamp(
            timeAt(
              view(),
              clientX - node.getBoundingClientRect().left + node.scrollLeft,
            ),
            0,
            args.duration,
          );
        /* The mark under a press, or the nearest in its lane, since many are thin. */
        const markAt = (target: EventTarget | null, x: number) => {
          if (!(target instanceof Element)) return null;
          const direct = target.closest<HTMLElement>("[data-lf-pick]");
          if (direct) return direct;
          let near: HTMLElement | null = null;
          let reach = 8;
          for (const mark of target
            .closest(".lf-trace-lane")
            ?.querySelectorAll<HTMLElement>("[data-lf-pick]") ?? []) {
            const box = mark.getBoundingClientRect();
            const away = Math.max(box.left - x, x - box.right);
            if (away < reach) [near, reach] = [mark, away];
          }
          return near;
        };

        node.addEventListener(
          "scroll",
          () => {
            send(Event.PointedMark({ mark: null }));
            if (settled() && Math.abs(node.scrollLeft - leftOf(view())) >= 1.5)
              send(Event.PannedTimeline({ start: timeAt(view(), node.scrollLeft) }));
          },
          { signal },
        );
        node.addEventListener(
          "wheel",
          (event) => {
            if (!(event.ctrlKey || event.metaKey) || args.quoted) return;
            event.preventDefault();
            send(
              Event.ZoomedTimeline({
                factor: Math.exp(-event.deltaY / 200),
                anchor: timeOf(event.clientX),
              }),
            );
          },
          { passive: false, signal },
        );
        node.addEventListener(
          "pointerdown",
          (event) => {
            send(Event.PointedMark({ mark: null }));
            const { target, pointerId } = event;
            if (args.quoted || event.button !== 0 || !(target instanceof Element))
              return;
            const track = target.closest(".lf-trace-track");
            const handle = target.closest(".lf-trace-playhead-handle");
            if (!track || (!handle && markAt(target, event.clientX))) return;
            // A finger pans the track, so it scrubs by the handle alone.
            if (event.pointerType === "touch" && !handle) return;
            event.preventDefault();
            endScrub();
            const press = new AbortController();
            const release = hold(node);
            endScrub = () => {
              press.abort();
              release();
            };
            const seek = (at: PointerEvent) =>
              send(Event.SeekedTimeline({ time: timeOf(at.clientX) }));
            track.setPointerCapture(pointerId);
            seek(event);
            const listen = (
              type: "pointermove" | "lostpointercapture",
              hear: (at: PointerEvent) => void,
            ) =>
              node.addEventListener(
                type,
                (at) => {
                  if (at.pointerId === pointerId) hear(at);
                },
                { signal: press.signal },
              );
            listen("pointermove", seek);
            listen("lostpointercapture", endScrub);
          },
          { signal },
        );
        node.addEventListener(
          "click",
          (event) => {
            if (args.quoted) return;
            const time = timeOf(event.clientX);
            const { lfPick: lane, lfId: id } =
              markAt(event.target, event.clientX)?.dataset ?? {};
            if (isLane(lane) && id) send(Event.PickedMark({ lane, id, time }));
            else if (event instanceof PointerEvent && event.pointerType === "touch")
              send(Event.SeekedTimeline({ time }));
          },
          { signal },
        );
        node.addEventListener(
          "pointerover",
          (event) => {
            if (event.pointerType === "touch") return;
            const mark = event.buttons ? null : markAt(event.target, event.clientX);
            const { lfPick: lane, lfId: id } = mark?.dataset ?? {};
            if (!mark || !isLane(lane) || !id)
              return send(Event.PointedMark({ mark: null }));
            const { x, width } = mark.getBoundingClientRect();
            const { y, height } = mark
              .closest(".lf-trace-lane")!
              .getBoundingClientRect();
            send(
              Event.PointedMark({ mark: { lane, id, at: { x, y, width, height } } }),
            );
          },
          { signal },
        );
        node.addEventListener(
          "pointerleave",
          () => send(Event.PointedMark({ mark: null })),
          { signal },
        );
        const sizes = sizeObserver(measure);
        sizes.observe(node);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            endScrub();
            sizes.disconnect();
          }),
        );
        measure();
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            args = next;
            follow();
          }),
        );
      }),
    ),
);
