/* Pictures of a playground's preview, one for each option of a setting, drawn with that
 * option set and everything else as it stands.
 *
 * A picture is a live copy of the playground in a shadow root, under the page's own style
 * sheets and shallow copies of what the playground stands in, so CSS draws it as it draws
 * the page. The root is closed, which keeps the copy's ids and nodes from the page's
 * scripts and from Leaf's readings of the page.
 *
 * `takeCopy` runs in the task that set the form (`picture`, lf-playground.ts), so what a
 * script drew by then, a canvas's pixels included, is in the copy. `hang` finds what
 * differs between the copies and shows that part of each, all at one scale: as large as
 * fits, and never larger than life. It shows nothing where they all look the same, as
 * where a script draws later. */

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
  .lf-playground-stage { position: absolute; inset: 0 auto auto 0; transform-origin: 0 0; }
`;

const sheetOf = (text: string, options?: CSSStyleSheetInit) => {
  const sheet = new CSSStyleSheet(options);
  sheet.replaceSync(text);
  return sheet;
};

// A sheet the page links to, such as Leaf's theme, stays as it was served, and copying one
// so long takes time, so each is copied once.
const linked = new WeakMap<CSSStyleSheet, CSSStyleSheet>();
const copyOf = (sheet: CSSStyleSheet) => {
  const text = Array.from(sheet.cssRules, ({ cssText }) => cssText).join("\n");
  const { href, media, disabled } = sheet;
  return sheetOf(text, { baseURL: href ?? document.baseURI, media, disabled });
};

/** The page's style sheets, as a shadow root can take them. */
const pageSheets = () =>
  [...document.styleSheets, ...document.adoptedStyleSheets].flatMap((sheet) => {
    try {
      const copy = linked.get(sheet) ?? copyOf(sheet);
      if (sheet.href) linked.set(sheet, copy);
      return [copy];
    } catch {
      return []; // Another site's sheet can't be read.
    }
  });

// How many elements the pictures of a setting may hold between them. The slower engine,
// Firefox, draws and compares this many in about 100 ms on a slow machine, the longest that
// what a reader does may wait for its answer (`AGENTS.md`, "Responsiveness").
const MOST = 1500;

/** Whether `times` copies of `host` can show it, and soon enough. No copy can show another
 *  document, so a preview in a frame has none. */
export const canPicture = (host: HTMLElement, times: number) =>
  !host.querySelector("iframe") &&
  host.querySelectorAll(":not(form, form *)").length * times <= MOST;

/** The preview of `host` as it stands now, wearing `appearance`. */
export function takeCopy(host: HTMLElement, appearance: Appearance): HTMLElement {
  const copy = host.cloneNode(true) as HTMLElement;
  const drawn = host.querySelectorAll("canvas");
  for (const [at, canvas] of copy.querySelectorAll("canvas").entries())
    if (canvas.width && canvas.height)
      canvas.getContext("2d")!.drawImage(drawn[at]!, 0, 0);
  for (const each of copy.querySelectorAll(".lf-ui")) each.remove();
  for (const [name, value] of Object.entries(appearance.attributes))
    copy.setAttribute(name, value);
  for (const [name, value] of Object.entries(appearance.properties))
    copy.style.setProperty(name, value);
  return copy;
}

/** What `host` stands in: a shallow copy of each element round it, from the inside out, and
 *  its width. Only a query container has a box, the size of the page's, so the page's rules
 *  answer in a copy as they do outside it. Read before the form is set, while the page's
 *  layout stands. */
export function placeOf(host: HTMLElement) {
  const around: HTMLElement[] = [];
  for (let at = host.parentElement; at; at = at.parentElement) {
    const shell = at.cloneNode() as HTMLElement;
    const { containerType, width, height } = getComputedStyle(at);
    shell.style.cssText +=
      containerType === "normal"
        ? ";display: contents !important;"
        : `;display: block; box-sizing: content-box; inline-size: ${width};
           block-size: ${height}; min-inline-size: 0; max-inline-size: none;
           margin: 0; padding: 0; border: 0;`;
    around.push(shell);
  }
  return { around, inline: host.offsetWidth };
}

type Box = Readonly<{ left: number; top: number; right: number; bottom: number }>;

const wideOf = ({ left, right }: Box) => right - left;
const tallOf = ({ top, bottom }: Box) => bottom - top;
const areaOf = (box: Box) => wideOf(box) * tallOf(box);
/** Where each of `nodes` stands, or its contents, from the corner of its own copy. */
const boxesOf = (
  nodes: readonly Element[],
  corners: readonly DOMRect[],
  contents: (at: number) => boolean = () => false,
) =>
  nodes.map((node, at): Box => {
    const inside = document.createRange();
    inside.selectNodeContents(node);
    const { left, top, right, bottom } = (
      contents(at) ? inside : node
    ).getBoundingClientRect();
    const { x, y } = corners[at]!;
    return { left: left - x, top: top - y, right: right - x, bottom: bottom - y };
  });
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

// Whether a box has no ground or edge of its own, so that only what is in it shows.
const bare = (node: Element, style: CSSStyleDeclaration) =>
  !(node instanceof SVGElement) &&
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
    .concat(node instanceof HTMLCanvasElement && node.width ? thumb(node) : [])
    .join("|");

// What stands in `node`, without the forms, which no picture shows.
const partsOf = (node: Element) =>
  [...node.children].filter((child) => !child.matches("lf-playground > form"));

const ownWords = (node: Element) =>
  [...node.childNodes].map((child) => (child instanceof Text ? child.data : "")).join();

const differ = <T>(all: readonly T[]) => all.some((each) => each !== all[0]);
const apart = (all: readonly number[]) => Math.max(...all) - Math.min(...all) >= 1;

/** What differs between `copies` of one playground, each measured from its own `corners`:
 *  for each element that looks otherwise in one of them, or stands elsewhere in what holds
 *  it, the room it takes across them all. What only follows from that doesn't count: what
 *  the change pushes along, and a box that grew round it. Words a script rewrites count
 *  where nothing else differs, since a caption that names the option is beside the point
 *  where the option shows. `parts` looks at what CSS puts before and after an element,
 *  which takes Firefox longer than all the rest. */
function changesIn(
  copies: readonly Element[],
  corners: readonly DOMRect[],
  parts: boolean,
): Box[] {
  const looks: Box[] = [];
  const words: Box[] = [];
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
      ).filter((box, at) => areaOf(box) && styles[at]!.visibility === "visible");
    const [look, word] = [looks.length, words.length];
    const kids = each.map(partsOf);
    const other = differ(
      kids.map((all) => all.map(({ localName }) => localName).join()),
    );
    let last = boxes;
    if (differ(said)) {
      const drawn = room();
      if (drawn.length) words.push(spanOf(drawn));
    } else if (!other)
      for (const at of kids[0]!.keys())
        last = visit(
          kids.map((all) => all[at]!),
          last,
        );
    if (boxless) return last;
    if (!boxes.some(areaOf)) return before;
    // Whether it starts as far from one edge of what is before it in every copy.
    const holds = (start: "left" | "top", end: "right" | "bottom") =>
      [start, end].some(
        (edge) => !apart(boxes.map((box, at) => box[start] - before[at]![edge])),
      );
    if (
      other ||
      differ(each.map((node, at) => paintOf(node, styles[at]!, parts))) ||
      !holds("left", "right") ||
      !holds("top", "bottom") ||
      (looks.length === look &&
        words.length === word &&
        (apart(boxes.map(wideOf)) || apart(boxes.map(tallOf))))
    ) {
      const drawn = room();
      if (drawn.length) looks.splice(look, Infinity, spanOf(drawn));
    }
    return boxes;
  };
  const corner = { left: 0, top: 0, right: 0, bottom: 0 };
  visit(
    copies,
    copies.map(() => corner),
  );
  return looks.length ? looks : words;
}

// The tallest a picture stands, and the room it leaves round what it shows.
const TALL = 220;
const ROOM = 14;

/** Hang `copies` of a playground in `frames`, one each, placed as it is, and say whether
 *  they show anything. */
export function hang(
  { around, inline }: ReturnType<typeof placeOf>,
  frames: readonly HTMLElement[],
  copies: readonly HTMLElement[],
): boolean {
  const sheets = [...pageSheets(), sheetOf(STILL)];
  const stages = copies.map((copy, at) => {
    const screen = document.createElement("div");
    const root = screen.attachShadow({ mode: "closed" });
    root.adoptedStyleSheets = sheets;
    const stage = document.createElement("div");
    stage.className = "lf-playground-stage";
    copy.style.cssText += `;margin: 0; inline-size: ${inline}px;`;
    stage.append(
      around.reduce((inner, shell) => {
        const outer = shell.cloneNode() as HTMLElement;
        outer.append(inner);
        return outer;
      }, copy),
    );
    root.append(stage);
    frames[at]!.replaceChildren(screen);
    return stage;
  });
  const corners = stages.map((stage) => stage.getBoundingClientRect());
  let changes = changesIn(copies, corners, false);
  if (!changes.length) changes = changesIn(copies, corners, true);
  if (!changes.length) return false;

  // The preview, and the room that keeps what stands at its edge clear of the frame.
  const all = spanOf(
    copies.flatMap((copy, at) =>
      boxesOf(
        partsOf(copy),
        partsOf(copy).map(() => corners[at]!),
      ).filter(areaOf),
    ),
  );
  const whole = {
    left: all.left - ROOM,
    top: all.top - ROOM,
    right: all.right + ROOM,
    bottom: all.bottom + ROOM,
  };

  // As large as holds `part`, though a tall one is cut before it is a sliver, and none is
  // so small that the preview leaves the frame's sides bare.
  const wide = frames[0]!.clientWidth;
  const scaleOf = (part: Box) => {
    const across = wide / (wideOf(part) + 2 * ROOM);
    const down = TALL / (tallOf(part) + 2 * ROOM);
    return Math.max(
      wide / wideOf(whole),
      Math.min(1, across, Math.max(down, across / 2)),
    );
  };
  // The first change, and each later one that leaves it at least half as large. One far off,
  // such as a caption, would shrink both to nothing.
  const part = changes.reduce((sofar, next) => {
    const both = spanOf([sofar, next]);
    return scaleOf(both) * 2 < scaleOf(changes[0]!) ? sofar : both;
  });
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
