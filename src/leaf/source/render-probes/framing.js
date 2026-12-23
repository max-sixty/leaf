import { declarationFor, inChrome, servedElements } from "/runtime/check-api.js";
import { builtIn, upFrom } from "/runtime/lib/shadow-tree.js";
import { at, unique } from "./locate.js";
import { openRoots } from "./open-roots.js";

const generated = ".lf-ui, [data-lf-gen]";
/** @param {Element | null} el */
const declared = (el) =>
  el !== null && (declarationFor(el) !== undefined || customElements.get(el.localName));
/** @param {CSSStyleDeclaration} style */
const frames = (style) =>
  ["1", "trim"].includes(style.getPropertyValue("--lf-block-frame").trim());

// Markup containers keep the page's boxes; member containers keep only declared
// member hosts. Their other descendants are implementation layout. Generated
// apparatus stays module-owned in either case, including across a shadow host.
/** @param {Element} el */
const moduleOwnsBox = (el) => {
  for (
    let child = el, parent = upFrom(child);
    parent && parent.localName !== "body";
    child = parent, parent = upFrom(parent)
  ) {
    if (!declared(parent)) continue;
    const content = declarationFor(parent)?.content;
    if (content === "markup") return false;
    return (
      content !== "members" ||
      !(declarationFor(child)?.owners || []).includes(parent.localName)
    );
  }
  return false;
};

// Whether the widget nearest around an element draws a box of its own for what it holds.
// One that draws none (`flow`), such as a group, leaves its blocks in the page's flow.
/** @param {Element | null} el */
const inWidgetBox = (el) => {
  for (let at = el; at && at.localName !== "body"; at = upFrom(at))
    if (declared(at)) return !at.hasAttribute("data-lf-flow");
  return false;
};

// A box that draws an inset and shows a different one. A child's outer margin normally
// collapses through its parent and is spent between blocks; where the parent draws
// something at that edge, or holds a formatting context of its own, it cannot get out
// and is painted as the parent's inset instead. So the number a stylesheet states is
// not the number a user sees, and which of the two they get depends on what the author
// wrote inside: a card ending in a sentence shows the inset its stylesheet states, and
// the same card ending in a paragraph shows more. base.css states the trim and a box
// opts in where it draws the frame (`--lf-block-frame`); this is what says when one
// hasn't.
//
// It is a reading of the rendered page because nothing else can be. The trim is a style
// query, the frame is a declaration in whichever layer drew the box, and a project overlays
// its own theme over leaf's — so which rule won, and whether the child that ended up at the
// edge is the one the stylesheet's author had in mind, are facts only the browser holds. A
// lint over the CSS would be reading the declarations and not the result.
//
// A content box that holds draws its frame by holding, since the box ends where it
// does. The document shell's padding instead spaces content from the viewport: Leaf's
// head room and the author's page gutters do not make paragraph margins wrong.
// Only a border or an explicit frame declaration makes html/body a content frame.
//
// Two exclusions, both about what a margin means where it stands. A flex or grid
// container collapses no margin anywhere, so a margin on an item at its edge is a
// placement rather than room that could not get out. And an edge whose box
// is a generated one (a pseudo-element, a label a module draws, an injected control) is
// the layer's own paint, stated in the same rule as the frame: what the trim looks for
// is the first and last block the page itself put there, so this looks for the same,
// and a card's absolutely-positioned pick mark is not the thing under its last
// paragraph.
//
export function trappedMargins() {
  // Which document each box is in is openRoots', imported rather than restated: the
  // runtime's layer holds shadow roots of its own, and a `closest` written out here
  // stops at the first of them and calls what it finds the page's.
  const px = (/** @type {string} */ v) => parseFloat(v) || 0;
  // The platform's own answer to "does a child's margin reach my edge, and can it get
  // past it": a box that establishes a formatting context keeps every margin inside.
  const holds = (/** @type {CSSStyleDeclaration} */ s) =>
    s.display === "flow-root" ||
    s.display === "inline-block" ||
    s.display.startsWith("table") ||
    s.overflow !== "visible" ||
    s.float !== "none" ||
    s.position === "absolute" ||
    s.position === "fixed" ||
    s.contain.includes("layout") ||
    s.contain.includes("paint");
  // The page's own boxes in this box's flow, in order. Out-of-flow children are not in
  // it, a floated one spends its margins rather than reserving them, a generated one is
  // the layer's paint, and a boxless child hands its own children to the flow.
  /** @typedef {{node: Element, s: CSSStyleDeclaration, contents?: string[]} | {node?: never, s?: never, contents?: string[]}} FlowItem */
  /** @typedef {{margin: number, child: string, through: string[]}} EdgeMargin */
  /** @param {Element} el @returns {FlowItem[]} */
  const flow = (el) => {
    /** @type {FlowItem[]} */
    const out = [];
    for (const node of el.childNodes) {
      if (node instanceof Text) {
        if (node.data.trim()) out.push({});
        continue;
      }
      if (!(node instanceof Element)) continue;
      const s = getComputedStyle(node);
      if (s.display === "none" || node.hasAttribute("hidden")) continue;
      if (s.position === "absolute" || s.position === "fixed") continue;
      if (s.float !== "none") continue;
      if (s.display === "contents") {
        for (const child of flow(node))
          out.push({
            ...child,
            contents: [node.tagName.toLowerCase(), ...(child.contents || [])],
          });
        continue;
      }
      if (node.matches(generated)) {
        out.push({});
        continue;
      }
      out.push({ node, s });
    }
    return out;
  };
  // Follow an edge only through boxes whose children's margins can collapse through
  // them, which is where a margin inside the frame reaches the frame's edge. The shared
  // trim follows every edge child, so a margin found on this path means the frame
  // itself has not declared (or something overrides the trim).
  /** @param {FlowItem | undefined} kid @param {"above" | "below"} edge @param {string[]} [through] @returns {EdgeMargin | null} */
  const edgeMargin = (kid, edge, through = []) => {
    if (!kid?.node) return null;
    const path = [...through, ...(kid.contents || [])];
    const side = edge === "above" ? "Top" : "Bottom";
    const end = edge === "above" ? "Start" : "End";
    const own = px(kid.s.getPropertyValue(`margin-block-${end.toLowerCase()}`));
    let deeper = null;
    const s = kid.s;
    if (
      !holds(s) &&
      s.containerType === "normal" &&
      !s.display.startsWith("inline") &&
      !s.display.includes("flex") &&
      !s.display.includes("grid") &&
      !px(s.getPropertyValue(`padding-${side.toLowerCase()}`)) &&
      !px(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) &&
      getComputedStyle(kid.node, edge === "above" ? "::before" : "::after").content ===
        "none"
    ) {
      const kids = flow(kid.node);
      if (kids.length) {
        deeper = edgeMargin(edge === "above" ? kids[0] : kids[kids.length - 1], edge, [
          ...path,
          kid.node.tagName.toLowerCase(),
        ]);
      }
    }
    return own >= (deeper?.margin || 0)
      ? { margin: own, child: kid.node.tagName.toLowerCase(), through: path }
      : deeper;
  };
  const found = [];
  for (const root of openRoots(document))
    for (const el of root.querySelectorAll("*")) {
      const s = getComputedStyle(el);
      if (s.display === "none" || s.display === "contents" || el.closest("[hidden]"))
        continue;
      // An inline box lays no vertical margin out, so it traps nothing.
      if (s.display.startsWith("inline") && s.display !== "inline-block") continue;
      if (s.display.includes("flex") || s.display.includes("grid")) continue;
      const kids = flow(el);
      if (!kids.length) continue;
      /** @type {["above" | "below", "Top" | "Bottom", FlowItem | undefined, string][]} */
      const edges = [
        ["above", "Top", kids[0], "::before"],
        ["below", "Bottom", kids[kids.length - 1], "::after"],
      ];
      for (const [edge, side, kid, pseudo] of edges) {
        if (!kid?.node) continue;
        if (getComputedStyle(el, pseudo).content !== "none") continue;
        const drawn =
          px(s.getPropertyValue(`padding-${side.toLowerCase()}`)) +
          px(s.getPropertyValue(`border-${side.toLowerCase()}-width`));
        const shell = el === document.documentElement || el === document.body;
        if (
          shell &&
          !px(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) &&
          !frames(s)
        )
          continue;
        if (!drawn && !holds(s)) continue;
        const leak = edgeMargin(kid, edge);
        if (leak && leak.margin > 0.5)
          found.push({
            at: at(el),
            tag: el.tagName.toLowerCase(),
            id: builtIn(el, "id") || null,
            cls: el.classList[0] || null,
            edge,
            drawn,
            margin: leak.margin,
            child: leak.child,
            through: leak.through,
            frameDeclared: frames(s),
            chrome: inChrome(el),
          });
      }
    }
  return found;
}

// The items a flex or grid box lays out: its children the page put there and the box
// places, which leaves out what is not drawn, what is out of flow, and the layer's own
// generated boxes. The arrangement reading (layout.js) counts the same items.
/** @param {Element} box */
export const laidOutItems = (box) =>
  [...builtIn(box, "children")].filter((child) => {
    if (child.matches(generated)) return false;
    const c = getComputedStyle(child);
    return c.display !== "none" && c.position !== "absolute" && c.position !== "fixed";
  });

// A frame's trim can split a row either at a box declaring the frame itself or where
// its edge passes through a wrapper: one item's margin goes and those beside it stay.
// A stylesheet cannot ask a box for its display, so a flex or grid box declares
// --lf-holds-edge: 1 (base.css) to hold either route. This names the actual split when
// it hasn't; unequal margins outside a frame's trim remain the author's placement.
// Items are in one row when their margin boxes start (or end) on the same line.
export function splitEdges() {
  const px = (/** @type {string} */ v) => parseFloat(v) || 0;
  const found = [];
  for (const root of openRoots(document))
    for (const el of root.querySelectorAll("*")) {
      const s = getComputedStyle(el);
      if (!s.display.includes("flex") && !s.display.includes("grid")) continue;
      if (el.closest("[hidden]")) continue;
      if (s.getPropertyValue("--lf-holds-edge").trim() === "1") continue;
      const items = laidOutItems(el);
      if (items.length < 2) continue;
      /** @typedef {{edge: string, token: string, prop: "marginBlockStart" | "marginBlockEnd", item: Element, line: (box: DOMRectReadOnly, margin: number) => number}} ItemEdge */
      const edges = [
        ...items.slice(0, 1).map(
          /** @returns {ItemEdge} */ (item) => ({
            edge: "above",
            token: "--lf-frame-start",
            prop: "marginBlockStart",
            item,
            line: (b, m) => b.top - m,
          }),
        ),
        ...items.slice(-1).map(
          /** @returns {ItemEdge} */ (item) => ({
            edge: "below",
            token: "--lf-frame-end",
            prop: "marginBlockEnd",
            item,
            line: (b, m) => b.bottom + m,
          }),
        ),
      ];
      for (const { edge, token, prop, item, line } of edges) {
        if (!frames(s) && s.getPropertyValue(token).trim() !== "1") continue;
        const own = px(getComputedStyle(item)[prop]);
        if (own > 0.5) continue;
        const edgeLine = line(item.getBoundingClientRect(), own);
        const beside = items
          .filter((other) => other !== item)
          .map((other) => {
            const m = px(getComputedStyle(other)[prop]);
            return { m, at: line(other.getBoundingClientRect(), m) };
          })
          .find(({ m, at: other }) => m > 0.5 && Math.abs(other - edgeLine) < 2);
        if (beside)
          found.push({
            at: at(el),
            tag: el.tagName.toLowerCase(),
            id: builtIn(el, "id") || null,
            cls: el.classList[0] || null,
            edge,
            margin: beside.m,
            chrome: inChrome(el),
          });
      }
    }
  return found;
}

// The runtime's own apparatus standing among the elements the page wrote. A page's rules
// read its structure: which child is first, last, or only, and what an `h2 + p` rule
// finds next. An element the runtime adds beside the page's own changes those answers for
// as long as it stands, so the page's own rules restyle and move its content, which
// nothing Leaf draws may do (browser/AGENTS.md, "The page holds still under the user's aim"). What the runtime
// says about an element stands in the chrome instead (features/details-shelf.js).
//
// The page's own elements are the document tree under `body`, excluding Leaf's own surfaces.
// A widget's own children are its module's to arrange, whether the layer declares it or
// the page defines it, and so is everything inside one whose content is not the page's
// markup or members; inside those containers, the page's elements are the page's again.
// A box the module draws straight under the widget to hold its children, such as a
// deck's drawing, stands for the widget itself, so its children are the module's too.
// A box a module builds inside the page's markup, such as a playground's bar of actions,
// is the module's too: apparatus counts only where an element the page's source wrote
// stands beside it, since only those siblings' rules change.
// Content generated inside a widget's own box (`data-lf-gen` without `.lf-ui`), such as the
// column a table gains for its answers, is what the author put the widget there to draw,
// and its instructions say where it goes. Leaf's chrome (`.lf-ui`) beside the page's
// elements still counts there, and so does generated content whose nearest widget draws no
// box, such as a group, since the blocks there are in the page's flow.
// An inline box's children are its run of words, where the question is not which block
// comes first or next, so a code block's highlighting or the mark ending a link's words
// is not this.
export function apparatusAmongAuthored() {
  const found = [];
  // An element the page wrote stays the page's, whatever words a module fills it with.
  const served = servedElements();
  /** @type {NodeListOf<Element & {parentElement: HTMLElement}>} */
  const elements = document.querySelectorAll(`body :is(${generated})`);
  for (const el of elements) {
    const parent = el.parentElement;
    if (
      served.has(el) ||
      (!el.matches(".lf-ui") && inWidgetBox(parent)) ||
      (served.size &&
        ![...builtIn(parent, "children")].some((s) => s !== el && served.has(s))) ||
      parent.closest(generated) ||
      inChrome(parent) ||
      declared(parent) ||
      (served.size && !served.has(parent) && declared(upFrom(parent))) ||
      moduleOwnsBox(parent)
    )
      continue;
    if (getComputedStyle(parent).display === "inline") continue;
    found.push({ code: "apparatus-among-authored", at: at(el), parent: at(parent) });
  }
  return unique(found);
}
