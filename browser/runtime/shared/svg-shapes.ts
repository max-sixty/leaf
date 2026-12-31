/* SVG drawings as data (`SvgShape`), and Leaf's mark drawn in them (`LEAF_SHAPES`).
   The panel's icon draws the mark live (`lib/symbols.ts`), and the build writes
   `browser/icon.svg`, the tab's and the README's mark, from the same shapes
   (`leafIconSvg`, `build/browser/build.ts`), so the two can't draw different leaves.
   It has no imports, so the build reads it without the runtime's bundles. */

export type SvgAttrs = Readonly<Record<string, string>>;
export type SvgShape =
  | readonly ["path", SvgAttrs]
  | readonly ["circle", SvgAttrs]
  | readonly ["rect", SvgAttrs]
  | readonly ["g", SvgAttrs, readonly SvgShape[]]
  | readonly ["defs", SvgAttrs, readonly SvgShape[]]
  | readonly ["mask", SvgAttrs, readonly SvgShape[]];

export const path = (d: string, attrs?: SvgAttrs): SvgShape =>
  attrs ? ["path", { ...attrs, d }] : ["path", { d }];
export const circle = (attrs: SvgAttrs): SvgShape => ["circle", attrs];
export const rect = (attrs: SvgAttrs): SvgShape => ["rect", attrs];
export const group = (attrs: SvgAttrs, children: readonly SvgShape[]): SvgShape => [
  "g",
  attrs,
  children,
];
const defs = (children: readonly SvgShape[]): SvgShape => ["defs", {}, children];
const mask = (attrs: SvgAttrs, children: readonly SvgShape[]): SvgShape => [
  "mask",
  attrs,
  children,
];

// Leaf's mark: a leaf whose midrib is a page's left margin, with the text hanging off
// it. Its 32×32 geometry is scaled into the shared 16×16 symbol viewBox: stem, blade,
// left/right lobes, midrib glint, and four paragraph lines masked out of the right lobe.
// Each pivoting part sits inside a wrapper translated to its pivot so CSS uses `(0, 0)`
// with no hardcoded coordinates. The glints only catch light while the icon moves
// (`panel/icon-gestures.ts`), so the still mark leaves them out.
const LINE_GLINT = "lf-line-glint";
const MIDRIB_GLINT = "lf-midrib-glint";
const LEAF_LINES = [
  { id: "line-1", x: "20.54", y: "8.58", width: "5.02" },
  { id: "line-2", x: "16.74", y: "12.73", width: "7.83" },
  { id: "line-3", x: "13.55", y: "16.88", width: "9.10" },
  { id: "line-4", x: "10.75", y: "21.03", width: "5.45" },
] as const;
export const LEAF_SHAPES: readonly SvgShape[] = [
  defs([
    mask(
      {
        id: "lf-icon-lines",
        maskUnits: "userSpaceOnUse",
        x: "-10",
        y: "-10",
        width: "52",
        height: "52",
      },
      [
        rect({ x: "-10", y: "-10", width: "52", height: "52", fill: "#fff" }),
        ...LEAF_LINES.map(({ id, x, y, width }) =>
          rect({
            "data-lf-part": id,
            x,
            y,
            width,
            height: "2.04",
            rx: "1.02",
            fill: "#000",
          }),
        ),
      ],
    ),
  ]),
  group({ transform: "scale(0.5)" }, [
    group({ transform: "translate(4.55 29.05)" }, [
      group({ "data-lf-part": "leaf" }, [
        group({ transform: "translate(-4.55 -29.05)" }, [
          path(
            "M6.4 25.9 C5.6 27.0, 4.7 28.15, 4.15 28.75 A0.5 0.5 0 0 0 4.95 29.35 C5.7 28.5, 6.7 27.6, 7.7 26.8 L7.4 26.15 L6.2 25.75 Z",
            { class: "lf-tone", "data-lf-part": "stem" },
          ),
          group({ transform: "translate(6.6 26.6)" }, [
            group({ "data-lf-part": "blade" }, [
              group({ transform: "rotate(41.7)" }, [
                group({ "data-lf-part": "lobe-left" }, [
                  group({ transform: "rotate(-41.7) translate(-6.6 -26.6)" }, [
                    path(
                      "M5.98 26.60 C9.38 21.00, 16.38 9.00, 26.78 3.40 C12.73 1.88, 3.64 11.71, 6.40 25.90 Z",
                      { class: "lf-tone" },
                    ),
                  ]),
                ]),
                group({ "data-lf-part": "lobe-right" }, [
                  group({ transform: "rotate(-41.7) translate(-6.6 -26.6)" }, [
                    path(
                      "M7.22 26.60 C10.56 21.10, 17.37 9.42, 27.47 3.70 C30.01 15.84, 18.31 30.17, 7.70 26.80 Z",
                      { class: "lf-tone", mask: "url(#lf-icon-lines)" },
                    ),
                    ...LEAF_LINES.map(({ id, x, y, width }) =>
                      rect({
                        class: LINE_GLINT,
                        "data-lf-part": `glint-${id}`,
                        x,
                        y,
                        width,
                        height: "2.04",
                        rx: "1.02",
                      }),
                    ),
                  ]),
                ]),
              ]),
              group({ transform: "translate(-6.6 -26.6)" }, [
                path("M7.15 25.70 C10.40 20.30, 17.05 9.15, 26.45 4.00", {
                  class: MIDRIB_GLINT,
                  "data-lf-part": "midrib-glint",
                  pathLength: "100",
                  "stroke-width": "1.32",
                  "stroke-linecap": "round",
                  "stroke-dasharray": "38 120",
                  "stroke-dashoffset": "42",
                }),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]),
  ]),
];

const escapeAttr = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

// A shape's markup, or "" for a glint and for a group left holding nothing.
const shapeMarkup = (shape: SvgShape, indent: string): string => {
  const [tag, attrs] = shape;
  if (attrs.class === LINE_GLINT || attrs.class === MIDRIB_GLINT) return "";
  const open = `${indent}<${tag}${Object.entries(attrs)
    .map(([name, value]) => ` ${name}="${escapeAttr(value)}"`)
    .join("")}`;
  if (shape[0] !== "g" && shape[0] !== "defs" && shape[0] !== "mask")
    return `${open}/>`;
  const children = shape[2]
    .map((child) => shapeMarkup(child, `${indent}  `))
    .filter(Boolean);
  return children.length ? `${open}>\n${children.join("\n")}\n${indent}</${tag}>` : "";
};

/** `browser/icon.svg`: the still mark, in base.css's accent pair. */
export const leafIconSvg =
  (): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" role="img"
     aria-label="leaf">
<!-- Generated from browser/runtime/shared/svg-shapes.ts by pnpm run build:browser;
     edit the shapes there. The two palettes are base.css's accent pair, spelled out
     because a favicon cannot link a stylesheet.

     Every part of the mark is \`lf-tone\`, and that is a contract with the runtime:
     a served page paints those elements in whatever color the floating panel's dot
     is wearing, so the tab says what the panel's icon is doing (paintTab). A layer
     overriding this file keeps the class or the tab stops saying anything. -->
<style>
  .lf-tone { fill: #2f5480; }
  @media (prefers-color-scheme: dark) {
    .lf-tone { fill: #8fb0d8; }
  }
</style>
${LEAF_SHAPES.map((shape) => shapeMarkup(shape, ""))
  .filter(Boolean)
  .join("\n")}
</svg>
`;
