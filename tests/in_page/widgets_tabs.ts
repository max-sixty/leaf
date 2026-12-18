/* What tests/browser/widgets/test_tabs.py reads inside the page, each reading taken in
   one call so its boxes come from one layout. */
import { shownTop, visibleBandTop } from "./shown_geometry.js";

type Edges = { top: number; bottom: number };

const found = (selector: string, within: ParentNode = document) => {
  const element = within.querySelector(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
};
const edges = (element: Element): Edges => {
  const { top, bottom } = element.getBoundingClientRect();
  return { top, bottom };
};

/** The root tab strip's edges, the box of the first heading of `#plan-stages` behind
 *  it, the top of the band the page's scroller shows that heading in (`visibleBand`),
 *  and the top of what of it the user sees (`shownRect`). */
export function stripOverHeading(): {
  strip: Edges;
  behind: DOMRectReadOnly;
  band: number | null;
  shown: number | null;
} {
  const behind = found("#plan-stages h2");
  return {
    strip: edges(found("#root-tabs > .lf-tabstrip")),
    behind: behind.getBoundingClientRect().toJSON(),
    band: visibleBandTop(behind),
    shown: shownTop(behind),
  };
}

const frames = async (count: number) => {
  for (let at = 0; at < count; at++) await new Promise(requestAnimationFrame);
};

/** Scroll the 151st line of the page's first diff to the window's top, then half a
 *  line under the diff's file header. Where the line first landed, beside the tab
 *  strip's foot, the header's foot and the header's stated height
 *  (`--lf-diff-head-h`, as its block size resolves it); then the strip's, the
 *  header's and the line's edges, and the top of what of the line the user sees. */
export async function lineUnderHeader(): Promise<{
  landed: { strip: number; head: number; row: number; stated: number };
  strip: Edges;
  head: Edges;
  row: Edges;
  shown: number | null;
}> {
  const strip = found("#tabs > .lf-tabstrip");
  const diff = found("lf-diff");
  const head = found(".lf-diff-file > details > summary", diff);
  const row = [...diff.querySelectorAll("[data-line]")][150];
  if (!row) throw new Error("the diff draws no 151st line");
  row.scrollIntoView({ block: "start", behavior: "instant" });
  await frames(2);
  const landed = {
    strip: edges(strip).bottom,
    head: edges(head).bottom,
    row: edges(row).top,
    stated: parseFloat(getComputedStyle(head).blockSize),
  };
  const scroller = document.scrollingElement ?? document.documentElement;
  scroller.scrollTop +=
    edges(row).top - edges(head).bottom + row.getBoundingClientRect().height / 2;
  await frames(2);
  return {
    landed,
    strip: edges(strip),
    head: edges(head),
    row: edges(row),
    shown: shownTop(row),
  };
}
