// Words Leaf draws side by side on different baselines (browser/AGENTS.md, "Words on one
// line share a baseline"), read in one page as it stands. `leaf-dev stills` compares two
// arms' readings (`dev/ts/commands/stills.ts`), and the browser fixture reads each page a
// test leaves open (`tests/e2e/harness/watches.ts`).
//
// Two runs of words stand side by side where one is the next thing read after the other on
// a line and the nearest box around both is a flex or grid box, which places each by its
// own alignment. Words in a line box share its baseline already, unless the author lifts
// them with `vertical-align`. Each run's branch below that box holds one line, so two
// cards beside each other aren't compared. Words on a box whose own edge shows, as a count
// on its badge is, aren't read, since the eye sets that box against the line rather than
// the words on it.
import { inChrome, renderedParent, uiInside } from "/runtime/check-api.js";

type Run = { node: Text; box: DOMRect; baseline: number };
type Split = { row: string; words: [string, string]; off: number };

// Words read together, as a name and its time are, show a step of half a pixel, one
// device pixel on most screens. Words further apart, as at a row's two ends, show a
// whole one.
const TOGETHER = 8; // ems
const step = (apart: number, size: number) => (apart < TOGETHER * size ? 0.5 : 1);

const ascents = new Map<string, number>();

/** How far below its box's top a run's baseline stands, as a share of the box, which a
 *  sample in the same face outside the page's own styles says. Characters past ASCII can
 *  come from another font, whose box differs, so those words are their own sample. */
function ascent(style: CSSStyleDeclaration, words: string): number {
  const face = [
    style.fontStyle,
    style.fontWeight,
    style.fontStretch,
    style.fontSize,
    style.fontFamily,
  ];
  const sampled = /^[ -~]*$/.test(words) ? "x" : words;
  const key = [...face, sampled].join("|");
  const known = ascents.get(key);
  if (known !== undefined) return known;
  const host = document.createElement("div");
  host.style.cssText = "all: initial; position: fixed; left: -10000px; top: 0";
  const sample = document.createElement("div");
  sample.style.cssText = "white-space: nowrap; line-height: normal";
  [
    sample.style.fontStyle,
    sample.style.fontWeight,
    sample.style.fontStretch,
    sample.style.fontSize,
    sample.style.fontFamily,
  ] = face as [string, string, string, string, string];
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

/** The pairs of words that stand side by side on different baselines. */
export function splits(): Split[] {
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (el: Element) => {
    const known = styles.get(el) ?? getComputedStyle(el);
    styles.set(el, known);
    return known;
  };
  const shows = (color: string) => !/^transparent$|[,/] ?0\)$/.test(color);
  const edged = (el: Element) => {
    const style = styleOf(el);
    return (
      shows(style.backgroundColor) ||
      (["Top", "Right", "Bottom", "Left"] as const).some(
        (side) =>
          parseFloat(style[`border${side}Width`]) > 0 &&
          style[`border${side}Style`] !== "none" &&
          shows(style[`border${side}Color`]),
      )
    );
  };
  function* over(node: Node, top: Element | null = null) {
    for (
      let el = node instanceof Element ? node : renderedParent(node);
      el && el !== top;
      el = renderedParent(el)
    )
      yield el;
  }
  const level = (a: DOMRect, b: DOMRect) => {
    const [high, low] = a.height > b.height ? [a, b] : [b, a];
    const middle = (low.top + low.bottom) / 2;
    return middle > high.top && middle < high.bottom;
  };
  // Words a screen reader alone reads stand under a clip, and scrolled-out words under a
  // scroller's edge.
  const inSight = (node: Text, box: DOMRect) => {
    for (const el of over(node)) {
      const style = styleOf(el);
      if (style.clipPath !== "none" && box.width > el.clientWidth) return false;
      if (style.overflow === "visible" || el === document.body) continue;
      const frame = el.getBoundingClientRect();
      const middle = (box.top + box.bottom) / 2;
      if (middle < frame.top || middle > frame.bottom) return false;
      if (box.left >= frame.right || box.right <= frame.left || frame.width < 2)
        return false;
    }
    return true;
  };

  const runs: Run[] = [];
  const held = new Map<Element, DOMRect[]>();
  const read = (root: Document | ShadowRoot) => {
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Element && node.shadowRoot) read(node.shadowRoot);
      if (!(node instanceof Text) || !node.data.trim()) continue;
      const parent = renderedParent(node);
      if (!parent || parent.closest("svg, math, script, style")) continue;
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter(({ width }) => width > 0);
      const box = lines[0];
      if (!box || !inSight(node, box)) continue;
      for (const el of over(node)) {
        const within = held.get(el);
        if (within) within.push(...lines);
        else held.set(el, [...lines]);
      }
      const baseline = box.top + box.height * ascent(styleOf(parent), node.data.trim());
      runs.push({ node, box, baseline });
    }
  };
  read(document);

  const named = (el: Element) =>
    el.localName + [...el.classList].map((name) => `.${name}`).join("");
  runs.sort((a, b) => a.box.left - b.box.left);
  return runs.flatMap((run, n) => {
    const next = runs
      .slice(n + 1)
      .find(({ box }) => box.left >= run.box.right - 1 && level(box, run.box));
    if (!next) return [];
    const around = new Set(over(run.node));
    const row = [...over(next.node)].find((el) => around.has(el));
    if (!row || !/flex|grid/.test(styleOf(row).display)) return [];
    if (!inChrome(row) && !uiInside(row, null)) return [];
    for (const { node, box } of [run, next])
      for (const el of over(node, row))
        if (edged(el) || !held.get(el)!.every((line) => level(line, box))) return [];
    const off = next.baseline - run.baseline;
    const size = parseFloat(styleOf(renderedParent(run.node)!).fontSize);
    if (Math.abs(off) < step(next.box.left - run.box.right, size)) return [];
    const words = [run, next].map(({ node }) => node.data.trim().slice(0, 24));
    return [
      {
        row: named(row),
        words: words as [string, string],
        off: Math.round(off * 100) / 100,
      },
    ];
  });
}
