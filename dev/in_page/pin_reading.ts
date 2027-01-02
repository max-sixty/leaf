/* A case of the pin catalog as the page draws it (dev/ts/commands/_placement/pin-cases.ts),
   which `leaf-dev placement pins` and the pin tests read. */
import { quoteRange } from "./quotes.js";

type Box = { left: number; top: number; right: number; bottom: number };
type Anchor = { element: string; quote?: string; says: string };

const byId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no element #${id}`);
  return el;
};
const quoted = (el: Element, words: string) => {
  const range = quoteRange(el, words);
  if (!range) throw new Error(`“${words}” is not in #${el.id}`);
  return range;
};

/** A case's targets, the pins standing for them, and what the pins may not cover, as
 *  client rectangles, with the case scrolled into view. Text and controls are clipped
 *  to the boxes that clip them, so a line running past a scrolling box counts only
 *  where it shows. */
export async function read(anchors: readonly Anchor[]) {
  const edges = ({ left, top, right, bottom }: Box) => ({ left, top, right, bottom });
  const clipped = (el: Element, rect: Box) => {
    let { left, top, right, bottom } = rect;
    for (
      let at: Element | null = el;
      at && at !== document.body;
      at = at.parentElement
    ) {
      const style = getComputedStyle(at);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const clip = at.getBoundingClientRect();
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    return right - left > 2 && bottom - top > 2 ? { left, top, right, bottom } : null;
  };
  const boxes = (el: Element, rects: Iterable<Box>) =>
    [...rects].map((r) => clipped(el, r)).filter((r) => r !== null);
  const [head] = anchors;
  if (!head) throw new Error("the case anchors no comment");
  const target = byId(head.element);
  const box = target.closest(".pin-case");
  if (!box) throw new Error(`#${head.element} stands in no .pin-case`);
  // Near the window's top, with room above the case for a pin seated over it; a case taller
  // than the window is scrolled to its first passage instead, mid-window.
  const first = head.quote
    ? quoted(target, head.quote).getBoundingClientRect().top
    : -Infinity;
  const scroller = document.scrollingElement ?? document.documentElement;
  scroller.scrollTop += Math.max(
    box.getBoundingClientRect().top - 160,
    first - innerHeight / 2,
  );
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  // Every run of words the case draws, a formula's in its shadow root included, and
  // apart from them each outside list bullet (`markers`), so a case can accept a pin
  // over words where no seat is clear and still refuse one over a bullet.
  const words: Box[] = [];
  const markers: Box[] = [];
  const readWords = (root: Node) => {
    const walk = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node instanceof Element) {
        if (node.shadowRoot) readWords(node.shadowRoot);
        if (node.tagName === "LI" && node.checkVisibility()) {
          const style = getComputedStyle(node);
          if (style.listStyleType !== "none" && style.listStylePosition === "outside") {
            const rect = node.getBoundingClientRect();
            const line =
              parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2 || 18;
            const bullet = clipped(node.parentElement ?? node, {
              left: rect.left - 16,
              right: rect.left - 4,
              top: rect.top,
              bottom: rect.top + Math.min(line, rect.height),
            });
            if (bullet) markers.push(bullet);
          }
        }
        continue;
      }
      if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim()) continue;
      const tree = node.getRootNode();
      const holder =
        node.parentElement ?? (tree instanceof ShadowRoot ? tree.host : null);
      if (!holder?.checkVisibility()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      words.push(...boxes(holder, range.getClientRects()));
    }
  };
  readWords(box);
  const all = (selector: string) =>
    [...box.querySelectorAll(selector)]
      .filter((el) => el.checkVisibility())
      .flatMap((el) => boxes(el, el.getClientRects()));
  const targets = anchors.map((anchor) => {
    const el = byId(anchor.element);
    const rects = anchor.quote
      ? quoted(el, anchor.quote).getClientRects()
      : (el.tagName === "LF-SUGGESTION" ? [...el.children] : [el]).flatMap((part) => [
          ...part.getClientRects(),
        ]);
    // Every other block in the case, as far as it shows: not a run of words, since an
    // inline box spans the empty ends of its lines, and neither the target's own nor
    // holding it.
    const blocks = [...box.querySelectorAll("*")]
      .filter(
        (other) =>
          !(other instanceof SVGElement && other.ownerSVGElement) &&
          !other.contains(el) &&
          !el.contains(other) &&
          other.checkVisibility() &&
          getComputedStyle(other).display !== "inline",
      )
      .flatMap((other) => boxes(other, [other.getBoundingClientRect()]));
    return {
      for: anchor.element,
      parts: boxes(el, rects),
      run: Boolean(anchor.quote) || el.tagName === "LF-SUGGESTION",
      blocks,
    };
  });
  // Each comment's row: its target's, one per passage, in the order the target's words
  // run, its own row first, as the margin orders its rows.
  const rows = [...document.querySelectorAll<HTMLElement>("[data-lf-margin-for]")];
  const runsAt = (anchor: Anchor) =>
    anchor.quote ? (byId(anchor.element).textContent ?? "").indexOf(anchor.quote) : -1;
  const pins = anchors.map((anchor) => {
    const ordered = anchors
      .filter((other) => other.element === anchor.element)
      .sort((a, b) => runsAt(a) - runsAt(b));
    const row = rows.filter(
      (candidate) => candidate.dataset["lfMarginFor"] === anchor.element,
    )[ordered.indexOf(anchor)];
    return {
      for: anchor.element,
      row: row ? rows.indexOf(row) : -1,
      place: row?.dataset["lfPlace"] ?? null,
      entries: row
        ? [...row.querySelectorAll(".lf-margin-entry")]
            .filter((entry) => entry.checkVisibility())
            .map((entry) => edges(entry.getBoundingClientRect()))
        : [],
    };
  });
  return {
    width: document.documentElement.clientWidth,
    height: innerHeight,
    box: edges(box.getBoundingClientRect()),
    words,
    markers,
    // A box the keyboard reaches only to scroll it takes no press a pin could miss.
    controls: all(
      "button, a[href], input, select, textarea, summary, [role=button], audio[controls]",
    ),
    drawings: all("img, svg:not(svg svg), video, canvas, iframe, [data-drawn]"),
    targets,
    pins,
  };
}
