/* Pictures of a playground's preview, one for each option of a setting, drawn with that
 * option set and everything else as it stands.
 *
 * A picture is a live copy of the playground in a shadow root of its own, under the
 * page's own style sheets and shallow copies of what the playground stands in, so CSS
 * draws it as it draws the page. The shadow root keeps its ids, radio groups and nodes
 * from the page's scripts and from Leaf's readings of the page. Nothing in it runs.
 *
 * `takeCopy` is called in the task that set the form (`picture`, lf-playground.ts), so
 * what a script drew by then, a canvas's pixels included, is in the copy. `hang` finds
 * what differs between the copies and shows that part of each, all at one scale: as
 * large as fits, and never larger than life. It says no, and hangs nothing, where they
 * all look the same, as where a script draws later, and where a frame holds the preview,
 * since no copy can show another document. */

export type Appearance = Readonly<{
  attributes: Readonly<Record<string, string>>;
  properties: Readonly<Record<string, string>>;
}>;

// A copy starts where the page has got to, so its animations have run and nothing eases.
const STILL = `
  *, ::before, ::after {
    animation-delay: 0s !important;
    animation-duration: 0s !important;
    animation-iteration-count: 1 !important;
    transition: none !important;
  }
  lf-playground > form { display: none !important; }
`;

const sheetOf = (text: string, options?: CSSStyleSheetInit) => {
  const sheet = new CSSStyleSheet(options);
  sheet.replaceSync(text);
  return sheet;
};

/** The page's style sheets, as a shadow root can take them. */
const pageSheets = () =>
  [...document.styleSheets, ...document.adoptedStyleSheets].flatMap((sheet) => {
    try {
      const rules = [...sheet.cssRules].map(({ cssText }) => cssText).join("\n");
      return [
        sheetOf(rules, {
          baseURL: sheet.href ?? document.baseURI,
          media: sheet.media,
          disabled: sheet.disabled,
        }),
      ];
    } catch {
      return []; // Another site's sheet can't be read.
    }
  });

/** The preview of `host` as it stands now, wearing `appearance`. */
export function takeCopy(host: HTMLElement, appearance: Appearance): HTMLElement {
  const copy = host.cloneNode(true) as HTMLElement;
  const canvases = host.querySelectorAll("canvas");
  for (const [at, canvas] of copy.querySelectorAll("canvas").entries())
    if (canvas.width && canvas.height)
      canvas.getContext("2d")!.drawImage(canvases[at]!, 0, 0);
  for (const each of copy.querySelectorAll(".lf-ui")) each.remove();
  for (const [name, value] of Object.entries(appearance.attributes))
    copy.setAttribute(name, value);
  for (const [name, value] of Object.entries(appearance.properties))
    copy.style.setProperty(name, value);
  return copy;
}

// `copy` inside shallow copies of what `host` stands in. Only a query container has a box,
// as wide as the page's, so the page's rules answer in the copy as they do outside it.
function seat(host: HTMLElement, copy: HTMLElement): HTMLElement {
  copy.style.cssText += `;margin: 0; inline-size: ${host.offsetWidth}px;`;
  let seated = copy;
  for (let at = host.parentElement; at; at = at.parentElement) {
    const around = at.cloneNode() as HTMLElement;
    const { containerType, width, height } = getComputedStyle(at);
    around.style.cssText +=
      containerType === "normal"
        ? ";display: contents !important;"
        : `;display: block; box-sizing: content-box; inline-size: ${width}; block-size: ${height};
           min-inline-size: 0; max-inline-size: none; margin: 0; padding: 0; border: 0;`;
    around.append(seated);
    seated = around;
  }
  return seated;
}

type Box = Readonly<{ left: number; top: number; right: number; bottom: number }>;

const wideOf = ({ left, right }: Box) => right - left;
const tallOf = ({ top, bottom }: Box) => bottom - top;
const areaOf = (box: Box) => wideOf(box) * tallOf(box);
const spanOf = (boxes: readonly Box[]): Box => ({
  left: Math.min(...boxes.map(({ left }) => left)),
  top: Math.min(...boxes.map(({ top }) => top)),
  right: Math.max(...boxes.map(({ right }) => right)),
  bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
});

const PAINT = (
  "color background-color background-image border-top-color border-top-style " +
  "border-left-color border-radius box-shadow outline opacity visibility " +
  "font-family font-size font-weight font-style letter-spacing text-transform " +
  "text-align text-decoration-line transform filter object-fit fill stroke " +
  "stroke-width stroke-dasharray d content"
).split(" ");

// A canvas's marks, small enough to compare at once.
const thumb = (canvas: HTMLCanvasElement) => {
  const small = document.createElement("canvas");
  small.width = small.height = 48;
  small.getContext("2d")!.drawImage(canvas, 0, 0, 48, 48);
  return small.toDataURL();
};

const paintOf = (node: Element) =>
  [undefined, "::before", "::after"]
    .map((part) => {
      const style = getComputedStyle(node, part);
      return part && ["none", "normal"].includes(style.content)
        ? ""
        : PAINT.map((name) => style.getPropertyValue(name)).join();
    })
    .concat(node instanceof HTMLCanvasElement && node.width ? thumb(node) : [])
    .join("|");

const ownWords = (node: Element) =>
  [...node.childNodes].map((child) => (child instanceof Text ? child.data : "")).join();

const differ = <T>(all: readonly T[]) => all.some((each) => each !== all[0]);
const apart = (all: readonly number[]) => Math.max(...all) - Math.min(...all) >= 1;

/** What differs between `copies` of one tree, each measured from its own `corners`: for
 *  each element that looks otherwise in one of them, or stands elsewhere in what holds it,
 *  the room it takes across them all. What only follows from that doesn't count: what the
 *  change pushes along, and a box that grew round it. Words a script rewrites count where
 *  nothing else differs, since a caption that names the option is beside the point where
 *  the option shows. */
function changesIn(copies: readonly Element[], corners: readonly DOMRect[]): Box[] {
  const looks: Box[] = [];
  const words: Box[] = [];
  const visit = (each: readonly Element[], frames: readonly Box[]) => {
    const boxes = boxesOf(each, corners);
    const seen = { opacityProperty: true, visibilityProperty: true };
    const drawn = boxes.filter((box, at) => areaOf(box) && each[at]!.checkVisibility(seen));
    if (!drawn.length) return boxes;
    const [look, word] = [looks.length, words.length];
    const kids = each.map((node) => [...node.children]);
    const tags = kids.map((all) => all.map(({ localName }) => localName).join());
    if (differ(each.map(ownWords))) words.push(spanOf(drawn));
    else if (!differ(tags))
      kids[0]!.reduce<readonly Box[]>(
        (last, _, at) => visit(kids.map((all) => all[at]!), last),
        boxes,
      );
    // Whether it starts as far from one edge of its frame in every copy.
    const holds = (start: "left" | "top", end: "right" | "bottom") =>
      [start, end].some(
        (edge) => !apart(boxes.map((box, at) => box[start] - frames[at]![edge])),
      );
    const within = looks.length > look || words.length > word;
    if (
      differ(tags) ||
      differ(each.map(paintOf)) ||
      !holds("left", "right") ||
      !holds("top", "bottom") ||
      (!within && (apart(boxes.map(wideOf)) || apart(boxes.map(tallOf))))
    )
      looks.splice(look, 0, spanOf(drawn));
    return boxes;
  };
  visit(copies, boxesOf(copies, corners));
  return looks.length ? looks : words;
}

const boxesOf = (nodes: readonly Element[], corners: readonly DOMRect[]) =>
  nodes.map((node, at): Box => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    const { x, y } = corners[at]!;
    return { left: left - x, top: top - y, right: right - x, bottom: bottom - y };
  });

// The tallest a picture stands, and the room it leaves round what it shows.
const TALL = 220;
const ROOM = 14;

/** Hang `copies` of `host` in `frames`, one each, and say whether they show anything. */
export function hang(
  host: HTMLElement,
  frames: readonly HTMLElement[],
  copies: readonly HTMLElement[],
): boolean {
  if (copies.some((copy) => copy.querySelector("iframe"))) return false;
  const sheets = [...pageSheets(), sheetOf(STILL)];
  const stages = copies.map((copy, at) => {
    const root = frames[at]!.shadowRoot ?? frames[at]!.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = sheets;
    const stage = document.createElement("div");
    stage.style.cssText = "position: absolute; inset: 0 auto auto 0; transform-origin: 0 0;";
    stage.append(seat(host, copy));
    root.replaceChildren(stage);
    return stage;
  });
  const corners = stages.map((stage) => stage.getBoundingClientRect());
  const previews = copies.map((copy) =>
    [...copy.children].filter((node) => !node.matches("form")),
  );
  const changes = previews[0]!.flatMap((_, at) =>
    changesIn(previews.map((all) => all[at]!), corners),
  );
  if (!changes.length) return false;

  // As large as holds `part`, though a tall one is cut before it is a sliver.
  const wide = frames[0]!.clientWidth;
  const scaleOf = (part: Box) => {
    const across = wide / (wideOf(part) + 2 * ROOM);
    return Math.min(1, across, Math.max(TALL / (tallOf(part) + 2 * ROOM), across / 2));
  };
  // The first change, and each later one that costs it no size or that, with it, fills a
  // third of the picture. One far off, such as a caption, would shrink both to nothing.
  let filled = 0;
  const part = changes.reduce((sofar, next) => {
    filled ||= areaOf(sofar);
    const both = spanOf([sofar, next]);
    if (areaOf(both) === areaOf(sofar)) return sofar;
    if (scaleOf(both) < scaleOf(sofar) && (filled + areaOf(next)) * 3 < areaOf(both))
      return sofar;
    filled += areaOf(next);
    return both;
  });
  const whole = spanOf(
    previews.flatMap((all, at) =>
      boxesOf(all, all.map(() => corners[at]!)).filter(areaOf),
    ),
  );
  const scale = scaleOf(part);
  const tall = Math.min(
    TALL,
    tallOf(whole) * scale,
    Math.max((tallOf(part) + 2 * ROOM) * scale, wide * 0.6),
  );
  // The window on each copy: about the middle of what changes, and within the preview.
  const x = Math.max(
    whole.left,
    Math.min((part.left + part.right - wide / scale) / 2, whole.right - wide / scale),
  );
  const y = Math.max(
    whole.top,
    Math.min(
      (part.top + part.bottom - tall / scale) / 2,
      part.top - ROOM,
      whole.bottom - tall / scale,
    ),
  );
  for (const [at, stage] of stages.entries()) {
    frames[at]!.style.blockSize = `${tall}px`;
    stage.style.transform = `scale(${scale}) translate(${-x}px, ${-y}px)`;
  }
  return true;
}
