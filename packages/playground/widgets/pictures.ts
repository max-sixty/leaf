/* What the picture behind an option's ⓘ shows: the part of the preview that the option
 * would change, as it stands over as it would stand, and nothing for an option that
 * would change nothing.
 *
 * Each half is a frame that runs the page again as its author wrote it (`openPages`), so
 * its styles and scripts draw the option as they would on the page, which hears and loses
 * nothing. The widget sets each one's form (`picture`, lf-playground.ts). */

import { canvas2D } from "/runtime/lib/canvas.js";
import { clamp, hasArea, shifted, union } from "/runtime/lib/rect.js";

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

// How many elements a page may hold and still be run again in time to answer an aim.
const MOST = 2000;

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

const write = (node: Element, name: string, value: string | null) => {
  if (node.getAttribute(name) === value) return;
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
};

/** Gives a copy of the page, by its `<html>`, the page's window, what Leaf and the user
 *  have set on its root, such as the color scheme, and `host` as wide as it stands. */
export function matchPage(root: HTMLElement, host: HTMLElement) {
  const real = document.documentElement;
  for (const name of new Set([
    ...root.getAttributeNames(),
    ...real.getAttributeNames(),
  ]))
    write(root, name, real.getAttribute(name));
  const own = copyOf(host, root)!;
  const wide = `${host.offsetWidth}px`;
  if (own.style.inlineSize !== wide) own.style.inlineSize = wide;
  if (!root.isConnected) return;
  const view = root.ownerDocument.defaultView!.frameElement!;
  write(view, "width", String(innerWidth));
  write(view, "height", String(innerHeight));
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
          view.width = String(innerWidth);
          view.height = String(innerHeight);
          view.onload = () =>
            resolve(view.contentDocument!.getElementById(host.id) as HTMLElement);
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

// Where the words of `text` from `start` to `end` stand.
const boxOf = (text: Text, start = 0, end = text.length) => {
  const range = text.ownerDocument.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  return range.getBoundingClientRect();
};

/** How the preview of `copy` stands. */
export function lookAt(copy: HTMLElement): Look {
  const { x, y } = copy.getBoundingClientRect();
  const paint = (style: CSSStyleDeclaration, names: readonly string[]) =>
    names.map((name) => style.getPropertyValue(name)).join("|");
  const look = (node: Element, within: Box): Look[] => {
    const style = getComputedStyle(node);
    if (style.display === "none" || node.matches("lf-playground > form")) return [];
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

/** One thing an option changes: where it stands now, and where it would. */
type Change = Readonly<{ now: Box; then: Box; words: boolean }>;

const said = ({ node, words, kids }: Look): string =>
  `${node.nodeName}\0${words}\0${kids.map(said).join("\0")}`;

// How many of `a` and `b` are the same at their start, and how many more at their end.
function alike(a: readonly string[], b: readonly string[]) {
  const least = Math.min(a.length, b.length);
  let [start, end] = [0, 0];
  while (start < least && a[start] === b[start]) start++;
  while (end < least - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  return [start, end] as const;
}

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

// Where the words of `of` stand that `other` doesn't say in the same place, as much as
// shows, or the edge they are hidden past.
function wordsApart(of: Look, other: Look): Box {
  const text = of.node as Text;
  const split = ({ node }: Look) => (node as Text).data.match(/\s*\S+/g) ?? [];
  const words = split(of);
  const trimmed = (each: string[]) => each.map((word) => word.trim());
  const [start, end] = alike(trimmed(words), trimmed(split(other)));
  const length = (each: string[]) => each.join("").length;
  const from = length(words.slice(0, start));
  const box = boxOf(text, from, from + length(words.slice(start, words.length - end)));
  const whole = boxOf(text);
  const { left, top, right, bottom } = standing(of);
  const [x, y] = [of.box.left - whole.left, of.box.top - whole.top];
  return {
    left: clamp(box.left + x, left, right),
    top: clamp(box.top + y, top, bottom),
    right: clamp(box.right + x, left, right),
    bottom: clamp(box.bottom + y, top, bottom),
  };
}

// What shows of it, or where it is where nothing does.
const standing = ({ box, seen }: Look) => (hasArea(seen) ? seen : box);

const wideOf = ({ left, right }: Box) => right - left;
const tallOf = ({ top, bottom }: Box) => bottom - top;
const areaOf = (box: Box) => wideOf(box) * tallOf(box);

/** What differs between the preview `now` and `then`, in the order of the page: each thing
 *  painted or worded otherwise, new, or gone. What one of these pushes along or stretches
 *  doesn't count, so what moved or changed size counts only where nothing else differs. */
export function changesBetween(now: Look, then: Look): Change[] {
  const changes: Change[] = [];
  const moved: Change[] = [];
  const add = (to: Change[], now: Box, then: Box, ...of: (Look | undefined)[]) => {
    if (of.some((look) => look && hasArea(look.seen)))
      to.push({ now, then, words: of.some((look) => look?.words) });
  };
  const visit = (a: Look, b: Look) => {
    const found = changes.length + moved.length;
    if (a.words !== b.words) add(changes, wordsApart(a, b), wordsApart(b, a), a, b);
    else if (a.paint !== b.paint) add(changes, standing(a), standing(b), a, b);
    // What isn't there is shown by its place.
    const [dx, dy] = [b.box.left - a.box.left, b.box.top - a.box.top];
    for (const [x, y] of paired(a.kids, b.kids)) {
      if (x && y) visit(x, y);
      else if (x) add(changes, standing(x), shifted(standing(x), dx, dy), x);
      else if (y) add(changes, shifted(standing(y), -dx, -dy), standing(y), y);
    }
    // What moved is shown by the place it left and the one it took.
    const both = union([standing(a), standing(b)])!;
    if (
      found === changes.length + moved.length &&
      (["left", "top", "right", "bottom"] as const).some(
        (edge) => Math.abs(a.box[edge] - b.box[edge]) >= 1,
      )
    )
      add(moved, both, both, a, b);
  };
  visit(now, then);
  return changes.length ? changes : moved;
}

// Room kept round what the picture shows, and the smallest it is drawn, where its words
// can still be read.
const PAD = 14;
const LEAST = 0.6;
// How tall each half may be, and the least it takes.
const TALL = 200;
const LOW = 96;

// Rings each thing that changed, and lights the words that did.
function mark(frame: HTMLElement, boxes: readonly (Box & { words: boolean })[]) {
  const over = document.createElement("div");
  over.className = "lf-playground-marks";
  for (const box of boxes) {
    const each = document.createElement("i");
    each.className = box.words ? "words" : "";
    each.style.cssText = `left: ${box.left}px; top: ${box.top}px; width: ${wideOf(box)}px; height: ${tallOf(box)}px`;
    over.append(each);
  }
  frame.append(over);
}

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
  let held: Omit<Change, "words"> = largest!;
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
    const left =
      corner.left + place(box.left, wideOf(box), w, preview.left, preview.right);
    const top = corner.top + place(box.top, deep, h, preview.top, preview.bottom);
    // The frame draws only what is in its window, so it scrolls there as far as it can.
    const was = [page.scrollX, page.scrollY] as const;
    const { scrollWidth, scrollHeight } = copy.ownerDocument.documentElement;
    const to = {
      left: clamp(Math.round(was[0] + left), 0, scrollWidth - page.innerWidth),
      top: clamp(Math.round(was[1] + top), 0, scrollHeight - page.innerHeight),
    };
    if (to.left !== was[0] || to.top !== was[1])
      page.scrollTo({ ...to, behavior: "instant" });
    const [x, y] = [page.scrollX - was[0] - left, page.scrollY - was[1] - top];
    frames[at]!.style.blockSize = `${h * scale}px`;
    (page.frameElement as HTMLElement).style.transform =
      `scale(${scale}) translate(${x}px, ${y}px)`;
    const marked = changes.flatMap((change) => {
      const box = at ? change.then : change.now;
      const [dx, dy] = [corner.left - left, corner.top - top];
      return hasArea(box)
        ? [
            {
              left: (box.left + dx) * scale,
              top: (box.top + dy) * scale,
              right: (box.right + dx) * scale,
              bottom: (box.bottom + dy) * scale,
              words: change.words,
            },
          ]
        : [];
    });
    frames[at]!.querySelector(".lf-playground-marks")?.remove();
    if (marked.length) mark(frames[at]!, marked);
  }
}
