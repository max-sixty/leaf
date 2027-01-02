/* Leaf's symbols: the actions that show them (`ACTIONS`, keyed by action name, each with
   its symbol and the words its press says), and both Effect UI (`symbolSvg`,
   `actionSvg`) and plain DOM (`setSymbol`) drawings of the symbols, whose 16px strokes
   are data in `shared/svg-shapes.ts` (`SYMBOLS`). That is its one runtime import, so a
   pure model such as the margin's names a symbol without pulling in a renderer. A press
   that shows a symbol names its action rather than a symbol (`buttonView`,
   controls.js), so each action looks the same wherever it is offered; a symbol an action
   doesn't name marks what something is or holds, such as a kind or a state, and draws no
   symbol readers know only as a press, such as Send's arrow, which would read as a press
   still owed. */
import type { View } from "effect/ui";
import type { Html } from "/vendor/effect.js";

import {
  LEAF_LINES,
  LEAF_RIGHT_LOBE,
  LEAF_SIZE,
  symbolShapes,
  type SvgShape,
} from "./svg-shapes.js";

const SVG = "http://www.w3.org/2000/svg";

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

/** The halo of work in hand where a dot goes, with `dot` standing on it, since work and a
 *  reply to read are separate facts. */
export const halo = <Msg>(h: Html.H<Msg>, dot: View.Content<Msg> | null) =>
  h.span.class("lf-halo").children(symbolSvg(h, "activity", "lf-halo-symbol"), dot);

/** Passes a highlight over the words it stands last in, while an agent works on what they
 *  say (surfaces.css, `.lf-sheen`). */
export const sheen = <Msg>(h: Html.H<Msg>) =>
  h.span.key("sheen").class("lf-sheen").attr("aria-hidden", "true");

/** Writes the lines of text on Leaf's mark, which it stands over, while the agent works
 *  (floating-panel.css, `.lf-fp-writing`). The lines are cut out of the mark's right lobe,
 *  so a strip of that lobe covers each, and shrinks toward the line's end to write it. */
export const leafWriting = <Msg>(h: Html.H<Msg>) => {
  const share = (units: number) => `${(100 * units) / LEAF_SIZE}%`;
  return h.span
    .key("writing")
    .class("lf-fp-writing")
    .attr("aria-hidden", "true")
    .children(
      LEAF_LINES.map(({ x, cy, width }) => {
        // Past the line by enough to cover its softened edge, and short of the next line.
        const [end, top, bottom] = [x + width + 0.6, cy - 1.9, cy + 1.9];
        return h.svg
          .attr("viewBox", `0 0 ${LEAF_SIZE} ${LEAF_SIZE}`)
          .style({
            clipPath: `inset(${share(top)} ${share(LEAF_SIZE - end)} ${share(LEAF_SIZE - bottom)} 0)`,
            transformOrigin: `${share(end)} 0`,
          })
          .children(h.path.attr("d", LEAF_RIGHT_LOBE));
      }),
    );
};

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
  dismiss: { name: "Dismiss", symbol: "cross" },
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
  preview: { name: "Preview", symbol: "info" },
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
