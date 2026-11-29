/* lf-chart compiles the author's Plot options from its <pre>. The Plot bundle loads
 * when the chart first has a box. Plot draws for that box's width and height, with
 * the legend measured in the page's font. Each redraw restores the reader's point
 * by datum. The component owns the selection and its keyboard, pointer and touch
 * transitions. The surface owns Plot's SVG and the parts Leaf reads from it on demand.
 * A failed drawing shows its diagnostic over its source. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget, Keys } from "/runtime/effect-widget.js";
import { Announce } from "/runtime/widget-services.js";
import { bodyText } from "/runtime/lib/data-body.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { measure } from "/runtime/lib/shown-box.js";
import {
  layoutChanged,
  PREVIEW,
  PREVIEW_ENDED,
  WALK,
} from "/runtime/lib/widget-events.js";
import { ChartDrawing, compile, POINT, pointKey, pointWords } from "./chart-drawing.js";
import { cross, datumOf, datumWords, sayPoint, shapeOf, step } from "./chart-points.js";
import type { Point, PlotBundle } from "./chart-points.js";

const Host = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);
const PointKey = Schema.NullOr(
  Schema.Struct({ series: Schema.Number, n: Schema.Number }),
);
type Key = typeof PointKey.Type;
const samePoint = (a: Key, b: Key) => a?.series === b?.series && a?.n === b?.n;
const firstPoint = { series: 0, n: 0 };
const Points = Schema.Struct({ at: PointKey, place: PointKey, away: PointKey });
const PlotInfo = Schema.Struct({
  revision: Schema.Number,
  axis: Schema.Literals(["x", "y"]),
  series: Schema.Number,
});
const Room = Schema.Struct({ width: Schema.Number, height: Schema.Number });
const Failure = Schema.Struct({ message: Schema.String, source: Schema.String });
const Move = Schema.Literals([
  "previous",
  "next",
  "first",
  "last",
  "previous-series",
  "next-series",
]);
const Message = UiSchema.TaggedEnum({
  Shown: {},
  Measured: Room.fields,
  Prepared: {},
  LegendMeasured: { height: Schema.Number },
  Drawn: { info: PlotInfo, points: Points },
  Failed: Failure.fields,
  Pointed: { point: PointKey },
  PointerLeft: { showing: Schema.Boolean },
  Touched: {},
  Focused: { step: Schema.Boolean },
  Blurred: {},
  PartFocused: { point: PointKey },
  Stepped: { move: Move },
  Landed: { point: PointKey },
  PreviewEnded: { serial: Schema.Number },
  Dismissed: { at: PointKey, presses: Schema.Number, focused: Schema.Boolean },
  Walked: { words: Schema.String },
  Presented: {
    refresh: Schema.Boolean,
    aim: Schema.Boolean,
    left: PointKey,
    walk: PointKey,
  },
});
type Msg = typeof Message.Type;

let plotReady: Promise<PlotBundle> | undefined;
const loadPlot = () => (plotReady ??= import("/vendor/plot.esm.js"));

// The surface's lifetime follows the Mount. Commands find it through the host the
// component received as a prop. It holds Plot and observer resources. Selection is
// supplied by the Mount args, and the preview declaration's serial belongs to Leaf's
// synchronous preview protocol.
type Surface = {
  room: ResizeObserver;
  legend: ResizeObserver;
  first: PromiseWithResolvers<void>;
  prepared?: { bundle: PlotBundle; body: Function; source: string };
  pending?: ChartDrawing;
  drawing?: ChartDrawing;
  asked: boolean;
  declared: object | null;
  serial: number;
  firstMeasurement: boolean;
};
const surfaces = new WeakMap<HTMLElement, Surface>();
// The same authored element can leave the document and return. Its refusal
// still stands. A revision that changes the source replaces the element.
const failures = new WeakMap<HTMLElement, typeof Failure.Type>();
const focusReaders = new WeakMap<Element, (step: boolean) => void>();
let focusReady: Promise<void> | undefined;
const watchChartFocus = () =>
  (focusReady ??= import("/runtime/widget-api.js").then(({ onCurrentLocation }) => {
    onCurrentLocation((node, cause) => {
      if (node) focusReaders.get(node)?.(cause === "step");
    });
  }));

const Prepare = Command.make(
  "PrepareChart",
  { args: { host: Host, hosted: Schema.Boolean } },
  ({ host, hosted }) =>
    Effect.promise(async () => {
      const surface = surfaces.get(host);
      if (!surface) return Component.noop;
      host.dispatchEvent(new PendingTaskEvent(surface.first.promise));
      surface.room.observe(host);
      let source = "";
      try {
        source = bodyText(host);
        const body = compile(source);
        // Only Leaf shows the Tab preview. A plain host has no widget-api module.
        const [bundle] = await Promise.all([
          loadPlot(),
          hosted ? watchChartFocus() : undefined,
        ]);
        if (surfaces.get(host) !== surface) return Component.noop;
        surface.prepared = { bundle, body, source };
        return Message.Prepared();
      } catch (error) {
        return failed(host, error, source);
      }
    }),
);

function failed(host: HTMLElement, error: unknown, source: string) {
  const failure = { message: describeFailure(error), source };
  failures.set(host, failure);
  reportFailure(host, error);
  // A failed redraw releases the chart's height. Do that outside size delivery.
  return new Promise<Msg>((resolve) =>
    nextRender(() => resolve(Message.Failed(failure))),
  );
}

const DrawPlot = Command.make(
  "DrawChart",
  {
    args: {
      host: Host,
      width: Schema.Number,
      height: Schema.Number,
      revision: Schema.Number,
      points: Points,
    },
  },
  ({ host, width, height, revision, points }) =>
    Effect.suspend((): Effect.Effect<Msg | Component.Noop> => {
      const surface = surfaces.get(host);
      const prepared = surface?.prepared;
      if (!surface || !prepared || failures.has(host))
        return Effect.succeed(Component.noop);
      try {
        const { bundle, body } = prepared;
        const before = surface.drawing;
        const next = new ChartDrawing(bundle, body, width, height);
        const again = (key: Key) => {
          const point = before?.point(key);
          return point ? pointKey(next.datum(POINT + datumOf(point))) : null;
        };
        surface.pending = next;
        const { axis, series } = next.reading;
        return Effect.succeed(
          Message.Drawn({
            info: { revision, axis, series: series.length },
            points: {
              at: again(points.at),
              place: again(points.place),
              away: again(points.away),
            },
          }),
        );
      } catch (error) {
        return Effect.promise(() => failed(host, error, prepared.source));
      }
    }),
);

const StepPoint = Command.make(
  "StepChartPoint",
  { args: { host: Host, from: PointKey, move: Move } },
  ({ host, from, move }) =>
    Effect.sync(() => {
      const drawing = surfaces.get(host)?.drawing;
      if (!drawing) return Component.noop;
      const { reading } = drawing;
      const point = drawing.point(from);
      const next =
        move === "previous-series" || move === "next-series"
          ? cross(reading, point, move === "previous-series" ? -1 : 1)
          : step(reading, point, move === "previous" ? -1 : move === "next" ? 1 : move);
      return Message.Landed({ point: pointKey(next) });
    }),
);

const FinishPreview = Command.make(
  "FinishChartPreview",
  { args: { host: Host, at: PointKey, presses: Schema.Number, serial: Schema.Number } },
  ({ host, at, presses, serial }) =>
    Effect.callback<Msg | Component.Noop>((resume) => {
      const frame = nextRender(() => {
        const surface = surfaces.get(host);
        resume(
          Effect.succeed(
            surface?.serial === serial && !surface.declared
              ? Message.Dismissed({ at, presses, focused: host.matches(":focus") })
              : Component.noop,
          ),
        );
      });
      return Effect.sync(() => cancelRender(frame));
    }),
);

const SpeakPoint = Command.make(
  "SpeakChartPoint",
  {
    args: {
      host: Host,
      refresh: Schema.Boolean,
      aim: Schema.Boolean,
      left: PointKey,
      walk: PointKey,
    },
  },
  ({ host, refresh, aim, left, walk }) =>
    Effect.sync(() => {
      const drawing = surfaces.get(host)?.drawing;
      const stop = (point: Point) =>
        drawing && (shapeOf(drawing.reading, point) ?? drawing.nodes.svg);
      const leftPoint = drawing?.point(left);
      if (leftPoint)
        stop(leftPoint)?.dispatchEvent(
          new CustomEvent(WALK, { bubbles: true, composed: true }),
        );
      if (refresh)
        host.dispatchEvent(
          new CustomEvent(PREVIEW, { bubbles: true, composed: true, detail: { aim } }),
        );
      const landed = drawing?.point(walk);
      if (drawing && landed) {
        const series = drawing.reading.series[landed.series] ?? [];
        const position = landed.n + 1;
        const total = series.length;
        const end = (point: Point | undefined) =>
          point && drawing.part(POINT + datumOf(point), () => point)?.element;
        stop(landed)?.dispatchEvent(
          new CustomEvent(WALK, {
            bubbles: true,
            composed: true,
            detail: {
              noun: "Point",
              position,
              total,
              list: [end(series[0]), end(series.at(-1))],
            },
          }),
        );
        return Message.Walked({
          words: [pointWords(landed), `Point ${position} of ${total}`]
            .filter(Boolean)
            .join(", "),
        });
      }
      return Component.noop;
    }),
);

const Presentation = {
  host: Host,
  hosted: Schema.Boolean,
  revision: Schema.Number,
  at: PointKey,
  away: PointKey,
  walked: PointKey,
  steps: Schema.Number,
  aim: Schema.Boolean,
  failed: Schema.Boolean,
};

const ChartSurface = Mount.makeStream(
  "ChartSurface",
  { args: Presentation },
  (node: HTMLDivElement, initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const { host } = initial;
        const controller = new AbortController();
        const { signal } = controller;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        let shown = initial;
        let firstFrame = 0;
        let measureFrame = 0;
        if (initial.failed) keeps(host, "data-lf-failed", "");

        const room = sizeObserver(([entry]) => {
          const box = entry?.contentRect;
          if (!box?.width) return;
          const message = Message.Measured({
            width: Math.round(box.width),
            height: box.height,
          });
          // Releasing the reserved host height or showing a failure can move the box
          // being observed. The first draw therefore starts outside size delivery.
          if (!surface.firstMeasurement) {
            cancelRender(firstFrame);
            firstFrame = nextRender(() => {
              surface.firstMeasurement = true;
              send(message);
            });
          } else send(message);
        });
        const legend = sizeObserver(([entry]) => {
          const drawing = surface.drawing;
          const height = entry?.contentRect.height;
          if (!drawing || !height) return;
          const extra = Math.max(0, Math.round(height - drawing.plotHeight));
          send(Message.LegendMeasured({ height: extra }));
        });
        const surface: Surface = {
          room,
          legend,
          first: Promise.withResolvers(),
          asked: false,
          declared: null,
          serial: 0,
          firstMeasurement: false,
        };
        surfaces.set(host, surface);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            controller.abort();
            room.disconnect();
            legend.disconnect();
            cancelRender(firstFrame);
            cancelRender(measureFrame);
            surface.first.resolve();
            if (surfaces.get(host) !== surface) return;
            surfaces.delete(host);
            focusReaders.delete(host);
            host.classList.toggle("lf-rendered", false);
            host.removeAttribute("data-lf-failed");
            host.removeAttribute("tabindex");
          }),
        );

        const leave = () =>
          send(Message.PointerLeft({ showing: surface.declared !== null }));
        const aim = (event: PointerEvent) => {
          if (event.pointerType === "mouse" && event.buttons) return;
          const drawing = surface.drawing;
          if (
            !drawing ||
            !(event.target instanceof Node) ||
            !drawing.nodes.svg.contains(event.target)
          ) {
            leave();
            return;
          }
          send(
            Message.Pointed({
              point: pointKey(drawing.hit(event.clientX, event.clientY)),
            }),
          );
        };
        host.addEventListener("pointermove", aim, { signal, passive: true });
        host.addEventListener(
          "pointerover",
          (event) => {
            if (event.pointerType !== "mouse") aim(event);
          },
          { signal, passive: true },
        );
        host.addEventListener(
          "pointerdown",
          (event) => {
            if (event.pointerType === "touch") send(Message.Touched());
          },
          { signal, passive: true },
        );
        host.addEventListener("pointerleave", leave, { signal });
        const focus = (step: boolean) =>
          queueMicrotask(() => {
            if (!signal.aborted && host.matches(":focus-visible"))
              send(Message.Focused({ step }));
          });
        if (initial.hosted) focusReaders.set(host, focus);
        else host.addEventListener("focus", () => focus(false), { signal });
        host.addEventListener("blur", () => send(Message.Blurred()), { signal });
        host.addEventListener(
          PREVIEW_ENDED,
          (event) => {
            if (
              !(event instanceof CustomEvent) ||
              !surface.declared ||
              event.detail.declared !== surface.declared
            )
              return;
            surface.declared = null;
            send(Message.PreviewEnded({ serial: surface.serial }));
          },
          { signal },
        );

        declare(node, {
          lfPreview: (route) => {
            const drawing = surface.drawing;
            const point = drawing?.point(shown.at);
            const declared =
              point && drawing
                ? { ...sayPoint(point), at: drawing.nodes.dot.getBoundingClientRect() }
                : null;
            if (route) {
              surface.declared = declared;
              surface.serial++;
            }
            return declared;
          },
          lfParts: {
            read: () => [],
            find: (id) => {
              if (!id.startsWith(POINT)) return null;
              surface.asked = true;
              const drawing = surface.drawing;
              return drawing?.part(id, () => {
                const at = drawing.point(shown.at);
                return at && POINT + datumOf(at) === id ? at : drawing.datum(id);
              });
            },
            at: (target) => {
              const drawing = surface.drawing;
              if (!drawing) return null;
              const key =
                target === host && host.matches(":focus")
                  ? shown.at
                  : drawing.nodes.svg.contains(target)
                    ? (shown.at ?? shown.away)
                    : null;
              const point = drawing.point(key);
              return point ? drawing.partAt(point) : null;
            },
            focus: (id) => {
              const point = surface.drawing?.datum(id);
              if (point) send(Message.PartFocused({ point: pointKey(point) }));
            },
            label: (id) =>
              id.startsWith(POINT) ? datumWords(id.slice(POINT.length)) : null,
          },
        });

        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => {
            const before = shown;
            shown = next;
            const replaced = next.revision !== before.revision;
            if (next.failed) {
              room.disconnect();
              legend.disconnect();
              delete surface.pending;
              delete surface.drawing;
              node.replaceChildren();
              host.classList.toggle("lf-rendered", false);
              keeps(host, "data-lf-failed", "");
              keeps(host, "tabindex", null);
              if (surface.asked) layoutChanged(host);
              surface.first.resolve();
            } else if (replaced && surface.pending) {
              const drawing = surface.pending;
              delete surface.pending;
              surface.drawing = drawing;
              node.replaceChildren(drawing.nodes.built);
              keeps(host, "tabindex", drawing.reading.series.length ? "0" : null);
              legend.disconnect();
              const hasLegend = drawing.nodes.built !== drawing.nodes.svg;
              if (!hasLegend) {
                host.classList.toggle("lf-rendered", true);
                surface.first.resolve();
              }
              if (hasLegend || surface.asked)
                nextRender(() => {
                  if (signal.aborted || surface.drawing !== drawing) return;
                  // A commit can run in a microtask during ResizeObserver delivery.
                  // Observe the replacement once its delivery is over.
                  if (hasLegend) legend.observe(drawing.nodes.built);
                  if (surface.asked) layoutChanged(host);
                });
            }
            const drawing = surface.drawing;
            drawing?.present(drawing.point(next.at), drawing.point(next.away));
            const refresh =
              (replaced && before.at !== null) || !samePoint(before.at, next.at);
            const stepped = before.steps !== next.steps;
            const left =
              !replaced && !stepped && next.walked === null ? before.walked : null;
            if (refresh || stepped || left)
              send(
                Message.Presented({
                  refresh,
                  aim: refresh && next.aim,
                  left,
                  walk: stepped ? next.walked : null,
                }),
              );
          }),
        ).pipe(Effect.forkScoped);

        // Let light-DOM roots commit before the first geometry read. Measuring
        // in each mount would lay out the page after each root inserts its box.
        if (!initial.failed)
          measureFrame = nextRender(() =>
            measure(host, () => {
              if (!signal.aborted) send(Message.Shown());
            }),
          );
      }),
    ),
);

const Model = Schema.Struct({
  ...Points.fields,
  room: Schema.NullOr(Room),
  info: Schema.NullOr(PlotInfo),
  ready: Schema.Boolean,
  legend: Schema.Number,
  failure: Schema.NullOr(Failure),
  by: Schema.Literals(["pointer", "focus", "key"]),
  over: Schema.Boolean,
  presses: Schema.Number,
  aim: Schema.Boolean,
  walked: PointKey,
  steps: Schema.Number,
});
type Model = typeof Model.Type;

function choose(model: Model, at: Key, by: Model["by"], aim = false): Model {
  if (samePoint(model.at, at)) return model.by === by ? model : { ...model, by };
  return { ...model, at, by, aim: aim && at !== null, walked: null };
}

const rows = (info: typeof PlotInfo.Type | null) => {
  if (!info?.series) return [];
  const [back, ahead, before, after]: [string, string, string, string] =
    info.axis === "y"
      ? ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]
      : ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  const moves: Array<[typeof Move.Type, string, string]> = [
    ["previous", "Previous point", back],
    ["next", "Next point", ahead],
    ["first", "First point", "Home"],
    ["last", "Last point", "End"],
  ];
  if (info.series > 1)
    moves.push(
      ["previous-series", "Previous series", before],
      ["next-series", "Next series", after],
    );
  return moves.map(([move, title, key]) => ({
    id: "chart." + move,
    title,
    keys: [key],
    repeat: key.startsWith("Arrow"),
    message: Message.Stepped({ move }),
  }));
};

function draw(host: HTMLElement, model: Model, room: typeof Room.Type, legend: number) {
  return DrawPlot.make({
    host,
    width: room.width,
    height: room.height - legend,
    revision: (model.info?.revision ?? 0) + 1,
    points: { at: model.at, place: model.place, away: model.away },
  });
}

const LegendSettled = Command.make(
  "SettleChartLegend",
  { args: { host: Host } },
  ({ host }) =>
    Effect.sync(() => {
      const surface = surfaces.get(host);
      if (surface)
        nextRender(() => {
          if (surfaces.get(host) !== surface || failures.has(host)) return;
          host.classList.toggle("lf-rendered", true);
          surface.first.resolve();
        });
      return Component.noop;
    }),
);

export const Chart = Html.component({
  name: "Chart",
  props: Schema.Struct({
    host: Host,
    hosted: Schema.Boolean,
    failure: Schema.optional(Failure),
  }),
  model: Model,
  message: Message,
}).make({
  init: ({ props: { failure } }) => ({
    at: null,
    place: null,
    away: null,
    ready: false,
    room: null,
    info: null,
    legend: 0,
    failure: failure ?? null,
    by: "pointer",
    over: false,
    presses: 0,
    aim: false,
    walked: null,
    steps: 0,
  }),
  update: {
    Shown: ($) => $.run(Prepare.make({ host: $.props.host, hosted: $.props.hosted })),
    Measured: ($, { width, height }) => {
      if ($.model.room?.width === width || $.model.failure) return $;
      const room = { width, height: $.model.room?.height ?? height };
      const next = $.evolve({ room });
      return $.model.ready
        ? next.run(draw($.props.host, $.model, room, $.model.legend))
        : next;
    },
    Prepared: ($) => {
      const next = $.evolve({ ready: true });
      return $.model.room
        ? next.run(draw($.props.host, $.model, $.model.room, $.model.legend))
        : next;
    },
    LegendMeasured: ($, { height }) => {
      const { room, legend, failure } = $.model;
      if (!room || failure) return $;
      return height === legend
        ? $.run(LegendSettled.make({ host: $.props.host }))
        : $.evolve({ legend: height }).run(draw($.props.host, $.model, room, height));
    },
    Drawn: ($, { info, points }) =>
      $.evolve({ ...points, info, aim: false, walked: null }),
    Failed: ($, { message, source }) =>
      $.evolve({
        failure: { message, source },
        info: null,
        at: null,
        away: null,
        aim: false,
        walked: null,
      }),
    Pointed: ($, { point }) => {
      const model = $.model.over ? $.model : { ...$.model, over: true };
      return !point || samePoint(point, model.away)
        ? model
        : choose(model.away ? { ...model, away: null } : model, point, "pointer", true);
    },
    PointerLeft: ($, { showing }) => {
      const model = { ...$.model, over: false, away: null };
      return model.by !== "pointer" || showing ? model : choose(model, null, "pointer");
    },
    Touched: ($) => $.evolve({ presses: $.model.presses + 1 }),
    Focused: ($, { step }) => {
      const { at, place, info } = $.model;
      return info?.series
        ? choose($.model, at ?? place ?? firstPoint, "focus", step)
        : $.model;
    },
    Blurred: ($) => {
      const { at, by, over, place } = $.model;
      return choose(
        { ...$.model, place: at && by !== "pointer" ? at : place },
        over ? at : null,
        "pointer",
      );
    },
    PartFocused: ($, { point }) => choose($.model, point, "focus"),
    Stepped: ($, { move }) =>
      $.run(
        StepPoint.make({ host: $.props.host, from: $.model.at ?? $.model.place, move }),
      ),
    Landed: ($, { point }) =>
      $.set({
        ...choose($.model, point, "key", true),
        place: null,
        walked: point,
        steps: $.model.steps + 1,
      }),
    PreviewEnded: ($, { serial }) =>
      $.run(
        FinishPreview.make({
          host: $.props.host,
          at: $.model.at,
          presses: $.model.presses,
          serial,
        }),
      ),
    Dismissed: ($, { at, presses, focused }) => {
      const model = $.model;
      if (!samePoint(model.at, at) || model.presses !== presses) return model;
      return choose(
        {
          ...model,
          place: focused ? at : model.place,
          away: model.over ? at : model.away,
        },
        null,
        "pointer",
      );
    },
    Walked: ($, { words }) => $.run(Announce.make({ words })),
    Presented: ($, { refresh, aim, left, walk }) =>
      $.run(SpeakPoint.make({ host: $.props.host, refresh, aim, left, walk })),
  },
  view: (h, model) => {
    const surface = h.div.children(
      h.div
        .class("lf-chart-drawing")
        .style(model.room ? { blockSize: layoutPx(model.room.height) } : {})
        .attr("hidden", model.failure ? "" : undefined)
        .onMount(
          ChartSurface({
            host: h.props.host,
            hosted: h.props.hosted,
            revision: model.info?.revision ?? 0,
            at: model.at,
            away: model.away,
            walked: model.walked,
            steps: model.steps,
            aim: model.aim,
            failed: model.failure !== null,
          }),
        ),
      model.failure
        ? h.div
            .class("lf-error")
            .children(
              `<lf-chart> failed: ${model.failure.message}`,
              model.failure.source ? h.pre(model.failure.source) : null,
            )
        : null,
    );
    const commands = rows(model.info);
    return commands.length
      ? surface.onMount(Keys({ scope: { title: "On a chart", rows: commands } }))
      : surface;
  },
});

defineWidget("lf-chart", Chart, {
  inputs: (host) => ({
    host,
    // Leaf sets state only on elements with declared verbs or bound inputs.
    hosted: host.ownerDocument.documentElement.hasAttribute("data-lf-interactive"),
    failure: failures.get(host),
  }),
});
