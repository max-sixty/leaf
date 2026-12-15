/* lf-chart compiles the author's Plot options from its <pre>. The Plot bundle loads
 * when the chart first has a box. Plot draws for that box's width and height, with
 * the legend measured in the page's font. Each redraw restores the reader's point
 * by datum. The component owns the selection and its keyboard, pointer and touch
 * transitions. It steps within a series from its lengths. To cross by rendered
 * position or walk Plot's shapes, it names a target in the surface's args. The
 * surface acts on the latest target after commit and reports the result. Equal
 * pending targets coalesce; clearing one after its reply lets the next identical
 * gesture run again. A replacement supersedes a target the surface hasn't acted
 * on. A fresh surface waits for its drawing before it acts on an outstanding
 * target. The surface, a Mount on the box Plot draws in, also owns the parts that
 * Leaf reads from its SVG and hears the pointer over the drawing. Focus is the
 * chart's own element's: a Mount there hears it arrive, and the view hears it leave.
 * A failed drawing shows its diagnostic over its source.
 *
 * Keys and focus name the point they reached to Leaf's aim and comments. A pointer
 * names the datum of a bar or cell it is inside, or else the point the tooltip reads
 * while the pointer is on what Plot drew for it, a dot or an area, filled or not, or
 * within its reach: a circle round its ring and a band along its line, as wide as
 * `--lf-aim-floor` (chart.css). A pointer on an axis, a legend entry or a text the
 * chart draws names that part (chart-drawing.js). Anywhere else in the chart the
 * pointer names the whole chart, and so does `c` after a click there. The tooltip
 * reaches farther, by Plot's pointer rule, so the reader can read a value from
 * anywhere in its column. A comment target with that reach would name a point almost
 * everywhere in the plot, and, since the chart keeps its point while the pointer
 * crosses empty space, everywhere once the pointer had crossed one, leaving no press
 * inside the chart that comments on the whole chart.
 */
import {
  Effect,
  FiberHandle,
  Html,
  ListNavigation,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { Component } from "/vendor/effect-ui.js";
import {
  Announce,
  Busy,
  declare,
  defineWidget,
  drawRoot,
  WalkStop,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { onCurrentLocation } from "/runtime/widget-api.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { measure } from "/runtime/lib/shown-box.js";
import { placedTip } from "/runtime/lib/tooltip.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  AXIS,
  ChartDrawing,
  compile,
  LEGEND,
  POINT,
  pointKey,
  pointWords,
  TEXT,
} from "./chart-drawing.js";
import {
  cross,
  datumOf,
  datumWords,
  sayPoint,
  shapeOf,
  unwritten,
} from "./chart-points.js";
import type { Point, PlotBundle } from "./chart-points.js";

const Props = Schema.Struct({
  ...widgetProps,
  value: Schema.optional(Schema.NullOr(Schema.String)),
});
const sourceOf = (value: string | null | undefined) =>
  (value ?? "").replace(/^\n+/, "").trimEnd();
const PointIndex = Schema.Struct({ series: Schema.Number, n: Schema.Number });
const PointKey = Schema.NullOr(PointIndex);
// What put the ring on its point: the pointer, a Tab onto the chart, a key's step, or
// focus a command placed, which shows the ring and no tooltip.
const By = Schema.Literals(["pointer", "focus", "key", "placed"]);
type Key = typeof PointKey.Type;
const samePoint = (a: Key, b: Key) => a?.series === b?.series && a?.n === b?.n;
const firstPoint = { series: 0, n: 0 };
const Points = Schema.Struct({ at: PointKey, place: PointKey, away: PointKey });
const PlotInfo = Schema.Struct({
  axis: Schema.Literals(["x", "y"]),
  lengths: Schema.Array(Schema.Number),
  height: Schema.Number,
});
// The arrows along the plotted axis step through a series' points, and the arrows
// across it change series.
const axes = (axis: typeof PlotInfo.Type.axis) =>
  axis === "y"
    ? ({ along: "vertical", across: "horizontal" } as const)
    : ({ along: "horizontal", across: "vertical" } as const);
const CrossTarget = Schema.Struct({ from: PointIndex, series: Schema.Number });
const WalkTarget = Schema.Struct({
  point: PointIndex,
  position: Schema.Number,
  total: Schema.Number,
});
const Targets = Schema.Struct({
  crossing: Schema.NullOr(CrossTarget),
  walk: Schema.NullOr(WalkTarget),
});
// What the point the ring stands on says, which the chart's tooltip shows beside it.
const Said = Schema.Struct({
  name: Schema.String,
  detail: Schema.Array(Schema.String),
});
const sameCrossing = Schema.toEquivalence(Targets.fields.crossing);
const sameWalk = Schema.toEquivalence(Targets.fields.walk);
const Message = UiSchema.TaggedEnum({
  StartedDrawing: {},
  Settled: {},
  Drawn: { info: PlotInfo, points: Points },
  Pointed: { point: PointKey },
  PointerLeft: {},
  Focused: { stepped: Schema.Boolean },
  Blurred: {},
  PartFocused: { point: PointKey },
  Stepped: { key: Schema.String },
  Landed: { crossing: CrossTarget, point: PointKey },
  Presented: { said: Schema.NullOr(Said) },
  Dismissed: {},
  Walked: { walk: WalkTarget, words: Schema.String },
});
type Msg = typeof Message.Type;

// Every drawing awaits the one promise the first load made. In Chromium and Firefox an
// `import()` call resumes its caller a task later even once the bundle has loaded, so a
// redraw would paint a frame after the resize that asked for it.
let plotReady: Promise<PlotBundle> | undefined;
const loadPlot = () => (plotReady ??= import("/vendor/plot.esm.js"));

// Focus landing on the chart's own element, as Leaf's reading of where the user is
// tells it.
const FollowFocus = Mount.makeStream("FollowChartFocus", {}, (host: HTMLElement) =>
  listenEvents<Msg>((send, signal) =>
    onCurrentLocation((node, cause) => {
      if (node !== host) return;
      queueMicrotask(() => {
        if (!signal.aborted && host.matches(":focus-visible"))
          send(Message.Focused({ stepped: cause === "step" }));
      });
    }),
  ),
);

// Where a key's step landed: the words a listener hears, and the walk stop, the shape
// Plot drew for the point, or the drawing where it drew none, with its place among the
// series, whose first and last points bound it. The ends take ids under `ring` and
// their series where Plot gave them none, for the place to name them by.
function walkPlace(
  drawing: ChartDrawing,
  { point, position, total }: typeof WalkTarget.Type,
  ring: string,
) {
  const landed = drawing.point(point);
  if (!landed) return null;
  const { reading, nodes } = drawing;
  const series = reading.series[landed.series] ?? [];
  const end = (point: Point | undefined, which: string) => {
    const element = point && drawing.part(POINT + datumOf(point), () => point)?.element;
    return element ? (element.id ||= `lf-${ring}-${landed.series}-${which}`) : "";
  };
  const place = {
    noun: "Point",
    position,
    total,
    step: 0,
    list: [end(series[0], "first"), end(series.at(-1), "last")] as const,
  };
  return {
    words: [pointWords(landed), `Point ${position} of ${total}`]
      .filter(Boolean)
      .join(", "),
    stop: { node: shapeOf(reading, landed) ?? nodes.svg, place },
  };
}

const ChartSurface = Mount.makeStream(
  "ChartSurface",
  {
    args: {
      source: Schema.String,
      ring: Schema.String,
      ...Points.fields,
      ...Targets.fields,
      by: By,
    },
  },
  // The box Plot's drawing stands in, inside the chart's own element.
  (node: HTMLElement, initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const redraw = yield* Queue.sliding<void>(1);
        // The walk stop a key's step landed on, while the reader stays at its point.
        // Each step stands it afresh on the node it landed on, so a step onto the point
        // the last one reached is a step of its own, and the handle closes the last
        // stop's scope as the next stands, the reader leaves the point or a drawing
        // replaces its shape.
        const standAt = yield* FiberHandle.makeRuntime<never, never, void>();
        const stand = (landed: ReturnType<typeof walkPlace>) =>
          void standAt(
            landed
              ? Effect.scoped(
                  Mount.run(WalkStop, {
                    node: landed.stop.node,
                    args: landed.stop.place,
                    send: () => Effect.void,
                  }),
                )
              : Effect.void,
          );
        let shown = initial;
        let drawing: ChartDrawing | undefined;
        let presented: Point | null = null;
        let walked: Point | null = null;
        // Where the pointer is over the drawing.
        let pointer: { x: number; y: number } | null = null;
        let followed: typeof Targets.Type = { crossing: null, walk: null };
        let width = 0;
        let height = 0;
        let legendHeight = 0;
        let frame = 0;
        let settled = false;
        const settle = () => {
          if (settled) return;
          settled = true;
          send(Message.Settled());
        };
        const draw = () => Queue.offerUnsafe(redraw, undefined);
        const room = sizeObserver(([entry]) => {
          const box = entry?.contentRect;
          const next = Math.round(box?.width ?? 0);
          if (!box || !next || next === width) return;
          width = next;
          if (drawing) draw();
          else {
            // The box holds the height the chart states, or 400px (chart.css).
            height = box.height || 400;
            // The first drawing releases the reserved height.
            cancelRender(frame);
            frame = nextRender(draw);
          }
        });
        const legend = sizeObserver(([entry]) => {
          if (!drawing || !entry?.contentRect.height) return;
          const extra = Math.max(
            0,
            Math.round(entry.contentRect.height - drawing.plotHeight),
          );
          if (legendHeight === extra) nextRender(() => !signal.aborted && settle());
          else {
            legendHeight = extra;
            draw();
          }
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            room.disconnect();
            legend.disconnect();
            cancelRender(frame);
            drawing = undefined;
            if (node.isConnected) layoutChanged(node);
          }),
        );

        const off = () => send(Message.PointerLeft());
        const leave = () => {
          pointer = null;
          off();
        };
        // Where the pointer last stood, which outlives its leaving.
        let stood: { x: number; y: number } | null = null;
        const aim = (event: PointerEvent) => {
          if (event.pointerType === "mouse" && event.buttons) return;
          // A move to where it stood is the browser's, as what covered the chart goes.
          const still = stood?.x === event.clientX && stood.y === event.clientY;
          // The pointer names a legend beside the drawing too, but reads points only
          // over the drawing, and a finger, which rests on nothing, reads none.
          pointer = stood = { x: event.clientX, y: event.clientY };
          if (still) return;
          if (
            event.pointerType === "touch" ||
            !drawing ||
            !(event.target instanceof Node) ||
            !drawing.nodes.svg.contains(event.target)
          ) {
            off();
            return;
          }
          send(
            Message.Pointed({
              point: pointKey(drawing.hit(event.clientX, event.clientY)),
            }),
          );
        };
        node.addEventListener("pointermove", aim, { signal, passive: true });
        node.addEventListener(
          "pointerover",
          (event) => {
            if (event.pointerType !== "mouse") aim(event);
          },
          { signal, passive: true },
        );
        node.addEventListener("pointerleave", leave, { signal });

        declare(node, {
          lfParts: {
            read: () => drawing?.parts() ?? [],
            find: (id) => {
              const plot = drawing;
              if (!id.startsWith(POINT)) return plot?.named(id);
              return plot?.part(id, () => {
                const at = plot.point(shown.at);
                return at && POINT + datumOf(at) === id ? at : plot.datum(id);
              });
            },
            at: (target) => {
              if (!drawing) return null;
              const near = drawing.point(shown.at ?? shown.away);
              // Focus on the chart, whose element holds the drawing, takes the point
              // the keys reached, or what the pointer is on unless the reader let its
              // point go; the pointer takes what it is on.
              if (!target.contains(node) || !target.matches(":focus"))
                return drawing.partUnder(target, pointer, near);
              if (shown.by !== "pointer") {
                const point = drawing.point(shown.at);
                return point && drawing.partAt(point);
              }
              const under =
                pointer &&
                !shown.away &&
                document.elementFromPoint(pointer.x, pointer.y);
              return under ? drawing.partUnder(under, pointer, near) : null;
            },
            focus: (id) => {
              const point = drawing?.datum(id);
              if (point) send(Message.PartFocused({ point: pointKey(point) }));
            },
            label: (id) =>
              id.startsWith(POINT)
                ? datumWords(id.slice(POINT.length))
                : id.startsWith(AXIS)
                  ? `${id.slice(AXIS.length)} axis`
                  : id.startsWith(LEGEND)
                    ? `legend, ${unwritten(id.slice(LEGEND.length))}`
                    : id.startsWith(TEXT)
                      ? unwritten(id.slice(TEXT.length))
                      : null,
          },
        });

        const present = (point: Point | null) => {
          presented = point;
          send(Message.Presented({ said: point && sayPoint(point) }));
        };

        const followTargets = (plot: ChartDrawing) => {
          const { crossing, walk } = shown;
          const before = followed;
          followed = { crossing, walk };
          if (crossing && !sameCrossing(crossing, before.crossing)) {
            const from = plot.point(crossing.from);
            send(
              Message.Landed({
                crossing,
                point: pointKey(from && cross(plot.reading, from, crossing.series)),
              }),
            );
          }
          if (walk && !sameWalk(walk, before.walk)) {
            walked = plot.point(walk.point);
            const landed = walkPlace(plot, walk, shown.ring);
            stand(landed);
            send(Message.Walked({ walk, words: landed?.words ?? "" }));
          }
        };

        const followArgs = Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const sourceChanged = next.source !== shown.source;
            shown = next;
            if (sourceChanged && width) draw();
            if (!drawing) return;
            const at = drawing.point(next.at);
            drawing.present(at, drawing.point(next.away));
            if (presented !== at) {
              if (walked && !next.walk) {
                stand(null);
                walked = null;
              }
              present(at);
            }
            followTargets(drawing);
          }),
        );

        // Register drawing work before an offscreen sample can report arrival; if the
        // chart is currently hidden, release the initial presentation hold until it shows.
        queueMicrotask(() => {
          if (signal.aborted) return;
          let immediate = false;
          measure(node, () => {
            immediate = true;
            if (signal.aborted) return;
            if (!settled) send(Message.StartedDrawing());
            room.observe(node);
          });
          if (!immediate && !settled) send(Message.Settled());
        });

        let compiled: { source: string; body: Function } | undefined;
        const drawPlot = Stream.runForEach(Stream.fromQueue(redraw), () =>
          Effect.gen(function* () {
            const bundle = yield* Effect.promise(loadPlot);
            const { source } = shown;
            if (compiled?.source !== source) {
              compiled = { source, body: compile(source) };
              legendHeight = 0;
            }
            const before = drawing;
            const next = new ChartDrawing(
              bundle,
              compiled.body,
              width,
              height - legendHeight,
            );
            const again = (key: Key) => {
              if (!before) return pointKey(next.point(key));
              const point = before.point(key);
              return pointKey(point && next.datum(POINT + datumOf(point)));
            };
            const points = {
              at: again(shown.at),
              place: again(shown.place),
              away: again(shown.away),
            };
            drawing = next;
            if (walked) stand(null);
            walked = null;
            next.nodes.dot.id = shown.ring;
            present(next.point(points.at));
            next.present(presented, next.point(points.away));
            node.replaceChildren(next.nodes.built);
            const { axis, series } = next.reading;
            legend.disconnect();
            const hasLegend = next.nodes.built !== next.nodes.svg;
            if (!hasLegend) settle();
            // Its parts stand where this drawing put them once it renders.
            nextRender(() => {
              if (signal.aborted || drawing !== next) return;
              if (hasLegend) legend.observe(next.nodes.built);
              layoutChanged(node);
            });
            send(
              Message.Drawn({
                info: { axis, lengths: series.map((run) => run.length), height },
                points,
              }),
            );
            if (!before) followTargets(next);
          }),
        );
        yield* Effect.all([followArgs, drawPlot], { concurrency: 2, discard: true });
      }),
    ),
);

const Model = Schema.Struct({
  waiting: Schema.Boolean,
  ...Points.fields,
  info: Schema.NullOr(PlotInfo),
  by: By,
  over: Schema.Boolean,
  said: Schema.NullOr(Said),
  ...Targets.fields,
});
type Model = typeof Model.Type;
type Update = Component.Update<Model, Msg, never, typeof Props.Type>;

function choose(
  $: Update,
  at: Key,
  by: Model["by"],
  fields: Partial<Pick<Model, "place" | "away" | "over">> = {},
) {
  const next = $.evolve({ ...fields, at, by });
  if (samePoint($.model.at, at)) return next;
  return next.evolve({ crossing: null, walk: null });
}

function land($: Update, point: Key) {
  const total = point && $.model.info?.lengths[point.series];
  return $.evolve({
    at: point,
    by: "key",
    place: null,
    crossing: null,
    walk: point && total ? { point, position: point.n + 1, total } : null,
  });
}

const rows = (info: typeof PlotInfo.Type | null) => {
  if (!info?.lengths.length) return [];
  const { along, across } = axes(info.axis);
  const point = ListNavigation.arrowKeys(along);
  const series = ListNavigation.arrowKeys(across);
  const moves: Array<[string, string, string]> = [
    ["previous", "Previous point", point.previous],
    ["next", "Next point", point.next],
    ["first", "First point", "Home"],
    ["last", "Last point", "End"],
  ];
  if (info.lengths.length > 1)
    moves.push(
      ["previous-series", "Previous series", series.previous],
      ["next-series", "Next series", series.next],
    );
  return moves.map(([move, title, key]) => ({
    id: "chart." + move,
    title,
    keys: [key],
    repeat: key.startsWith("Arrow"),
    message: Message.Stepped({ key }),
  }));
};

export const Chart = Html.component({
  name: "Chart",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: () => ({
    waiting: true,
    at: null,
    place: null,
    away: null,
    info: null,
    by: "pointer",
    over: false,
    said: null,
    crossing: null,
    walk: null,
  }),
  update: {
    StartedDrawing: ($) => ($.model.waiting ? $ : $.evolve({ waiting: true })),
    Settled: ($) => ($.model.waiting ? $.evolve({ waiting: false }) : $),
    Drawn: ($, { info, points }) => $.evolve({ info, ...points }),
    Pointed: ($, { point }) =>
      !point || samePoint(point, $.model.away)
        ? $.evolve({ over: true })
        : choose($, point, "pointer", { over: true, away: null }),
    PointerLeft: ($) => {
      const fields = { over: false, away: null };
      return $.model.by === "pointer"
        ? choose($, null, "pointer", fields)
        : $.evolve(fields);
    },
    Focused: ($, { stepped }) => {
      const { at, place, info } = $.model;
      return info?.lengths.length
        ? choose($, at ?? place ?? firstPoint, stepped ? "focus" : "placed")
        : $;
    },
    Blurred: ($) => {
      const { at, by, over, place } = $.model;
      return choose($, over ? at : null, "pointer", {
        place: at && by !== "pointer" ? at : place,
      });
    },
    PartFocused: ($, { point }) => choose($, point, "placed"),
    Stepped: ($, { key }) => {
      const { info, at, place } = $.model;
      if (!info?.lengths.length) return $;
      const from = at ?? place;
      // The chart's own start: with no point, every key but End enters at the first
      // point, where ListNavigation would enter the backward arrow at the last.
      if (!from && key !== "End") return land($, firstPoint);
      const point = from ?? { series: 0, n: -1 };
      const { along, across } = axes(info.axis);
      const last = (info.lengths[point.series] ?? 1) - 1;
      const n = ListNavigation.target(key, {
        at: point.n,
        last,
        orientation: along,
        loop: "none",
      });
      if (n !== undefined) return land($, { series: point.series, n });
      // A step past either end finds no series (`escape`), and the point stays put.
      const series =
        ListNavigation.target(key, {
          at: point.series,
          last: info.lengths.length - 1,
          orientation: across,
          loop: "escape",
        }) ?? -1;
      return info.lengths[series]
        ? $.evolve({ crossing: { from: point, series }, walk: null })
        : land($, point);
    },
    Landed: ($, { crossing, point }) =>
      sameCrossing($.model.crossing, crossing) ? land($, point) : $,
    Presented: ($, { said }) => $.evolve({ said }),
    // Escape lets go of the point the ring stands on, with its tooltip, and so does a
    // press, which puts a standing tooltip away as Escape does (dom/tooltip-keys.js).
    // The keys step on from it, and the pointer reads it again once it has been to
    // another.
    Dismissed: ($) => {
      const { at, by, over, place } = $.model;
      return choose($, null, "pointer", {
        place: by === "pointer" ? place : at,
        away: over ? at : null,
      });
    },
    Walked: ($, { walk, words }) => {
      if (!sameWalk($.model.walk, walk)) return $;
      const next = $.evolve({ walk: null });
      return words ? next.run(Announce.make({ words })) : next;
    },
  },
  view: (h, { waiting, at, place, away, by, info, said, crossing, walk }) => {
    const ring = h.id("point");
    const source = sourceOf(h.props.value);
    const authoredHeight = Number(h.props.attrs?.["data-height"]);
    const blockHeight = info ? info.height : authoredHeight > 0 ? authoredHeight : null;
    const drawing = h.div
      .class("lf-chart-drawing")
      .style(blockHeight ? { blockSize: layoutPx(blockHeight) } : {})
      .onMount(ChartSurface({ source, ring, at, place, away, by, crossing, walk }));
    const hold = waiting && Busy(h, {});
    const tip =
      said &&
      by !== "placed" &&
      placedTip(h, {
        at: `#${CSS.escape(ring)}`,
        dismissed: Message.Dismissed(),
        ...said,
      });
    // The keys stand on the chart's own element, so they work wherever in it the user is.
    return drawRoot(h, (root) =>
      root
        // A chart with points to step through takes a stop of its own.
        .attr("tabindex", info?.lengths.length ? "0" : undefined)
        .on("blur", Message.Blurred())
        .onMount(FollowFocus())
        .children(
          withKeys(h, { title: "On a chart", rows: rows(info), at: "host" }, () => [
            hold,
            drawing,
            tip,
          ]),
        ),
    );
  },
});

export default defineWidget("lf-chart", Chart);
