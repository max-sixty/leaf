/* SVG label contrast reading for `page check --render`: each label's ink against what
 * the drawing and the boxes around it paint behind it, in WCAG's luminance ratio. What
 * the DOM can't tell the color of, such as a gradient or a picture, is passed over.
 *
 * One entry per outermost `<svg>`, as in `shrunkLabels` (`words.ts`): the fix belongs to
 * the drawing. */
import { isText, shownScheme } from "/runtime/check-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { upFrom } from "/runtime/lib/composed-tree.js";
import { at } from "./locate.js";
import { drawnPage, memo } from "./open-roots.js";

/** Labels below this are reported as hard to read. */
const CONTRAST_FLOOR = 3;

interface LowContrastDrawing {
  at: string;
  labels: number;
  ratio: number;
  fg: string;
  bg: string;
  bg_source: string;
  words: string;
}

const hex = (rgb: readonly number[]): string =>
  `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;

const luminance = (rgb: readonly number[]): number =>
  rgb
    .map((v) => v / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);

const contrast = (a: readonly number[], b: readonly number[]): number => {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100;
};

const SAMPLES = [0.2, 0.5, 0.8];
const BANDS = 64;

interface PlacedShape {
  el: Element;
  box: DOMRect;
}

/** Each drawing with labels below `CONTRAST_FLOOR`, and whether the page draws any SVG
 *  label. */
export function lowContrastSvg(): {
  labelled: boolean;
  drawings: LowContrastDrawing[];
} {
  const pen = canvas2D(new OffscreenCanvas(1, 1), { willReadFrequently: true });
  const styleOf = memo((el) => getComputedStyle(el));
  const inverseOf = memo((el) => {
    const ctm = el instanceof SVGGeometryElement ? el.getScreenCTM() : null;
    return ctm ? window.DOMMatrix.fromMatrix(ctm).inverse() : null;
  });
  const covers = ({ el: shape, box }: PlacedShape, label: DOMRect): boolean => {
    const y = label.top + label.height / 2;
    if (
      y < box.top ||
      y > box.bottom ||
      label.right < box.left ||
      label.left > box.right
    )
      return false;
    const inverse = inverseOf(shape);
    const over = SAMPLES.filter((along) => {
      const x = label.left + label.width * along;
      if (x < box.left || x > box.right) return false;
      return (
        !(shape instanceof SVGGeometryElement) ||
        !inverse ||
        shape.isPointInFill(new DOMPoint(x, y).matrixTransform(inverse))
      );
    });
    return over.length > 1;
  };
  const opacity = memo((el): number => {
    const up = upFrom(el);
    return Number(styleOf(el).opacity) * (up ? opacity(up) : 1);
  });
  const paint = (color: string, alpha: number) => {
    pen.globalAlpha = alpha;
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  };
  // The layers behind a label, nearest first, down to a solid one. Null where a layer's
  // color can't be told.
  const ground = (
    label: SVGElement,
    svg: Element,
    box: DOMRect,
    shapes: PlacedShape[],
  ) => {
    const style = styleOf(label);
    let source: string | undefined;
    let painted: number[] = [];
    pen.clearRect(0, 0, 1, 1);
    pen.globalCompositeOperation = "destination-over";
    const solid = (color: string, alpha: number, name: string) => {
      const before = painted[3] ?? 0;
      painted = paint(color, alpha);
      if (painted[3]! > before) source ??= name;
      return painted[3]! > 252;
    };
    const done = () => ({ bg: painted.slice(0, 3), source });
    if (
      style.paintOrder.startsWith("stroke") &&
      parseFloat(style.strokeWidth) >= 1 &&
      style.stroke !== "none" &&
      solid(style.stroke, opacity(label) * Number(style.strokeOpacity), "its outline")
    )
      return done();
    for (let i = shapes.length - 1; i >= 0; i--) {
      const entry = shapes[i]!;
      if (!covers(entry, box)) continue;
      const shape = entry.el;
      const { fill, fillOpacity } = styleOf(shape);
      if (!(shape instanceof SVGGeometryElement) || fill.startsWith("url("))
        return null;
      const name = `<${[shape.localName, ...shape.classList].join(".")}>`;
      if (solid(fill, opacity(shape) * Number(fillOpacity), name)) return done();
    }
    for (let up: Element | null = svg; up; up = upFrom(up)) {
      const { backgroundColor, backgroundImage, position } = styleOf(up);
      if (backgroundImage !== "none") return null;
      if (solid(backgroundColor, opacity(up), "page")) return done();
      // What an out-of-flow box stands over isn't among its ancestors.
      if (position === "absolute" || position === "fixed") return null;
    }
    solid(shownScheme() === "dark" ? "#121212" : "#fff", 1, "page");
    return done();
  };

  let labelled = false;
  const drawings: LowContrastDrawing[] = [];
  for (const svg of drawnPage()) {
    if (
      !(svg instanceof SVGSVGElement) ||
      svg.ownerSVGElement ||
      !svg.querySelector("text")
    )
      continue;
    const svgBox = svg.getBoundingClientRect();
    const bandHeight = Math.max(32, svgBox.height / BANDS);
    const bandOf = (y: number) =>
      Math.max(0, Math.min(BANDS - 1, Math.floor((y - svgBox.top) / bandHeight)));
    const bands: PlacedShape[][] = Array.from({ length: BANDS }, () => []);
    const low: Omit<LowContrastDrawing, "at" | "labels">[] = [];
    for (const el of svg.querySelectorAll<SVGElement>("*")) {
      if (
        !(el instanceof SVGGraphicsElement) ||
        !el.getClientRects().length ||
        !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      )
        continue;
      if (!el.closest("text")) {
        if (
          !/^(?:g|a|svg|switch)$/.test(el.localName) &&
          (!(el instanceof SVGGeometryElement) || styleOf(el).fill !== "none")
        ) {
          const box = el.getBoundingClientRect();
          const entry = { el, box };
          for (let b = bandOf(box.top); b <= bandOf(box.bottom); b++)
            bands[b]!.push(entry);
        }
        continue;
      }
      const words = Array.from(el.childNodes, (node) => (isText(node) ? node.data : ""))
        .join("")
        .trim()
        .slice(0, 40);
      const { fill, fillOpacity } = styleOf(el);
      if (!words || fill === "none" || fill.startsWith("url(")) continue;
      labelled = true;
      const box = el.getBoundingClientRect();
      const behind = ground(el, svg, box, bands[bandOf(box.top + box.height / 2)]!);
      if (!behind) continue;
      pen.clearRect(0, 0, 1, 1);
      pen.globalCompositeOperation = "source-over";
      if (paint(fill, opacity(el) * Number(fillOpacity))[3]! === 0) continue;
      pen.globalCompositeOperation = "destination-over";
      const fg = paint(hex(behind.bg), 1).slice(0, 3);
      const ratio = contrast(fg, behind.bg);
      if (ratio < CONTRAST_FLOOR)
        low.push({
          ratio,
          fg: hex(fg),
          bg: hex(behind.bg),
          bg_source: behind.source ?? "page",
          words,
        });
    }
    const [worst] = low.sort((a, b) => a.ratio - b.ratio);
    if (worst) drawings.push({ at: at(svg), labels: low.length, ...worst });
  }
  return { labelled, drawings };
}
