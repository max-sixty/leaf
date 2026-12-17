/* The points of a chart a reader reads one at a time: where each datum stands as Plot
 * drew it, which one a pointer or a finger aims at, the next one a key steps to, and
 * what each says.
 *
 * Plot draws the chart and owns its geometry, and what a mark's tip reads of it. So
 * each mark that says its values gets the tip Plot would give it (`inferTips`), built
 * from Plot's own `tip`, `pointer` and `initializer`, except that Plot's pointer gives
 * it no listener and it draws nothing: the mark itself has no `tip`, so Plot draws
 * none, and the chart's tooltip says the point (lf-chart.js). Plot hands that tip what
 * it hands its own: the mark's index and channels, scaled and raw (`values.channels`),
 * and its tip's `px` and `py` channels with every transform their scale applies. This
 * reads them once per drawing and keeps one point per datum under the name Plot gives
 * it, its mark, facet and index. A point stands where Plot's pointer reads a datum
 * (`anchorX`, `anchorY`): the middle of a band or an extent, the mark's `frameAnchor`
 * on an axis it has no channel for, and its facet's offset; and then where the mark
 * draws it, moved by its `dx` and `dy`, which Plot's pointer leaves out.
 *
 * The pointer and a finger pick by Plot's pointer's rule (`pointerK`), each mark by its
 * own tip: the nearest of its points within 40px (the tip's `maxRadius`), measured
 * along one axis, the other counting a hundredth inside a facet's frame and whole
 * outside it, or along both alike. The axis is the one the tip names. Without a tip, it
 * is the axis the mark's points stand at. A mark that spans one axis only, as a bar's
 * length or an area's band does (`x1` and `x2`, or `y1` and `y2`), stands at the
 * other: an upright bar or an area along x, a horizontal bar along y, the stacked parts
 * of one bar included. A mark that draws each datum alone, as a dot does, reads both.
 * Any other mark, such as a line, reads along the axis the chart's points stand at,
 * which the keys step along: x for a line over time or numbers, y for one down a time
 * axis. Each point is measured from the tip's `px` and `py` where it names them. Then
 * the marks' and facets' nearest are compared whole, the first of equals winning. Each
 * move reads every point of the chart under the pointer, as Plot's pointer does, and of
 * no other.
 *
 * Plot's own pointer could do the picking. It would run against a stand-in for the svg
 * it listens on (`context.ownerSVGElement`) that hears only the pointer's moves, so it
 * never pins a pick on a press, and the chart would read each pick from the render the
 * pointer calls with it. That drives the pointer through a context Plot doesn't
 * document, and a faceted pick arrives a frame late, so this module copies the rule
 * instead. If Plot called a function with each pick, the chart could run Plot's own
 * pointer and delete the copy.
 *
 * A key steps through the points a reader reads: along a series, in the order its
 * points stand along the chart's axis in their facet, and across to the next series at
 * the place nearest along that axis, each facet's series its own. Points that stand
 * together and say the same, as a dot drawn on a line's own data, are one reading.
 * Each mark still picks its own points by its own rule, and a pick of any of them reads
 * as the first mark's point. Two points that say different things at one place are
 * both read. A datum keeps its point across drawings by its mark, its facet and its
 * channels' values, so a resize that drops other data leaves the reader where they
 * were.
 *
 * Which marks say their values: every mark with Plot's `tip` option or a `title` channel
 * (whose SVG `<title>` `chart-drawing.ts` removes); when no mark sets either, every
 * line, area, bar, cell, dot and rect. Plot collapses omitted `tip`, `tip: false` and
 * `tip: null` to `null`, and drops `title: null` from `channels`, so a mark stays silent
 * beside a tipped or titled mark by omitting both or setting `title: null`.
 *
 * What a point says: the rows Plot's tip says (`tipSources` and `tipRows`, Plot's
 * `getSourceChannels` and `formatChannels`), a line each, its label then its value as
 * Plot's tip draws it ("week 6", "offline sessions 8,412"), each label said once as
 * Plot's tip says it. Where the point stands comes first, its facets, the axis it
 * stands along and the series it is drawn in; then what it measures, a number on a
 * scale it doesn't stand at, a stacked one the datum's own share of the stack. Where
 * both axes measure, as in a scatter, x is where it stands. A mark's `title` channel
 * says something else: its first line as the name, the rest beneath. A channel the
 * tip's `format` words reads as that format, which Plot turns into a function as it
 * does for its own tip; the others read as a reader says them, a time as a date rather
 * than Plot's ISO date.
 *
 * Rejected: a measure's value before its label ("8,412 offline sessions"). A chart with
 * generic labels then alternated "x 2" with "2 y", a long label such as "share of
 * checkout traffic (%)" read awkwardly after its number, and the author had to label
 * each axis by what it counts for the line to read at all. */

import type { Mark } from "@observablehq/plot";

// The scales a datum stands at rather than measures on.
const PLACES = new Set(["band", "point", "ordinal", "utc", "time"]);
const CATEGORIES = new Set(["ordinal", "categorical"]);
// Plot's pointer: how far a point may stand from the aim, and how little the axis a tip
// doesn't read along counts inside a frame.
const RADIUS = 40;
const SQUASH = 0.01;

export type PlotBundle = typeof import("/vendor/plot.esm.js");
type PlotModule = PlotBundle["Plot"];
type Scale = {
  type?: string;
  label?: string;
  bandwidth?: () => number;
} & ((value: unknown) => number);
type Channel = {
  value: ArrayLike<unknown>;
  scale?: string | null;
  label?: string;
  hint?: { length?: boolean };
};
type Values = { [key: string]: ArrayLike<number> | undefined } & {
  channels: { [key: string]: Channel | undefined };
};
type Scales = { [key: string]: Scale | undefined };
type Dimensions = {
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  width: number;
  height: number;
};
type Sources = { [key: string]: Channel | true | undefined };
type Format = { [key: string]: unknown };
type Row = { key: string; label?: string | null; value?: unknown };
type Drawn = {
  values: Values;
  scales: Scales;
  fx: unknown;
  fy: unknown;
  fi?: number | undefined;
  left: number;
  bottom: number;
  number: (value: number) => string | undefined;
  sources: Sources;
  format: Format;
  authored: Format;
  rows: (
    this: { format: Format },
    i: number,
    index: { fx?: unknown; fy?: unknown },
    sources: Sources,
    scales: Scales,
    values: Values,
  ) => Iterable<Row>;
};
type Frame = {
  tx: number;
  ty: number;
  kx: number;
  ky: number;
  reach: number;
  frame: Dimensions;
  points: Point[];
};
export type Point = {
  x: number;
  y: number;
  px: number;
  py: number;
  ax: number;
  ay: number;
  i: number;
  order: number;
  drawn: Drawn;
  series: number;
  n: number;
  said?: string;
  datum?: string;
  same?: Point;
};
// What a mark draws for its data: a box per datum, a line or an area through a run of
// data, or anything else, such as a dot per datum.
type Kind = "box" | "line" | "area" | "other";
type Rendered = {
  node: Element | null;
  kind: Kind;
  shapes?: Map<number, Element | null>;
};
export type Reading = {
  points: Point[];
  series: Point[][];
  frames: Frame[];
  axis: "x" | "y";
  named?: Map<string, Point>;
  boxed?: Map<Element, Point>;
  rendered: Map<number | undefined, Rendered>[];
};
type Render = (
  this: Drawable,
  index: (ArrayLike<number> & { fi?: number }) | null,
  ...rest: unknown[]
) => Element | null;
type Drawable = Mark & {
  data?: any;
  channels?: { [key: string]: unknown };
  tip?: unknown;
  facet?: unknown;
  facetAnchor?: unknown;
  format: Format;
  frameAnchor?: string;
  dx?: number;
  dy?: number;
  render: Render;
};

const placed = (scale: Scale | undefined) =>
  Boolean(scale?.type && PLACES.has(scale.type));

// The axis a chart's points stand at: y where only y places them, and x otherwise.
const standsAlong = ({ x, y }: Scales) => (placed(y) && !placed(x) ? "y" : "x");

// The axis a mark's points stand at: the one it doesn't span where it spans only one,
// and otherwise the chart's.
function markStandsAlong(values: Values, scales: Scales) {
  const spansX = Boolean(values.x1 && values.x2);
  const spansY = Boolean(values.y1 && values.y2);
  return spansX === spansY ? standsAlong(scales) : spansX ? "y" : "x";
}

function* marksIn(Plot: PlotModule, marks: unknown): Generator<Drawable> {
  if (Array.isArray(marks)) for (const mark of marks) yield* marksIn(Plot, mark);
  else if (marks instanceof Plot.Mark) yield marks as Drawable;
}

// How much each axis counts in the distance to a mark's points, by Plot's names for
// its pointers: along x, along y, or both alike.
const weights = (pointer = ""): [number, number] =>
  /^x$/i.test(pointer) ? [1, SQUASH] : /^y$/i.test(pointer) ? [SQUASH, 1] : [1, 1];

// Where a mark stands a datum on an axis it has no channel for: Plot's frame anchor
// (`applyFrameAnchor`), which its marks and its pointer read too.
function frameAnchored(
  anchor: string | undefined = "middle",
  dimensions: Dimensions,
): [number, number] {
  const { marginLeft, marginRight, marginTop, marginBottom, width, height } =
    dimensions;
  return [
    /left$/.test(anchor)
      ? marginLeft
      : /right$/.test(anchor)
        ? width - marginRight
        : (marginLeft + width - marginRight) / 2,
    /^top/.test(anchor)
      ? marginTop
      : /^bottom/.test(anchor)
        ? height - marginBottom
        : (marginTop + height - marginBottom) / 2,
  ];
}

/** The marks that read the points of `marks` that say their values, to draw beside
 * them, so the reading `done` returns holds their points once `Plot.plot` returns.
 * Plot draws no tip for them. */
export function readPoints({ Plot, tipSources, tipRows }: PlotBundle, marks: unknown) {
  const all = [...marksIn(Plot, marks)];
  const asked = all.filter((mark) => mark.tip || mark.channels?.title);
  const drawsData = [
    Plot.Area,
    Plot.BarX,
    Plot.BarY,
    Plot.Cell,
    Plot.Dot,
    Plot.Line,
    Plot.Rect,
  ];
  const tipped = asked.length
    ? asked
    : all.filter((mark) => drawsData.some((kind) => mark instanceof kind));
  const number = Plot.formatNumber();
  const points: Point[] = [];
  const frames: Frame[] = [];
  const series = new Map<string, Point[]>();
  // The readings standing at each place, and once a second point stands there, each
  // by what it says, so a place many points share costs one reading of each.
  const standing = new Map<string, { first: Point; said?: Map<string, Point> }>();
  let chart: Scales | null = null;
  // What each mark that says its values drew in each facet it drew, by the facet's
  // number: the shape that is a datum's bar, cell or dot (`drawnOf`), and the path that
  // is a run's line or area (`runOf`). The number is Plot's own (`index.fi`), which its
  // types don't declare, so a mark drawn twice under one number, as every facet would
  // be without it, names no drawing there.
  const boxes = [Plot.BarX, Plot.BarY, Plot.Cell, Plot.Rect];
  const rendered: Map<number | undefined, Rendered>[] = tipped.map(() => new Map());
  // Each mark's tip as Plot builds it from the mark's `tip` option (`inferTips`): the
  // mark's data and, through an initializer, its channels; Plot's pointer's `px` and
  // `py` channels, without the pointer itself; and in place of its drawing, a reading.
  const readers = tipped.map((mark, order) => {
    const kind: Kind = boxes.some((box) => mark instanceof box)
      ? "box"
      : mark instanceof Plot.Line
        ? "line"
        : mark instanceof Plot.Area
          ? "area"
          : "other";
    const render = mark.render;
    const drawings = rendered[order];
    mark.render = function (index, ...rest) {
      const node = render.call(this, index, ...rest);
      const facet = index?.fi;
      drawings?.set(facet, { node: drawings.has(facet) ? null : node, kind });
      return node;
    };
    const given = mark.tip;
    mark.tip = null;
    const options: { [key: string]: unknown } =
      typeof given === "string"
        ? { pointer: given }
        : given === true || !given
          ? {}
          : { ...given };
    const reach = Number(options.maxRadius ?? RADIUS) ** 2;
    const derived = Plot.initializer(
      { ...options, x: null, y: null },
      (_data, _facets, _channels, _scales, _dimensions, context) =>
        (
          context as unknown as {
            getMarkState(
              mark: Drawable,
            ): ReturnType<Parameters<PlotModule["initializer"]>[1]>;
          }
        ).getMarkState(mark),
    );
    const {
      render: _pointer,
      channels,
      ...tipOptions
    } = Plot.pointer(derived) as {
      render?: unknown;
      channels?: { [key: string]: any };
    };
    // A datum with no `px` or `py` is drawn all the same, so it stays in the reading,
    // for the keys to reach; only the pointer passes it by, as Plot's does.
    const { px, py } = channels ?? {};
    const reader = Plot.tip(mark.data, {
      ...tipOptions,
      channels: {
        ...channels,
        ...(px && { px: { ...px, filter: null } }),
        ...(py && { py: { ...py, filter: null } }),
      },
      title: null,
      render: read as unknown as NonNullable<
        NonNullable<Parameters<PlotModule["tip"]>[1]>["render"]
      >,
    });
    const tip = reader as unknown as Drawable;
    tip.facet = mark.facet;
    tip.facetAnchor = mark.facetAnchor;
    const authored = { ...tip.format };
    return reader;

    function read(
      this: Drawable,
      index: (Iterable<number> & { fx?: unknown; fy?: unknown; fi?: number }) | null,
      scales: Scales,
      values: Values,
      dimensions: Dimensions,
    ) {
      if (!index) return null;
      chart ??= scales;
      const { x, y, fx, fy } = scales;
      let tx = fx ? fx(index.fx) - dimensions.marginLeft : 0;
      let ty = fy ? fy(index.fy) - dimensions.marginTop : 0;
      if (x?.bandwidth) tx += x.bandwidth() / 2;
      if (y?.bandwidth) ty += y.bandwidth() / 2;
      const [cx, cy] = frameAnchored(mark.frameAnchor, dimensions);
      const px = along(values.x1, values.x2, values.x, cx);
      const py = along(values.y1, values.y2, values.y, cy);
      const [dx, dy] = [Number(mark.dx) || 0, Number(mark.dy) || 0];
      const { px: PX, py: PY } = values;
      // The axis its author's tip names (`pointerX`, `pointerY`, or both where it names
      // none); without a tip, each rule picks along its own axis (matching Plot's
      // `withTip`), any other single-datum mark such as a dot reads both, and lines,
      // areas and boxes pick along the axis their points stand at.
      const [kx, ky] = weights(
        given
          ? (options.pointer as string | undefined)
          : kind === "other"
            ? mark instanceof Plot.RuleY
              ? "y"
              : mark instanceof Plot.RuleX
                ? "x"
                : "xy"
            : markStandsAlong(values, scales),
      );
      const frame: Frame = { tx, ty, kx, ky, reach, frame: dimensions, points: [] };
      frames.push(frame);
      const { channels } = values;
      const drawn: Drawn = {
        values,
        scales,
        fx: index.fx,
        fy: index.fy,
        fi: index.fi,
        left: tx + dimensions.marginLeft,
        bottom: ty + dimensions.height - dimensions.marginBottom,
        number,
        // As Plot's tip reads them: its title alone where the mark has one.
        sources: tipSources.call(
          this,
          "title" in values ? { title: channels.title } : channels,
          scales,
        ) as Sources,
        format: this.format,
        authored,
        rows: tipRows,
      };
      const drawnIn = seriesOf(values, scales);
      for (const i of index) {
        const local = { px: px(i), py: py(i) };
        const at = { x: local.px + tx + dx, y: local.py + ty + dy };
        if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
        // Where an aim measures it from in its frame: the tip's own values, scaled as
        // Plot scales them, or where the mark draws it, its offsets included.
        const aim = {
          ax: PX ? (PX[i] ?? NaN) : local.px + dx,
          ay: PY ? (PY[i] ?? NaN) : local.py + dy,
        };
        const point: Point = {
          ...at,
          ...local,
          ...aim,
          i,
          order,
          drawn,
          series: 0,
          n: 0,
        };
        frame.points.push(point);
        const place = `${at.x},${at.y}`;
        const here = standing.get(place);
        if (!here) standing.set(place, { first: point });
        else {
          here.said ??= new Map([[saying(here.first), here.first]]);
          const same = here.said.get(saying(point));
          if (same) {
            point.same = same;
            continue;
          }
          here.said.set(saying(point), point);
        }
        points.push(point);
        const run = `${String(index.fi ?? "")}|${drawnIn ? `series ${String(drawnIn[i])}` : order}`;
        if (!series.has(run)) series.set(run, []);
        series.get(run)?.push(point);
      }
      return null;
    }
  });
  return {
    marks: readers,
    done(): Reading {
      const axis = standsAlong(chart ?? {});
      const local = axis === "x" ? "px" : "py";
      const order = (a: Point, b: Point) => a[local] - b[local];
      const runs = [...series.values()].filter((run) => run.length);
      runs.forEach((run, s) => {
        run.sort(order);
        run.forEach((point, n) => Object.assign(point, { series: s, n }));
      });
      return { points, series: runs, frames, axis, rendered };
    },
  };
}

const along = (
  V1: ArrayLike<number> | undefined,
  V2: ArrayLike<number> | undefined,
  V: ArrayLike<number> | undefined = V1,
  middle: number,
) =>
  V1 && V2
    ? (i: number) => ((V1[i] ?? NaN) + (V2[i] ?? NaN)) / 2
    : V
      ? (i: number) => V[i] ?? NaN
      : () => middle;

// The series a mark's datum is drawn in: its z, or the category its colour names.
function seriesOf({ channels }: Values, scales: Scales) {
  if (channels.z) return channels.z.value;
  for (const key of ["fill", "stroke"]) {
    const channel = channels[key];
    const type = channel?.scale ? scales[channel.scale]?.type : undefined;
    if (channel && type && CATEGORIES.has(type)) return channel.value;
  }
  return null;
}

// What a point says, kept on it once read.
const saying = (point: Point) => (point.said ??= JSON.stringify(sayPoint(point)));

/** The point nearest `x`, `y`, in the drawing's coordinates, by Plot's pointer's rule,
 * or null where none stands near enough. */
export function nearest({ frames }: Reading, x: number, y: number) {
  let best: Point | null = null;
  let bestReach = Infinity;
  for (const { tx, ty, kx, ky, reach, frame, points } of frames) {
    // The aim in its facet's frame as Plot's pointer measures it, and how much each
    // axis counts there.
    const [xf, yf] = [x - tx, y - ty];
    const kpx = xf < frame.marginLeft || xf > frame.width - frame.marginRight ? 1 : kx;
    const kpy = yf < frame.marginTop || yf > frame.height - frame.marginBottom ? 1 : ky;
    let near: Point | null = null;
    let within = reach;
    for (const point of points) {
      const ox = kpx * (point.ax - xf);
      const oy = kpy * (point.ay - yf);
      const distance = ox * ox + oy * oy;
      if (distance <= within) ((near = point), (within = distance));
    }
    if (!near) continue;
    const whole = (near.ax - xf) ** 2 + (near.ay - yf) ** 2;
    if (whole < bestReach) ((best = near), (bestReach = whole));
  }
  return best?.same ?? best;
}

/* What names a point's datum across drawings: its mark, its facet and the values of its
 * channels, as the data says them rather than as a drawing places them. It is one token
 * a reader can read, the mark's place among the marks that say their values and then
 * each value under its channel's name, `;` between them: "0;x=2026-05-11;y=26", a time
 * as its ISO date, with its time of day where it has one. A name or value keeps its own
 * characters but whitespace, `%`, `;` and `=`, which it writes as a URI does. So the
 * token is the datum's name wherever it is kept, as the id of a comment on it
 * (lf-chart.js), and an agent reading the comment reads the datum in it.
 *
 * Every value names the datum, a measure included, so a datum whose value changes is
 * another datum, as a stacked segment is once a segment below it changes, and a
 * redraw's own data is the same data. */

/** A value as its datum's token writes it. */
export function written(value: unknown) {
  const said =
    value instanceof Date
      ? Number.isNaN(value.getTime())
        ? ""
        : value
            .toISOString()
            .replace(/\.000Z$/, "Z")
            .replace(/T00:00:00Z$/, "")
      : value == null
        ? ""
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
  return said.replace(/[%;=\s\p{Cc}]/gu, encodeURIComponent);
}

/** The datum's entries after its mark: its facets, then each channel's value. */
function* entries({ i, drawn }: Point) {
  if (drawn.fx != null) yield `fx=${written(drawn.fx)}`;
  if (drawn.fy != null) yield `fy=${written(drawn.fy)}`;
  const { channels } = drawn.values;
  for (const key in channels)
    yield `${written(key)}=${written(channels[key]?.value[i])}`;
}

/** The shape Plot drew for a point's datum where its mark fills a box for each datum,
 * as a bar, a bin, a cell or a rect does: in the point's facet, the `<rect>`, or the
 * `<path>` a bar with rounded corners is, that Plot's join bound to the datum's index
 * (d3's `__data__`), inside any link or clip Plot wraps it in. Null for a dot, a line's
 * vertex or an area's, which wear a ring instead (`drawnOf` finds a dot's shape). */
export const shapeOf = (reading: Reading, point: Point) =>
  reading.rendered[point.order]?.get(point.drawn.fi)?.kind === "box"
    ? drawnOf(reading, point)
    : null;

/** The shape Plot drew for a point's datum alone, as a bar or a dot. Null where there
 * is none, as for a line's vertex, and wherever the chart can't be sure which shape is
 * the datum's: where two shapes hold it, where the mark drew twice in what reads as one
 * facet, or where a render transform has drawn the mark again since, as Plot's pointer
 * does, replacing what it drew first. A transform that joins other data to the shapes it drew, reusing them,
 * has the facet's shapes read again. The first ask of a facet reads its shapes, one
 * pass, and each ask after it is one lookup while the shape it finds still holds its
 * datum. */
export function drawnOf(
  { rendered }: Reading,
  { order, i, drawn }: Point,
): Element | null {
  const facet = rendered[order]?.get(drawn.fi);
  const root = facet?.node;
  if (!facet || !root?.parentNode) return null;
  let shape = facet.shapes?.get(i);
  if (!facet.shapes || (shape && boundTo(shape) !== i)) {
    facet.shapes = shapesIn(root);
    shape = facet.shapes.get(i);
  }
  return shape && root.contains(shape) ? shape : null;
}

const boundTo = (shape: Element) => (shape as { __data__?: unknown }).__data__;

/** The point whose datum Plot drew as the box `node`, where its mark fills a box for
 * each datum (`shapeOf`), or null. The first ask of a drawing finds each such point's
 * shape, one pass, so each ask after it is one lookup. */
export function boxPoint(reading: Reading, node: Element) {
  if (!reading.boxed) {
    reading.boxed = new Map();
    for (const point of reading.points) {
      const shape = shapeOf(reading, point);
      if (shape) reading.boxed.set(shape, point);
    }
  }
  return reading.boxed.get(node) ?? null;
}

// Whether Plot bound `node` to datum `i`, or to a run of data holding it, as a line's
// path is.
const holds = (node: Element, i: number) => {
  const bound = boundTo(node);
  return (
    bound === i ||
    (typeof bound === "object" &&
      bound !== null &&
      Array.prototype.includes.call(bound, i))
  );
};

/** The path a line or an area mark drew through `point`, with the mark's kind, or
 * null. */
export function runOf({ rendered }: Reading, { order, i, drawn }: Point) {
  const facet = rendered[order]?.get(drawn.fi);
  if (!facet?.node || (facet.kind !== "line" && facet.kind !== "area")) return null;
  for (const path of facet.node.querySelectorAll("path"))
    if (holds(path, i)) return { path, kind: facet.kind };
  return null;
}

/** Each line a mark that says its values drew, in the facets it drew. */
export function* linesOf({ rendered }: Reading) {
  for (const facets of rendered)
    for (const { node, kind } of facets.values())
      if (kind === "line" && node) yield* node.querySelectorAll("path");
}

/** Each datum's shape under a mark's drawing, or null for a datum two shapes hold. */
function shapesIn(root: Element) {
  const shapes = new Map<number, Element | null>();
  for (const shape of root.querySelectorAll("rect, path, circle")) {
    const datum = boundTo(shape);
    if (typeof datum === "number") shapes.set(datum, shapes.has(datum) ? null : shape);
  }
  return shapes;
}

/** The token naming a point's datum, kept on it once read. */
export const datumOf = (point: Point) =>
  (point.datum ??= [String(point.order), ...entries(point)].join(";"));

/** The point of `reading` holding the datum `datum` names, if it draws it. The first
 * ask of a drawing names each of its points (`datumOf`), one pass, so each ask after it
 * is one lookup however the points stand. Of two points with one name, the first
 * drawn holds it. */
export function datumPoint(reading: Reading, datum: string) {
  if (!reading.named) {
    reading.named = new Map();
    for (const point of reading.points) {
      const name = datumOf(point);
      if (!reading.named.has(name)) reading.named.set(name, point);
    }
  }
  return reading.named.get(datum) ?? null;
}

/** A datum's token in words, each value after its channel's name, for a datum the
 * chart no longer draws: "x 2026-05-11, y 26". */
export const datumWords = (datum: string) =>
  datum
    .split(";")
    .slice(1)
    .map((entry) => {
      const [key = "", value = ""] = entry.split("=");
      return `${unwritten(key)} ${unwritten(value)}`.trim();
    })
    .join(", ");

// A value as its token wrote it, back in its own characters. A token an agent wrote
// by hand may hold a `%` that writes nothing, and reads as it stands.
export function unwritten(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Where `at` falls along `run`, sorted along `local`: the index of its first point
// there or beyond.
function seek(run: Point[], local: "px" | "py", at: number) {
  let lo = 0;
  for (let hi = run.length; lo < hi;) {
    const mid = (lo + hi) >>> 1;
    if ((run[mid] as Point)[local] < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The point in the target series nearest `from` along the chart's axis, in its
 * own facet, so a key crossing facets keeps its place. */
export function cross(reading: Reading, from: Point, series: number) {
  const run = reading.series[series];
  if (!run) return from;
  const local = reading.axis === "x" ? "px" : "py";
  const lo = seek(run, local, from[local]);
  const [before, after] = [run[lo - 1], run[lo]];
  if (!before) return after ?? from;
  if (!after) return before;
  return from[local] - before[local] <= after[local] - from[local] ? before : after;
}

/** What a point says: its name, where it stands, and its detail, what it measures
 * there, a line each. */
export function sayPoint({ i, drawn }: Point): { name: string; detail: string[] } {
  const { scales, sources, format, authored } = drawn;
  const axisOf = (key: string) => /^([xy])[12]?$/.exec(key)?.[1];
  // The scale a channel's value stands on: its axis's, its facet's or its own.
  const scaleOf = (key: string) => {
    const channel = sources[key];
    const name = axisOf(key) ?? (channel === true ? key : channel?.scale);
    return name ? scales[name] : undefined;
  };
  const say = (value: unknown, scale?: Scale) => {
    const temporal = scale?.type === "utc" || scale?.type === "time";
    if (value instanceof Date || (temporal && value != null))
      return sayDate(new Date(value as string | number | Date), scale?.type !== "time");
    // A number a category names, such as a year on a band, reads as written.
    if (typeof value === "number" && !placed(scale)) return drawn.number(value) ?? "";
    return value == null ? "" : String(value);
  };
  // The words for each channel the tip says: those of the author's tip `format`, which
  // Plot made a function of, an axis's two ends taking the axis's; else the reader's
  // words above, a time as a reader says it rather than as Plot's ISO date.
  const words: Format = {};
  for (const key of Object.keys(sources)) {
    const given = authored[key] ?? authored[key.replace(/^([xy])[12]$/, "$1")];
    const own = format[key];
    words[key] =
      (typeof given === "string" || typeof given === "function") &&
      typeof own === "function"
        ? own
        : (value: unknown) => say(value, scaleOf(key));
  }
  const title = sources.title;
  if (title && title !== true) {
    const said = words.title as (value: unknown, i: number) => unknown;
    const [first = "", ...rest] = String(said(title.value[i], i) ?? "").split("\n");
    return { name: first, detail: rest };
  }
  const across = placed(scales.y) && !placed(scales.x);
  const [first, second] = across ? ["y", "x"] : ["x", "y"];
  // A row measures where it says a number on a scale it doesn't stand at; the axis a
  // point stands along, its facets and its series name where it stands, and come first.
  const measures = ({ key }: Row) => {
    const axis = axisOf(key);
    const scale = scaleOf(key);
    if (key === "fx" || key === "fy" || axis === first || placed(scale)) return false;
    if (axis) return true;
    const channel = sources[key];
    const raw = channel === true ? undefined : channel?.value[i];
    return !(
      key === "z" ||
      key === "symbol" ||
      typeof raw !== "number" ||
      CATEGORIES.has(scale?.type ?? "")
    );
  };
  // Where it stands first, its facets, the axis it stands along and the rest, then
  // what it measures, each kind in Plot's order.
  const rank = (row: Row) =>
    (measures(row) ? 4 : 0) +
    (row.key === "fx" || row.key === "fy"
      ? 0
      : axisOf(row.key) === first
        ? 1
        : axisOf(row.key) === second
          ? 2
          : 3);
  // Plot's tip says each label once, as its drawing does.
  const labelled = new Set<string>();
  const lines = [
    ...drawn.rows.call(
      { format: words },
      i,
      { fx: drawn.fx, fy: drawn.fy },
      sources,
      scales,
      drawn.values,
    ),
  ]
    .filter(({ label }) => !label || (!labelled.has(label) && labelled.add(label)))
    .sort((a, b) => rank(a) - rank(b))
    // A line as Plot's tip draws it: the label, then the value, a nullish one as none
    // (its `renderLine`).
    .map(({ label, value }) =>
      [label, value]
        .map((part) => String(part ?? ""))
        .filter(Boolean)
        .join(" "),
    );
  const [name = "", ...detail] = lines;
  return { name, detail };
}

// A time as a reader says it, at the precision the datum has: the day, and the time of
// day where it has one, to the second or the millisecond where it is that fine, in the
// zone its scale reads it in.
function sayDate(date: Date, utc: boolean) {
  const [hours, minutes, seconds] = utc
    ? [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    : [date.getHours(), date.getMinutes(), date.getSeconds()];
  const fine = date.getMilliseconds();
  const clock = hours || minutes || seconds || fine;
  return date.toLocaleString("en-US", {
    timeZone: utc ? "UTC" : undefined,
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(clock ? { hour: "numeric", minute: "2-digit" } : {}),
    ...(seconds || fine ? { second: "2-digit" } : {}),
    ...(fine ? { fractionalSecondDigits: 3 } : {}),
    ...(clock && utc ? { timeZoneName: "short" } : {}),
  });
}
