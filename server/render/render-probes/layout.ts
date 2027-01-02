import {
  elementBorderFrame,
  innerBox,
  layoutBox,
  LEAF_DRAWN,
  pageDocument,
  pageScroller,
  inPage,
  readingRegions,
  regionScrollBehavior,
  servedElements,
  shownBand,
  shownRect,
  shownRegionBounds,
  TEXT_BOX,
  uiInside,
  builtIn,
  clippingAxes,
  closings,
  DRAWING,
  isSVG,
  openRoot,
  overflowStyle,
  renderedParent,
  renderedUnder,
  skipped,
  userScrollport,
} from "/runtime/check-api.js";
import { hasArea } from "/runtime/lib/rect.js";
import { contentsRects } from "/runtime/lib/shown-box.js";
import { at as element, place, type Place } from "./locate.js";
import { drawnPage, memo, openRoots } from "./open-roots.js";
import { clippedControls, sealedAxes } from "./reachability.js";
import { coveredWords, shrunkLabelReading } from "./words.js";

// The items a flex or grid box lays out: its children the page put there and the box
// places, which leaves out what is not drawn, what is out of flow, and the layer's own
// generated boxes. `tests/in_page/framing.ts` reads the same items.
export const laidOutItems = (box: Element): Element[] =>
  [...builtIn(box, "children")].filter((child) => {
    if (child.matches(LEAF_DRAWN)) return false;
    const c = getComputedStyle(child);
    return c.display !== "none" && c.position !== "absolute" && c.position !== "fixed";
  });

// Whether the window hides what runs past it sideways, by the root's own overflow or by
// the `body`'s it takes where the root has none.
const windowHides = (): boolean => {
  const root = getComputedStyle(pageScroller);
  const { overflowX } =
    root.overflow === "visible" ? getComputedStyle(document.body) : root;
  return /^(hidden|clip)$/.test(overflowX);
};
// How far the user can scroll the page sideways.
export const rootOverflow = (): number =>
  windowHides() ? 0 : pageScroller.scrollWidth - pageScroller.clientWidth;
const at = (el: Element): string => (el === pageScroller ? "the window" : element(el));
// A direct document child granted a wider track by its own declared width.
// Holders request their own width; a wide child alone stays inside its holder.
const breaksOut = (style: CSSStyleDeclaration): boolean =>
  style.getPropertyValue("--lf-breakout").trim() === "1";

const MAX_OVERFLOWING = 3;

type Span = readonly [low: number, high: number];
type Box = NonNullable<ReturnType<typeof shownBand>>;

// The deepest drawn page elements reaching farthest past the root scrollport's
// scrollable edge (at scroll position zero), skipping elements clipped horizontally
// by an ancestor, fixed to the viewport, or inside an SVG (whose overflow is ink-only
// and does not expand `scrollWidth`). Leaves out what stops at the edge of a box that
// `named` already reports, and is null where that is all of it. Called only when
// `rootOverflow() > 0`.
function overflowCulprits(
  drawn: Element[],
  named: Element[],
): { at: string; past: number }[] | null {
  const rtl = getComputedStyle(pageScroller).direction === "rtl";
  const scrollLeft = pageScroller.scrollLeft;
  const edge = rtl ? -scrollLeft : pageScroller.clientWidth - scrollLeft;
  const reach = (left: number, right: number): number =>
    rtl ? edge - left : right - edge;
  const skip = new Map<Element, boolean>();
  const excluded = (el: Element): boolean => {
    const cached = skip.get(el);
    if (cached !== undefined) return cached;
    const { position } = getComputedStyle(el);
    const parent =
      position === "fixed" || position === "absolute"
        ? el instanceof HTMLElement
          ? el.offsetParent
          : null
        : renderedParent(el);
    const out =
      (position === "fixed" && !parent) ||
      Boolean(
        parent &&
        parent !== pageScroller &&
        (isSVG(parent) || clippingAxes(overflowStyle(parent)).x || excluded(parent)),
      );
    skip.set(el, out);
    return out;
  };
  const hits: { el: Element; past: number; boxFar: number; innerPast: number }[] = [];
  for (const el of drawn) {
    if (el === pageScroller || !inPage(el) || excluded(el)) continue;
    const box = el.getBoundingClientRect();
    const boxFar = reach(box.left, box.right);
    let textFar = -Infinity;
    const style = getComputedStyle(el);
    // Direct text (such as `white-space: nowrap`) can spill past a block whose own
    // border box stays inside the viewport.
    if (!clippingAxes(style).x && el.scrollWidth > el.clientWidth) {
      for (const root of [el, openRoot(el)]) {
        for (let node = root?.firstChild ?? null; node; node = node.nextSibling) {
          if (!(node instanceof Text) || !node.data.trim()) continue;
          if (node.assignedSlot && excluded(node.assignedSlot)) continue;
          for (const rect of contentsRects(node)) {
            textFar = Math.max(textFar, reach(rect.left, rect.right));
          }
        }
      }
    }
    const past = Math.round(Math.max(boxFar, textFar));
    if (past <= 0) continue;
    const inset = rtl
      ? parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
      : parseFloat(style.borderRightWidth) + parseFloat(style.paddingRight);
    hits.push({
      el,
      past,
      boxFar,
      innerPast: Math.round(Math.max(boxFar - inset, textFar)),
    });
  }
  const deepest = new Map<Element, number>();
  for (const { el, past } of hits) {
    for (let a = renderedParent(el); a && a !== pageScroller; a = renderedParent(a)) {
      if ((deepest.get(a) ?? -Infinity) >= past) break;
      deepest.set(a, past);
    }
  }
  const leaves = hits
    .filter(({ el, innerPast }) => (deepest.get(el) ?? -Infinity) < innerPast - 1)
    .sort((a, b) => b.past - a.past);
  const edges = new Map(hits.map(({ el, boxFar }) => [el, boxFar]));
  const unnamed = leaves.filter(
    ({ el, past }) =>
      !named.some(
        (box) => renderedUnder(el, box) && (edges.get(box) ?? -Infinity) >= past - 1,
      ),
  );
  if (leaves.length && !unnamed.length) return null;
  const widest: { at: string; past: number }[] = [];
  const picked: Element[] = [];
  for (const { el, past } of unnamed) {
    if (picked.some((p) => renderedUnder(el, p))) continue;
    picked.push(el);
    const name = at(el);
    if (widest.some((w) => w.at === name)) continue;
    widest.push({ at: name, past });
    if (widest.length === MAX_OVERFLOWING) break;
  }
  return widest;
}

// What `misplacements` says of a clip.
const CLIPPED = new Set(["clipped-out", "clipped-content", "hidden-at-first"]);

// What a reader at this width has to scroll the page sideways for, or can't reach at all.
// It names a wide box `misplacements` would report too, since the caller takes no other
// reading.
export function outOfReach() {
  const past = rootOverflow();
  const scrolls = past > 0 && {
    code: "page-scrolls",
    past,
    widest: overflowCulprits(drawnPage(), []),
  };
  const cut = misplacements()
    .found.filter(({ code }) => CLIPPED.has(code))
    .map(({ place: _place, ...found }) => found);
  return scrolls ? [scrolls, ...cut] : cut;
}

// Whether any control of Leaf's floating panel, which every page offers at rest, shows in
// the window, where a page's `<lf-icon>` may seat its icon. Only the page's own CSS can hide
// them all.
const controlsShow = (): boolean =>
  [...document.querySelectorAll(":is(.lf-floating-panel, lf-icon) button")].some(
    (button) =>
      button.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      shownRect(button, new Map()) !== null,
  );

// One settled-size geometry sample: every reading that moves with the window, which the
// gate takes only as these samples, across its sweep and at each render's own size
// (server/render/version.ts), each field read by its own consumer in readings.ts. These
// readers are synchronous and read-only: taking them in one browser turn preserves
// their findings while removing the protocol round trips between fields. Resize and
// rendering completion belong to the caller, so a sample neither advances the page nor
// waits for a different layout.
export function geometryReading(open: string[]) {
  const drawn = drawnPage();
  const overflow = rootOverflow();
  const { found: misplaced, named } = misplacements();
  const widest = overflow > 0 ? overflowCulprits(drawn, named) : null;
  return {
    overflow,
    controls: controlsShow(),
    ...(widest ? { widest } : {}),
    misplaced,
    contained: containedSpace(),
    arrangement: arrangedBoxes(open),
    labels: shrunkLabelReading(drawn),
    clipped: clippedControls(),
    covered: coveredWords(),
  };
}

// Whether a box that broke out takes words off the column: a text block starts at its
// holder's edge (base.css), so in a box reaching before the prose it starts there too. A
// widget arranges its own contents, so neither a widget nor one in it that declares a
// width of its own, as a diagram does, is words. A figure's caption belongs to its
// figure rather than prose flow.
function takesItsWords(el: Element): boolean {
  const holder = el.parentElement;
  if (!holder || el.localName.includes("-")) return false;
  const box = holder.getBoundingClientRect();
  const style = getComputedStyle(holder);
  const rtl = style.direction === "rtl";
  const prose = rtl
    ? box.right - parseFloat(style.paddingRight)
    : box.left + parseFloat(style.paddingLeft);
  return [...builtIn(el, "children")].some((child) => {
    if (
      child.matches(`figcaption, ${DRAWING}`) ||
      (child.localName.includes("-") && child.hasAttribute("data-lf-space")) ||
      !child.checkVisibility() ||
      getComputedStyle(child).maxInlineSize === "none"
    )
      return false;
    const words = child.getBoundingClientRect();
    return (rtl ? words.right - prose : prose - words.left) > 1;
  });
}

// Advice about a declared space that doesn't do what it asks. A block breaks out only
// from the column or a flow in it, so a holder can keep it in, and one that does break
// out can take the words it holds off the column. Either may be deliberate, so this
// reading never refuses a page. It leaves out a `content` block, which asks only for
// the room its content needs and in a holder takes the holder's width, as a plain code
// block does.
function containedSpace() {
  const page = pageDocument();
  if (!page) return [];
  const asking = page.querySelectorAll(
    '[data-lf-space]:not([data-lf-space="content"])',
  );
  return [...asking].filter(inPage).flatMap((el) => {
    if (skipped(el) || !el.checkVisibility()) return [];
    if (breaksOut(getComputedStyle(el)) && takesItsWords(el))
      return [{ code: "words-off-column", at: at(el), place: place(el) }];
    const holders = [];
    for (let holder = el.parentElement; holder; holder = holder.parentElement) {
      if (holder.matches(".layout-column"))
        return holders.length
          ? [
              {
                code: "contained-space",
                at: at(el),
                place: place(el),
                space: el.getAttribute("data-lf-space"),
                holders,
              },
            ]
          : [];
      if (
        holder.matches("[data-lf-space], .layout-workspace") ||
        breaksOut(getComputedStyle(holder))
      )
        return [];
      if (!holder.hasAttribute("data-lf-flow")) holders.push(at(holder));
    }
    return [];
  });
}

// How the page's own arrangement stands: for each flex or grid box the page wrote (a
// Layout, or the page's own grid), how many of its items stand in each row. The walk goes
// through the widgets named in `open`, those whose content is the page's own markup or
// members, since a pane's or a tab's content is the page's; a widget's own box is the
// widget's business and is not read, and nothing Leaf generates is. Each box comes back
// with its place under `body`, a selector another load of the same page resolves to the
// same box, and the name every finding uses (locate.ts). It stops at a closed box, such as
// a disclosure, whose arrangement no window shows until the user opens it.
function arrangedBoxes(open: string[]) {
  const page = pageDocument();
  if (!page) return [];
  const opens = new Set(open);
  const boxes: [Element, string][] = [];
  const authoredIn = (el: Element) =>
    el.querySelector(":scope > [data-lf-authored], :scope > * > [data-lf-authored]");
  const pathBetween = (
    ancestor: Element,
    descendant: Element,
    basePath: string,
  ): string => {
    const steps = [];
    for (
      let at: Element | null = descendant;
      at && at !== ancestor;
      at = at.parentElement
    ) {
      const parent = at.parentElement;
      if (!parent) return basePath;
      const idx = [...builtIn(parent, "children")].indexOf(at);
      if (idx < 0) return basePath;
      steps.push(` > :nth-child(${idx + 1})`);
    }
    return basePath + steps.reverse().join("");
  };
  const walk = (el: Element, path: string): void => {
    if (!inPage(el) || el.matches(LEAF_DRAWN)) return;
    const widget = el.localName.includes("-");
    if (widget && !opens.has(el.localName)) return;
    if (!widget) boxes.push([el, path]);
    const authored = widget ? authoredIn(el) : null;
    const container = authored ?? el;
    const basePath = authored ? pathBetween(el, authored, path) : path;
    [...builtIn(container, "children")].forEach((child, i) => {
      if (!closings(container, child).length)
        walk(child, `${basePath} > :nth-child(${i + 1})`);
    });
  };
  walk(page, "body");
  return boxes.flatMap(([box, path]) => {
    if (!/flex|grid/.test(getComputedStyle(box).display)) return [];
    const tops = laidOutItems(box)
      .map((item) => item.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => Math.round(r.top));
    if (tops.length < 2) return [];
    const rows: { top: number; count: number }[] = [];
    for (const top of tops) {
      const row = rows.find((r) => Math.abs(r.top - top) <= 2);
      if (row) row.count++;
      else rows.push({ top, count: 1 });
    }
    return [
      {
        path,
        at: element(box),
        place: place(box),
        rows: rows.map((r) => r.count).join("+"),
      },
    ];
  });
}

const AUTHORED_PANE = '[data-lf-reading-role="pane"]:not([data-lf-generated])';

// Each region of a screen that runs past its room. A full-height workspace is a screen
// rather than a page to scroll (page-layout.md, A workspace), so each region of it the
// page wrote is meant to show what it holds: a pane the page wrote, and the body itself,
// which declared marks paint (`data-lf-scroll="layout"`, readings/declared-marks.ts). A
// scrollable block declares that it scrolls, and a widget's own regions are its to hold, so
// neither is here. A workspace the window is too small to hold flows and scrolls as a
// page, and is no screen. Each comes back with its id, the name every finding uses, and
// how far its body runs past its scrollport.
export function overflowingRegions() {
  const main = layoutBox();
  if (
    !main?.matches(".layout-workspace") ||
    getComputedStyle(main).getPropertyValue("--lf-full-height").trim() !== "1"
  )
    return [];
  const screenRegion = (host: Element): boolean =>
    host.matches(AUTHORED_PANE) ||
    (host.parentElement === main && host.getAttribute("data-lf-scroll") === "layout");
  return readingRegions().flatMap((region) => {
    if (!main.contains(region.host) || !screenRegion(region.host)) return [];
    if (!shownRegionBounds(region) || regionScrollBehavior(region) !== "bounded")
      return [];
    const over = region.body.scrollHeight - region.body.clientHeight;
    return over > 1
      ? [
          {
            id: region.id,
            at: element(region.host),
            place: place(region.host),
            over: Math.round(over),
          },
        ]
      : [];
  });
}

// Every box is drawn somewhere, and something has to answer for where. Three
// readings ask it — of the column, of the room the page keeps for a wide widget,
// and of the container that was handed a box's overflow — and the last two are
// written beside the loops that make them.
//
// The column first: content set outside the one it belongs to. The
// sideways-scroll reading is the same question asked of the window, and the
// window is the wider of the two: the gate renders at 1280px against a 720px
// column, so about 250px of margin beside it absorbs a spill that scrolls nothing.
// What is out there is the margin, where Leaf's rail and a page's notes stand, and the
// user's own window is free to be narrower than this one — so a page that passed
// here scrolls sideways on the machine it was written for.
//
// Two kinds of element answer for their own width and not to this, and both say
// so in their computed style. The margin has legitimate content —
// the hidden line the paint pass writes or a page's own furniture — and
// each is out there by its own declaration: placed absolutely or fixed, or floated
// clear of the column. Where the box sits is what separates margin content from a spill,
// which crosses the column's edge rather than clearing it, having started inside
// and run out. So a float that merely overflows is still reported, and a widget's
// own float inside the column (an option's .lf-facts rail) is never in question.
//
// Margin content answers for what it holds, which is why both readings are made up the
// ancestors and not of the element alone. Margin prose carries <code>, links and
// emphasis as other prose does, and each of those inherits a box
// its parent put in the margin on purpose — named, one by one, as spilling out of a
// column none of them was ever in.
//
// And a scroll container answers for what it holds: a box inside one runs on
// past the clip and is drawn only as far as its container reaches, so a wide
// table's own rows would otherwise be reported as spilling out of the table that
// is containing them. What is left is the flow, which the column is the whole
// width of. A spill is reported once, at the outermost element that has it,
// because everything inside one inherits its box and would name the same fault a
// dozen times over.
// What stands in the page's margin by its own declaration — placed absolutely,
// or floated clear of the column — for `misplacedBoxes`, deciding whether a wide widget
// was drawn over one. Margin content is whatever answered for itself out there, so a
// project hanging its own furniture in the margin is covered without declaring anything.
// A fixed box, with what stands in it, answers for itself through `pinned` below: it
// overlaps every breakout that scrolls under it, so one reading at the top cannot tell
// which is at fault.

function marginReading(
  main: Element,
  shellLeft: number,
  shellRight: number,
  descendants: Iterable<Element>,
  {
    styleOf,
    rectOf,
  }: {
    styleOf: (el: Element) => CSSStyleDeclaration;
    rectOf: (el: Element) => DOMRectReadOnly;
  },
) {
  const style = styleOf(main);
  const box = rectOf(main);
  // The column, its content box, sets what stands in the margin. What a block may
  // reach before it spills is the page's room: where the column has room beside its
  // prose (`--lf-shell-width`, layouts.css), its shell less a gutter each side.
  const colLeft = box.left + parseFloat(style.paddingLeft);
  const colRight = box.right - parseFloat(style.paddingRight);
  const gutter =
    (parseFloat(style.getPropertyValue("--lf-shell-width")) || 0) > 0
      ? parseFloat(style.getPropertyValue("--lf-col-pad")) || 0
      : null;
  const left = gutter === null ? colLeft : Math.min(colLeft, shellLeft + gutter);
  const right = gutter === null ? colRight : Math.max(colRight, shellRight - gutter);
  // Logical floats compute to whichever physical or logical token was written, so
  // resolve them against the element's own direction.
  const floatSide = (s: CSSStyleDeclaration): "left" | "right" =>
    s.float === "left" || s.float === "right"
      ? s.float
      : (s.float === "inline-start") === (s.direction !== "rtl")
        ? "left"
        : "right";
  const isMarginContent = (el: Element): boolean => {
    const s = styleOf(el);
    if (s.position === "absolute") {
      const b = rectOf(el);
      return b.right <= colLeft + 1 || b.left >= colRight - 1;
    }
    if (s.float === "none") return false;
    const b = rectOf(el);
    return floatSide(s) === "left" ? b.right <= colLeft + 1 : b.left >= colRight - 1;
  };
  const marginElements = [...descendants].filter((el) => {
    if (
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
      breaksOut(styleOf(el)) ||
      !isMarginContent(el)
    )
      return false;
    for (let a = el.parentElement; a && a !== main; a = a.parentElement)
      if (styleOf(a).position === "fixed") return false;
    // Clipped to nothing is not standing in the margin: the words a page paints for
    // whoever is listening are a pixel wide and under a user's notice, so a widget
    // drawn across one has taken nothing from anybody.
    return rectOf(el).width >= 2;
  });
  return { isMarginContent, left, marginElements, right };
}

// Overflow is acceptable only when the user can reach it or the box explicitly signals
// the cut. A scroll container may expose content in its scroll direction. `text-overflow`
// may signal omitted text. Plain clipping does not make content reachable.
// `misplacedBoxes`, `clippedControls`, and `coveredWords` enforce the distinct geometry,
// interaction, and text consequences.
//
// `unreachableWords` catches undeclared text nodes under widget chrome. `misplacedBoxes` asks each container's
// actual overflow behavior. Do not exempt a box merely because an ancestor declares
// `overflow`.
export const misplacedBoxes = () => misplacements().found;

type Misplacement =
  | {
      past: number;
      item?: string;
      kind?: "inline" | "svg-child";
      built?: boolean;
      host?: string;
      container?: string;
    }
  | { marginContent: string }
  | { across: number; down: number; built?: boolean }
  | { content: string[] };

type MisplacementFinding = Misplacement & {
  code: string;
  at: string;
  place: Place | [Place, string[]];
};

function misplacements(): { found: MisplacementFinding[]; named: Element[] } {
  // shownBand is the runtime's own: what a container lets the user see of what it
  // holds, or nothing where it shows all of it. Imported rather than restated, so the
  // band a handoff is refused against and the band the page paints to cannot come
  // apart — and because `overflow` is one of three ways to draw nothing past an edge.
  const main = layoutBox();
  if (!main) return { found: [], named: [] };
  const styleOf = memo((el) => getComputedStyle(el));
  const rectOf = memo((el) => el.getBoundingClientRect());
  const visible = memo((el) => el.checkVisibility({ visibilityProperty: true }));
  const bandOf = memo((el) => shownBand(el));
  // The column belongs to the page. Visible Leaf chrome still has to fit it, but chrome
  // hidden with opacity or visibility has no box a user can lose. checkVisibility()
  // ignores both properties unless they are requested, so a hidden margin label would
  // look like compact-width overflow.
  const descendants = main.querySelectorAll("*");
  const pageBox = memo(
    (el) =>
      !uiInside(el, main) ||
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
  );
  // The shell the Layout's box stands in: `body`, `main`, or a page-level view holding it.
  const shell = main.parentElement ?? document.body;
  const shellStyle = styleOf(shell);
  // Inside the shell's border, scrollbar gutters and padding, which are in the shell's
  // own pixels, carried to the window's through any transform on the shell or around it.
  const { left: roomLeft, right: roomRight } = innerBox(shell, {
    left: shell.clientLeft + parseFloat(shellStyle.paddingLeft),
    top: shell.clientTop,
    right: shell.clientLeft + shell.clientWidth - parseFloat(shellStyle.paddingRight),
    bottom: shell.clientTop + shell.clientHeight,
  });
  const { isMarginContent, left, marginElements, right } = marginReading(
    main,
    roomLeft,
    roomRight,
    descendants,
    { styleOf, rectOf },
  );
  // Asked only of a box the page draws and those it stands in: the style of one in a
  // closed disclosure makes the browser lay out all the disclosure holds to answer
  // (`skipped`, runtime/shared/shadow-tree.js), again at every width.
  const isWide = memo(
    (el) => el.hasAttribute("data-lf-space") && breaksOut(styleOf(el)),
  );
  // A widget the registry declares wide is answered for out here, the way
  // absolutely-positioned margin content is: standing past the column is what it was
  // declared for. What still has to hold is the page's own box — the room the layout
  // measured is the column's leftover and the rail margin rows stand in, and an
  // exhibit over that edge is in the margin whether or not the window happened to
  // scroll for it. So the question is the same one, asked
  // against the wider bound: this gate renders at one viewport with no panel open, and
  // the user's window is free to be narrower than this one.
  // Both readings that hand a box to an ancestor ask shownBand, or a box inside a
  // container that clips without saying so in `overflow` is named for a spill it is
  // drawn nowhere near and left unnamed for the loss it did take, the walk at the foot
  // of this pass having gone straight past the container that cut it.
  // A fixed box answers for itself wherever it stands, as a badge pinned to the
  // window's corner across the column's edge does: it hangs off the window, so it can
  // never scroll the page sideways, and where it sits is the author's call.
  const pinned = (el: Element): boolean => styleOf(el).position === "fixed";
  const ancestorAnswered: (el: Element) => boolean = memo((el) => {
    if (el === main) return false;
    if (isMarginContent(el) || pinned(el)) return true;
    const band = bandOf(el);
    // A clip wholly inside the column answers for its contents. A clip whose
    // blank padding crosses the edge still owes the content drawn in that gutter.
    if (band && band.left >= left - 1 && band.right <= right + 1) return true;
    return el.parentElement ? ancestorAnswered(el.parentElement) : false;
  });
  const answeredFor = (el: Element): boolean =>
    isMarginContent(el) ||
    pinned(el) ||
    (el.parentElement ? ancestorAnswered(el.parentElement) : false);
  // The bound a descendant of a wide widget is held to. The column is the wrong one —
  // the room is exactly what the declaration granted, and prose rows would be
  // reported as standing out in the margin — but "answered for" is wrong too,
  // and wrong in the direction that costs: a child that paints past its own widget's
  // box does not grow that box, so exempting the subtree makes the widget's rect prove
  // something about itself alone.
  const insideWide: (el: Element) => Element | null = memo((el) => {
    const a = el.parentElement;
    if (!a || a === main) return null;
    return isWide(a) ? a : insideWide(a);
  });
  const draws = (el: Element): boolean => {
    const s = styleOf(el);
    return (
      s.backgroundImage !== "none" ||
      !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(s.backgroundColor) ||
      ["Top", "Right", "Bottom", "Left"].some(
        (side) =>
          parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 &&
          s.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none",
      )
    );
  };
  // How far a box stands past the band from `start` to `end`.
  const outside = (
    box: { left: number; right: number },
    start: number,
    end: number,
  ): number => Math.round(Math.max(box.right - end, start - box.left));
  // Unpainted padding can hold an outward focus ring without putting content in the
  // margin. Read the content box in that case, including direct text whose indent
  // may carry it back into the padding. Descendant elements get their own readings.
  const contentBounds = (
    el: Element,
    box: DOMRectReadOnly,
  ): { left: number; right: number } => {
    const s = getComputedStyle(el);
    if (draws(el) || s.boxShadow !== "none") return box;
    if (!parseFloat(s.paddingLeft) && !parseFloat(s.paddingRight)) return box;
    // In from the border box's edges, which an inline box has where it has no client box.
    const frame = elementBorderFrame(el, box);
    const content =
      frame &&
      innerBox(el, {
        left: parseFloat(s.borderLeftWidth) + parseFloat(s.paddingLeft),
        top: 0,
        right:
          frame.width - parseFloat(s.borderRightWidth) - parseFloat(s.paddingRight),
        bottom: frame.height,
      });
    if (!content) return box;
    let { left, right } = content;
    const range = document.createRange();
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        left = Math.min(left, rect.left);
        right = Math.max(right, rect.right);
      }
    }
    return { left, right };
  };
  const over = new Map<Element, [number, boolean, Element | null]>();
  for (const el of descendants) {
    if (!pageBox(el) || !visible(el)) continue;
    const wide = isWide(el);
    // A wide widget is asked whatever it stands in, where everything else is excused
    // by a scroll container above it. The excuse is about the column — a box inside a
    // scroller is drawn only as far as the scroller reaches, so it cannot spill onto
    // the page — and a wide widget's question is a different one: it is measured
    // against the room the page has.
    if (!wide && answeredFor(el)) continue;
    const b = rectOf(el);
    if (b.width < 1) continue;
    const host = wide ? null : insideWide(el);
    const bound = host ? rectOf(host) : undefined;
    let past =
      wide || host
        ? outside(b, bound?.left ?? roomLeft, bound?.right ?? roomRight)
        : outside(b, left, right);
    if (past > 1 && !wide && !host) {
      // Only the part drawn through ancestor clips can occupy the column's margin.
      // A clip extended by blank padding still contains its off-screen content.
      let { left: visibleLeft, right: visibleRight } = contentBounds(el, b);
      let ancestor: Element | null = el.parentElement;
      for (; ancestor && ancestor !== main; ancestor = ancestor.parentElement) {
        const band = bandOf(ancestor);
        if (!band) continue;
        visibleLeft = Math.max(visibleLeft, band.left);
        visibleRight = Math.min(visibleRight, band.right);
      }
      past =
        visibleRight <= visibleLeft
          ? 0
          : outside({ left: visibleLeft, right: visibleRight }, left, right);
    }
    if (past > 1) over.set(el, [past, wide, host]);
  }
  // A flex or grid item is by default no narrower than its content's minimum
  // (`min-width: auto`), so a table or a box that scrolls sideways widens the item, and
  // the page, as far as its content asks. The finding names the kind of item whose
  // minimum is still `auto`, so its words can offer `min-width: 0` first. Where that
  // isn't what holds the item out, as in a fixed track or beside a sibling that pushed
  // it, the next check reports it again and the other remedies still stand.
  const asItem = (el: Element): { item?: string } => {
    const display = el.parentElement ? getComputedStyle(el.parentElement).display : "";
    const item = ["flex", "grid"].find((kind) => display.includes(kind));
    return item && getComputedStyle(el).minInlineSize === "auto" ? { item } : {};
  };
  const boxKind = (el: Element): { kind?: "inline" | "svg-child" } => {
    if (isSVG(el)) return el.ownerSVGElement ? { kind: "svg-child" } : {};
    return getComputedStyle(el).display === "inline" && !el.matches(DRAWING)
      ? { kind: "inline" }
      : {};
  };
  // Each finding is a record (`../findings.ts`) carrying its element's place
  // (locate.ts) beside its code, so a reader that takes this pass at several widths
  // (the gate's sweep) can tell one fault met again from a new one by those two,
  // whatever pixel count the width gives it.
  const found: MisplacementFinding[] = [];
  const overflowing: Element[] = [];
  const report = (el: Element, code: string, values: Misplacement): void => {
    found.push({ code, at: at(el), place: place(el), ...values });
    if ("past" in values) overflowing.push(el);
  };
  // A box the page's source didn't write is a module's, so the remedy for it is the
  // package's (`built`): the page's own scroll class names the page's boxes only. With
  // no version source to read, every box counts as the page's.
  const served = servedElements();
  const built = (el: Element): { built?: boolean } =>
    served.size && el !== pageScroller && !served.has(el) ? { built: true } : {};
  for (const [el, [past, wide, host]] of over) {
    if ([...over.keys()].some((other) => other !== el && other.contains(el))) continue;
    if (host) report(el, "outside-part", { past, host: at(host), ...built(el) });
    else if (!wide)
      report(el, "past-column", { past, ...asItem(el), ...boxKind(el), ...built(el) });
    else report(el, "past-room", { past, ...built(el) });
  }
  // Authored furniture may occupy room outside its parent, as an absolutely
  // positioned label does. Report a wide exhibit that crosses that occupied room.
  // Blocks in the document's native flow own their boxes; this reading covers only
  // furniture `marginReading` finds outside the column.
  for (const el of main.querySelectorAll("[data-lf-space]")) {
    if (!visible(el) || !isWide(el)) continue;
    const b = rectOf(el);
    const hit = marginElements.find((r) => {
      if (el.contains(r) || r.contains(el)) return false;
      const c = rectOf(r);
      return (
        b.left < c.right - 1 &&
        b.right > c.left + 1 &&
        b.top < c.bottom - 1 &&
        b.bottom > c.top + 1
      );
    });
    if (hit) report(el, "over-margin", { marginContent: at(hit) });
  }
  // The other half of excusing margin content: an excuse is only good if the user can
  // see the thing. Both readings above hand a box to something else to answer for —
  // the margin it was placed in, the container that took its overflow — and the
  // second is worth exactly what the user can tell from that container. A scroller
  // answers for what ran out of it on the side it scrolls toward, scrollLeft running
  // from zero to the overflow and never the other way. A box that marks where it cut
  // answers for the rest, the mark being what says there is a rest. And a box that
  // only clips answers for nothing at all: what leaves an option group, a board or a
  // table is drawn nowhere and said nowhere either, and every other reading here
  // calls such a page well — checkVisibility() is true of a clipped box, so screen
  // and print agree, and the copy withholds the clip and shows the words the live
  // page dropped. The user is the only party who loses them, which is why the
  // question is asked here, where the excuse was granted.
  //
  // Every box and not floats alone. A float is how margin content reaches the margin,
  // but the rule is about the excuse, and a container grants that to whatever stands
  // inside it. Held to floats it would let a question through: a row-form option 30px
  // wider than the group holding it carries every mark on it past the clip, leaving a
  // decision with no box to tick.
  //
  // Across the page, box by box, which names the one box a container lost. Down the
  // page, and the words a box holds itself, are its content's reading after this loop.
  //
  // What a clip can take from the user is words, a control or a drawing. A wordless box
  // past one is drawn so, as a bar filled by sliding it or a tint run out to an edge is,
  // and a picture the edge crosses is cropped. A line of words, a control or a declared
  // drawing (--lf-drawing) that the edge crosses is lost. What lies wholly past the edge
  // may be lost or may wait for a control to bring it in, as a carousel's next slide
  // does. Nothing here can tell which, so it is named only as hidden at first. Each is
  // followed out through every clip around it (`followOut`), since a cell or a slide that
  // clips its own words says nothing of the box that hides the cell.
  //
  // The nearest container and no further, because past it what an outer box sees is
  // that container's own edges, and the container answers the same question on its
  // own turn of the loop. The root scrollport is also where a float carried off the
  // leading edge of the window is named — the sideways reading, which reads how far
  // the page scrolls, cannot see one. Wholly inside, because a box half
  // in the clip is half unreadable: the group above leaves 7px of a 192px note
  // showing, which is nothing an "overlaps at all" reading would have objected to.
  // A box's blank padding is no loss, so what is asked is where its content stands.
  const windowScrolls = !windowHides();
  const scrolls = (box: Element, s: CSSStyleDeclaration): boolean =>
    box.scrollWidth > box.clientWidth &&
    (box === pageScroller ? windowScrolls : userScrollport(s.overflowX));
  const lost = new Map<Element, [number, Element]>();
  // Up the containing blocks rather than the markup, since those are the boxes that
  // hold this one: an absolutely-placed box hangs off the nearest ancestor that
  // establishes one, and a static box it happens to be written inside clips it not at
  // all. offsetParent names that ancestor. Its own definition says positioned
  // ancestors, which reads as a gap — transform, filter, will-change, contain and
  // content-visibility each establish a containing block too — but Chrome returns
  // those as well, agreeing with where the box lands, so the property list a reader
  // reaches for here is already in the one call. A fixed box hangs off none of them.
  const holder = (el: Element): Element | null => {
    const s = styleOf(el);
    return s.position === "absolute"
      ? el instanceof HTMLElement
        ? el.offsetParent
        : null
      : s.position === "fixed"
        ? null
        : el.parentElement;
  };
  const nearestClip: (el: Element) => [Element, Box] | null = memo((el) => {
    const a = holder(el);
    if (!a) return null;
    const band = bandOf(a);
    return band ? [a, band] : nearestClip(a);
  });
  // The lines, controls and drawings each clip's edge crosses, and what each hides whole.
  const crossed: { holder: Element; by: Element; beside: boolean; below: boolean }[] =
    [];
  const hiddenIn = new Map<Element, Set<string>>();
  // What of the span from `low` to `high` a clip showing `start` to `end` lets through,
  // and how much it cuts. A box the user scrolls brings in all but what lies before its
  // start, asked from scroll position zero by `gone`, how far it has scrolled, since where
  // it stands while the gate reads it says nothing of where its content ends.
  const through = (
    [low, high]: Span,
    [start, end]: Span,
    user: boolean,
    gone: number,
    rtl = false,
  ): [Span, number] => {
    const before = start - low - (user ? gone : 0);
    const after = high - end + (user ? gone : 0);
    const past = user ? (rtl ? after : before) : Math.max(before, after);
    return user && past <= 1
      ? [[start, end], 0]
      : [[Math.max(low, start), Math.min(high, end)], past];
  };
  const throughAcross = ([a, band]: [Element, Box], span: Span): [Span, number] => {
    const s = styleOf(a);
    return through(
      span,
      [band.left, band.right],
      scrolls(a, s),
      a.scrollLeft,
      s.direction === "rtl",
    );
  };
  const followOut = (
    box: DOMRect,
    holder: Element,
    from: ReturnType<typeof nearestClip>,
    name: string,
    picture = false,
  ): void => {
    let x: Span = [box.left, box.right];
    let y: Span = [box.top, box.bottom];
    for (let over = from; over; over = nearestClip(over[0])) {
      const [by, band] = over;
      const s = styleOf(by);
      const root = by === pageScroller;
      // A box that shows nothing, and a drawing's viewport, answer for what they hold.
      if (!root && (by.clientWidth < 2 || by.clientHeight < 2)) return;
      if (s.getPropertyValue("--lf-drawing").trim() === "1") return;
      const axes = root ? { x: true, y: false } : clippingAxes(s);
      let [beside, below] = [0, 0];
      if (axes.x) [x, beside] = throughAcross(over, x);
      if (axes.y)
        [y, below] = through(
          y,
          [band.top, band.bottom],
          by.scrollHeight > by.clientHeight && userScrollport(s.overflowY),
          by.scrollTop,
        );
      // Less than a pixel is a rounding, as of slides a third of their box wide each.
      const [goneAcross, goneDown] = [x, y].map(([low, high]) => high - low < 1);
      if (goneAcross || goneDown) {
        // An ellipsis and a line clamp mark what they cut, each on its own axis.
        if (goneAcross ? s.textOverflow !== "clip" : s.webkitLineClamp !== "none")
          return;
        const names = hiddenIn.get(by) ?? new Set();
        hiddenIn.set(by, names.add(name));
        return;
      }
      if (!picture && (beside > 1 || below > 1))
        crossed.push({ holder, by, beside: beside > 1, below: below > 1 });
    }
  };
  for (const root of openRoots(main)) {
    const walk = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const holder = node instanceof Element ? node : renderedParent(node);
      if (!holder || !pageBox(holder) || !visible(holder)) continue;
      if (node instanceof Text) {
        const words = node.data.trim().replace(/\s+/g, " ");
        if (!words || holder.closest("svg") || holder.matches(TEXT_BOX)) continue;
        const band = bandOf(holder);
        const from = band ? ([holder, band] as [Element, Box]) : nearestClip(holder);
        if (!from) continue;
        // Chromium gives a newline a box with no width.
        const lines = contentsRects(node).filter(hasArea);
        const name = lines.length > 1 ? `a line of ${at(holder)}` : words.slice(0, 40);
        for (const line of lines) followOut(line, holder, from, name);
      } else if (holder.parentElement?.closest("svg")) continue;
      else if (
        holder.matches("button, input, select, textarea") ||
        styleOf(holder).getPropertyValue("--lf-drawing").trim() === "1"
      )
        followOut(rectOf(holder), holder, nearestClip(holder), at(holder));
      else if (holder.matches(DRAWING))
        followOut(rectOf(holder), holder, nearestClip(holder), at(holder), true);
    }
  }
  for (const el of descendants) {
    if (!pageBox(el) || !visible(el)) continue;
    // A drawing owns its internal coordinates: SVG clips foreignObject and diagram
    // labels, while an HTML drawing can pan time cells or zoom image pixels through
    // its viewport. --lf-drawing: 1 declares that viewport. The inherited value on
    // the parent excludes its descendants, leaving the viewport's own box and its
    // siblings accountable. Words and offered controls still answer their separate
    // reachability readings; declaring a drawing does not make a lost press reachable.
    if (
      el.closest("svg") ||
      styleOf(el.parentElement!).getPropertyValue("--lf-drawing").trim() === "1"
    )
      continue;
    const b = rectOf(el);
    if (b.width < 1) continue;
    const clip = nearestClip(el);
    if (!clip) continue;
    const [a] = clip;
    const s = styleOf(a);
    // text-overflow is the mark, declared in the rule that does the cutting, the
    // way --lf-block-frame is declared where the frame is drawn. The box itself still
    // answers here on its own turn.
    if (s.textOverflow !== "clip") continue;
    const pastClip = ({ left, right }: { left: number; right: number }): number =>
      Math.round(throughAcross(clip, [left, right])[1]);
    if (pastClip(b) <= 1) continue;
    const past = pastClip(contentBounds(el, b));
    if (past <= 1) continue;
    if (crossed.some((c) => c.beside && c.by === a && renderedUnder(c.holder, el)))
      lost.set(el, [past, a]);
  }
  for (const [el, [past, a]] of lost) {
    // Out of the same container, because that is what makes the outer box's report
    // the inner one's too. Suppressing on containment alone let a box lost 3px out
    // of one container hide the one hung off it and lost 400px out of another.
    if ([...lost].some(([o, [, its]]) => o !== el && its === a && o.contains(el)))
      continue;
    report(el, "clipped-out", { past, container: at(a) });
  }
  // And what a box cuts off of its own content, on an axis it neither scrolls nor
  // marks, read from its scroll extent: lines and words have no box of their own for
  // the loop above to measure, and a box's height is where a page most often cuts them.
  // The theme scrolls a <pre> or table sideways only, so one given just a max-height
  // clips every line past it, and the reader sees a log end where it doesn't. Read down
  // as well as across, rather than taking a box cut off below as cut on purpose: what
  // cuts on purpose says so. A scrollable block scrolls (data-scrollable); a closed disclosure
  // skips its content, which checkVisibility() reads; a line clamp and text-overflow
  // mark the cut on the axis each marks; and a box under two pixels either way shows
  // nothing to cut from: a hidden tab, size-contained to no height, and the words a
  // page clips to a pixel for whoever is listening. A drawing's viewport (--lf-drawing)
  // frames its own coordinates, as a screenshot frames its crop. A cut shorter than
  // half a line hides no line or word, only the overhang of a tight line box. A text
  // box scrolls to its caret. Across, the loop above already named the box a container
  // lost, so the container's own reading adds only what no box of it carried, such as a
  // run of words that does not wrap.
  const named = new Set([...lost.values()].map(([, a]) => a));
  for (const el of descendants) {
    if (!pageBox(el) || !visible(el) || el.matches(TEXT_BOX)) continue;
    const s = styleOf(el);
    if (el.closest("svg") || s.getPropertyValue("--lf-drawing").trim() === "1")
      continue;
    const sealed = sealedAxes(s);
    if (!sealed.across && !sealed.down) continue;
    if (el.clientWidth < 2 || el.clientHeight < 2) continue;
    const line = parseFloat(s.lineHeight) || 1.2 * parseFloat(s.fontSize);
    const cut = (extent: number, room: number): number =>
      extent - room >= line / 2 ? Math.round(extent - room) : 0;
    const across =
      sealed.across && s.textOverflow === "clip" && !named.has(el)
        ? cut(el.scrollWidth, el.clientWidth)
        : 0;
    const down =
      sealed.down && s.webkitLineClamp === "none"
        ? cut(el.scrollHeight, el.clientHeight)
        : 0;
    if (!across && !down) continue;
    const lostHere = {
      // Across, only the words the box holds itself, which no box of it carried.
      across: crossed.some((c) => c.by === el && c.beside && c.holder === el)
        ? across
        : 0,
      down: crossed.some((c) => c.by === el && c.below) ? down : 0,
    };
    if (lostHere.across || lostHere.down)
      report(el, "clipped-content", { ...lostHere, ...built(el) });
  }
  // Its content is part of its place, so each run of widths names what those widths hide.
  for (const [clip, names] of hiddenIn) {
    const content = [...names];
    const code = "hidden-at-first";
    found.push({ code, at: at(clip), place: [place(clip), content], content });
  }
  // One finding per fault where two elements share a name, as their words would be.
  const seen = new Set<string>();
  const distinct = found.filter(({ place: _place, ...finding }) => {
    const key = JSON.stringify(finding);
    return !seen.has(key) && seen.add(key);
  });
  return { found: distinct, named: overflowing };
}
