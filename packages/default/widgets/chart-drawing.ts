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
 * name neither copy, as a passage quoted twice names neither (src/leaf/validation.md,
 * "Passages"), so a press on one takes the whole chart. A
 * pointer on a point's mark takes the point before a text, so a line's label within
 * the line's reach takes the line's point; the reach below a line along the x axis's
 * box goes to the axis, since the box takes the pointer and the reach doesn't. Rules
 * and Plot's tick marks (`tickX`, `tickY`) say no words of their own and stay the
 * whole chart's. */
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

// What a text says, a line apart from the next, without the arrow Plot sets beside an
// axis's title.
const said = (text: Element) => {
  const lines = text.querySelectorAll("tspan");
  const words = lines.length
    ? [...lines].map((line) => line.textContent).join(" ")
    : (text.textContent ?? "");
  const title = axisGroup(text)?.kind === "label";
  return (title ? words.replace(/[←↑→↓]/g, "") : words).replace(/\s+/g, " ").trim();
};

// How far an axis's box stands from its tick labels, and from the drawing's edge so
// its outline isn't cut there, in pixels.
const PAD = 2;
const EDGE = 1;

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
  if (!(drawing instanceof SVGSVGElement))
    throw new Error("Plot did not draw its labelled SVG");
  drawing.setAttribute("role", "img");
  // Dependency defaults join the same tier as widget defaults. Leaf's chart
  // face and paper remain stylesheet-owned; authored Plot style options keep
  // their inline priority, including legend styles.
  for (const style of built.querySelectorAll("style"))
    style.textContent = `@layer lf-base {\n${style.textContent}\n}`;
  // Plot writes a mark's `title` channel as each shape's <title>, the platform's
  // tooltip, which would stand beside the chart's own.
  for (const title of drawing.querySelectorAll("title")) title.remove();
  // Comment anchors sit behind the reader’s ring, in the same viewport.
  const marks = document.createElementNS(SVG, "g");
  marks.setAttribute("class", "lf-chart-marks");
  const aim = document.createElementNS(SVG, "circle");
  aim.setAttribute("class", "lf-chart-aim");
  aim.setAttribute("r", "7");
  aim.setAttribute("display", "none");
  marks.append(aim);
  // The reader's ring, which the chart draws into Plot's drawing, since Plot has no way
  // to draw one. Effect's own form: effect/ai-docs/src/90_ui/07_browser/10_mounts.ts:30,
  // the Mount that holds a library's drawing works on it.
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
  // The parts a reader picks from a list: legend entries, then axes.
  listed: Part[];
  texts: Part[];
  axes: Map<string, Part>;
  // Each box beneath an axis's tick labels, with the group of labels it lies in.
  boxes: Array<{ box: SVGRectElement; around: Element }>;
};

// The parts whose names occur once among `parts`.
function once(parts: Part[]) {
  const counts = new Map<string, number>();
  for (const { id } of parts) counts.set(id, (counts.get(id) ?? 0) + 1);
  return parts.filter((part) => counts.get(part.id) === 1);
}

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

  // The parts a reader picks from a list, each axis's box framing its tick labels as
  // they stand.
  parts() {
    const { listed, boxes } = this.#furnish();
    this.#frame(boxes);
    return listed;
  }

  named(id: string) {
    const { texts } = this.#furnish();
    return [...this.parts(), ...texts].find((part) => part.id === id) ?? null;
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
    // drawing. A colour ramp is one entry, named by its title.
    for (const beside of built === svg ? [] : built.children) {
      if (beside === svg || beside.matches("style")) continue;
      const ramp = beside instanceof SVGSVGElement;
      if (!ramp && !beside.matches('[class*="-swatches"]')) {
        const words = beside.textContent?.replace(/\s+/g, " ").trim();
        if (words)
          texts.push({ id: TEXT + written(words), element: beside, label: words });
        continue;
      }
      for (const entry of ramp
        ? [beside]
        : beside.querySelectorAll('[class$="-swatch"]')) {
        const title = ramp ? entry.querySelector(":scope > text") : entry;
        const words = title?.textContent?.replace(/\s+/g, " ").trim() ?? "";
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
    const boxes: Furniture["boxes"] = [];
    for (const group of svg.querySelectorAll("g[data-lf-plot]")) {
      const axis = axisGroup(group);
      if (axis?.group !== group || axis.kind !== "tick label") continue;
      // Plot draws a faceted chart's tick labels in a group for each facet.
      const facets = group.querySelectorAll(":scope > g");
      for (const around of facets.length ? facets : [group]) {
        const box = document.createElementNS(SVG, "rect");
        box.setAttribute("class", "lf-chart-axis");
        around.prepend(box);
        boxes.push({ box, around });
        if (axes.has(axis.scale)) continue;
        const title = titles.find((text) => axisGroup(text)?.scale === axis.scale);
        const label = `${axis.scale} axis${title ? `, ${said(title)}` : ""}`;
        axes.set(axis.scale, { id: AXIS + axis.scale, element: around, label });
      }
    }
    for (const text of svg.querySelectorAll("text")) {
      if (axisGroup(text)?.kind === "tick label") continue;
      const words = said(text);
      if (words) texts.push({ id: TEXT + written(words), element: text, label: words });
    }
    const listed = [...once(entries), ...axes.values()];
    return (this.#furniture = { listed, texts: once(texts), axes, boxes });
  }

  // Each axis's box round its tick labels as they stand in the window, inside the
  // drawing's edge, in the units of the group it lies in.
  #frame(boxes: Furniture["boxes"]) {
    const edge = this.nodes.svg.getBoundingClientRect();
    for (const { box, around } of boxes) {
      const screen = box.getScreenCTM();
      const labels = [...around.querySelectorAll(":scope > text")]
        .map((text) => text.getBoundingClientRect())
        .filter((rect) => rect.width || rect.height);
      if (!screen || !labels.length) continue;
      const left = Math.max(
        edge.left + EDGE,
        Math.min(...labels.map((r) => r.left)) - PAD,
      );
      const top = Math.max(
        edge.top + EDGE,
        Math.min(...labels.map((r) => r.top)) - PAD,
      );
      const right = Math.min(
        edge.right - EDGE,
        Math.max(...labels.map((r) => r.right)) + PAD,
      );
      const bottom = Math.min(
        edge.bottom - EDGE,
        Math.max(...labels.map((r) => r.bottom)) + PAD,
      );
      const into = screen.inverse();
      const from = new DOMPoint(left, top).matrixTransform(into);
      const to = new DOMPoint(right, bottom).matrixTransform(into);
      keeps(box, "x", String(from.x));
      keeps(box, "y", String(from.y));
      keeps(box, "width", String(Math.max(0, to.x - from.x)));
      keeps(box, "height", String(Math.max(0, to.y - from.y)));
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
    // Effect's own form: effect/ai-docs/src/90_ui/07_browser/10_mounts.ts:30, the Mount
    // that holds a library's drawing works on it: the reader's ring moves to its point.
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
