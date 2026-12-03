/* The chart's Plot drawing and the geometry it presents to Leaf. Point rings are
 * SVG marks in Plot's viewport, so they inherit its transform, clipping and paint
 * order. Effect UI has no portal into this externally built SVG. The chart's Mount
 * places the drawing and applies the component's selection to these marks.
 *
 * Besides its points, a chart's parts are what Plot draws to say what the points
 * mean: each axis, each entry of a legend, and each other text, such as a line's
 * label or a note beside a rule. An axis is the groups Plot draws it in, its ticks,
 * their labels and its title, and is outlined by a box round its ticks and their
 * labels and another round its title, since one box round the lot would take in the
 * plot beside a title Plot sets at its top. An entry or a text is outlined round its
 * own words. A text is named by its words, so a comment on it stays while its place
 * changes; of two that say the same, the second is named by its words and `;2`. A
 * pointer on a text or an axis's own ticks and words takes that part before a point
 * whose reach it is in, and a point before the box round an axis. Rules, ticks and
 * the frame say no words of their own and stay the whole chart's. */
import type { PlotOptions } from "@observablehq/plot";
import { keeps } from "/runtime/lib/keeps.js";
import {
  boxPoint,
  datumOf,
  datumPoint,
  drawnOf,
  linesOf,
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

// What an element says, each of an SVG drawing's texts apart.
const said = (node: Element) =>
  (node instanceof SVGElement && !(node instanceof SVGTextElement)
    ? [...node.querySelectorAll("text")].map((text) => text.textContent).join(" ")
    : (node.textContent ?? "")
  )
    .replace(/\s+/g, " ")
    .trim();

// How far an axis's outline stands from what Plot drew for it, in the drawing's units.
const PAD = 2;

export type PointKey = { readonly series: number; readonly n: number };

// Whether `x`, `y` in the window falls in `shape`'s fill, or its stroke.
function within(shape: SVGGeometryElement, x: number, y: number, stroke: boolean) {
  const screen = shape.getScreenCTM();
  if (!screen) return false;
  const at = new DOMPoint(x, y).matrixTransform(screen.inverse());
  return stroke ? shape.isPointInStroke(at) : shape.isPointInFill(at);
}

export const pointKey = (point: Point | null): PointKey | null =>
  point && { series: point.series, n: point.n };

export const pointWords = (point: Point) => {
  const { name, detail } = sayPoint(point);
  return [name, ...detail].filter(Boolean).join(", ");
};

const ringRound = (mark: SVGCircleElement, point: Point) => {
  keeps(mark, "cx", String(point.x));
  keeps(mark, "cy", String(point.y));
};

/* The body as a function of Plot and the width, which returns the chart's options. The
 * newline before the closing parenthesis ends a trailing line comment. */
export const compile = (source: string): Function =>
  new Function("Plot", "width", `"use strict";\nreturn (\n${source}\n);`);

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
  offsetsAreNumbers(spec.marks);
  return { ...spec, width, height };
}

/* Plot reads a mark's offsets and margins as one number for the whole mark (`+dy`), so a
 * function there, such as a dy chosen per datum to keep end labels apart, becomes NaN,
 * and all the page hears is the browser's "Trailing garbage" about a transform, logged
 * from Plot's bundle. The chart names the mark and the option instead. */
const OFFSETS = ["dx", "dy", "marginTop", "marginRight", "marginBottom", "marginLeft"];
function offsetsAreNumbers(marks: unknown, place = "marks") {
  if (!Array.isArray(marks)) return;
  marks.forEach((mark, index) => {
    const at = `${place}[${index}]`;
    if (Array.isArray(mark)) return offsetsAreNumbers(mark, at);
    if (!mark || typeof mark !== "object") return;
    const name = OFFSETS.find((option) => Number.isNaN(Reflect.get(mark, option)));
    if (name)
      throw new Error(
        `${at} (${("ariaLabel" in mark ? mark.ariaLabel : null) ?? "a mark"}) has a ${name} that is not a number: Plot takes one ${name} for the whole mark, so draw each group that needs its own ${name} as a mark of its own`,
      );
  });
}

type Drawing = ReturnType<typeof drawPlot>;

function drawPlot(bundle: PlotBundle, body: Function, width: number, height: number) {
  const { Plot } = bundle;
  const options = drawOptions(body, Plot, width, Math.max(1, height));
  const points = readPoints(bundle, options.marks);
  let built: HTMLElement | SVGSVGElement = Plot.plot({
    ...options,
    marks: [options.marks, points.marks],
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
  // it is an <svg> too, a colour ramp one of its own.
  const drawing = [built, ...built.children].find(
    (node) => node instanceof SVGSVGElement && node.hasAttribute("aria-label"),
  );
  // The drawing is one picture, whose points the chart says itself (`lfPreview`,
  // `lf-announce`), so nothing inside it needs to be reachable on its own to a screen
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
  if (!(drawing instanceof SVGSVGElement))
    throw new Error("Plot did not draw its labelled SVG");
  drawing.setAttribute("role", "img");
  // Dependency defaults join the same tier as widget defaults. Leaf's chart
  // face and paper remain stylesheet-owned; authored Plot style options keep
  // their inline priority, including legend styles.
  for (const style of built.querySelectorAll("style"))
    style.textContent = `@layer lf-base {\n${style.textContent}\n}`;
  // Plot writes a mark's `title` channel as each shape's <title>, the platform's
  // tooltip, which would stand beside the preview that says it.
  for (const title of drawing.querySelectorAll("title")) title.remove();
  // Comment anchors sit behind the reader’s ring, in the same viewport.
  const marks = document.createElementNS(SVG, "g");
  marks.setAttribute("class", "lf-chart-marks");
  const aim = document.createElementNS(SVG, "circle");
  aim.setAttribute("class", "lf-chart-aim");
  aim.setAttribute("r", "7");
  aim.setAttribute("display", "none");
  marks.append(aim);
  const ring = document.createElementNS(SVG, "g");
  ring.setAttribute("class", "lf-chart-at");
  ring.setAttribute("display", "none");
  const dot = document.createElementNS(SVG, "circle");
  dot.setAttribute("r", "4");
  const rule = document.createElementNS(SVG, "line");
  ring.append(rule, dot);
  drawing.append(marks, ring);
  const reading = points.done();
  // The reach of the reading's point, round its ring and along each line, as wide as
  // the smallest box a user aims at (chart.css): shapes that draw nothing and take no
  // pointer, which the browser asks whether the pointer is within. A line's copy
  // stands in the line's own transforms.
  const reach = document.createElementNS(SVG, "g");
  reach.setAttribute("class", "lf-chart-reach");
  const around = document.createElementNS(SVG, "circle");
  around.setAttribute("display", "none");
  reach.append(around);
  const copies = new WeakMap<Element, SVGPathElement>();
  for (const line of linesOf(reading)) {
    const copy = document.createElementNS(SVG, "path");
    copy.setAttribute("d", line.getAttribute("d") ?? "");
    const moves = [];
    for (let at: Element | null = line; at && at !== drawing; at = at.parentElement)
      moves.unshift(at.getAttribute("transform") ?? "");
    copy.setAttribute("transform", moves.join(" ").trim());
    copies.set(line, copy);
    reach.append(copy);
  }
  drawing.append(reach);
  return { built, svg: drawing, reading, marks, aim, ring, dot, rule, around, copies };
}

type Furniture = {
  // The parts besides points, in the order a reader meets them: legend entries, axes,
  // then texts.
  listed: Part[];
  axes: Map<string, Part>;
  // Each axis outline's box, with the groups it goes round.
  boxes: Array<{ box: SVGRectElement; groups: Element[]; axis: Part }>;
};

export class ChartDrawing {
  readonly #found = new Map<string, { point: Point; part: Part } | null>();
  #furniture: Furniture | undefined;
  readonly nodes: Drawing;
  readonly plotHeight: number;

  constructor(bundle: PlotBundle, body: Function, width: number, height: number) {
    this.nodes = drawPlot(bundle, body, width, height);
    this.plotHeight = Math.max(1, height);
  }

  get reading(): Reading {
    return this.nodes.reading;
  }

  point(key: PointKey | null) {
    return key ? (this.reading.series[key.series]?.[key.n] ?? null) : null;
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

  // The point a pointer at `x`, `y` in the window, over `node`, is on: the datum whose
  // box Plot drew as the node, or else `near`, the reading's point, where the pointer
  // is within what Plot drew for it, a dot filled or not or an area through it, or
  // within its reach round its ring or along its line.
  pointAt(node: Element, x: number, y: number, near: Point | null) {
    const boxed = boxPoint(this.reading, node);
    if (boxed || !near) return boxed;
    const shape = drawnOf(this.reading, near);
    const run = runOf(this.reading, near);
    const area = run?.kind === "area" ? run.path : null;
    const copy = run?.kind === "line" ? this.nodes.copies.get(run.path) : null;
    const on = [shape, area, this.nodes.around].some(
      (drawn) => drawn instanceof SVGGeometryElement && within(drawn, x, y, false),
    );
    return on || (copy && within(copy, x, y, true)) ? near : null;
  }

  // Find only the marks a comment or a series' endpoints need. Plot may have
  // replaced a shape using a render transform since the last ask.
  part(id: string, locate: () => Point | null) {
    let found = this.#found.get(id);
    if (
      found &&
      !this.nodes.marks.contains(found.part.element) &&
      shapeOf(this.reading, found.point) !== found.part.element
    )
      found = undefined;
    if (found === undefined) {
      const point = locate();
      found = point && {
        point,
        part: {
          id,
          element: shapeOf(this.reading, point) ?? this.#mark(point),
          label: pointWords(point),
        },
      };
      this.#found.set(id, found);
    }
    return found?.part ?? null;
  }

  partAt(point: Point) {
    return {
      id: POINT + datumOf(point),
      element: shapeOf(this.reading, point) ?? this.nodes.aim,
      label: pointWords(point),
    };
  }

  // The parts besides points, their axes' outlines placed round the drawing as it
  // stands.
  parts() {
    const { listed, boxes } = this.#furnish();
    this.#frame(boxes);
    return listed;
  }

  named(id: string) {
    return this.parts().find((part) => part.id === id) ?? null;
  }

  // The part a pointer at `at` in the window, over `node`, is on: the legend entry or
  // text it is over, the axis whose ticks or words it is over, the point it is on
  // (`pointAt`), or else the axis whose outline holds it.
  partUnder(node: Element, at: { x: number; y: number } | null, near: Point | null) {
    const { listed, axes, boxes } = this.#furnish();
    const held = listed.find((part) => part.element.contains(node));
    if (held) return held;
    if (!this.nodes.svg.contains(node)) return null;
    const axis = axisGroup(node);
    if (axis) return axes.get(axis.scale) ?? null;
    if (!at) return null;
    const point = this.pointAt(node, at.x, at.y, near);
    if (point) return this.partAt(point);
    this.#frame(boxes);
    const framed = boxes.find(({ box }) => {
      const { left, right, top, bottom } = box.getBoundingClientRect();
      return at.x >= left && at.x <= right && at.y >= top && at.y <= bottom;
    });
    return framed?.axis ?? null;
  }

  #furnish() {
    if (this.#furniture) return this.#furniture;
    const { built, svg, marks } = this.nodes;
    const furniture: Furniture = { listed: [], axes: new Map(), boxes: [] };
    // Of two that say the same, the second takes `;2` after its name.
    const add = (name: string, element: Element, label: string) => {
      if (!label) return null;
      let id = name;
      for (let n = 2; furniture.listed.some((part) => part.id === id); n++)
        id = `${name};${n}`;
      const part = { id, element, label };
      furniture.listed.push(part);
      return part;
    };
    // Plot sets its legends, and the title and caption an author gives it, beside the
    // drawing.
    for (const beside of built === svg ? [] : built.children) {
      if (beside === svg || beside.matches("style")) continue;
      const swatches = beside.matches('[class*="-swatches"]');
      const legend = swatches || beside instanceof SVGSVGElement;
      const entries = swatches
        ? beside.querySelectorAll('[class$="-swatch"]')
        : [beside];
      for (const entry of entries) {
        const words = said(entry);
        if (legend) add(LEGEND + written(words), entry, words && `legend, ${words}`);
        else add(TEXT + written(words), entry, words);
      }
    }
    const axes = new Map<string, Map<Element, Element[]>>();
    for (const group of svg.querySelectorAll("g[data-lf-plot]")) {
      const axis = axisGroup(group);
      if (axis?.group !== group) continue;
      const boxes = axes.get(axis.scale) ?? new Map<Element, Element[]>();
      axes.set(axis.scale, boxes);
      // Ticks and their labels share a box in each facet; a title takes its own.
      const by = axis.kind === "label" ? group : (group.parentElement ?? group);
      boxes.set(by, [...(boxes.get(by) ?? []), group]);
    }
    for (const [scale, boxes] of axes) {
      const element = document.createElementNS(SVG, "g");
      const title = [...boxes.values()]
        .flat()
        .filter((group) => axisGroup(group)?.kind === "label")
        .map(said)
        .join(" ")
        .replace(/[←↑→↓]/g, "")
        .trim();
      const axis = add(AXIS + scale, element, `${scale} axis${title && `, ${title}`}`);
      if (!axis) continue;
      furniture.axes.set(scale, axis);
      for (const groups of boxes.values()) {
        const box = document.createElementNS(SVG, "rect");
        element.append(box);
        furniture.boxes.push({ box, groups, axis });
      }
      marks.append(element);
    }
    for (const text of svg.querySelectorAll("text")) {
      if (axisGroup(text)) continue;
      const words = said(text);
      add(TEXT + written(words), text, words);
    }
    return (this.#furniture = furniture);
  }

  // Each axis outline's box round its groups as they stand in the window, in the
  // drawing's units.
  #frame(boxes: Furniture["boxes"]) {
    const screen = this.nodes.svg.getScreenCTM();
    if (!screen) return;
    const into = screen.inverse();
    for (const { box, groups } of boxes) {
      const shown = groups
        .map((group) => group.getBoundingClientRect())
        .filter((rect) => rect.width || rect.height);
      if (!shown.length) continue;
      const from = new DOMPoint(
        Math.min(...shown.map((rect) => rect.left)),
        Math.min(...shown.map((rect) => rect.top)),
      ).matrixTransform(into);
      const to = new DOMPoint(
        Math.max(...shown.map((rect) => rect.right)),
        Math.max(...shown.map((rect) => rect.bottom)),
      ).matrixTransform(into);
      keeps(box, "x", String(from.x - PAD));
      keeps(box, "y", String(from.y - PAD));
      keeps(box, "width", String(to.x - from.x + 2 * PAD));
      keeps(box, "height", String(to.y - from.y + 2 * PAD));
    }
  }

  #mark(point: Point) {
    const mark = document.createElementNS(SVG, "circle");
    mark.setAttribute("r", "7");
    ringRound(mark, point);
    this.nodes.marks.append(mark);
    return mark;
  }

  present(at: Point | null, away: Point | null) {
    const { ring, rule, aim, around } = this.nodes;
    keeps(ring, "display", at ? null : "none");
    if (at) {
      keeps(ring, "transform", `translate(${at.x} ${at.y})`);
      const across = this.reading.axis === "y";
      keeps(rule, "x2", String(across ? at.drawn.left - at.x : 0));
      keeps(rule, "y2", String(across ? 0 : at.drawn.bottom - at.y));
    }
    const point = at ?? away;
    keeps(around, "display", point ? null : "none");
    if (point) ringRound(around, point);
    const ringed = point && !shapeOf(this.reading, point) ? point : null;
    keeps(aim, "display", ringed ? null : "none");
    if (ringed) ringRound(aim, ringed);
  }
}

type Part = { id: string; element: Element; label: string };
