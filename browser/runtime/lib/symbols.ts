/* Leaf's symbols: one table of 16px strokes (`SYMBOLS`, keyed by symbol name), the actions
   that show them (`ACTIONS`, keyed by action name, each with its symbol and the words
   its press says), and both Effect UI (`symbolSvg`, `actionSvg`) and plain DOM
   (`setSymbol`) drawings of them. It has no
   runtime imports, so a pure model such as the margin's names a symbol without pulling
   in a renderer. A press that shows a symbol names its action rather than a symbol
   (`actionPress`, controls.js), so each action looks the
   same wherever it is offered; a symbol an action doesn't name marks what something is
   or holds, such as a kind or a state, and draws no symbol readers know only as a
   press, such as Send's arrow, which would read as a press still owed. */
import type { View } from "effect/ui";
import type { Html } from "/vendor/effect-ui.js";

type SvgAttrs = Readonly<Record<string, string>>;
type SvgShape =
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
const SOLID: SvgAttrs = { fill: "currentColor", stroke: "none" };

// Anatomical Leaf mark (32×32 geometry scaled into the shared 16×16 symbol viewBox,
// matching `browser/icon.svg` at rest): stem, blade, left/right lobes, midrib glint,
// and four masked paragraph lines. Each pivoting part sits inside a wrapper translated
// to its pivot so CSS uses `(0, 0)` with no hardcoded coordinates.
const LEAF_LINES = [
  { id: "line-1", x: "20.54", y: "8.58", width: "5.02" },
  { id: "line-2", x: "16.74", y: "12.73", width: "7.83" },
  { id: "line-3", x: "13.55", y: "16.88", width: "9.10" },
  { id: "line-4", x: "10.75", y: "21.03", width: "5.45" },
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
                        class: "lf-line-glint",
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
                  class: "lf-midrib-glint",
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

// Built-in margin entry faces use one stroked, currentColor symbol vocabulary. Reactions
// are authored content, each its emoji; structural Leaf faces keep their line
// weight and baseline stable across systems.
const CHECK = "m3 8.25 3.15 3.15L13 4.75";

const SYMBOLS: Record<string, readonly SvgShape[]> = {
  activity: [circle({ cx: "8", cy: "8", r: "3", ...SOLID })],
  add: [path("M8 3v10M3 8h10")],
  change: [
    path(
      "M3 5.25h8.5M9.25 3l2.25 2.25L9.25 7.5M13 10.75H4.5M6.75 8.5 4.5 10.75 6.75 13",
    ),
  ],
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

const SVG = "http://www.w3.org/2000/svg";

const symbolShapes = (symbol: string): readonly SvgShape[] => {
  const shapes = SYMBOLS[symbol];
  if (!shapes)
    throw new TypeError(
      `Unknown symbol name: ${symbol}. Leaf's symbols are ${Object.keys(SYMBOLS).sort().join(", ")}`,
    );
  return shapes;
};

/** The attributes of the `<svg>` that draws `symbol`, whatever draws it. */
const symbolAttributes = (symbol: string, className: string) => ({
  viewBox: "0 0 16 16",
  "aria-hidden": "true" as const,
  class: className,
  "data-lf-symbol": symbol,
});

const drawShape = <Msg>(h: Html.H<Msg>, shape: SvgShape): View.Content<Msg> => {
  switch (shape[0]) {
    case "path":
      return h.path.attrs(shape[1]);
    case "circle":
      return h.circle.attrs(shape[1]);
    case "rect":
      return h.rect.attrs(shape[1]);
    case "g":
      return h.g.attrs(shape[1]).children(shape[2].map((child) => drawShape(h, child)));
    case "defs":
      return h.defs
        .attrs(shape[1])
        .children(shape[2].map((child) => drawShape(h, child)));
    case "mask":
      return h.mask
        .attrs(shape[1])
        .children(shape[2].map((child) => drawShape(h, child)));
  }
};

/** Effect UI `<svg>` element drawing `symbol` as typed SVG nodes (no `innerHTML`). */
export const symbolSvg = <Msg>(h: Html.H<Msg>, symbol: string, className: string) =>
  h.svg
    .attrs(symbolAttributes(symbol, className))
    .children(symbolShapes(symbol).map((shape) => drawShape(h, shape)));

const buildShape = (shape: SvgShape): SVGElement => {
  const node = document.createElementNS(SVG, shape[0]);
  for (const [name, value] of Object.entries(shape[1])) node.setAttribute(name, value);
  if (shape[0] === "g" || shape[0] === "defs" || shape[0] === "mask")
    for (const child of shape[2]) node.append(buildShape(child));
  return node;
};

/** Replace `svg`'s drawn shapes with `symbol` and mark `data-lf-symbol`. */
export function setSymbol(svg: Element, symbol: string) {
  svg.replaceChildren(...symbolShapes(symbol).map(buildShape));
  svg.setAttribute("data-lf-symbol", symbol);
}

// Each action a press can show as a symbol, and the symbol and name it shows wherever
// Leaf offers it (browser/AGENTS.md, "Controls are few and quiet"). A press names its action and
// never a symbol, so one action can't show two symbols. Two actions may share one
// symbol, as Undo and Discard share the U-turn, and a press may say more than the
// action's name, as "Retry source inspection" does. The symbols above that no action
// names mark a kind or a state, not a press.
//
// Discard throws an editor's unsaved words away, so it wears Undo's U-turn rather than
// Close's ✕, which keeps them: closing a card leaves an open rewrite's words in its
// draft, and a draft's other ways out save.
const ACTIONS: Record<string, { name: string; symbol: string }> = {
  accept: { name: "Accept", symbol: "check" },
  add: { name: "Add", symbol: "add" },
  back: { name: "Back", symbol: "previous" },
  cancel: { name: "Cancel", symbol: "cross" },
  capture: { name: "Capture", symbol: "camera" },
  close: { name: "Close", symbol: "cross" },
  collapse: { name: "Collapse", symbol: "collapse" },
  comment: { name: "Comment", symbol: "comment" },
  copy: { name: "Copy", symbol: "copy" },
  "copy-link": { name: "Copy link", symbol: "link" },
  delete: { name: "Delete", symbol: "delete" },
  design: { name: "Design", symbol: "sliders" },
  dictate: { name: "Dictate", symbol: "microphone" },
  discard: { name: "Discard", symbol: "undo" },
  draw: { name: "Draw", symbol: "scribble" },
  edit: { name: "Edit", symbol: "edit" },
  expand: { name: "Expand", symbol: "expand" },
  find: { name: "Find", symbol: "search" },
  // A thread's jumps over its messages (records/thread/thread-view.js, `jump`).
  "first-message": { name: "Go to the first message", symbol: "up" },
  "latest-message": { name: "Go to the latest message", symbol: "down" },
  // The same jumps over the page, while Go-to stands (panel/page-keys/go-to-jumps.ts,
  // `PAGE_EDGES`).
  top: { name: "Go to the top", symbol: "up" },
  bottom: { name: "Go to the bottom", symbol: "down" },
  "collapse-all": { name: "Collapse all", symbol: "fold" },
  "expand-all": { name: "Expand all", symbol: "unfold" },
  fit: { name: "Fit", symbol: "fit" },
  minimize: { name: "Minimize", symbol: "subtract" },
  // The icon: Leaf's own mark, in the page's status tone.
  menu: { name: "Menu", symbol: "leaf" },
  more: { name: "More options", symbol: "more" },
  move: { name: "Move", symbol: "grip" },
  next: { name: "Next", symbol: "next" },
  // A find bar's steps run up and down its matches, as a browser's do.
  "next-match": { name: "Next match", symbol: "down" },
  // The presses the floating panel's field offers at its end, a notice's, a walk's, or
  // the page's own (panel/field.ts, `pressReading`), in the title case the
  // user asked for.
  "next-change": { name: "Next change", symbol: "next" },
  "next-question": { name: "Next question", symbol: "inbox" },
  "next-thread": { name: "Next thread", symbol: "next" },
  // A thread's way between Leaf's two places for it, its card beside the passage and the
  // floating panel (records/thread/threads-in-panel.js).
  "open-in-panel": { name: "Open in panel", symbol: "expand" },
  "open-latest": { name: "Open latest", symbol: "next" },
  "resume-writing": { name: "Resume writing", symbol: "edit" },
  "show-annotations": { name: "Show annotations", symbol: "locate" },
  "show-changes": { name: "Show changes", symbol: "locate" },
  "show-on-page": { name: "Show on page", symbol: "locate" },
  question: { name: "Questions", symbol: "inbox" },
  pause: { name: "Pause", symbol: "pause" },
  play: { name: "Play", symbol: "play" },
  previous: { name: "Previous", symbol: "previous" },
  "previous-match": { name: "Previous match", symbol: "up" },
  react: { name: "Add reaction", symbol: "reaction" },
  remove: { name: "Remove", symbol: "cross" },
  reject: { name: "Reject", symbol: "cross" },
  reopen: { name: "Reopen", symbol: "check" },
  reply: { name: "Reply", symbol: "reply" },
  reset: { name: "Reset", symbol: "retry" },
  resolve: { name: "Resolve", symbol: "check" },
  retry: { name: "Retry", symbol: "retry" },
  save: { name: "Save", symbol: "save" },
  select: { name: "Select", symbol: "pointer" },
  send: { name: "Send", symbol: "send" },
  show: { name: "Show", symbol: "locate" },
  sidebar: { name: "Toggle sidebar", symbol: "sidebar" },
  start: { name: "Start", symbol: "start" },
  suggest: { name: "Suggest", symbol: "edit" },
  undo: { name: "Undo", symbol: "undo" },
  "zoom-in": { name: "Zoom in", symbol: "add" },
  "zoom-out": { name: "Zoom out", symbol: "subtract" },
};

const namedAction = (action: string) => {
  const named = ACTIONS[action];
  if (!named)
    throw new TypeError(
      `Unknown Leaf action: ${action}. Leaf's actions are ${Object.keys(ACTIONS).sort().join(", ")}`,
    );
  return named;
};
/** The symbol `action` shows. */
export const actionSymbol = (action: string) => namedAction(action).symbol;
/** The name `action` says as its press's tooltip and accessible name. */
export const actionName = (action: string) => namedAction(action).name;

/** Effect UI `<svg>` element drawing `action`'s symbol as typed SVG nodes. */
export const actionSvg = <Msg>(h: Html.H<Msg>, action: string, className: string) =>
  symbolSvg(h, actionSymbol(action), className);
