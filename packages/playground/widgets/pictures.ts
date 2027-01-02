/* What the picture behind an option's ⓘ shows: the part of the preview that the option
 * would change, as it stands over as it would stand, and nothing for an option that
 * would change nothing.
 *
 * Each half is a frame that runs the page again as its author wrote it (`openPages`), so
 * its styles and scripts draw the option as they would on the page, which hears and loses
 * nothing. The widget sets each one's form (`picture`, lf-playground.ts). */

import { canvas2D } from "/runtime/lib/canvas.js";
import { setAttrIfChanged } from "/runtime/lib/dom-diff.js";
import { clamp, hasArea, shifted, union } from "/runtime/lib/rect.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";

export type Appearance = Readonly<{
  attributes: Readonly<Record<string, string>>;
  properties: Readonly<Record<string, string>>;
}>;

// A picture starts where the page has got to, so its animations have run and nothing
// eases, and the form, which may stick over the preview, keeps its room unseen.
const STILL = `
  *, ::before, ::after {
    animation-delay: 0s !important;
    animation-duration: 0s !important;
    animation-iteration-count: 1 !important;
    transition: none !important;
  }
  lf-playground > form { visibility: hidden !important; }
`;

/** How many elements may be looked at, or run again, in time to answer the user. */
export const MOST = 2000;

const copyOf = (host: HTMLElement, page: HTMLElement) =>
  page.querySelector<HTMLElement>(`#${CSS.escape(host.id)}`);

/** Whether a copy of `page`, an `<html>`, can picture `host`'s preview. None could show
 *  Leaf's own elements, which are drawn by its modules, which no copy runs; a frame would
 *  load again in each; and a page too big would take too long to run. A live sample's page
 *  is sandboxed (`host/sample.ts`), so it can't read the frames it opens. */
export const picturable = (page: HTMLElement, host: HTMLElement) =>
  Boolean(copyOf(host, page)) &&
  window.origin !== "null" &&
  page.querySelectorAll("*").length < MOST &&
  ![...host.querySelectorAll(":not(form *, .lf-playground-pictures *)")].some(
    (node) => /^(iframe$|lf-)/.test(node.localName) && node.checkVisibility(),
  );

/** Gives a copy of the page, by its `<html>`, what Leaf and the user have set on its root,
 *  such as the color scheme, and `host` as wide as it stands. */
export function matchPage(root: HTMLElement, host: HTMLElement) {
  const real = document.documentElement;
  for (const name of new Set([
    ...root.getAttributeNames(),
    ...real.getAttributeNames(),
  ]))
    setAttrIfChanged(root, name, real.getAttribute(name));
  const own = copyOf(host, root)!;
  const wide = `${host.offsetWidth}px`;
  if (own.style.inlineSize !== wide) own.style.inlineSize = wide;
}

/** `page`, run in each of `frames`, which hold what they had until it is ready. */
export function openPages(
  page: HTMLElement,
  host: HTMLElement,
  frames: readonly HTMLElement[],
): Promise<HTMLElement[]> {
  copyOf(host, page)!.style.marginInline = "0";
  matchPage(page, host);
  const still = document.createElement("style");
  still.textContent = STILL;
  page.querySelector("head")!.append(still);
  const source = `<!doctype html>${page.outerHTML}`;
  return Promise.all(
    frames.map(
      (frame) =>
        new Promise<HTMLElement>((resolve) => {
          const view = document.createElement("iframe");
          view.inert = true;
          view.onload = () => {
            // The page's own copy of a script says what it can't draw.
            view.contentWindow!.addEventListener("error", (event) =>
              event.preventDefault(),
            );
            resolve(view.contentDocument!.getElementById(host.id) as HTMLElement);
          };
          view.srcdoc = source;
          frame.prepend(view);
        }),
    ),
  ).finally(() => {
    for (const frame of frames)
      for (const old of [...frame.children].slice(1)) old.remove();
  });
}

type Box = ReturnType<typeof shifted>;

const PAINT = (
  "background-color background-image background-size background-position border-color border-style border-width " +
  "border-radius box-shadow outline outline-offset opacity transform filter object-fit " +
  "clip-path fill stroke stroke-width stroke-dasharray d content"
).split(" ");
// What shows only on words, so that a box that only holds others says nothing by it.
const TYPE = (
  "color font-family font-size font-weight font-style letter-spacing text-transform " +
  "text-align text-decoration-line text-shadow"
).split(" ");

/** How an element or a run of words stands in the preview: its box from the playground's
 *  corner, as much of it as shows, its look, its words, and what stands in it. */
export type Look = Readonly<{
  node: Element | Text;
  box: Box;
  seen: Box;
  paint: string;
  words: string;
  kids: readonly Look[];
}>;

// A canvas's marks, small enough to compare at once, or nothing where it holds another
// site's picture, which can't be read.
const thumb = (canvas: HTMLCanvasElement) => {
  if (!canvas.width || !canvas.height) return "";
  const small = document.createElement("canvas");
  small.width = small.height = 48;
  canvas2D(small).drawImage(canvas, 0, 0, 48, 48);
  try {
    return small.toDataURL();
  } catch {
    return "";
  }
};

const overlap = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});

const EVERYWHERE = { left: -1e5, top: -1e5, right: 1e5, bottom: 1e5 };
const NOWHERE = { left: 0, top: 0, right: 0, bottom: 0 };

// Where the words of `text` stand.
const boxOf = (text: Text) => {
  const range = text.ownerDocument.createRange();
  range.selectNode(text);
  return range.getBoundingClientRect();
};

// What a playground holds besides its preview.
const NO_PREVIEW = "lf-playground > form, lf-playground > [data-lf-gen]";

/** How the preview of `copy` stands. */
export function lookAt(copy: HTMLElement): Look {
  const { x, y } = copy.getBoundingClientRect();
  const paint = (style: CSSStyleDeclaration, names: readonly string[]) =>
    names.map((name) => style.getPropertyValue(name)).join("|");
  const look = (node: Element, within: Box): Look[] => {
    const style = getComputedStyle(node);
    if (style.display === "none" || node.matches(NO_PREVIEW)) return [];
    const shows = style.visibility === "visible";
    const boxless = style.display === "contents";
    const box = shifted(node.getBoundingClientRect(), -x, -y);
    const seen = boxless ? within : overlap(box, within);
    const holds = style.overflow === "visible" ? within : seen;
    const kids = [...node.childNodes].flatMap((child): Look[] => {
      if (child.nodeType === Node.ELEMENT_NODE) return look(child as Element, holds);
      if (child.nodeType !== Node.TEXT_NODE || !child.textContent!.trim()) return [];
      const text = child as Text;
      const box = shifted(boxOf(text), -x, -y);
      return [
        {
          node: text,
          box,
          seen: shows ? overlap(box, holds) : NOWHERE,
          paint: paint(style, TYPE),
          words: text.data.replace(/\s+/g, " "),
          kids: [],
        },
      ];
    });
    const drawn = [
      paint(style, PAINT),
      ...["::before", "::after"].map((part) => {
        const style = getComputedStyle(node, part);
        return /^(none|normal)$/.test(style.content)
          ? ""
          : paint(style, [...PAINT, ...TYPE]);
      }),
      // The nodes belong to another page, so none is an instance of this one's classes.
      node.matches("canvas") && thumb(node as HTMLCanvasElement),
      node.matches("img") && (node as HTMLImageElement).currentSrc,
      node.matches("input, textarea, select") && (node as HTMLInputElement).value,
      (node as HTMLInputElement).checked,
    ];
    return [
      {
        node,
        box,
        seen: shows && !boxless ? seen : NOWHERE,
        paint: drawn.join("\0"),
        words: "",
        kids,
      },
    ];
  };
  return look(copy, EVERYWHERE)[0]!;
}

/** One thing an option changes: where it stands now, and where it would, and its node then,
 *  or what held it where it is gone. */
type Change = Readonly<{ now: Box; then: Box; node: Node }>;

const said = ({ node, words, kids }: Look): string =>
  `${node.nodeName}\0${words}\0${kids.map(said).join("\0")}`;

// What stands in an element, now and then: each thing with the one that says the same,
// wherever it has gone, and of the rest, each with what took its place where the same kinds
// of thing stand there, or else what is gone and what is new.
function paired(a: readonly Look[], b: readonly Look[]) {
  const says = b.map(said);
  const free = new Set(b.keys());
  const pairs: [Look | undefined, Look | undefined][] = a.map((x) => {
    const words = said(x);
    const at = [...free].find((at) => says[at] === words);
    if (at !== undefined) free.delete(at);
    return [x, at === undefined ? undefined : b[at]];
  });
  const gone = pairs.filter(([, y]) => !y);
  const names = (looks: readonly (Look | undefined)[]) =>
    looks.map((look) => look!.node.nodeName).join();
  const fresh = [...free].map((at) => b[at]!);
  if (names(gone.map(([x]) => x)) === names(fresh))
    for (const [at, pair] of gone.entries()) pair[1] = fresh[at];
  else
    for (const at of free) {
      const last = at ? pairs.findIndex(([, y]) => y === b[at - 1]) : -1;
      pairs.splice(last + 1, 0, [undefined, b[at]]);
    }
  return pairs;
}

// What shows of it, or where it is where nothing does.
const standing = ({ box, seen }: Look) => (hasArea(seen) ? seen : box);

const wideOf = ({ left, right }: Box) => right - left;
const tallOf = ({ top, bottom }: Box) => bottom - top;
export const areaOf = (box: Box) => wideOf(box) * tallOf(box);

/** What differs between the preview `now` and `then`, in the order of the page: each thing
 *  painted or worded otherwise, new, or gone. What one of these pushes along or stretches
 *  doesn't count, so what changed size counts only where nothing else differs, and what
 *  moved only where nothing changed size either. */
export function changesBetween(now: Look, then: Look): Change[] {
  const changes: Change[] = [];
  const resized: Change[] = [];
  const moved: Change[] = [];
  const add = (to: Change[], now: Box, then: Box, at: Look, ...of: Look[]) => {
    if (of.some(({ seen }) => hasArea(seen))) to.push({ now, then, node: at.node });
  };
  const visit = (a: Look, b: Look) => {
    const found = changes.length + resized.length + moved.length;
    if (a.words !== b.words || a.paint !== b.paint)
      add(changes, standing(a), standing(b), b, a, b);
    // What isn't there is shown by its place.
    const [dx, dy] = [b.box.left - a.box.left, b.box.top - a.box.top];
    for (const [x, y] of paired(a.kids, b.kids)) {
      if (x && y) visit(x, y);
      else if (x) add(changes, standing(x), shifted(standing(x), dx, dy), b, x);
      else if (y) add(changes, shifted(standing(y), -dx, -dy), standing(y), y, y);
    }
    // What moved is shown by the place it left and the one it took.
    const both = union([standing(a), standing(b)])!;
    const [wider, taller] = [
      wideOf(b.box) - wideOf(a.box),
      tallOf(b.box) - tallOf(a.box),
    ];
    const shifts = (...by: number[]) => by.some((each) => Math.abs(each) >= 1);
    if (found === changes.length + resized.length + moved.length) {
      if (shifts(wider, taller)) add(resized, both, both, b, a, b);
      else if (shifts(dx, dy)) add(moved, both, both, b, a, b);
    }
  };
  visit(now, then);
  return [changes, resized].find((found) => found.length) ?? moved;
}

// Room kept round what the picture shows, and the smallest it is drawn, where its words
// can still be read.
const PAD = 14;
const LEAST = 0.6;
// How tall each half may be, and the least it takes.
const TALL = 160;
const LOW = 96;

/** Show in `frames` the part of each copy that holds the largest of `changes` and as many of
 *  the rest as fit at a size that can be read, both at one scale and never larger than
 *  life. */
export function show(
  frames: readonly HTMLElement[],
  looks: readonly [Look, Look],
  changes: readonly Change[],
) {
  const wide = frames[0]!.clientWidth;
  const fit = (box: Box) =>
    Math.min(wide / (wideOf(box) + 2 * PAD), TALL / (tallOf(box) + 2 * PAD));
  const sizeOf = ({ now, then }: Change) => Math.max(areaOf(now), areaOf(then));
  const [largest, ...rest] = changes.toSorted((a, b) => sizeOf(b) - sizeOf(a));
  let held: Omit<Change, "node"> = largest!;
  for (const each of rest) {
    const both = {
      now: union([held.now, each.now])!,
      then: union([held.then, each.then])!,
    };
    if (fit(both.now) >= LEAST && fit(both.then) >= LEAST) held = both;
  }
  const scale = clamp(Math.min(fit(held.now), fit(held.then)), LEAST, 1);
  const deep = Math.max(tallOf(held.now), tallOf(held.then));
  const [w, h] = [wide / scale, clamp((deep + 2 * PAD) * scale, LOW, TALL) / scale];
  // Centred, or from its start where it is larger, and within the preview.
  const place = (at: number, size: number, room: number, from: number, to: number) =>
    Math.max(
      from - PAD,
      Math.min(at - Math.max(PAD, (room - size) / 2), to + PAD - room),
    );
  for (const [at, box] of [held.now, held.then].entries()) {
    const copy = looks[at]!.node as HTMLElement;
    const preview = union(looks[at]!.kids.map(({ box }) => box).filter(hasArea)) ?? box;
    const page = copy.ownerDocument.defaultView!;
    const corner = copy.getBoundingClientRect();
    const to = {
      left:
        page.scrollX +
        corner.left +
        place(box.left, wideOf(box), w, preview.left, preview.right),
      top:
        page.scrollY +
        corner.top +
        place(box.top, deep, h, preview.top, preview.bottom),
    };
    // The frame draws only what is in its window, so it scrolls there as far as it can.
    if (scrollMoves(page.document.documentElement, to))
      page.scrollTo({ ...to, behavior: "instant" });
    const [x, y] = [page.scrollX - to.left, page.scrollY - to.top];
    const size = `${h * scale}px`;
    const shift = `scale(${scale}) translate(${x}px, ${y}px)`;
    const [frame, view] = [frames[at]!, page.frameElement as HTMLElement];
    if (frame.style.blockSize !== size) frame.style.blockSize = size;
    if (view.style.transform !== shift) view.style.transform = shift;
  }
}
