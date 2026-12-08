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
 * target. The surface also owns the parts and preview that Leaf reads from its SVG,
 * and hears the pointer and focus on the chart it stands in.
 * A failed drawing shows its diagnostic over its source.
 *
 * Keys and focus name the point they reached to Leaf's aim and comments. A pointer
 * names the datum of a bar or cell it is inside, or else the point the preview reads
 * while the pointer is on what Plot drew for it, a dot or an area, filled or not, or
 * within its reach: a circle round its ring and a band along its line, as wide as
 * `--lf-aim-floor` (chart.css). A pointer on an axis, a legend entry or a text the
 * chart draws names that part (chart-drawing.js). Anywhere else in the chart the
 * pointer names the whole chart, and so does `c` after a click there. The preview
 * reaches farther, by Plot's pointer rule, so the reader can read a value from
 * anywhere in its column. A comment target with that reach would name a point almost
 * everywhere in the plot, and, since the chart keeps its point while the pointer
 * crosses empty space, everywhere once the pointer had crossed one, leaving no press
 * inside the chart that comments on the whole chart.
 */
import {
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { Component } from "/vendor/effect-ui.js";
import {
  declare,
  defineWidget,
  Contribute,
  Announce,
  HoldPresentation,
  widgetProps,
} from "/runtime/effect-widget.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { measure } from "/runtime/lib/shown-box.js";
import {
  layoutChanged,
  PREVIEW,
  PREVIEW_ENDED,
  WALK,
} from "/runtime/lib/widget-events.js";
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
const By = Schema.Literals(["pointer", "focus", "key"]);
type Key = typeof PointKey.Type;
const samePoint = (a: Key, b: Key) => a?.series === b?.series && a?.n === b?.n;
const firstPoint = { series: 0, n: 0 };
const Points = Schema.Struct({ at: PointKey, place: PointKey, away: PointKey });
const PlotInfo = Schema.Struct({
  axis: Schema.Literals(["x", "y"]),
  lengths: Schema.Array(Schema.Number),
  height: Schema.Number,
});
const Move = Schema.Literals([
  "previous",
  "next",
  "first",
  "last",
  "previous-series",
  "next-series",
]);
const CrossTarget = Schema.Struct({ from: PointIndex, series: Schema.Number });
const WalkTarget = Schema.Struct({
  point: PointIndex,
  position: Schema.Number,
  total: Schema.Number,
});
const DismissTarget = Schema.Struct({ at: PointKey, presses: Schema.Number });
const Targets = Schema.Struct({
  aim: Schema.Boolean,
  crossing: Schema.NullOr(CrossTarget),
  walk: Schema.NullOr(WalkTarget),
  dismiss: Schema.NullOr(DismissTarget),
});
const sameCrossing = Schema.toEquivalence(Targets.fields.crossing);
const sameWalk = Schema.toEquivalence(Targets.fields.walk);
const sameDismiss = Schema.toEquivalence(Targets.fields.dismiss);
const Message = UiSchema.TaggedEnum({
  StartedDrawing: {},
  Settled: {},
  Drawn: { info: PlotInfo, points: Points },
  Pointed: { point: PointKey },
  PointerLeft: { showing: Schema.Boolean },
  Touched: {},
  Focused: { step: Schema.Boolean },
  Blurred: {},
  PartFocused: { point: PointKey },
  Stepped: { move: Move },
  Landed: { crossing: CrossTarget, point: PointKey },
  PreviewEnded: {},
  Dismissed: {
    dismiss: DismissTarget,
    showing: Schema.Boolean,
    focused: Schema.Boolean,
  },
  Walked: { walk: WalkTarget, words: Schema.String },
});
type Msg = typeof Message.Type;

let plotReady: Promise<PlotBundle> | undefined;
const loadPlot = () => (plotReady ??= import("/vendor/plot.esm.js"));

// Focus landing on the chart, by a step or otherwise, as Leaf's reading of where the
// user is tells it, until `signal` aborts.
function followFocus(
  host: HTMLElement,
  send: (message: Msg) => void,
  signal: AbortSignal,
) {
  const focus = (step: boolean) =>
    queueMicrotask(() => {
      if (!signal.aborted && host.matches(":focus-visible"))
        send(Message.Focused({ step }));
    });
  // A page whose startup failed (prepaint took `data-lf-interactive` off the root) may
  // lack the runtime this would load, so the chart follows native focus there.
  if (!host.ownerDocument.documentElement.hasAttribute("data-lf-interactive")) {
    host.addEventListener("focus", () => focus(false), { signal });
    return Effect.void;
  }
  return Effect.gen(function* () {
    const { onCurrentLocation } = yield* Effect.promise(
      () => import("/runtime/widget-api.js"),
    );
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        onCurrentLocation((node, cause) => {
          if (node === host) focus(cause === "step");
        }),
      ),
      (release) => Effect.sync(release),
    );
  });
}

function walkPlace(
  drawing: ChartDrawing,
  { point, position, total }: typeof WalkTarget.Type,
) {
  const landed = drawing.point(point);
  if (!landed) return "";
  const { reading, nodes } = drawing;
  const series = reading.series[landed.series] ?? [];
  const end = (point: Point | undefined) =>
    point && drawing.part(POINT + datumOf(point), () => point)?.element;
  const target = shapeOf(reading, landed) ?? nodes.svg;
  target.dispatchEvent(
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
  return [pointWords(landed), `Point ${position} of ${total}`]
    .filter(Boolean)
    .join(", ");
}

const ChartSurface = Mount.makeStream(
  "ChartSurface",
  { args: { source: Schema.String, ...Points.fields, ...Targets.fields, by: By } },
  (node: HTMLDivElement, initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = node.closest<HTMLElement>("lf-chart")!;
        const controller = new AbortController();
        const { signal } = controller;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const redraw = yield* Queue.sliding<void>(1);
        let shown = initial;
        let drawing: ChartDrawing | undefined;
        let presented: Point | null = null;
        let walked: Point | null = null;
        // Where the pointer is over the drawing.
        let pointer: { x: number; y: number } | null = null;
        let followed: Pick<typeof Targets.Type, "crossing" | "walk" | "dismiss"> = {
          crossing: null,
          walk: null,
          dismiss: null,
        };
        let dismissFrame = 0;
        let width = 0;
        let height = 0;
        let legendHeight = 0;
        let asked = false;
        let declared: object | null = null;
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
            height =
              box.height ||
              Number(host.getAttribute("data-lf-height")) ||
              Number(host.getAttribute("data-height")) ||
              400;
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
            controller.abort();
            room.disconnect();
            legend.disconnect();
            cancelRender(frame);
            cancelRender(dismissFrame);
            drawing = undefined;
            declared = null;
            keeps(host, "tabindex", null);
            if (asked && host.isConnected) layoutChanged(host);
          }),
        );

        const off = () => send(Message.PointerLeft({ showing: declared !== null }));
        const leave = () => {
          pointer = null;
          off();
        };
        const aim = (event: PointerEvent) => {
          if (event.pointerType === "mouse" && event.buttons) return;
          // The pointer names a legend beside the drawing too, but reads points only
          // over the drawing.
          pointer = { x: event.clientX, y: event.clientY };
          if (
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
        host.addEventListener("blur", () => send(Message.Blurred()), { signal });
        yield* Effect.forkScoped(followFocus(host, send, signal));
        host.addEventListener(
          PREVIEW_ENDED,
          (event) => {
            if (
              !(event instanceof CustomEvent) ||
              !declared ||
              event.detail.declared !== declared
            )
              return;
            declared = null;
            send(Message.PreviewEnded());
          },
          { signal },
        );

        declare(node, {
          lfPreview: (route) => {
            const preview =
              presented && drawing
                ? {
                    ...sayPoint(presented),
                    at: drawing.nodes.dot.getBoundingClientRect(),
                  }
                : null;
            if (route) declared = preview;
            return preview;
          },
          lfParts: {
            read: () => {
              asked = true;
              return drawing?.parts() ?? [];
            },
            find: (id) => {
              asked = true;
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
              // Focus takes the point the keys reached, or what the pointer is on
              // unless the reader let its point go; the pointer takes what it is on.
              if (target !== host || !host.matches(":focus"))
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

        const preview = (aim: boolean) =>
          host.dispatchEvent(
            new CustomEvent(PREVIEW, {
              bubbles: true,
              composed: true,
              detail: { aim },
            }),
          );

        const followTargets = (plot: ChartDrawing) => {
          const { crossing, walk, dismiss } = shown;
          const before = followed;
          followed = { crossing, walk, dismiss };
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
            send(Message.Walked({ walk, words: walkPlace(plot, walk) }));
          }
          if (!sameDismiss(dismiss, before.dismiss)) {
            cancelRender(dismissFrame);
            if (dismiss) {
              // A second hold can open its own preview while the first is closing.
              dismissFrame = nextRender(() =>
                send(
                  Message.Dismissed({
                    dismiss,
                    showing: declared !== null,
                    focused: host.matches(":focus"),
                  }),
                ),
              );
            }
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
                const target = shapeOf(drawing.reading, walked) ?? drawing.nodes.svg;
                target.dispatchEvent(
                  new CustomEvent(WALK, { bubbles: true, composed: true }),
                );
                walked = null;
              }
              presented = at;
              preview(next.aim && at !== null);
            }
            followTargets(drawing);
          }),
        );

        // Register drawing work before an offscreen sample can report arrival; if the
        // chart is currently hidden, release the initial presentation hold until it shows.
        queueMicrotask(() => {
          if (signal.aborted) return;
          let immediate = false;
          measure(host, () => {
            immediate = true;
            if (signal.aborted) return;
            if (!settled) send(Message.StartedDrawing());
            room.observe(host);
          });
          if (!immediate && !settled) send(Message.Settled());
        });

        let compiled: { source: string; body: Function } | undefined;
        let bundle: PlotBundle | undefined;
        const drawPlot = Stream.runForEach(Stream.fromQueue(redraw), () =>
          Effect.gen(function* () {
            bundle ??= yield* Effect.promise(loadPlot);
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
            walked = null;
            presented = next.point(points.at);
            next.present(presented, next.point(points.away));
            node.replaceChildren(next.nodes.built);
            const { axis, series } = next.reading;
            keeps(host, "tabindex", series.length ? "0" : null);
            legend.disconnect();
            const hasLegend = next.nodes.built !== next.nodes.svg;
            if (!hasLegend) settle();
            if (hasLegend || asked)
              nextRender(() => {
                if (signal.aborted || drawing !== next) return;
                if (hasLegend) legend.observe(next.nodes.built);
                if (asked) layoutChanged(host);
              });
            if (shown.at) preview(false);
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
  presses: Schema.Number,
  ...Targets.fields,
});
type Model = typeof Model.Type;
type Update = Component.Update<Model, Msg, never, typeof Props.Type>;

function choose(
  $: Update,
  at: Key,
  by: Model["by"],
  aim = false,
  fields: Partial<Pick<Model, "place" | "away" | "over">> = {},
) {
  const next = $.evolve({ ...fields, at, by });
  if (samePoint($.model.at, at)) return next;
  return next.evolve({ aim, crossing: null, walk: null, dismiss: null });
}

function land($: Update, point: Key) {
  const total = point && $.model.info?.lengths[point.series];
  return $.evolve({
    at: point,
    by: "key",
    place: null,
    aim: true,
    crossing: null,
    dismiss: null,
    walk: point && total ? { point, position: point.n + 1, total } : null,
  });
}

const rows = (info: typeof PlotInfo.Type | null) => {
  if (!info?.lengths.length) return [];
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
  if (info.lengths.length > 1)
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
    presses: 0,
    aim: false,
    crossing: null,
    walk: null,
    dismiss: null,
  }),
  subscriptions: ({ model }) => (model.waiting ? [HoldPresentation("chart")] : []),
  update: {
    StartedDrawing: ($) => ($.model.waiting ? $ : $.evolve({ waiting: true })),
    Settled: ($) => ($.model.waiting ? $.evolve({ waiting: false }) : $),
    Drawn: ($, { info, points }) => $.evolve({ info, ...points }),
    Pointed: ($, { point }) =>
      !point || samePoint(point, $.model.away)
        ? $.evolve({ over: true })
        : choose($, point, "pointer", true, { over: true, away: null }),
    PointerLeft: ($, { showing }) => {
      const fields = { over: false, away: null };
      return $.model.by !== "pointer" || showing
        ? $.evolve(fields)
        : choose($, null, "pointer", false, fields);
    },
    Touched: ($) => $.evolve({ presses: (presses) => presses + 1 }),
    Focused: ($, { step }) => {
      const { at, place, info } = $.model;
      // Firefox can read the Tab preview before the ring commits. Only sequential
      // navigation has a preview to restore. Refocus and linked parts stay quiet.
      return info?.lengths.length
        ? choose($, at ?? place ?? firstPoint, "focus", step)
        : $;
    },
    Blurred: ($) => {
      const { at, by, over, place } = $.model;
      return choose($, over ? at : null, "pointer", false, {
        place: at && by !== "pointer" ? at : place,
      });
    },
    PartFocused: ($, { point }) => choose($, point, "focus"),
    Stepped: ($, { move }) => {
      const { info, at, place } = $.model;
      if (!info?.lengths.length) return $;
      const from = at ?? place;
      if (!from) {
        const last = (info.lengths[0] ?? 1) - 1;
        return land($, move === "last" ? { series: 0, n: last } : firstPoint);
      }
      const { series, n } = from;
      if (move === "previous-series" || move === "next-series") {
        const next = series + (move === "previous-series" ? -1 : 1);
        return info.lengths[next]
          ? $.evolve({ crossing: { from, series: next }, walk: null, dismiss: null })
          : land($, from);
      }
      const last = (info.lengths[series] ?? 1) - 1;
      const index =
        move === "first"
          ? 0
          : move === "last"
            ? last
            : Math.max(0, Math.min(last, n + (move === "previous" ? -1 : 1)));
      return land($, { series, n: index });
    },
    Landed: ($, { crossing, point }) =>
      sameCrossing($.model.crossing, crossing) ? land($, point) : $,
    PreviewEnded: ($) =>
      $.evolve({ dismiss: { at: $.model.at, presses: $.model.presses } }),
    Dismissed: ($, { dismiss, showing, focused }) => {
      const model = $.model;
      if (!sameDismiss(model.dismiss, dismiss)) return $;
      if (
        showing ||
        !samePoint(model.at, dismiss.at) ||
        model.presses !== dismiss.presses
      )
        return $.evolve({ dismiss: null });
      return choose($, null, "pointer", false, {
        place: focused ? dismiss.at : model.place,
        away: model.over ? dismiss.at : model.away,
      });
    },
    Walked: ($, { walk, words }) => {
      if (!sameWalk($.model.walk, walk)) return $;
      const next = $.evolve({ walk: null });
      return words ? next.run(Announce.make({ words })) : next;
    },
  },
  view: (h, { at, place, away, by, info, aim, crossing, walk, dismiss }) => {
    const source = sourceOf(h.props.value);
    const authoredHeight = Number(h.props.attrs?.["data-height"]);
    const blockHeight = info ? info.height : authoredHeight > 0 ? authoredHeight : null;
    const drawing = h.div
      .class("lf-chart-drawing")
      .style(blockHeight ? { blockSize: layoutPx(blockHeight) } : {})
      .onMount(
        ChartSurface({ source, at, place, away, by, aim, crossing, walk, dismiss }),
      );
    const commands = rows(info);
    return commands.length
      ? h.div
          .attr("data-lf-gen", "1")
          .onMount(Contribute({ keys: { title: "On a chart", rows: commands } }))
          .children(drawing)
      : h.div.attr("data-lf-gen", "1").children(drawing);
  },
});

export default defineWidget("lf-chart", Chart);
