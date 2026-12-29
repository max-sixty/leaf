/* Pictures of a playground's preview, one for each option of a setting, drawn with that
 * option set and everything else as it stands.
 *
 * Each picture is a frame that runs the page again as its author wrote it (`openPages`),
 * so its styles and scripts draw the option as they would on the page, which hears and
 * loses nothing. The widget sets each one's form (`picture`, lf-playground.ts). `hang` then
 * finds what distinguishes the options and shows that part of each, all at one scale: as
 * large as fits, and never larger than life. It shows nothing where they all look the same. */

import { canvas2D } from "/runtime/lib/canvas.js";
import { clamp, hasArea, shifted, union } from "/runtime/lib/rect.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { contentsRects } from "/runtime/lib/shown-box.js";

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

// How many elements the pages of a setting's pictures may hold between them. Chromium and
// Firefox each run and compare this many in about 0.2 s, soon enough to answer an aim.
const MOST = 6000;

/** `page`, run in each of `frames`, with `host` as wide as it stands. None where
 *  no copy could show the preview: Leaf's own elements are drawn by its modules, which no
 *  copy runs, a frame would load again in each, and a page too big would take too long to
 *  run for each. */
export function openPages(
  page: Document,
  host: HTMLElement,
  frames: readonly HTMLElement[],
): Promise<HTMLElement[]> {
  const own = page.getElementById(host.id);
  if (
    !own ||
    page.querySelectorAll("*").length * frames.length > MOST ||
    [...host.querySelectorAll(":not(form *)")].some(
      (node) => /^(iframe$|lf-)/.test(node.localName) && node.checkVisibility(),
    )
  )
    return Promise.resolve([]);
  own.style.cssText += `;margin-inline: 0; inline-size: ${host.offsetWidth}px;`;
  // What Leaf and the user have set on the root, such as the colour scheme.
  for (const { name, value } of document.documentElement.attributes)
    page.documentElement.setAttribute(name, value);
  const still = page.createElement("style");
  still.textContent = STILL;
  page.head.append(still);
  const source = `<!doctype html>${page.documentElement.outerHTML}`;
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
          frame.replaceChildren(view);
        }),
    ),
  );
}

type Box = ReturnType<typeof shifted>;
// A changed region and one signature per copy, so framing knows which options it tells apart.
type Change = Readonly<{ box: Box; as: readonly string[] }>;

const wideOf = ({ left, right }: Box) => right - left;
const tallOf = ({ top, bottom }: Box) => bottom - top;
/** Where each of `nodes` stands, or its contents, from the corner of its own copy. */
const boxesOf = (
  nodes: readonly Element[],
  corners: readonly DOMRect[],
  contents: (at: number) => boolean = () => false,
) =>
  nodes.map((node, at): Box => {
    const { x, y } = corners[at]!;
    const box = contents(at) ? union(contentsRects(node)) : null;
    return shifted(box ?? node.getBoundingClientRect(), -x, -y);
  });

const PAINT = (
  "color background-color background-image border-color border-style border-width " +
  "border-radius box-shadow outline outline-offset opacity visibility " +
  "font-family font-size font-weight font-style letter-spacing text-transform " +
  "text-align text-decoration-line transform filter object-fit fill stroke " +
  "stroke-width stroke-dasharray d content"
).split(" ");

// A canvas's marks, small enough to compare at once. The nodes compared belong to other
// pages, so none is an instance of this one's classes.
const thumb = (canvas: HTMLCanvasElement) => {
  if (!canvas.width || !canvas.height) return [];
  const small = document.createElement("canvas");
  small.width = small.height = 48;
  canvas2D(small).drawImage(canvas, 0, 0, 48, 48);
  return small.toDataURL();
};

// Whether a box has no ground or edge of its own, so that only what is in it shows.
const bare = (node: Element, style: CSSStyleDeclaration) =>
  !("ownerSVGElement" in node) &&
  style.backgroundColor === "rgba(0, 0, 0, 0)" &&
  style.backgroundImage === "none" &&
  style.borderTopStyle === "none";

// How `node` is painted, or with `parts` how what CSS puts before and after its words is.
const paintOf = (node: Element, style: CSSStyleDeclaration, parts: boolean) =>
  (parts
    ? ["::before", "::after"].map((part) => {
        const drawn = getComputedStyle(node, part);
        return ["none", "normal"].includes(drawn.content)
          ? ""
          : PAINT.map((name) => drawn.getPropertyValue(name)).join();
      })
    : PAINT.map((name) => style.getPropertyValue(name))
  )
    .concat(node.matches("canvas") ? thumb(node as HTMLCanvasElement) : [])
    .join("|");

// What stands in `node`, without the forms, which no picture shows.
const partsOf = (node: Element) =>
  [...node.children].filter((child) => !child.matches("lf-playground > form"));

const ownWords = (node: Element) =>
  [...node.childNodes]
    .map((child) => (child.nodeType === Node.TEXT_NODE ? child.nodeValue : ""))
    .join();

const differ = <T>(all: readonly T[]) => all.some((each) => each !== all[0]);
const apart = (all: readonly number[]) => Math.max(...all) - Math.min(...all) >= 1;

/** What differs between `copies` of one playground, each measured from its own `corners`:
 *  for each element that looks otherwise in one of them, or stands elsewhere in what holds
 *  it, the room it takes across them all and its signature in each copy. What only follows
 *  from that doesn't count: what the change pushes along, and a box that grew round it.
 *  Words a script rewrites count where nothing else differs, since a caption that names the
 *  option is beside the point where the option shows. `parts` looks at what CSS puts before
 *  and after an element, which takes Firefox longer than all the rest. */
function changesIn(
  copies: readonly Element[],
  corners: readonly DOMRect[],
  parts: boolean,
): { looks: Change[]; words: Change[] } {
  const looks: Change[] = [];
  const words: Change[] = [];
  const visit = (each: readonly Element[], before: readonly Box[]): readonly Box[] => {
    const styles = each.map((node) => getComputedStyle(node));
    const boxless = styles.every(({ display }) => display === "contents");
    const boxes = boxless ? before : boxesOf(each, corners);
    const said = each.map(ownWords);
    // Words with no box of their own to show take only their own room, as a short line does
    // in a wide paragraph.
    const room = () =>
      boxesOf(
        each,
        corners,
        (at) => bare(each[at]!, styles[at]!) && /\S/.test(said[at]!),
      ).filter((box, at) => hasArea(box) && styles[at]!.visibility === "visible");
    const [look, word] = [looks.length, words.length];
    const kids = each.map(partsOf);
    const tags = kids.map((all) => all.map(({ localName }) => localName).join());
    const other = differ(tags);
    let last = boxes;
    if (differ(said)) {
      const drawn = union(room());
      if (drawn) words.push({ box: drawn, as: said });
    } else if (!other)
      for (const at of kids[0]!.keys())
        last = visit(
          kids.map((all) => all[at]!),
          last,
        );
    if (boxless) return last;
    if (!boxes.some(hasArea)) return before;
    // Whether it starts as far from one edge of what is before it in every copy.
    const holds = (start: "left" | "top", end: "right" | "bottom") =>
      [start, end].some(
        (edge) => !apart(boxes.map((box, at) => box[start] - before[at]![edge])),
      );
    const paints = each.map((node, at) => paintOf(node, styles[at]!, parts));
    const stands =
      !holds("left", "right") ||
      !holds("top", "bottom") ||
      (looks.length === look &&
        words.length === word &&
        (apart(boxes.map(wideOf)) || apart(boxes.map(tallOf))));
    if (other || differ(paints) || stands) {
      const drawn = union(room());
      // Ahead of what is in it, so where both tell as many apart the whole comes first.
      if (drawn)
        looks.splice(look, 0, {
          box: drawn,
          as: boxes.map((box, at) =>
            [
              tags[at],
              paints[at],
              stands &&
                [
                  box.left - before[at]!.left,
                  box.top - before[at]!.top,
                  wideOf(box),
                  tallOf(box),
                ].map(Math.round),
            ].join("\0"),
          ),
        });
    }
    return boxes;
  };
  const corner = { left: 0, top: 0, right: 0, bottom: 0 };
  visit(
    copies,
    copies.map(() => corner),
  );
  return { looks, words };
}

// The tallest a picture stands in the all-options strip, and the room it leaves round
// what it shows. A single picture uses whatever space stands free beside the rail or
// above or below the form.
const TALL = 220;
const ROOM = 14;

/** Show in `frames` what differs between `copies` of a playground, each in its own frame's
 *  page, and say whether anything does. When `pointed` is given, only that option shows,
 *  sized to the preview and available room (never above life size), framed on what it
 *  changes against the option that stands (or nothing if it changes nothing visible). */
export function hang(
  frames: readonly HTMLElement[],
  copies: readonly HTMLElement[],
  pointed: number | null = null,
): boolean {
  const one = pointed !== null;
  const stands = one
    ? frames.findIndex((frame) =>
        frame
          .closest(".lf-playground-outcome")
          ?.hasAttribute("data-lf-playground-stands"),
      )
    : -1;
  const mine = (all: Change[]) =>
    one && stands >= 0 && pointed !== stands
      ? all.filter(({ as }) => as[pointed] !== as[stands])
      : all;
  const pick = (parts: boolean) => {
    const { looks, words } = changesIn(copies, corners, parts);
    const ownLooks = mine(looks);
    return ownLooks.length ? ownLooks : mine(words);
  };

  const corners = copies.map((copy) => copy.getBoundingClientRect());
  let changes = pick(false);
  if (!changes.length) changes = pick(true);

  // The preview, and the room that keeps what stands at its edge clear of the frame.
  const all = union(
    copies.flatMap((copy, at) =>
      boxesOf(
        partsOf(copy),
        partsOf(copy).map(() => corners[at]!),
      ).filter(hasArea),
    ),
  );
  if (!changes.length || !all) return false;
  const whole = {
    left: all.left - ROOM,
    top: all.top - ROOM,
    right: all.right + ROOM,
    bottom: all.bottom + ROOM,
  };

  // Let a single picture grow to the preview's width and the space free beside the rail
  // or above/below the form, without stretching a small preview or cropping a tall one.
  const pop = frames[0]!.closest<HTMLElement>(".lf-playground-pictures");
  const host = pop?.closest("lf-playground");
  const form = host?.querySelector<HTMLElement>(
    "form:has([data-lf-playground-aimed-at])",
  );
  const setting =
    form?.querySelector<HTMLElement>("[data-lf-playground-aimed-at]") ?? null;
  const popStyle = pop ? getComputedStyle(pop) : null;
  if (pop && popStyle) {
    if (one) {
      const edges =
        parseFloat(popStyle.paddingInlineStart) +
        parseFloat(popStyle.paddingInlineEnd) +
        (frames[0]!.offsetWidth - frames[0]!.clientWidth);
      pop.style.setProperty(
        "--lf-playground-fit",
        `${Math.ceil(wideOf(whole) + edges)}px`,
      );
    } else pop.style.removeProperty("--lf-playground-fit");
  }
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const besideRail =
    host?.getAttribute("controls") === "rail" &&
    host.clientWidth >= 44 * rem &&
    Boolean(form?.matches(":first-of-type") && setting);
  const bound = (besideRail ? setting : form)?.getBoundingClientRect();
  const availTall = bound
    ? besideRail
      ? Math.max(bound.bottom, innerHeight - bound.top)
      : Math.max(bound.top, innerHeight - bound.bottom)
    : innerHeight;
  const margin = popStyle
    ? parseFloat(popStyle.marginTop) + parseFloat(popStyle.marginBottom)
    : 0;
  const chrome = pop
    ? Math.max(0, pop.offsetHeight - frames[0]!.offsetHeight) + margin + 4
    : 80;
  const roomTall = Math.max(120, availTall - chrome);
  const capTall = one ? roomTall : Math.min(TALL, roomTall);

  // As large as holds `part`, though a tall one is cut before it is a sliver, and none is
  // so small that the preview leaves the frame's sides bare.
  const wide = frames[0]!.clientWidth;
  const scaleOf = (part: Box) => {
    const across = wide / (wideOf(part) + 2 * ROOM);
    const down = capTall / (tallOf(part) + 2 * ROOM);
    return Math.min(
      1,
      Math.max(wide / wideOf(whole), Math.min(across, Math.max(down, across / 2))),
    );
  };
  const frameOf = (part: Box) => {
    const scale = scaleOf(part);
    const tall = Math.min(
      capTall,
      tallOf(whole) * scale,
      innerHeight * scale,
      Math.max((tallOf(part) + 2 * ROOM) * scale, wide * 0.6),
    );
    // The window on each copy: about the middle of what changes, and within the preview.
    const [across, down] = [wide / scale, tall / scale];
    const x = clamp(
      (part.left + part.right - across) / 2,
      whole.left,
      whole.right - across,
    );
    const y = clamp(
      Math.min((part.top + part.bottom - down) / 2, part.top - ROOM),
      whole.top,
      whole.bottom - down,
    );
    return { scale, tall, x, y, down };
  };

  // Whether `box` shows in `frame`: whole when shorter than a quarter of the frame, or at
  // least a quarter of the frame tall otherwise.
  const shown = (box: Box, { y, down }: { y: number; down: number }) =>
    Math.min(box.bottom, box.top + down / 4) <= y + down;

  // Anchor on the first change that tells the most options apart. First bring in any other
  // change that tells more options apart while keeping every chosen change visible in the
  // frame; then bring in nearby changes, most-distinguishing first, that keep every chosen
  // change visible in the frame and the anchor at least half as large.
  const tells = (some: readonly Change[]) =>
    new Set(copies.map((_, at) => some.map(({ as }) => as[at]).join("\0"))).size;
  const ordered = [...changes].sort((a, b) => tells([b]) - tells([a]));
  let taken = ordered.slice(0, 1);
  let part = taken[0]!.box;
  const anchor = scaleOf(part);
  const bring = (
    from: readonly Change[],
    worth: (more: readonly Change[], scale: number) => boolean,
  ) => {
    for (const next of from) {
      const more = [...taken, next];
      const both = union([part, next.box]);
      const frame = frameOf(both);
      if (worth(more, frame.scale) && more.every(({ box }) => shown(box, frame)))
        [taken, part] = [more, both];
    }
  };
  bring(changes, (more) => tells(more) > tells(taken));
  bring(ordered, (_, scale) => scale * 2 >= anchor);

  const { scale, tall, x, y } = frameOf(part);
  for (const [at, copy] of copies.entries()) {
    const page = copy.ownerDocument.defaultView!;
    const [left, top] = [
      page.scrollX + corners[at]!.left + x,
      page.scrollY + corners[at]!.top + y,
    ];
    if (scrollMoves(page.document.documentElement, { left, top }))
      page.scrollTo({ left, top, behavior: "instant" });
    frames[at]!.style.blockSize = `${tall}px`;
    (page.frameElement as HTMLElement).style.transform =
      `scale(${scale}) translate(${page.scrollX - left}px, ${page.scrollY - top}px)`;
  }
  return true;
}
