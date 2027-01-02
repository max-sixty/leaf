// Words Leaf draws side by side on different baselines (browser/AGENTS.md, "Words read
// together share a baseline"), read in one page as it stands: `leaf-dev stills` compares
// two arms' readings (`dev/ts/commands/stills.ts`).
//
// Each flex or grid box Leaf draws places its items by its own alignment, so the reading
// compares an item's words with the next item's, where the two stand on one line and each
// holds only that line. An item whose own edge shows, as a count's badge does, is left
// out, since the eye sets its box against the line rather than the words in it.
import { inChrome, renderedParent, shownBand, uiInside } from "/runtime/check-api.js";

type Run = { node: Text; lines: DOMRect[]; baseline: number };
type Split = { row: string; words: [string, string]; off: number };

// The least a screen of two device pixels to the CSS pixel can draw.
const STEP = 0.5;

const shows = (color: string) => !/^transparent$|^rgba\(.*, ?0\)$|\/ ?0\)$/.test(color);
const SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const edged = (style: CSSStyleDeclaration) =>
  shows(style.backgroundColor) ||
  SIDES.some(
    (side) =>
      parseFloat(style[`border${side}Width`]) > 0 && shows(style[`border${side}Color`]),
  );

/** Whether two lines of words stand beside each other. */
const level = (a: DOMRect, b: DOMRect) => {
  const [high, low] = a.height > b.height ? [a, b] : [b, a];
  const middle = (low.top + low.bottom) / 2;
  return middle > high.top && middle < high.bottom;
};

// Every property the browser picks a font by. Chromium on Linux stands one font's
// baseline a pixel apart between two settings of any of them, tabular figures and the
// words' language (`-webkit-locale`, which `all: initial` clears) included.
const FACE = [...getComputedStyle(document.documentElement)].filter((name) =>
  /^font-|^text-rendering$|^-webkit-locale$/.test(name),
);
const ascents = new Map<string, number>();

/** How far below its box's top a run's baseline stands, as a share of the box, which a
 *  sample in the same face outside the page's own styles says. Characters past ASCII can
 *  come from another font, whose box differs, so those words are their own sample. */
function ascent(style: CSSStyleDeclaration, words: string): number {
  const face = FACE.map((name) => [name, style.getPropertyValue(name)] as const);
  const sampled = /^[ -~]*$/.test(words) ? "x" : words;
  const key = [...face, sampled].join("|");
  const known = ascents.get(key);
  if (known !== undefined) return known;
  const host = document.createElement("div");
  host.style.cssText = "all: initial; position: fixed; left: -10000px; top: 0";
  const sample = document.createElement("div");
  sample.style.cssText = "white-space: nowrap; line-height: normal";
  for (const [name, value] of face) sample.style.setProperty(name, value);
  const foot = document.createElement("span");
  foot.style.cssText = "display: inline-block; width: 0; height: 0";
  const text = document.createTextNode(sampled);
  sample.append(foot, text);
  host.attachShadow({ mode: "open" }).append(sample);
  document.documentElement.append(host);
  const range = document.createRange();
  range.selectNodeContents(text);
  const box = range.getBoundingClientRect();
  const share = (foot.getBoundingClientRect().top - box.top) / box.height;
  host.remove();
  ascents.set(key, share);
  return share;
}

/** The lines of a run that its clips leave in sight. */
function seen(node: Text): DOMRect[] {
  const range = document.createRange();
  range.selectNodeContents(node);
  let lines = [...range.getClientRects()].filter(({ width }) => width > 0);
  for (let el = renderedParent(node); el && lines.length; el = renderedParent(el)) {
    const band = shownBand(el);
    if (!band) continue;
    // A screen reader's own words stand in a box a pixel wide.
    if (band.right - band.left < 2) return [];
    lines = lines.filter(
      ({ left, right, top, bottom }) =>
        right > band.left &&
        left < band.right &&
        (top + bottom) / 2 > band.top &&
        (top + bottom) / 2 < band.bottom,
    );
  }
  return lines;
}

/** The pairs of words that stand side by side on different baselines. */
export function splits(): Split[] {
  // Each row's items, by the words each holds.
  const rows = new Map<Element, Map<Node, Run[]>>();
  const read = (root: Document | ShadowRoot) => {
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element && node.shadowRoot) read(node.shadowRoot);
      if (!(node instanceof Text) || !node.data.trim()) continue;
      const parent = renderedParent(node);
      if (!parent || !(inChrome(parent) || uiInside(parent, null))) continue;
      if (parent.closest("svg, math, script, style")) continue;
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        continue;
      let run: Run | undefined;
      let item: Node = node;
      for (let el: Element | null = parent; el; el = renderedParent(el)) {
        const style = getComputedStyle(el);
        if (style.display === "contents") continue;
        if (/flex|grid/.test(style.display)) {
          if (!run) {
            const lines = seen(node);
            const [box] = lines;
            if (!box) break;
            const share = ascent(getComputedStyle(parent), node.data.trim());
            run = { node, lines, baseline: box.top + box.height * share };
          }
          const items = rows.get(el) ?? new Map<Node, Run[]>();
          rows.set(el, items.set(item, [...(items.get(item) ?? []), run]));
        }
        if (edged(style)) break;
        item = el;
      }
    }
  };
  read(document);

  const said = ({ node }: Run) => node.data.trim().slice(0, 24);
  return [...rows].flatMap(([row, items]) => {
    const placed = [...items.values()]
      .filter((runs) =>
        runs.every(({ lines }) =>
          lines.every((line) => level(line, runs[0]!.lines[0]!)),
        ),
      )
      .map((runs) => runs.sort((a, b) => a.lines[0]!.left - b.lines[0]!.left))
      .sort(([a], [b]) => a!.lines[0]!.left - b!.lines[0]!.left);
    return placed.slice(1).flatMap((next, n): Split[] => {
      const a = placed[n]!.at(-1)!;
      const b = next[0]!;
      const off = b.baseline - a.baseline;
      if (!level(a.lines[0]!, b.lines[0]!) || Math.abs(off) < STEP) return [];
      const name = [row.localName, ...row.classList].join(".");
      return [
        { row: name, words: [said(a), said(b)], off: Math.round(off * 100) / 100 },
      ];
    });
  });
}
