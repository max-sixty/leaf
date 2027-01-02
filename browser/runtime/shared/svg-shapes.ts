/* SVG drawings as data (`SvgShape`): Leaf's mark (`LEAF_SHAPES`) and its 16px symbols
   (`SYMBOLS`, keyed by symbol name). The panel's icon draws the mark live
   (`shared/symbols.ts`), and the build writes `browser/icon.svg`, the tab's and the README's
   mark, from the same shapes (`leafIconSvg`, `build/browser/build.ts`), so the two can't
   draw different leaves. It has no imports, so the build and the server read it without
   the runtime's bundles; the server draws the key notice's Copy from `symbolMarkup`. */

type SvgAttrs = Readonly<Record<string, string>>;
export type SvgShape =
  | readonly ["path", SvgAttrs]
  | readonly ["circle", SvgAttrs]
  | readonly ["rect", SvgAttrs]
  | readonly ["g", SvgAttrs, readonly SvgShape[]]
  | readonly ["defs", SvgAttrs, readonly SvgShape[]]
  | readonly ["mask", SvgAttrs, readonly SvgShape[]];

const path = (d: string, attrs?: SvgAttrs): SvgShape =>
  attrs ? ["path", { ...attrs, d }] : ["path", { d }];
const circle = (attrs: SvgAttrs): SvgShape => ["circle", attrs];
const rect = (attrs: SvgAttrs): SvgShape => ["rect", attrs];
const group = (attrs: SvgAttrs, children: readonly SvgShape[]): SvgShape => [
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
// left/right lobes, midrib glint, and three paragraph lines masked out of the right lobe.
// Each pivoting part sits inside a wrapper translated to its pivot so CSS uses `(0, 0)`
// with no hardcoded coordinates. The glints only catch light while the icon moves
// (`panel/icon-gestures.ts`), so the still mark leaves them out.
const LINE_GLINT = "lf-line-glint";
const MIDRIB_GLINT = "lf-midrib-glint";
const LEAF_LINES = [
  { id: "line-1", x: "17.56", cy: "10.36", width: "8.59" },
  { id: "line-2", x: "12.14", cy: "16.3", width: "11.58" },
  { id: "line-3", x: "8.09", cy: "22.24", width: "6.3" },
] as const;
const LEAF_SHAPES: readonly SvgShape[] = [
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
        ...LEAF_LINES.map(({ id, x, cy, width }) =>
          group({ transform: `translate(${x} ${cy})` }, [
            rect({
              "data-lf-part": id,
              x: "0",
              y: "-1.26",
              width,
              height: "2.52",
              rx: "1.26",
              fill: "#000",
            }),
          ]),
        ),
      ],
    ),
  ]),
  group({ transform: "scale(0.5)" }, [
    group({ transform: "translate(4.24 29.24)" }, [
      group({ "data-lf-part": "leaf" }, [
        group({ transform: "translate(-4.24 -29.24)" }, [
          path(
            "M5.99 25.01 Q4.74 27.05, 3.64 28.84 A0.72 0.72 0 0 0 4.84 29.63 Q6.04 27.9, 7.59 26.06 Q6.31 26.06, 5.99 25.01 Z",
            { class: "lf-tone", "data-lf-part": "stem" },
          ),
          group({ transform: "translate(6.45 25.85)" }, [
            group({ "data-lf-part": "blade" }, [
              group({ transform: "rotate(44)" }, [
                group({ "data-lf-part": "lobe-left" }, [
                  group({ transform: "rotate(-44) translate(-6.45 -25.85)" }, [
                    path(
                      "M5.61 25.42 C9.4 18.83, 16.27 8.86, 29.4 2.2 C16.5 2.4, 3.4 10.6, 5.8 25.3 Z",
                      { class: "lf-tone" },
                    ),
                  ]),
                ]),
                group({ "data-lf-part": "lobe-right" }, [
                  group({ transform: "rotate(-44) translate(-6.45 -25.85)" }, [
                    path(
                      "M7.29 26.28 C10.3 19.57, 16.43 9.24, 29.4 2.2 C29.35 16.4, 19.9 30.2, 7.4 26.35 Z",
                      { class: "lf-tone", mask: "url(#lf-icon-lines)" },
                    ),
                    ...LEAF_LINES.map(({ id, x, cy, width }) =>
                      group({ transform: `translate(${x} ${cy})` }, [
                        rect({
                          class: LINE_GLINT,
                          "data-lf-part": `glint-${id}`,
                          x: "0",
                          y: "-1.26",
                          width,
                          height: "2.52",
                          rx: "1.26",
                        }),
                      ]),
                    ),
                  ]),
                ]),
              ]),
              group({ transform: "translate(-6.45 -25.85)" }, [
                path("M6.98 24.83 C10.14 18.89, 15.67 10.67, 25.68 4.35", {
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

const SOLID: SvgAttrs = { fill: "currentColor", stroke: "none" };

// Built-in margin entry faces use one stroked, currentColor symbol vocabulary. Reactions
// are authored content, each its emoji; structural Leaf faces keep their line
// weight and baseline stable across systems.
const CHECK = "m3 8.25 3.15 3.15L13 4.75";

const SYMBOLS: Record<string, readonly SvgShape[]> = {
  // Work in hand: the halo, a square that controls.css pales and pulses, and that a
  // reply's dot can stand on.
  activity: [
    rect({ x: "2.5", y: "2.5", width: "11", height: "11", rx: "2", ...SOLID }),
  ],
  add: [path("M8 3v10M3 8h10")],
  change: [
    path(
      "M3 5.25h8.5M9.25 3l2.25 2.25L9.25 7.5M13 10.75H4.5M6.75 8.5 4.5 10.75 6.75 13",
    ),
  ],
  bookmark: [path("M4.5 3h7v10L8 10.25 4.5 13z")],
  camera: [
    path("M2.75 5h2.5l1-1.75h3.5l1 1.75h2.5v7.75H2.75z"),
    circle({ cx: "8", cy: "8.75", r: "2" }),
  ],
  check: [path(CHECK)],
  comment: [path("M3 3.25h10v7H7.25L4 12.75v-2H3z")],
  // The common copy glyph: the front sheet at the bottom right. Mirrored, with the front
  // sheet at the bottom left, two squares read as a window's Restore button.
  copy: [
    rect({ x: "6", y: "6", width: "7", height: "7", rx: "1.25" }),
    path(
      "M10 6V4.25C10 3.56 9.44 3 8.75 3h-4.5C3.56 3 3 3.56 3 4.25v4.5C3 9.44 3.56 10 4.25 10H6",
    ),
  ],
  cross: [path("m4 4 8 8M12 4l-8 8")],
  // A bin with its lid: what a rewrite emptied of words does to its message.
  delete: [
    path(
      "M3 4.5h10M6.25 4.5V3h3.5v1.5M4.5 4.5l.6 7.85c.05.65.6 1.15 1.25 1.15h3.3c.65 0 1.2-.5 1.25-1.15l.6-7.85M6.75 7v4M9.25 7v4",
    ),
  ],
  dot: [circle({ cx: "8", cy: "8", r: "1.5", ...SOLID })],
  down: [path("m4 6.25 4 4 4-4")],
  edit: [path("m3.25 10.75-.5 2.5 2.5-.5 6.9-6.9-2-2zM9.25 4.75l2 2")],
  expand: [path("M9.5 3H13v3.5M13 3 9.25 6.75M6.5 13H3V9.5M3 13l3.75-3.75")],
  collapse: [
    path("M13 3 9.25 6.75M9.25 3.25v3.5h3.5M3 13l3.75-3.75M3.25 9.25h3.5v3.5"),
  ],
  fit: [path("M6 3H3v3M10 3h3v3M3 10v3h3M13 10v3h-3")],
  // Leaf's own anatomical mark (matching `/icon.svg` at rest), drawn directly
  // so `panel/icon-gestures.ts` animates stem, lobes, midrib, and paragraph lines.
  leaf: LEAF_SHAPES,
  // A drag handle's six dots, the grip a reader knows from lists they reorder.
  grip: [
    group(SOLID, [
      circle({ cx: "6", cy: "4", r: "1.1" }),
      circle({ cx: "10", cy: "4", r: "1.1" }),
      circle({ cx: "6", cy: "8", r: "1.1" }),
      circle({ cx: "10", cy: "8", r: "1.1" }),
      circle({ cx: "6", cy: "12", r: "1.1" }),
      circle({ cx: "10", cy: "12", r: "1.1" }),
    ]),
  ],
  fold: [path("M3 8h10M5.5 2.75 8 5.25l2.5-2.5M5.5 13.25 8 10.75l2.5 2.5")],
  more: [
    circle({ cx: "3.5", cy: "8", r: "1", ...SOLID }),
    circle({ cx: "8", cy: "8", r: "1", ...SOLID }),
    circle({ cx: "12.5", cy: "8", r: "1", ...SOLID }),
  ],
  // A cursor, for choosing something on the page.
  pointer: [path("m3.25 2.75 9.75 4-4.25 1.6L7 12.75z")],
  // What a press would show of a choice, beside its name.
  info: [
    circle({ cx: "8", cy: "8", r: "5.5" }),
    path("M8 7.25v3.75"),
    circle({ cx: "8", cy: "5.1", r: ".8", ...SOLID }),
  ],
  // What waits on the user, an inbox's tray, wherever Leaf marks it.
  inbox: [
    path("M2.75 9.25h2.9l1 1.6h2.7l1-1.6h2.9M2.75 9.25 4.4 4h7.2l1.65 5.25v2.75H2.75z"),
  ],
  link: [
    path(
      "M6.67 8.67a3.33 3.33 0 0 0 5.03.36l2-2a3.33 3.33 0 0 0-4.71-4.71l-1.15 1.14M9.33 7.33a3.33 3.33 0 0 0-5.03-.36l-2 2a3.33 3.33 0 0 0 4.71 4.71l1.14-1.14",
    ),
  ],
  // A map's locate mark, for the way from a thread to where its words stand.
  locate: [
    circle({ cx: "8", cy: "8", r: "4" }),
    path("M8 1.75v2.5M8 11.75v2.5M1.75 8h2.5M11.75 8h2.5"),
    circle({ cx: "8", cy: "8", r: "1", ...SOLID }),
  ],
  microphone: [
    rect({ x: "6", y: "2", width: "4", height: "7", rx: "2" }),
    path("M4 7.5v.75a4 4 0 0 0 8 0V7.5M8 12.25V14M6 14h4"),
    path("M2.5 2.5l11 11", { class: "lf-mic-slash" }),
  ],
  next: [path("m6 3.5 4.5 4.5L6 12.5")],
  pause: [path("M5 3v10M11 3v10")],
  play: [path("m5 3 7 5-7 5z")],
  previous: [path("m10 3.5-4.5 4.5 4.5 4.5")],
  // How a list is arranged: its lines, shortening, the choosers' symbol.
  all: [path("M3 4h6M3 8h6M3 12h6M12 8v4M10 10h4")],
  // An update's receipt, as a messenger marks a message: one tick once Leaf holds it
  // (`sent`, Queued), two once the agent has taken it in (`delivered`, Delivered), drawn
  // as Lucide's `check-check`, whose second tick stands lower so the two stay apart.
  delivered: [path("M12 4 4.67 11.33 1.33 8"), path("m14.67 6.67-5 5-.67-.67")],
  reaction: [
    circle({ cx: "6.5", cy: "8.25", r: "4.25" }),
    circle({ cx: "5", cy: "7.25", r: ".55", ...SOLID }),
    circle({ cx: "8", cy: "7.25", r: ".55", ...SOLID }),
    path("M4.75 9.25c.5.75 1.08 1.1 1.75 1.1s1.25-.35 1.75-1.1M11 4h4M13 2v4"),
  ],
  // A sweeping curved left-arrow drawn in Leaf's 1.6px outline style (the user's pick,
  // matching Apple Mail / SF Symbols `arrowshape.turn.up.left`), keeping Leaf's stroke
  // weight beside Show and staying distinct from undo's wire U-turn. Rejected: Lucide's
  // 90° wire arrow (reads like return), a filled arrow (heavier beside stroked symbols),
  // and reusing comment's speech bubble.
  reply: [
    path(
      "M7 5.5V2.75L2.25 7.25L7 11.75V9c3.25 0 5.25 1 6.75 3.75-.45-4.75-2.75-7.25-6.75-7.25Z",
    ),
  ],
  // Work not started, in a hairline, so it stays quieter than the marks of work that has.
  ring: [circle({ cx: "8", cy: "8", r: "3.5", "stroke-width": "1" })],
  retry: [path("M12.5 6.75v-2.5M12.5 4.25H10M12.35 4.6A5 5 0 1 0 13 10.5")],
  save: [
    path(
      "M3 4.25A1.25 1.25 0 0 1 4.25 3h6.5L13 5.25v6.5A1.25 1.25 0 0 1 11.75 13h-7.5A1.25 1.25 0 0 1 3 11.75zM5.5 3v2.5h4V3",
    ),
  ],
  // A freehand stroke, for drawing on the page; the pencil is Edit's.
  scribble: [
    path("M2.5 11.25C4 7 5.75 4 7 4.5s-1 6 .5 6.5S9.75 7 11 7.25s.25 3.25 2.5 2.5"),
  ],
  search: [circle({ cx: "7", cy: "7", r: "3.75" }), path("m10 10 3 3")],
  send: [path("M8 13V3M4 7l4-4 4 4")],
  sent: [path(CHECK)],
  sidebar: [
    rect({ x: "2.25", y: "2.75", width: "11.5", height: "10.5", rx: "1.5" }),
    path("M6.25 2.75v10.5"),
  ],
  sliders: [
    path("M2.75 5.25h5M11.25 5.25h2M9.5 3.5v3.5M2.75 10.75h2M8.25 10.75h5M6.5 9v3.5"),
  ],
  start: [path("M3.5 3v10M12.5 3.5 6 8l6.5 4.5z")],
  subtract: [path("M3 8h10")],
  // An overview or summary page: a page frame holding short lines.
  summary: [
    rect({ x: "2.75", y: "2.5", width: "10.5", height: "11", rx: "1.75" }),
    path("M5.5 5.75h5M5.5 8.25h5M5.5 10.75h3.25"),
  ],
  unfold: [path("M3 8h10M5.5 5.25 8 2.75l2.5 2.5M5.5 10.75 8 13.25l2.5-2.5")],
  // A U-turn back to the left, as Apple's and Lucide's undo draw it (the user's pick).
  // Rejected: a left arrow whose tail turns down, which is Lucide's
  // and VS Code's reply and reads as Reply beside a message; and the arc Material's
  // undo draws.
  undo: [path("M5.5 2.75 2.75 5.5l2.75 2.75M3 5.5h6.25a3.5 3.5 0 0 1 0 7H6.5")],
  up: [path("m4 9.75 4-4 4 4")],
  waiting: [circle({ cx: "8", cy: "8", r: "5" }), path("M8 5v3.25l2 1.25")],
};

export const symbolShapes = (symbol: string): readonly SvgShape[] => {
  const shapes = SYMBOLS[symbol];
  if (!shapes)
    throw new TypeError(
      `Unknown symbol name: ${symbol}. Leaf's symbols are ${Object.keys(SYMBOLS).sort().join(", ")}`,
    );
  return shapes;
};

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

/** The still markup of `symbol`'s shapes, to stand inside an `<svg viewBox="0 0 16 16">`. */
export const symbolMarkup = (symbol: string): string =>
  symbolShapes(symbol)
    .map((shape) => shapeMarkup(shape, ""))
    .join("");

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
