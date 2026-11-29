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
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { declare, defineWidget, Keys } from "/runtime/effect-widget.js";
import { Announce } from "/runtime/widget-services.js";
import { bodyText } from "/runtime/lib/data-body.js";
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
const Props = Schema.Struct({ host: Host, source: Schema.String });
const PointKey = Schema.NullOr(
  Schema.Struct({ series: Schema.Number, n: Schema.Number }),
);
type Key = typeof PointKey.Type;
const samePoint = (a: Key, b: Key) => a?.series === b?.series && a?.n === b?.n;
const firstPoint = { series: 0, n: 0 };
const Points = Schema.Struct({ at: PointKey, place: PointKey, away: PointKey });
const PlotInfo = Schema.Struct({
  axis: Schema.Literals(["x", "y"]),
  series: Schema.Number,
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
const Message = UiSchema.TaggedEnum({
  Drawn: { info: PlotInfo, points: Points },
  Pointed: { point: PointKey },
  PointerLeft: { showing: Schema.Boolean },
  Touched: {},
  Focused: { step: Schema.Boolean },
  Blurred: {},
  PartFocused: { point: PointKey },
  Stepped: { move: Move },
  Landed: { point: PointKey },
  PreviewEnded: {},
  Dismissed: { at: PointKey, presses: Schema.Number, focused: Schema.Boolean },
  Walked: { words: Schema.String },
});
type Msg = typeof Message.Type;

let plotReady: Promise<PlotBundle> | undefined;
const loadPlot = () => (plotReady ??= import("/vendor/plot.esm.js"));

class ChartFocus extends CustomEvent<boolean> {
  static readonly type = "chart-focus";
  constructor(step: boolean) {
    super(ChartFocus.type, { detail: step });
  }
}

let focusReady: Promise<void> | undefined;
const watchFocus = () =>
  (focusReady ??= import("/runtime/widget-api.js").then(({ onCurrentLocation }) => {
    onCurrentLocation((node, cause) => {
      if (node?.localName === "lf-chart")
        node.dispatchEvent(new ChartFocus(cause === "step"));
    });
  }));

function walkPlace(drawing: ChartDrawing, key: Key) {
  const landed = drawing.point(key);
  if (!landed) return null;
  const { reading, nodes } = drawing;
  const series = reading.series[landed.series] ?? [];
  const position = landed.n + 1;
  const total = series.length;
  const end = (point: Point | undefined) =>
    point && drawing.part(POINT + datumOf(point), () => point)?.element;
  return {
    target: shapeOf(reading, landed) ?? nodes.svg,
    detail: {
      noun: "Point",
      position,
      total,
      list: [end(series[0]), end(series.at(-1))],
    },
    words: [pointWords(landed), `Point ${position} of ${total}`]
      .filter(Boolean)
      .join(", "),
  };
}

type StepRead = { kind: "step"; from: Key; move: typeof Move.Type; point?: Key };
type WalkRead = {
  kind: "walk";
  left: Key;
  walk: Key;
  departed?: Element;
  landed?: ReturnType<typeof walkPlace>;
};
type PreviewRead = { kind: "preview"; showing?: boolean };
type PlotRead = StepRead | WalkRead | PreviewRead;

// The committed node answers private one-shot geometry queries through its
// mounted listener. Plot's drawing, caches and observers stay in the Mount.
class ChartRead extends CustomEvent<PlotRead> {
  static readonly type = "chart-read";
  #failure?: { reason: unknown };

  constructor(read: PlotRead) {
    super(ChartRead.type, { detail: read });
  }

  answer(read: (query: PlotRead) => void) {
    try {
      read(this.detail);
    } catch (reason) {
      this.#failure = { reason };
    }
  }

  ask(node: Element) {
    node.dispatchEvent(this);
    // A native event doesn't propagate a listener's throw to the Command.
    if (this.#failure) throw this.#failure.reason;
  }
}

const PlotRef = Html.ref("Chart.plot", "div");
const plotNode = Effect.gen(function* () {
  const refs = yield* Renderer.Refs;
  const drawn = yield* refs.lookup(PlotRef);
  return drawn._tag === "Some" ? drawn.value : null;
});

const StepPoint = Command.make(
  "StepChartPoint",
  { args: { from: PointKey, move: Move } },
  ({ from, move }) =>
    Effect.gen(function* () {
      const node = yield* plotNode;
      if (!node) return Component.noop;
      const read: StepRead = { kind: "step", from, move };
      new ChartRead(read).ask(node);
      return read.point === undefined
        ? Component.noop
        : Message.Landed({ point: read.point });
    }),
);

const FinishPreview = Command.make(
  "FinishChartPreview",
  { args: { host: Host, at: PointKey, presses: Schema.Number } },
  ({ host, at, presses }) =>
    Effect.gen(function* () {
      yield* Effect.callback<void>((resume) => {
        const frame = nextRender(() => resume(Effect.void));
        return Effect.sync(() => cancelRender(frame));
      });
      const node = yield* plotNode;
      if (!node) return Component.noop;
      const read: PreviewRead = { kind: "preview" };
      new ChartRead(read).ask(node);
      return read.showing === false
        ? Message.Dismissed({ at, presses, focused: host.matches(":focus") })
        : Component.noop;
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
    Effect.gen(function* () {
      const node = yield* plotNode;
      if (!node) return Component.noop;
      const read: WalkRead = { kind: "walk", left, walk };
      if (left || walk) new ChartRead(read).ask(node);
      read.departed?.dispatchEvent(
        new CustomEvent(WALK, { bubbles: true, composed: true }),
      );
      if (refresh)
        host.dispatchEvent(
          new CustomEvent(PREVIEW, { bubbles: true, composed: true, detail: { aim } }),
        );
      if (!read.landed) return Component.noop;
      const { target, detail, words } = read.landed;
      target.dispatchEvent(
        new CustomEvent(WALK, { bubbles: true, composed: true, detail }),
      );
      return Message.Walked({ words });
    }),
);

const ChartSurface = Mount.makeStream(
  "ChartSurface",
  { args: { ...Props.fields, ...Points.fields } },
  (node: HTMLDivElement, initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const { host } = initial;
        const hosted =
          host.ownerDocument.documentElement.hasAttribute("data-lf-interactive");
        const controller = new AbortController();
        const { signal } = controller;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const redraw = yield* Queue.sliding<void>(1);
        const first = Promise.withResolvers<void>();
        let shown = initial;
        let drawing: ChartDrawing | undefined;
        let width = 0;
        let height = 0;
        let legendHeight = 0;
        let asked = false;
        let declared: object | null = null;
        let frame = 0;
        const rendered = (value: boolean) =>
          host.classList.toggle("lf-rendered", value);
        const settle = () => {
          rendered(true);
          first.resolve();
        };
        const draw = () => Queue.offerUnsafe(redraw, undefined);
        const room = sizeObserver(([entry]) => {
          const box = entry?.contentRect;
          const next = Math.round(box?.width ?? 0);
          if (!box || !next || next === width) return;
          width = next;
          if (drawing) draw();
          else {
            height = box.height;
            // The first drawing releases the host's reserved height.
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
            drawing = undefined;
            declared = null;
            rendered(false);
            keeps(host, "tabindex", null);
            if (asked && host.isConnected) layoutChanged(host);
            first.resolve();
          }),
        );

        node.addEventListener(
          ChartRead.type,
          (event) => {
            if (!(event instanceof ChartRead)) return;
            event.answer((read) => {
              if (read.kind === "preview") read.showing = declared !== null;
              else if (drawing && read.kind === "step") {
                const { reading } = drawing;
                const { from, move } = read;
                const point = drawing.point(from);
                const next =
                  move === "previous-series" || move === "next-series"
                    ? cross(reading, point, move === "previous-series" ? -1 : 1)
                    : step(
                        reading,
                        point,
                        move === "previous" ? -1 : move === "next" ? 1 : move,
                      );
                read.point = pointKey(next);
              } else if (drawing && read.kind === "walk") {
                const before = drawing.point(read.left);
                if (before)
                  read.departed = shapeOf(drawing.reading, before) ?? drawing.nodes.svg;
                read.landed = walkPlace(drawing, read.walk);
              }
            });
          },
          { signal },
        );

        const leave = () => send(Message.PointerLeft({ showing: declared !== null }));
        const aim = (event: PointerEvent) => {
          if (event.pointerType === "mouse" && event.buttons) return;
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
        if (hosted)
          host.addEventListener(
            ChartFocus.type,
            (event) => {
              if (event instanceof ChartFocus) focus(event.detail);
            },
            { signal },
          );
        else host.addEventListener("focus", () => focus(false), { signal });
        host.addEventListener("blur", () => send(Message.Blurred()), { signal });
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
            const point = drawing?.point(shown.at);
            const preview =
              point && drawing
                ? { ...sayPoint(point), at: drawing.nodes.dot.getBoundingClientRect() }
                : null;
            if (route) declared = preview;
            return preview;
          },
          lfParts: {
            read: () => [],
            find: (id) => {
              if (!id.startsWith(POINT)) return null;
              asked = true;
              const plot = drawing;
              return plot?.part(id, () => {
                const at = plot.point(shown.at);
                return at && POINT + datumOf(at) === id ? at : plot.datum(id);
              });
            },
            at: (target) => {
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
              const point = drawing?.datum(id);
              if (point) send(Message.PartFocused({ point: pointKey(point) }));
            },
            label: (id) =>
              id.startsWith(POINT) ? datumWords(id.slice(POINT.length)) : null,
          },
        });

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const sourceChanged = next.source !== shown.source;
            shown = next;
            if (sourceChanged && width) draw();
            drawing?.present(drawing.point(shown.at), drawing.point(shown.away));
          }),
        ).pipe(Effect.forkScoped);

        // Register drawing work before an offscreen sample can report arrival.
        queueMicrotask(() => {
          if (signal.aborted) return;
          measure(host, () => {
            if (signal.aborted) return;
            host.dispatchEvent(new PendingTaskEvent(first.promise));
            room.observe(host);
          });
        });

        let compiled: { source: string; body: Function } | undefined;
        let bundle: PlotBundle | undefined;
        yield* Stream.runForEach(Stream.fromQueue(redraw), () =>
          Effect.gen(function* () {
            bundle ??= yield* Effect.promise(async () => {
              const [plot] = await Promise.all([loadPlot(), hosted && watchFocus()]);
              return plot;
            });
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
              const point = before?.point(key);
              return point ? pointKey(next.datum(POINT + datumOf(point))) : null;
            };
            const points = {
              at: again(shown.at),
              place: again(shown.place),
              away: again(shown.away),
            };
            drawing = next;
            next.present(next.point(points.at), next.point(points.away));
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
            send(
              Message.Drawn({ info: { axis, series: series.length, height }, points }),
            );
          }),
        );
      }),
    ),
);

const Model = Schema.Struct({
  ...Points.fields,
  info: Schema.NullOr(PlotInfo),
  by: Schema.Literals(["pointer", "focus", "key"]),
  over: Schema.Boolean,
  presses: Schema.Number,
  walked: PointKey,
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
  return next.evolve({ walked: null }).run(
    SpeakPoint.make({
      host: $.props.host,
      refresh: true,
      aim: aim && at !== null,
      left: $.model.walked,
      walk: null,
    }),
  );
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

export const Chart = Html.component({
  name: "Chart",
  props: Props,
  model: Model,
  message: Message,
}).make({
  init: () => ({
    at: null,
    place: null,
    away: null,
    info: null,
    by: "pointer",
    over: false,
    presses: 0,
    walked: null,
  }),
  update: {
    Drawn: ($, { info, points }) => {
      const next = $.evolve({ info, ...points, walked: null });
      return $.model.at
        ? next.run(
            SpeakPoint.make({
              host: $.props.host,
              refresh: true,
              aim: false,
              left: null,
              walk: null,
            }),
          )
        : next;
    },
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
      return info?.series ? choose($, at ?? place ?? firstPoint, "focus", step) : $;
    },
    Blurred: ($) => {
      const { at, by, over, place } = $.model;
      return choose($, over ? at : null, "pointer", false, {
        place: at && by !== "pointer" ? at : place,
      });
    },
    PartFocused: ($, { point }) => choose($, point, "focus"),
    Stepped: ($, { move }) =>
      $.run(StepPoint.make({ from: $.model.at ?? $.model.place, move })),
    Landed: ($, { point }) =>
      $.evolve({ at: point, by: "key", place: null, walked: point }).run(
        SpeakPoint.make({
          host: $.props.host,
          refresh: !samePoint($.model.at, point),
          aim: point !== null,
          left: null,
          walk: point,
        }),
      ),
    PreviewEnded: ($) =>
      $.run(
        FinishPreview.make({
          host: $.props.host,
          at: $.model.at,
          presses: $.model.presses,
        }),
      ),
    Dismissed: ($, { at, presses, focused }) => {
      const model = $.model;
      if (!samePoint(model.at, at) || model.presses !== presses) return $;
      return choose($, null, "pointer", false, {
        place: focused ? at : model.place,
        away: model.over ? at : model.away,
      });
    },
    Walked: ($, { words }) => $.run(Announce.make({ words })),
  },
  view: (h, { at, place, away, info }) => {
    const drawing = h.div
      .ref(PlotRef)
      .class("lf-chart-drawing")
      .style(info ? { blockSize: layoutPx(info.height) } : {})
      .onMount(ChartSurface({ ...h.props, at, place, away }));
    const commands = rows(info);
    return commands.length
      ? h.div
          .onMount(Keys({ scope: { title: "On a chart", rows: commands } }))
          .children(drawing)
      : h.div.children(drawing);
  },
});

defineWidget("lf-chart", Chart, {
  inputs: (host) => ({ host, source: bodyText(host) }),
});
