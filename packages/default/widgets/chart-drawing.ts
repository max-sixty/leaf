/* The chart's Plot drawing and the geometry it presents to Leaf. Point rings are
 * SVG marks in Plot's viewport, so they inherit its transform, clipping and paint
 * order. Effect UI has no portal into this externally built SVG. The chart's Mount
 * places the drawing and applies the component's selection to these marks.
 *
 * Besides its points, a chart's parts are what Plot draws to say what the points
 * mean: each axis, each entry of a legend, and each other text, such as an axis's
 * title, a line's label or a note beside a rule. An axis is its tick labels, over a
 * box drawn beneath them in Plot's own group, one in each place Plot draws them, so a
 * press on a label or in a gap between two takes the axis, a mark Plot draws over the
 * axis takes the press as it takes the eye, and a press on the axis's ticks takes it
 * too. An axis Plot draws in several places, on both sides or under several facets,
 * is one part, which its first box outlines; one box round them all would cover a
 * facet's plot where the facet grid leaves a cell empty. The chart lists its axes and
 * legend entries, which a reader picks by key or hears among the chart's responses,
 * and finds a text only when the pointer is on it or a comment names it, since a chart
 * may label every bar. An axis is named by its scale, and an entry or a text by its
 * words, so a comment on it stays while its place changes. Words the chart draws twice
 * name neither copy, as a passage quoted twice names neither (server/source/validation.md,
 * "Passages"), so a press on one takes the whole chart. A
 * pointer on a point's mark takes the point before a text, so a line's label within
 * the line's reach takes the line's point. Words printed at a bar's end take the bar
 * (`labeledBar`): they are often its amount, and named by that a comment would move to
 * whichever bar has the amount next. The reach below a line along the x axis's
 * box goes to the axis, since the box takes the pointer and the reach doesn't. Rules
 * and Plot's tick marks (`tickX`, `tickY`) say no words of their own and stay the
 * whole chart's. */
import type { Dimensions, PlotOptions, RenderFunction } from "@observablehq/plot";
import { inBaseLayer } from "/runtime/lib/base-layer.js";
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";
import { labelWords } from "/runtime/lib/text-format.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { motion } from "/runtime/leaf.js";
import {
  boxPoint,
  datumOf,
  datumPoint,
  drawnOf,
  labeledBar,
  nearest,
  readPoints,
  runOf,
  sayPoint,
  shapeOf,
  written,
} from "./chart-points.js";
import type { Point, PlotBundle, Reading } from "./chart-points.js";

const SVG = "http://www.w3.org/2000/svg";
export const POINT = "point:";
export const AXIS = "axis:";
export const LEGEND = "legend:";
export const TEXT = "text:";

// Plot's names for the groups it draws an axis in, for each of x, y, fx and fy.
const AXIS_GROUP = /^(f?[xy])-axis (tick|tick label|label)$/;
const axisGroup = (node: Element) => {
  const group = node.closest<SVGGElement>("g[data-lf-plot]");
  const [, scale, kind] = AXIS_GROUP.exec(group?.dataset.lfPlot ?? "") ?? [];
  return group && scale && kind ? { group, scale, kind } : null;
};

// What a reader hears an axis called. A facet's is the labels of the chart's rows or
// columns.
export const axisName = (scale: string) =>
  ({ fx: "column labels", fy: "row labels" })[scale] ?? `${scale} axis`;

// What a text says, a line apart from the next, without the arrow Plot sets beside an
// axis's title.
const said = (text: Element) => {
  const lines = text.querySelectorAll("tspan");
  const words = lines.length
    ? [...lines].map((line) => line.textContent).join(" ")
    : (text.textContent ?? "");
  const title = axisGroup(text)?.kind === "label";
  return labelWords(title ? words.replace(/[←↑→↓]/g, "") : words);
};

// How far an axis's box stands from its tick labels, and from the drawing's edge so
// its outline isn't cut there, in pixels.
const PAD = 2;
const EDGE = 1;

// Whether `x`, `y` in the window falls in `shape`'s fill, or in the stroke `along` gives
// a line that stands where `shape` does.
function within(
  shape: SVGGeometryElement,
  x: number,
  y: number,
  along?: SVGPathElement,
) {
  const screen = shape.getScreenCTM();
  if (!screen) return false;
  const at = new DOMPoint(x, y).matrixTransform(screen.inverse());
  return along ? along.isPointInStroke(at) : shape.isPointInFill(at);
}

export const pointWords = (point: Point) => {
  const { name, detail } = sayPoint(point);
  return [name, ...detail].filter(Boolean).join(", ");
};

const ringRound = (mark: SVGCircleElement, point: Point) => {
  setAttrIfChanged(mark, "display", null);
  setAttrIfChanged(mark, "cx", String(point.x));
  setAttrIfChanged(mark, "cy", String(point.y));
};

/* The body as a function of the values of the widget that `for` names, Plot and the
 * width, which returns the chart's options. The newline before the closing parenthesis
 * ends a trailing line comment. */
export const compile = (source: string): Function =>
  new Function("values", "Plot", "width", `"use strict";\nreturn (\n${source}\n);`);

/* The options one drawing is made from, made afresh for each so that no mark Plot has
 * already rendered is handed to it a second time. */
function drawOptions(
  body: Function,
  Plot: PlotBundle["Plot"],
  width: number,
  height: number,
) {
  const spec: PlotOptions = body(Plot, width);
  // Plot's own examples end in Plot.plot(...), which returns the drawing rather than
  // its options, at a width the body chose.
  if (spec instanceof Node)
    throw new Error(
      "give the options rather than Plot.plot(...): lf-chart calls Plot.plot itself, at the width it has",
    );
  if (!spec.ariaLabel)
    throw new Error(
      "give Plot an ariaLabel: it is what a user who cannot see the chart hears",
    );
  if ("height" in spec)
    throw new Error(
      "state the chart's height as data-height on the element rather than in the options: the page holds that box before the chart draws",
    );
  refuseNaN(spec.marks);
  return { ...spec, width, height };
}

/* Plot reads some of a mark's options, such as its offsets, margins and insets, as one
 * number for the whole mark (`this.dy = +dy`). A function given there, as a dy chosen
 * per datum to keep end labels apart, leaves NaN on the mark, and all the page hears is
 * the browser's "Trailing garbage" about a transform, logged from Plot's bundle. A mark
 * built from options Plot can read holds no NaN, so the chart refuses a mark holding
 * NaN in any field and names the mark and the field. */
function refuseNaN(marks: unknown, place = "marks") {
  if (!Array.isArray(marks)) return;
  marks.forEach((mark, index) => {
    const at = `${place}[${index}]`;
    if (Array.isArray(mark)) return refuseNaN(mark, at);
    if (!mark || typeof mark !== "object") return;
    const name = Object.keys(mark).find((option) =>
      Number.isNaN(Reflect.get(mark, option)),
    );
    if (name)
      throw new Error(
        `${at} (${("ariaLabel" in mark ? mark.ariaLabel : null) ?? "a mark"}): ${name} is not a number. Plot takes one ${name} for the whole mark, so draw each group that needs its own ${name} as a mark of its own`,
      );
  });
}

export type Margins = Pick<
  Dimensions,
  "marginTop" | "marginRight" | "marginBottom" | "marginLeft"
>;

type Drawing = ReturnType<typeof drawPlot>;

function drawPlot(
  bundle: PlotBundle,
  body: Function,
  width: number,
  height: number,
  margins?: Margins,
) {
  const { Plot } = bundle;
  // Plot measures its margins and ticks for 16px text, so a chart in larger text is a
  // smaller drawing enlarged.
  const scale = Math.max(
    1,
    parseFloat(getComputedStyle(document.documentElement).fontSize) / 16,
  );
  const options = drawOptions(body, Plot, width / scale, Math.max(1, height / scale));
  const points = readPoints(bundle, options.marks);
  const settled: { margins?: Margins } = {};
  const readMargins: RenderFunction = (_index, _scales, _values, dimensions) => {
    settled.margins = dimensions;
    return null;
  };
  let built: HTMLElement | SVGSVGElement = Plot.plot({
    ...options,
    ...margins,
    marks: [options.marks, points.marks, readMargins],
  });
  // With a legend, Plot returns a <figure> holding it and the drawing. The page gives
  // its own figures margins and reads them as blocks a comment can stand on, and this
  // one is neither: the chart is the comment target and its box is the widget's. So
  // it becomes a plain box, keeping the class Plot styles it by.
  if (built.matches("figure")) {
    const box = document.createElement("div");
    box.className = built.classList.value;
    box.append(...built.childNodes);
    built = box;
  } else {
    // Plot's pointer reports what it points at by dispatching `input` on its figure,
    // for a notebook's viewof. On a page that is an input the user never gave, and the
    // runtime reads every `input` as the user's own, dropping a delayed move it was
    // holding. Leaf gives Plot no tips, so only a pointer an author draws speaks, and
    // only its `input` is held back: any other event dispatched at the drawing, as
    // a script's long press over empty space, reaches the page. A figure turned into
    // a box above is detached, so only this one speaks.
    built.dispatchEvent = (event) =>
      event.type === "input" || Element.prototype.dispatchEvent.call(built, event);
  }
  // The drawing is the <svg> carrying the author's ariaLabel: a legend Plot puts beside
  // it is an <svg> too, a color ramp one of its own.
  const drawing = [built, ...built.children].find(
    (node) => node instanceof SVGSVGElement && node.hasAttribute("aria-label"),
  );
  // The drawing is one picture, whose points the chart says itself (its tooltip and
  // `Announce`), so nothing inside it needs to be reachable on its own to a screen
  // reader. `role="img"` closes the tree under it, and
  // Plot names every group inside — `aria-label="bar"`, `"x-axis tick label"` — on
  // `<g>` elements carrying no role, which axe reports as a serious WCAG failure.
  // Kept as data, because what Plot calls each group is the only thing that names
  // one: it is how a test asks for the x axis's words.
  for (const named of built.querySelectorAll("g")) {
    const label = named.getAttribute("aria-label");
    if (label === null) continue;
    named.dataset.lfPlot = label;
    named.removeAttribute("aria-label");
  }
  for (const swatch of built.querySelectorAll('[class$="-swatch"] > svg'))
    swatch.setAttribute("aria-hidden", "true");
  if (!(drawing instanceof SVGSVGElement))
    throw new Error("Plot did not draw its labeled SVG");
  drawing.setAttribute("role", "img");
  if (scale !== 1) {
    drawing.setAttribute("width", String(width));
    drawing.setAttribute("height", String(Math.max(1, height)));
    drawing.style.fontSize ||= `${1 / scale}em`;
  }
  // Dependency defaults join the same tier as widget defaults. Leaf's chart
  // face and paper remain stylesheet-owned; authored Plot style options keep
  // their inline priority, including legend styles.
  for (const style of built.querySelectorAll("style"))
    style.textContent = inBaseLayer(style.textContent ?? "");
  // Plot writes a mark's `title` channel as each shape's <title>, the platform's
  // tooltip, which would stand beside the chart's own.
  for (const title of drawing.querySelectorAll("title")) title.remove();
  // Comment anchors sit behind the reader’s ring, in the same viewport.
  const marks = document.createElementNS(SVG, "g");
  marks.setAttribute("class", "lf-chart-marks");
  const ring = document.createElementNS(SVG, "g");
  ring.setAttribute("class", "lf-chart-at");
  ring.setAttribute("display", "none");
  const dot = document.createElementNS(SVG, "circle");
  dot.setAttribute("r", "4");
  const rule = document.createElementNS(SVG, "line");
  ring.append(rule, dot);
  drawing.append(marks, ring);
  const reading = points.done();
  // The reach of a point, round it and along its line, as wide as the smallest box a
  // user aims at (chart.css): shapes that draw nothing and take no pointer, which
  // `pointAt` lays over the point and asks the browser whether the pointer is within.
  const reach = document.createElementNS(SVG, "g");
  reach.setAttribute("class", "lf-chart-reach");
  const around = document.createElementNS(SVG, "circle");
  around.setAttribute("display", "none");
  const along = document.createElementNS(SVG, "path");
  reach.append(around, along);
  drawing.append(reach);
  // Plot leaves 20px over the plot, where a side axis's title at Leaf's size touches the
  // axis's top number.
  const { margin, marginTop = margin } = options;
  const titled = drawing.querySelector('[data-lf-plot="y-axis label"]');
  return {
    built,
    svg: drawing,
    margins: settled.margins,
    over: titled && marginTop === undefined ? 26 : 0,
    reading,
    marks,
    ring,
    dot,
    rule,
    around,
    along,
  };
}

type Furniture = {
  // The parts a reader picks from a list: legend entries, then axes.
  listed: Part[];
  texts: Part[];
  axes: Map<string, Part>;
};

// The parts whose names occur once among `parts`.
function once(parts: Part[]) {
  const counts = new Map<string, number>();
  for (const { id } of parts) counts.set(id, (counts.get(id) ?? 0) + 1);
  return parts.filter((part) => counts.get(part.id) === 1);
}

export class ChartDrawing {
  readonly #rings = new Map<string, SVGCircleElement>();
  #furniture: Furniture | undefined;
  readonly nodes: Drawing;
  readonly plotHeight: number;

  constructor(
    bundle: PlotBundle,
    body: Function,
    width: number,
    height: number,
    margins?: Margins,
  ) {
    this.nodes = drawPlot(bundle, body, width, height, margins);
    this.plotHeight = Math.max(1, height);
  }

  /** Margins that hold the words this drawing cuts off or crowds, or null where wider
   * ones hold no more. A drawing with wider margins may cut other words, since widening
   * one side moves the frame toward the other. */
  widerMargins(): Margins | null {
    const { svg, margins, over } = this.nodes;
    if (!margins) return null;
    const { marginTop, marginRight, marginBottom, marginLeft } = margins;
    const { width, height } = svg.viewBox.baseVal;
    const edge = svg.getBoundingClientRect();
    const zoom = edge.width / width;
    const short = { top: Math.max(0, over - marginTop), right: 0, bottom: 0, left: 0 };
    for (const text of svg.querySelectorAll("text")) {
      const box = text.getBoundingClientRect();
      const mark = text.closest("g[data-lf-plot]");
      if (!box.width || !mark) continue;
      const title = axisGroup(text)?.kind === "label";
      let [x, y] = [-marginLeft, -marginTop];
      for (let at: Element | null = text; at && at !== mark; at = at.parentElement) {
        const moved = (at as SVGGraphicsElement).transform.baseVal[0]?.matrix;
        x += moved?.e ?? 0;
        y += moved?.f ?? 0;
      }
      x /= width - marginLeft - marginRight;
      y /= height - marginTop - marginBottom;
      if ([x, y].some((share) => share < -0.01 || share > 1.01)) continue;
      for (const [start, end, share] of [
        ["left", "right", x],
        ["top", "bottom", y],
      ] as const) {
        const before = (edge[start] - box[start]) / zoom;
        const after = (box[end] - edge[end]) / zoom;
        // A title at an end of its axis stands at the drawing's edge whatever the margin.
        if ((before > 1 && after > 1) || (title && Math.abs(share - 0.5) > 0.4))
          continue;
        if (before > 1 && share <= 0.5)
          short[start] = Math.max(short[start], before / (1 - share));
        if (after > 1 && share >= 0.5) short[end] = Math.max(short[end], after / share);
      }
    }
    const given = (asked: number, taken: number, room: number) =>
      asked && Math.min(1, Math.max(0, (room * 2) / 3 - taken) / asked);
    const across = given(short.left + short.right, marginLeft + marginRight, width);
    const down = given(short.top + short.bottom, marginTop + marginBottom, height);
    if (!across && !down) return null;
    return {
      marginTop: marginTop + Math.ceil(short.top * down),
      marginRight: marginRight + Math.ceil(short.right * across),
      marginBottom: marginBottom + Math.ceil(short.bottom * down),
      marginLeft: marginLeft + Math.ceil(short.left * across),
    };
  }

  get reading(): Reading {
    return this.nodes.reading;
  }

  idOf(point: Point) {
    return POINT + datumOf(this.reading, point);
  }

  datum(id: string) {
    return id.startsWith(POINT)
      ? datumPoint(this.reading, id.slice(POINT.length))
      : null;
  }

  hit(x: number, y: number) {
    const screen = this.nodes.svg.getScreenCTM();
    if (!screen) return null;
    const at = new DOMPoint(x, y).matrixTransform(screen.inverse());
    return nearest(this.reading, at.x, at.y);
  }

  // The point a pointer at `x`, `y` in the window, over `node`, is on: the bar the node's
  // words label, the datum whose box Plot drew as the node, or else `near`, where the pointer is within what Plot
  // drew for it, a dot filled or not or an area through it, or within its reach round it
  // or along its line.
  pointAt(node: Element, x: number, y: number, near: Point | null) {
    const text = node.closest("text");
    const boxed =
      (text && labeledBar(this.reading, text)) ?? boxPoint(this.reading, node);
    if (boxed || !near) return boxed;
    const { around, along } = this.nodes;
    ringRound(around, near);
    const run = runOf(this.reading, near);
    const line = run?.kind === "line" ? (run.path as SVGPathElement) : null;
    setAttrIfChanged(along, "d", line?.getAttribute("d") ?? null);
    const on = [drawnOf(this.reading, near), !line && run?.path, around].some(
      (drawn) => drawn instanceof SVGGeometryElement && within(drawn, x, y),
    );
    return on || (line && within(line, x, y, along)) ? near : null;
  }

  // A point as a part: the shape Plot drew for its datum, or a ring of the chart's own,
  // drawn for the points a comment or a series' ends need.
  partAt(point: Point, id = this.idOf(point)): Part {
    let element = shapeOf(this.reading, point) ?? this.#rings.get(id);
    if (!element) this.#rings.set(id, (element = this.#ring(point)));
    return { id, element, label: pointWords(point) };
  }

  // The parts a reader picks from a list, each axis's box framing its tick labels as
  // they stand.
  parts() {
    return this.#furnish().listed;
  }

  named(id: string) {
    const { listed, texts } = this.#furnish();
    return [...listed, ...texts].find((part) => part.id === id) ?? null;
  }

  // The part a pointer at `at` in the window, over `node`, is on, where it is in no
  // legend entry or axis box: the point it is on (`pointAt`), the text it is over, or
  // the axis whose ticks it is on.
  partUnder(node: Element, at: { x: number; y: number } | null, near: Point | null) {
    const { listed, texts, axes } = this.#furnish();
    const listedPart = listed.find((part) => part.element.contains(node));
    if (listedPart) return listedPart;
    if (!this.nodes.svg.contains(node)) return null;
    const point = at && this.pointAt(node, at.x, at.y, near);
    if (point) return this.partAt(point);
    const text = node.closest("text");
    const axis = axisGroup(node);
    return (
      texts.find((part) => part.element === text) ??
      (axis && axes.get(axis.scale)) ??
      null
    );
  }

  #furnish() {
    if (this.#furniture) return this.#furniture;
    const { built, svg } = this.nodes;
    const entries: Part[] = [];
    const texts: Part[] = [];
    // Plot sets its legends, and the title and caption an author gives it, beside the
    // drawing. A color ramp is one entry, named by its title.
    for (const beside of built === svg ? [] : built.children) {
      if (beside === svg || beside.matches("style")) continue;
      const ramp = beside instanceof SVGSVGElement;
      if (!ramp && !beside.matches('[class*="-swatches"]')) {
        const words = labelWords(beside.textContent);
        if (words)
          texts.push({ id: TEXT + written(words), element: beside, label: words });
        continue;
      }
      for (const entry of ramp
        ? [beside]
        : beside.querySelectorAll('[class$="-swatch"]')) {
        const title = ramp ? entry.querySelector(":scope > text") : entry;
        const words = labelWords(title?.textContent);
        entries.push({
          id: LEGEND + written(words || "ramp"),
          element: entry,
          label: words ? `legend, ${words}` : "legend",
        });
      }
    }
    const titles = [...svg.querySelectorAll("text")].filter(
      (text) => axisGroup(text)?.kind === "label",
    );
    const axes = new Map<string, Part>();
    const viewWidth = svg.viewBox.baseVal.width || svg.clientWidth;
    const viewHeight = svg.viewBox.baseVal.height || svg.clientHeight;
    for (const group of svg.querySelectorAll("g[data-lf-plot]")) {
      const axis = axisGroup(group);
      if (axis?.group !== group || axis.kind !== "tick label") continue;
      // Plot draws a faceted chart's tick labels in a group for each facet. Measure the
      // tick labels' bbox in the group's own coordinates before inserting the hit rect.
      const facets = group.querySelectorAll(":scope > g");
      for (const around of facets.length ? facets : [group]) {
        const bbox = around instanceof SVGGraphicsElement ? around.getBBox() : null;
        const ctm = around instanceof SVGGraphicsElement ? around.getCTM() : null;
        const box = document.createElementNS(SVG, "rect");
        box.setAttribute("class", "lf-chart-axis");
        if (bbox && ctm && (bbox.width || bbox.height)) {
          const [x, y] = [ctm.e / ctm.a, ctm.f / ctm.d];
          const x1 = Math.max(EDGE - x, bbox.x - PAD);
          const y1 = Math.max(EDGE - y, bbox.y - PAD);
          const x2 = Math.min(viewWidth - EDGE - x, bbox.x + bbox.width + PAD);
          const y2 = Math.min(viewHeight - EDGE - y, bbox.y + bbox.height + PAD);
          box.setAttribute("x", String(x1));
          box.setAttribute("y", String(y1));
          box.setAttribute("width", String(Math.max(0, x2 - x1)));
          box.setAttribute("height", String(Math.max(0, y2 - y1)));
        }
        around.prepend(box);
        if (axes.has(axis.scale)) continue;
        const title = titles.find((text) => axisGroup(text)?.scale === axis.scale);
        const label = `${axisName(axis.scale)}${title ? `, ${said(title)}` : ""}`;
        axes.set(axis.scale, { id: AXIS + axis.scale, element: around, label });
      }
    }
    for (const text of svg.querySelectorAll("text")) {
      if (axisGroup(text)?.kind === "tick label") continue;
      const words = said(text);
      if (words) texts.push({ id: TEXT + written(words), element: text, label: words });
    }
    const listed = [...once(entries), ...axes.values()];
    return (this.#furniture = { listed, texts: once(texts), axes });
  }

  #ring(point: Point) {
    const mark = document.createElementNS(SVG, "circle");
    mark.setAttribute("r", "7");
    ringRound(mark, point);
    this.nodes.marks.append(mark);
    return mark;
  }

  /** Draws each bar, and an amount printed at its end, on the way here from the number
   * `before` drew for the same datum, so the user sees which rose and by how much. The
   * old number starts where the new axis places it, since the axis is at its new numbers
   * at once, as are the ring, the tooltip and a bar `before` lacks.
   * Experimental: change this freely, or take it out. Without it each bar is at its new
   * place at once. */
  moveFrom(before: ChartDrawing, ms: number) {
    const { svg, reading } = this.nodes;
    const upright = reading.axis === "x";
    const [axis, length] = upright ? ["y", "height"] : ["x", "width"];
    // Null for a bar with rounded corners, which Plot draws as a path.
    const startOf = (point: Point) => {
      if (shapeOf(reading, point)?.localName !== "rect") return null;
      const old = before.datum(this.idOf(point));
      const place = point.drawn.scales[axis!]?.copy().clamp?.(true);
      if (!old || !place) return null;
      const { channels } = old.drawn.values;
      return [1, 2].map((end) => place(channels[`${axis}${end}`]?.value[old.i]));
    };
    const moves = reading.points.map((point) => {
      const start = startOf(point);
      if (!start) return null;
      const [from, to] = start.sort((a, b) => a - b) as [number, number];
      const then = { [axis!]: `${from}px`, [length!]: `${to - from}px`, offset: 0 };
      return motion(shapeOf(reading, point)!, [then], ms);
    });
    for (const text of svg.querySelectorAll("text")) {
      const point = labeledBar(reading, text);
      const end = point && startOf(point)?.[1];
      if (end == null) continue;
      const by = `${end - point!.drawn.values[`${axis}2`]![point!.i]!}px`;
      motion(text, [{ translate: upright ? `0 ${by}` : by, offset: 0 }], ms);
    }
    const arrived = () => layoutChanged(svg);
    moves.find(Boolean)?.finished.then(arrived, arrived);
  }

  // Stand the ring, and the rule to the axis, at `at`, or at no point.
  present(at: Point | null) {
    const { ring, rule } = this.nodes;
    setAttrIfChanged(ring, "display", at ? null : "none");
    if (at) {
      setAttrIfChanged(ring, "transform", `translate(${at.x} ${at.y})`);
      const across = this.reading.axis === "y";
      setAttrIfChanged(rule, "x2", String(across ? at.drawn.left - at.x : 0));
      setAttrIfChanged(rule, "y2", String(across ? 0 : at.drawn.bottom - at.y));
    }
  }
}

type Part = { id: string; element: Element; label: string };
