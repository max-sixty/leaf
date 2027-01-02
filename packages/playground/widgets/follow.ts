/* Brings what a setting changed into view on a phone, where the settings hold the window's
 * foot and the thing set may stand out of sight.
 *
 * CSS or the page's script may draw the change, and neither says what it drew. So this
 * reads how each part of the preview looks as the user sets something and again once the
 * page has drawn it. The page then shows as much as fits of the change that shows most
 * already, or of the nearest where none shows. */

import { scrollIntoView } from "/runtime/leaf.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";

// Past this many elements a reading would hold up the press it answers.
const MOST = 2000;

const PAINT = (
  "display visibility opacity color background-color background-image border-color " +
  "border-style border-width border-radius box-shadow font-family font-size font-weight " +
  "font-style letter-spacing text-transform text-align transform filter object-fit fill " +
  "stroke stroke-width"
).split(" ");

const marks = (canvas: HTMLCanvasElement) => {
  const small = document.createElement("canvas");
  small.width = small.height = 24;
  if (canvas.width && canvas.height) canvas2D(small).drawImage(canvas, 0, 0, 24, 24);
  return small.toDataURL();
};

/** How each part of the preview looks, by its place among the others. */
const looksOf = (host: Element) => {
  const looks = new Map<string, readonly [Element, string]>();
  const visit = (node: Element, path: string) => {
    const style = getComputedStyle(node);
    if (style.display === "none") return;
    const words = [...node.childNodes].map((each) =>
      each.nodeType === Node.TEXT_NODE ? each.nodeValue : "",
    );
    const { width, height } = node.getBoundingClientRect();
    looks.set(path, [
      node,
      [
        node.localName,
        ...words,
        ...PAINT.map((name) => style.getPropertyValue(name)),
        // A box grows with what is in it, which says so itself.
        ...(node.childElementCount ? [] : [Math.round(width), Math.round(height)]),
        node instanceof HTMLCanvasElement ? marks(node) : "",
      ].join("|"),
    ]);
    [...node.children].forEach((each, at) => visit(each, `${path}/${at}`));
  };
  [...host.children].forEach((each, at) => {
    if (!each.matches("form, [data-lf-gen]")) visit(each, String(at));
  });
  return looks;
};

/** Follows what the user sets in `host`, until `signal`. */
export const followChanges = (host: HTMLElement, signal: AbortSignal) => {
  const deck = () => host.querySelector(":scope > form");
  // What the preview looked like as the user's last press or key began. A box is ticked
  // before its click is heard, so a click is too late to ask.
  let before: ReturnType<typeof looksOf> | null = null;
  const begin = ({ target }: Event) => {
    // Set on the playground only where its settings stand under the preview (defaults.css).
    const under = getComputedStyle(host).getPropertyValue("--lf-playground-stacks");
    before =
      under &&
      deck()?.contains(target as Element) &&
      host.querySelectorAll(":scope > :not(form) *").length <= MOST
        ? looksOf(host)
        : null;
  };
  const follow = (was: ReturnType<typeof looksOf>) => {
    if (signal.aborted) return;
    const foot = deck()!.getBoundingClientRect().top;
    // What changed side by side is one change, such as the paragraphs of a text.
    const changes = new Map<Element, Element[]>();
    for (const [path, [node, look]] of looksOf(host))
      if (was.get(path)?.[1] !== look) {
        const beside = changes.get(node.parentElement!);
        if (beside) beside.push(node);
        else changes.set(node.parentElement!, [node]);
      }
    let most = { shows: -Infinity, range: null as Range | null };
    for (const nodes of changes.values()) {
      const range = document.createRange();
      range.setStartBefore(nodes[0]!);
      range.setEndAfter(nodes.at(-1)!);
      const { top, bottom, width, height } = range.getBoundingClientRect();
      // Below nothing for one out of the window, by how far it is.
      const tall = Math.min(bottom, foot) - Math.max(top, 0);
      const shows = tall > 0 ? tall * width : tall;
      if (height && shows > most.shows) most = { shows, range };
    }
    scrollIntoView(most.range, { block: "nearest", walk: true });
  };
  const capture = { capture: true, signal };
  for (const type of ["pointerdown", "keydown"])
    window.addEventListener(type, begin, capture);
  // Once for each press, so the page goes to the change as a drag along a slider begins
  // and holds still for the rest of it.
  const set = () => {
    const was = before;
    before = null;
    if (was) nextFrame(() => nextFrame(() => follow(was)));
  };
  window.addEventListener("input", set, capture);
};
