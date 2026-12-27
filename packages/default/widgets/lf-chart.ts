/* lf-chart compiles the author's Plot options from its <pre>. The Plot bundle loads
 * when the chart first has a box. Plot draws for that box's width and height, with
 * the legend measured in the page's font. Each redraw restores the reader's point
 * by datum. One cohesive Mount (`ChartSurface`) on the drawing box owns Plot's SVG,
 * its parts, focus/pointer/keyboard point selection, and walk stops; the component
 * owns the busy hold, key bindings, tooltip placement and announcements, sending
 * sequenced step/dismiss requests so each pointer or key move completes in one pass.
 * A failed drawing shows its diagnostic over its source.
 *
 * Keys, focus and a tap name the point they reached to Leaf's aim and comments. A pointer
 * names the datum of a bar or cell it is inside, or else the point nearest it by Plot's
 * pointer rule, while the pointer is on what Plot drew for that point, a dot or an
 * area, filled or not, or within its reach: a circle round it and a band along its
 * line, as wide as `--lf-aim-floor` (chart.css). It is read from where the pointer is
 * rather than from the ring, since the keys, or focus coming back from a comment, move
 * the ring while the pointer rests on a dot. A pointer on an axis, a legend entry or a
 * text the chart draws names that part (chart-drawing.js). Anywhere else in the chart
 * the pointer names the whole chart, and so does `c` after a click there. The tooltip
 * reaches farther, by Plot's pointer rule, so the reader can read a value from
 * anywhere in its column. A comment target with that reach would name a point almost
 * everywhere in the plot, and, since the chart keeps its point while the pointer
 * crosses empty space, everywhere once the pointer had crossed one, leaving no press
 * inside the chart that comments on the whole chart.
 */
import {
  Atom,
  Effect,
  FiberHandle,
  Html,
  ListNavigation,
  Mount,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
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
import { bodyText } from "/runtime/lib/data-body.js";
import { onCurrentLocation } from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { cancelRender, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { measure } from "/runtime/lib/shown-box.js";
import { placedTip } from "/runtime/lib/tooltip.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { ComposeThread, readThreads } from "/runtime/threads.js";
import {
  AXIS,
  axisName,
  ChartDrawing,
  compile,
  LEGEND,
  POINT,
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
import type { Margins } from "./chart-drawing.js";
import type { Point, PlotBundle, Reading } from "./chart-points.js";

const Props = Schema.Struct({
  ...widgetProps,
  value: Schema.optional(Schema.NullOr(Schema.String)),
});
const PlotInfo = Schema.Struct({
  axis: Schema.Literals(["x", "y"]),
  lengths: Schema.Array(Schema.Number),
});
// The arrows along the plotted axis step through a series' points, and the arrows
// across it change series.
const axes = (axis: typeof PlotInfo.Type.axis) =>
  axis === "y"
    ? ({ along: "vertical", across: "horizontal" } as const)
    : ({ along: "horizontal", across: "vertical" } as const);
// What the point the ring stands on says, which the chart's tooltip shows beside it.
const Said = Schema.Struct({
  name: Schema.String,
  detail: Schema.Array(Schema.String),
  // The point's part, once the user has chosen it, which a press on the tooltip comments
  // on: a mark in a chart holds no words to select.
  part: Schema.NullOr(Schema.String),
});
const sameSaid = Schema.toEquivalence(Schema.NullOr(Said));
// One sequenced gesture forwarded from the component to `ChartSurface`.
const Action = Schema.Union([
  Schema.Struct({
    seq: Schema.Number,
    kind: Schema.Literal("step"),
    key: Schema.String,
  }),
  Schema.Struct({ seq: Schema.Number, kind: Schema.Literal("dismiss") }),
]);
const Message = UiSchema.TaggedEnum({
  StartedDrawing: {},
  Settled: {},
  Drawn: { info: PlotInfo, said: Schema.NullOr(Said) },
  TipChanged: { said: Schema.NullOr(Said) },
  Stepped: { key: Schema.String },
  SteppedTo: { said: Schema.NullOr(Said), words: Schema.String },
  Dismissed: {},
  Commented: { part: Schema.String },
});
type Msg = typeof Message.Type;

// Every drawing awaits the one promise the first load made. In Chromium and Firefox an
// `import()` call resumes its caller a task later even once the bundle has loaded, so a
// redraw would paint a frame after the resize that asked for it.
let plotReady: Promise<PlotBundle> | undefined;
const loadPlot = () => (plotReady ??= import("/vendor/plot.esm.js"));

/** The point reached from `from` on keyboard navigation `key`, along or across series. */
export function stepPoint(
  reading: Pick<Reading, "axis" | "series">,
  from: Point | null,
  key: string,
): Point | null {
  if (!reading.series.length) return null;
  const first = reading.series[0]?.[0] ?? null;
  // The chart's own start: with no point, every key but End enters at the first
  // point, where ListNavigation would enter the backward arrow at the last.
  if (!from && key !== "End") return first;
  const cur = from ?? { series: 0, n: -1 };
  const { along, across } = axes(reading.axis);
  const run = reading.series[cur.series] ?? [];
  const n = ListNavigation.target(key, {
    at: cur.n,
    last: run.length - 1,
    orientation: along,
    loop: "none",
  });
  if (n !== undefined) return run[n] ?? null;
  // A step past either end finds no series (`escape`), and the point stays put.
  const series =
    ListNavigation.target(key, {
      at: cur.series,
      last: reading.series.length - 1,
      orientation: across,
      loop: "escape",
    }) ?? -1;
  return reading.series[series]?.length
    ? from
      ? cross(reading as Reading, from, series)
      : (reading.series[series]![0] ?? null)
    : (from ?? first);
}

// Where a key's step landed: the words a listener hears, and the walk stop, the shape
// Plot drew for the point, or the drawing where it drew none, with its place among the
// series, whose first and last points bound it. The ends take ids under `ring` and
// their series where Plot gave them none, for the place to name them by.
function walkPlace(drawing: ChartDrawing, landed: Point, ring: string) {
  const { reading, nodes } = drawing;
  const series = reading.series[landed.series] ?? [];
  const position = landed.n + 1;
  const total = series.length;
  const end = (point: Point | undefined, which: string) => {
    const element = point && drawing.partAt(point).element;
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

// Whether the ring follows the pointer, stays where a click, a Tab or a key put it or a tap
// did, or marks where a command placed focus, which shows no tooltip.
type By = "pointer" | "kept" | "tapped" | "placed";
// How long the pointer rests on another point before that point takes over from a kept one,
// so the pointer can cross other points on its way to the kept one's tooltip.
const REST_MS = 100;

const ChartSurface = Mount.makeStream(
  "ChartSurface",
  {
    args: {
      source: Schema.String,
      ring: Schema.String,
      action: Schema.NullOr(Action),
    },
  },
  // The box Plot's drawing stands in, inside the chart's own element.
  (node: HTMLElement, initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const host = node.parentElement;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const redraw = yield* Queue.sliding<void>(1);
        // The walk stop a key's step landed on, while the reader stays at its point.
        // Each step stands it afresh on the node it landed on, so a step onto the point
        // the last one reached is a step of its own, and the handle closes the last
        // stop's scope as the next stands, the reader leaves the point or a drawing
        // replaces its shape.
        const standAt = yield* FiberHandle.makeRuntime<never, never, void>();
        const stand = (landed: ReturnType<typeof walkPlace> | null) =>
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
        const rest = yield* FiberHandle.makeRuntime<never, never, void>();
        let shown = initial;
        let drawing: ChartDrawing | undefined;
        let at: Point | null = null;
        let place: Point | null = null;
        let away: Point | null = null;
        let by: By = "pointer";
        let over = false;
        let walked = false;
        let lastSeq = initial.action?.seq ?? 0;
        // Where the pointer is over the drawing, and where it last stood.
        let pointer: { x: number; y: number } | null = null;
        let stood: { x: number; y: number } | null = null;
        let width = 0;
        let height = 0;
        let legendHeight = 0;
        let frame = 0;
        let settled = false;

        const clearWalk = () => {
          if (!walked) return;
          walked = false;
          stand(null);
        };
        const saidOf = (point: Point | null, mode: By) =>
          point && mode !== "placed"
            ? { ...sayPoint(point), part: mode === "kept" ? POINT + datumOf(point) : null }
            : null;
        const select = (nextAt: Point | null, nextBy: By) => {
          if (nextAt !== at) clearWalk();
          at = nextAt;
          by = nextBy;
          drawing?.present(at);
          send(Message.TipChanged({ said: saidOf(at, by) }));
        };
        const settle = () => {
          if (settled) return;
          settled = true;
          send(Message.Settled());
        };
        const draw = () => Queue.offerUnsafe(redraw, undefined);
        const room = sizeObserver(([entry]) => {
          const across = Math.round(entry?.contentRect.width ?? 0);
          const down = Math.round(entry?.contentRect.height ?? 0) || 400;
          if (!across || (across === width && down === height)) return;
          width = across;
          height = down;
          if (drawing) draw();
          else {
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

        const leave = () => {
          pointer = null;
          over = false;
          away = null;
          if (by === "pointer" && at) select(null, "pointer");
        };
        const read = () => {
          const hit = over && pointer ? drawing?.hit(pointer.x, pointer.y) : null;
          if (!hit || hit === away || (hit === at && by === "kept")) return;
          away = null;
          select(hit, "pointer");
        };
        const aim = (event: PointerEvent) => {
          if (event.pointerType === "mouse" && event.buttons) return;
          // A move to where it stood is the browser's, as what covered the chart goes.
          const still = stood?.x === event.clientX && stood.y === event.clientY;
          // The pointer names a legend beside the drawing too, but reads points only
          // over the drawing.
          pointer = stood = { x: event.clientX, y: event.clientY };
          if (still || event.pointerType === "touch") return;
          if (
            !drawing ||
            !(event.target instanceof Node) ||
            !drawing.nodes.svg.contains(event.target)
          ) {
            over = false;
            away = null;
            if (by === "pointer" && at) select(null, "pointer");
            return;
          }
          over = true;
          const from = at;
          if (by === "kept")
            rest(
              Effect.sleep(REST_MS).pipe(
                Effect.andThen(Effect.sync(() => at === from && read())),
              ),
            );
          else read();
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
        // A press puts every tooltip away. Released on a point, it chooses the point, whose
        // tooltip then stands while `c` takes it.
        node.addEventListener(
          "pointerup",
          ({ pointerType, target, clientX: x, clientY: y }) => {
            if (pointerType === "touch" || !drawing || !host?.matches(":focus")) return;
            away = null;
            const on = drawing.pointAt(target as Element, x, y, drawing.hit(x, y));
            select(on, on ? "kept" : "pointer");
          },
          { signal, passive: true },
        );
        const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
        const followZoom = () => node.toggleAttribute("data-lf-zoomed", zoomed());
        window.visualViewport?.addEventListener("resize", followZoom, { signal });
        followZoom();
        const touched = (event: PointerEvent) => {
          if (event.pointerType !== "touch" || !drawing) return;
          const on =
            (event.type === "pointerup" ||
              (event.type === "pointermove" && !zoomed())) &&
            event.target instanceof Node &&
            drawing.nodes.svg.contains(event.target);
          select(on ? drawing.hit(event.clientX, event.clientY) : null, "tapped");
        };
        for (const type of [
          "pointerover",
          "pointermove",
          "pointerup",
          "pointercancel",
        ] as const)
          node.addEventListener(type, touched, { signal, passive: true });

        const unlistenFocus = host
          ? onCurrentLocation((target, cause) => {
              if (target !== host) return;
              queueMicrotask(() => {
                if (
                  signal.aborted ||
                  !drawing?.reading.series.length ||
                  !host.matches(":focus-visible")
                )
                  return;
                const targetPoint =
                  at ?? place ?? drawing.reading.series[0]?.[0] ?? null;
                select(targetPoint, cause === "step" ? "kept" : "placed");
              });
            })
          : undefined;
        host?.addEventListener(
          "blur",
          () => {
            if (by === "pointer") return;
            place = at ?? place;
            away = at;
            // The ring goes back to the pointer, where that is on another point by now.
            const under = over && pointer ? drawing?.hit(pointer.x, pointer.y) : null;
            select(under && under !== away ? under : null, "pointer");
          },
          { signal },
        );

        const undeclare = declare(node, {
          lfParts: {
            read: () => drawing?.parts() ?? [],
            find: (id) => {
              const plot = drawing;
              if (!id.startsWith(POINT)) return plot?.named(id);
              const point = at && POINT + datumOf(at) === id ? at : plot?.datum(id);
              return point && plot?.partAt(point);
            },
            at: (target) => {
              if (!drawing) return null;
              // Focus on the chart, whose element holds the drawing, takes the point
              // the keys reached, or what the pointer is on unless the reader let its
              // point go; the pointer takes what it is on, wherever the ring is, and
              // along a line whose points stand far apart, the ring's point.
              if (!target.contains(node) || !target.matches(":focus")) {
                const near = pointer && drawing.hit(pointer.x, pointer.y);
                return drawing.partUnder(target, pointer, near ?? at);
              }
              if (by !== "pointer") return at && drawing.partAt(at);
              const under =
                pointer && !away && document.elementFromPoint(pointer.x, pointer.y);
              return under ? drawing.partUnder(under, pointer, at) : null;
            },
            focus: (id) => {
              const point = drawing?.datum(id);
              if (point) select(point, "placed");
            },
            label: (id) =>
              id.startsWith(POINT)
                ? datumWords(id.slice(POINT.length))
                : id.startsWith(AXIS)
                  ? axisName(id.slice(AXIS.length))
                  : id.startsWith(LEGEND)
                    ? `legend, ${unwritten(id.slice(LEGEND.length))}`
                    : id.startsWith(TEXT)
                      ? unwritten(id.slice(TEXT.length))
                      : null,
          },
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            unlistenFocus?.();
            undeclare();
            room.disconnect();
            legend.disconnect();
            cancelRender(frame);
            drawing = undefined;
            if (node.isConnected) layoutChanged(node);
          }),
        );

        const handleAction = (
          plot: ChartDrawing,
          action: typeof Action.Type | null,
        ) => {
          if (!action || action.seq === lastSeq) return;
          lastSeq = action.seq;
          if (action.kind === "dismiss") {
            // Escape lets go of the point the ring stands on, with its tooltip, and so
            // does a press until its release. The keys step on from it, and the pointer
            // reads it again once it has been to another.
            place = by === "pointer" ? place : at;
            away = over ? at : null;
            clearWalk();
            at = null;
            by = "pointer";
            plot.present(null);
            return;
          }
          const landed = stepPoint(plot.reading, at ?? place, action.key);
          at = landed;
          by = "kept";
          place = null;
          plot.present(at);
          if (landed) {
            const walk = walkPlace(plot, landed, shown.ring);
            walked = true;
            stand(walk);
            send(Message.SteppedTo({ said: saidOf(at, by), words: walk.words }));
          } else {
            clearWalk();
            send(Message.SteppedTo({ said: null, words: "" }));
          }
        };

        const followArgs = Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const sourceChanged = next.source !== shown.source;
            shown = next;
            if (sourceChanged && width) draw();
            if (drawing) handleAction(drawing, next.action);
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
            const { body } = compiled;
            const drawn = (margins?: Margins) => {
              const plot = new ChartDrawing(
                bundle,
                body,
                width,
                height - legendHeight,
                margins,
              );
              node.replaceChildren(plot.nodes.built);
              return plot;
            };
            let next = drawn();
            for (let redraws = 2; redraws; redraws--) {
              const wider = next.widerMargins();
              if (!wider) break;
              next = drawn(wider);
            }
            const again = (point: Point | null) =>
              point && next.datum(POINT + datumOf(point));
            at = again(at);
            place = again(place);
            away = again(away);
            drawing = next;
            clearWalk();
            next.nodes.dot.id = shown.ring;
            next.present(at);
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
                info: { axis, lengths: series.map((run) => run.length) },
                said: saidOf(at, by),
              }),
            );
            if (!before) handleAction(next, shown.action);
          }),
        );
        yield* Effect.all([followArgs, drawPlot], { concurrency: 2, discard: true });
      }),
    ),
);

const Model = Schema.Struct({
  waiting: Schema.Boolean,
  info: Schema.NullOr(PlotInfo),
  said: Schema.NullOr(Said),
  action: Schema.NullOr(Action),
});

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

// Whether the page takes comments, as an exported one doesn't.
const Commentable = UiAtom.share(
  Atom.make((get) => readThreads(get).commentable),
  { name: "Chart.commentable" },
);
// The press takes the whole tooltip (chart.css). Focus stays on the chart, whose blur
// lets go of the point.
const commentPress = (h: Html.H<Msg>, part: string) =>
  actionPress(
    h,
    "mark",
    "lf-chart-comment",
    "Comment on this point",
    { action: "comment", disabled: true },
    (press) =>
      press
        .attr("tabindex", "-1")
        .on("mousedown", () => undefined, { preventDefault: "always" })
        .on("click", Message.Commented({ part })),
  );

export const Chart = Html.component({
  name: "Chart",
  props: Props,
  model: Model,
  message: Message,
  reads: { commentable: Commentable },
}).make({
  init: () => ({
    waiting: true,
    info: null,
    said: null,
    action: null,
  }),
  update: {
    StartedDrawing: ($) => ($.model.waiting ? $ : $.evolve({ waiting: true })),
    Settled: ($) => ($.model.waiting ? $.evolve({ waiting: false }) : $),
    Drawn: ($, { info, said }) => $.evolve({ info, said }),
    TipChanged: ($, { said }) =>
      sameSaid($.model.said, said) ? $ : $.evolve({ said }),
    Stepped: ($, { key }) => {
      if (!$.model.info?.lengths.length) return $;
      const seq = ($.model.action?.seq ?? 0) + 1;
      return $.evolve({ action: { seq, kind: "step" as const, key } });
    },
    SteppedTo: ($, { said, words }) => {
      const next = sameSaid($.model.said, said) ? $ : $.evolve({ said });
      return words ? next.run(Announce.make({ words })) : next;
    },
    Dismissed: ($) => {
      const seq = ($.model.action?.seq ?? 0) + 1;
      return $.evolve({ said: null, action: { seq, kind: "dismiss" as const } });
    },
    Commented: ($, { part }) => $.run(ComposeThread.make({ datum: part })),
  },
  view: (h, { waiting, info, said, action }) => {
    const ring = h.id("point");
    const source = bodyText(h.props.value);
    const stated = Number(h.props.attrs?.["data-height"]);
    const drawing = h.div
      .class("lf-chart-drawing")
      .attr("data-lf-gen", "1")
      .onMount(ChartSurface({ source, ring, action }));
    const hold = waiting && Busy(h, {});
    const part = h.reads.commentable && h.props.surface !== "message" && said?.part;
    const tip =
      said &&
      placedTip(h, {
        at: `#${CSS.escape(ring)}`,
        dismissed: Message.Dismissed(),
        hoverable: Boolean(part),
        name: [said.name, part && commentPress(h, part)],
        detail: said.detail,
      });
    // The keys stand on the chart's own element, so they work wherever in it the user is.
    return drawRoot(h, (root) =>
      root
        .style(stated ? { "--lf-chart-height": layoutPx(stated) } : {})
        // A chart with points to step through takes a stop of its own.
        .attr("tabindex", info?.lengths.length ? "0" : undefined)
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
