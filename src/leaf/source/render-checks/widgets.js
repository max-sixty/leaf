import {
  ADDRESSABLE,
  inChrome,
  isPagePaint,
  opensElsewhere,
  readPageSource,
  textNodesUnder,
  upgrades,
  commandDeclarationsWithin,
  commandRoutes,
  commandsUnread,
  readAtom,
  drawsAbsentParts,
  pageDocument,
  inPage,
  TEXT_BOX,
  userScrollport,
  visualPartProblems,
  visualParts,
} from "/runtime/check-api.js";
import { upFrom } from "/runtime/lib/shadow-tree.js";
import { at as locate } from "./locate.js";
import { openRoots } from "./open-roots.js";

const PAINT_PROBE = "--_leaf-render-paint-value";
/** @param {HTMLElement | SVGElement} element @param {string} property @param {string} value */
const validPaint = (element, property, value) => {
  const hadStyle = element.hasAttribute("style");
  const prior = element.style.getPropertyValue(PAINT_PROBE);
  const priority = element.style.getPropertyPriority(PAINT_PROBE);
  try {
    element.style.setProperty(PAINT_PROBE, value);
    const resolved = getComputedStyle(element).getPropertyValue(PAINT_PROBE).trim();
    return resolved !== "" && CSS.supports(property, resolved);
  } finally {
    if (prior) element.style.setProperty(PAINT_PROBE, prior, priority);
    else element.style.removeProperty(PAINT_PROBE);
    if (!hadStyle && !element.getAttribute("style")) element.removeAttribute("style");
  }
};

/** @param {Element} element */
const renderedAt = (element) => {
  const ancestors = [];
  /** @type {Element | null} */
  let current = element;
  for (; current;) {
    ancestors.push(current);
    current = upFrom(current);
  }
  const owner =
    ancestors.find((el) => el.matches(ADDRESSABLE) && el.localName.includes("-")) ??
    ancestors.find((el) => el.matches(ADDRESSABLE)) ??
    element;
  return {
    at: locate(owner),
    part:
      ancestors.find((el) => el.hasAttribute("data-id"))?.getAttribute("data-id") ?? "",
  };
};

// A generated SVG crosses two boundaries before its paint reaches the user: a widget
// turns authored data into attributes, then the page's cascade resolves their custom
// properties. Resolve each value through a temporary custom property in the element's
// live cascade, then let the browser validate the resulting tokens for that property.
export function invalidPaints() {
  if (!pageDocument()) return [];
  const properties = [
    "color",
    "fill",
    "flood-color",
    "lighting-color",
    "stop-color",
    "stroke",
  ];
  const found = [];
  /** @param {Element} element @returns {element is SVGElement} */
  const svgElement = (element) => element.namespaceURI === "http://www.w3.org/2000/svg";
  for (const root of openRoots(document))
    for (const element of root.querySelectorAll(
      "[color], [fill], [flood-color], [lighting-color], [stop-color], [stroke], [style]",
    )) {
      if (!svgElement(element)) continue;
      for (const property of properties) {
        const value =
          element.style.getPropertyValue(property).trim() ||
          element.getAttribute(property)?.trim();
        if (!value || !/\bvar\(/i.test(value) || validPaint(element, property, value))
          continue;
        found.push({
          code: "invalid-paint",
          ...renderedAt(element),
          element: element.localName,
          property,
          value,
        });
      }
    }
  return found;
}

// A widget this page uses whose module never defined its element. The page's own
// occurrences are the population, because a page imports the modules its markup asks for
// and no others (records/widget-loader.js) — asked of the whole declared vocabulary this reports
// every tag the page simply does not contain. `document`, not the page, so a widget in
// an agent's reply answers here too. That a declared module exists at all is a layer
// fact and `package check` holds it; this is the page's half.
/** @param {readonly string[]} modules the tags a module upgrades */
export const missingUpgrades = (modules) =>
  modules.filter((tag) => document.querySelector(tag) && !customElements.get(tag));
// state/visual-parts.js reads each declaration, so a part the gate accepts is one the page
// can anchor and travel to.
/** @param {Readonly<Record<string, import("../../../../browser/types/contract.js").WidgetDeclaration>>} declarations */
export const invalidVisualProviders = (declarations) =>
  Object.entries(declarations)
    .filter(([, entry]) => entry.visual)
    .flatMap(([tag, entry]) =>
      [...document.querySelectorAll(tag)].map((el) => ({
        code: "visual-parts",
        at: locate(el),
        problems: visualPartProblems(el, entry.visual),
      })),
    )
    .filter((instance) => instance.problems.length);

// What each visual in the page draws now, by the visual's id (`render_reading.py`):
// `parts`, the parts it offers a thread, which `leaf page state` lists, and `whole`,
// whether the page puts a thread on a part the visual didn't draw on the whole visual
// (`drawsAbsentParts`) rather than nowhere. `leaf thread create --part` reads both to
// refuse a part the page would show nowhere. The parts are those the page's picker
// offers (`visualParts`), so a visual that admits none lists none. A visual with no id
// can't be named, so it is left out.
/** @param {Readonly<Record<string, import("../../../../browser/types/contract.js").WidgetDeclaration>>} declarations */
export const drawnVisuals = (declarations) =>
  Object.fromEntries(
    Object.entries(declarations)
      .filter(([, entry]) => entry.visual)
      .flatMap(([tag]) => [...document.querySelectorAll(`${tag}[id]`)])
      .filter(inPage)
      .map((el) => [
        el.id,
        {
          parts: visualParts(el).map(({ id, label }) => ({ id, label })),
          whole: drawsAbsentParts(el),
        },
      ]),
  );

// Attributes on a widget that its entry never declared. The schema is the
// whole of the author's namespace, and the static lint holds an authored document to
// it. Composition closes it with `additionalProperties: false` unless the entry gives
// its own; an entry that opens its schema admits attributes it doesn't name, so this
// check skips it. What no source reading can see is the
// other writer: a module, which upgrades the element and may leave anything it likes on
// it. So a module writes in that namespace only where the registry declares the
// attribute as a verb's record form (`selected`, `status`), which is what makes the write
// a statement the log's fold, the state gate and construction-linked inspection can all read.
// Everything else it needs to mark goes where the module's own words go — the chrome it
// built, in the platform's vocabulary (aria-*, role, hidden, tabindex) or under data-*,
// which is the layer's and a widget's alike.
//
// A record of a verb only a thread can post (no version carries a thread's markup, so
// none could honor it) or of which way this tab last left a disclosure (which no
// version carries at all) has no consumer. It is advice for the module's author: an
// attribute that changes when the complete state is drawn again is the replay check's
// to report (`relativeReplays`), and one that holds still breaks no reading.
//
// Deduped and reported per tag and attribute, because one mistake is on every instance.
/** @param {Readonly<Record<string, import("../../../../browser/types/contract.js").WidgetDeclaration>>} declarations */
export function undeclaredAttrs(declarations) {
  // What a module may write without declaring: the platform's own vocabulary for
  // what a control is and how it behaves, and the data-* namespace the runtime and
  // the widgets both paint in. `class` and `style` are the same kind of fact — a
  // look, not a state a version could carry — and `title`, `lang` and `dir`, which
  // the page may write on any element (`markup_checks/instances.py`), describe one.
  // `part` is a look too: the runtime gives a box in a widget's shadow tree a part
  // to anchor or focus it from the document (dom/css-anchors.js, dom/focus.js).
  const painted = /^(?:data-|aria-)/;
  const platform = new Set([
    "role",
    "class",
    "style",
    "title",
    "lang",
    "dir",
    "autofocus",
    "hidden",
    "tabindex",
    "part",
  ]);
  const all = openRoots(document);
  const found = [];
  for (const [tag, entry] of Object.entries(declarations)) {
    const { properties, additionalProperties } = entry.attributes;
    if (!properties || additionalProperties !== false) continue;
    for (const root of all)
      for (const el of root.querySelectorAll(tag))
        for (const a of el.attributes)
          if (!painted.test(a.name) && !platform.has(a.name) && !(a.name in properties))
            found.push({ code: "undeclared-attr", at: locate(el), tag, attr: a.name });
  }
  return found;
}

// The two sides of the settlement contract, compared on the rendered page. The mark —
// data-lf-state on a holder — is the layer's paint of a logged decision
// (`records/projection/presentation.js`, `paintSettlements`) for CSS to style; the anchor pass
// retires slots by the application's reading of the same decision, never by the mark.
// What can still go wrong is a family's, and both failures render perfectly: a module
// that writes the mark where the log decided nothing styles words as settled that the
// page still reads, and a settled slot can show its words anyway — a later layer's
// rule outranking the default hide, a module re-showing what it folded — leaving the
// user selecting words no comment can anchor to, with the refusal arriving later, at
// `leaf thread create`, nowhere near the mistake. So the expected outcome comes from the
// file's reading (`decisions`, folded over this version's log), never from the page,
// and the page answers only for what it shows.
//
// The words walk is textNodesUnder's `unsilenced` reading, on purpose: the anchor
// pass's `says` already skips a settled holder's slots, so asking it whether the
// retired words are gone would let the decision answer for the screen. What it keeps
// of that reading is the boundary — declared shadow roots, the same trees replay's
// elementById marks across, which is why the holders are found through openRoots
// too — and the chrome test: a declared label is the page's words, so a
// settled slot still showing one is still showing words. The visibility guards are
// COVERED_WORDS', for its reasons: [hidden] holds until-found content whose boxes
// report as last laid out, and visibility and opacity hide with layout intact. One
// scheme, since the palettes carry no geometry between them. Replay installs a fold's terminal DOM synchronously: the runtime's
// motion() refuses animation while it is projecting state or before presentation.
// The gate's global `pageSettled` fact separately holds independently authored motion
// before any reading starts. This reading stays synchronous: waiting on
// `Animation.finished` here would give page.evaluate a promise the driver cannot
// interrupt if the compositor stops.
/** @param {{id: string, outcome?: string | null, slots: string[]}[]} holders */
export function retiredSlots(holders) {
  const all = openRoots(document);
  const find = (/** @type {string} */ id) => {
    for (const r of all) {
      const el = r.getElementById(id);
      if (el) return el;
    }
    return null;
  };
  const found = [];
  const showing = (/** @type {Element} */ slot) => {
    for (const seg of textNodesUnder(slot, "unsilenced")) {
      const n = seg.node,
        el = n.parentElement;
      if (!n.data.trim() || !el) continue;
      if (el.closest(".lf-chrome, .lf-quiet, [hidden]")) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
        continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const box of range.getClientRects())
        if (box.width > 1 && box.height > 1) return n.data.trim().slice(0, 40);
    }
    return null;
  };
  for (const h of holders) {
    const el = find(h.id);
    if (!el || inChrome(el) || el.matches("[data-lf-exhibit] *")) continue;
    const mark = el.getAttribute("data-lf-state");
    const at = locate(el);
    if (mark !== (h.outcome ?? null)) {
      found.push({ code: "settlement-mark", at, mark, outcome: h.outcome });
      continue;
    }
    for (const tag of h.slots)
      for (const root of [el, ...(el.shadowRoot ? [el.shadowRoot] : [])])
        for (const slot of root.querySelectorAll(`:scope > ${tag}`)) {
          const words = showing(slot);
          if (words === null) continue;
          found.push({
            code: "retired-slot",
            at,
            outcome: h.outcome,
            slot: tag,
            words,
          });
        }
  }
  return found;
}

// A box change smaller than this is layout rounding rather than a widget changing size.
const ROUNDING = 1;

// Whether the page shows an element: a node it hides once presented, as a tab strip
// hides its inactive panels, has no box of its own to keep.
/** @param {Element} element */
const shown = (element) =>
  element.isConnected && !element.closest("[hidden]") && element.checkVisibility();

/** @typedef {import("../../../../browser/types/render-checks.js").FirstBox} FirstBox */
/** @typedef {Pick<DOMRectReadOnly, "width" | "height">} Box */
/** @typedef {{element: HTMLElement, first: FirstBox, now: Box}} SizeReading */
/** @param {SizeReading} holder @param {SizeReading[]} inside */
const withFirstSizes = (holder, inside) => {
  /** @type {[HTMLElement, string | null][]} */
  const kept = inside.map(({ element }) => [element, element.getAttribute("style")]);
  for (const { element, first } of inside) {
    /** @type {[string, string][]} */
    const writes = [
      // No padding or border, which would hold the box open past the size given.
      ["box-sizing", "border-box"],
      ["padding", "0"],
      ["border-width", "0"],
      ["width", `${first.width}px`],
      ["min-width", "0"],
      ["max-width", "none"],
      ["height", `${first.height}px`],
      ["min-height", "0"],
      ["max-height", "none"],
    ];
    for (const [property, value] of writes)
      element.style.setProperty(property, value, "important");
  }
  const { width, height } = holder.element.getBoundingClientRect();
  for (const [element, style] of kept)
    if (style === null) element.removeAttribute("style");
    else element.setAttribute("style", style);
  return { width, height };
};

// Each authored widget whose border box changed between the pre-upgrade box and
// its presented box (`firstBoxes` in driver.js). A holder is left out only where
// putting the changed widgets inside it back to their first sizes puts its own box
// back, which proves the change was theirs: a section that grew by exactly what its
// options grew is not named beside them, and one that also grew on its own, in its
// flow or in a size it sets itself, is. An inline widget runs through its holder's
// lines, which no size puts back, so nothing proves its holder's change was the
// widget's, and the holder is named beside it. A widget hidden now is left to the
// widget that hid it, whose own box carries the change.
export function changedBoxes() {
  const readings = globalThis.__leafRenderDriver
    .firstBoxes()
    .filter(({ element }) => shown(element))
    .map((first) => {
      const { width, height } = first.element.getBoundingClientRect();
      return { element: first.element, first, now: { width, height } };
    });
  const differs = (/** @type {Box} */ box, /** @type {Box} */ first) =>
    Math.abs(box.width - first.width) >= ROUNDING ||
    Math.abs(box.height - first.height) >= ROUNDING;
  const changed = readings.filter((reading) => differs(reading.now, reading.first));
  const own = (/** @type {SizeReading} */ holder) => {
    const inside = changed.filter(
      (reading) => reading !== holder && holder.element.contains(reading.element),
    );
    const outermost = inside.filter(
      (reading) =>
        !inside.some(
          (other) => other !== reading && other.element.contains(reading.element),
        ),
    );
    if (!outermost.length) return true;
    if (outermost.some(({ element }) => getComputedStyle(element).display === "inline"))
      return true;
    return differs(withFirstSizes(holder, outermost), holder.first);
  };
  return changed.filter(own).map(({ element, first, now }) => ({
    tag: element.localName,
    id: element.id,
    first: { width: first.width, height: first.height },
    now,
  }));
}

// `height`'s attribute ($marks in runtime/kernel-registry.json): the stated height a
// page reserves for a drawing, or empty where it states none.
const STATED_HEIGHT = "data-lf-height";

// Each drawn element whose tag declares `height` and whose drawing is taller or
// shorter than the box it first showed before drawing (`undrawnHeights` in driver.js).
// The drawing's height is the element's box with its paint lifted for one read, since a
// package may keep a stated height larger than its drawing, as the diagram's does. The
// box the element holds now is reported beside both, so the finding can say whether
// what follows moved as it drew or sits below blank room. An element hidden now has no
// drawing a reader sees, and one its module never marked drawn, such as a file tree
// held at its stated height for good, has no drawing for that height to estimate.
export function drawnHeights() {
  const found = [];
  for (const [element, before] of globalThis.__leafRenderDriver.undrawnHeights()) {
    if (
      !(element instanceof HTMLElement) ||
      !element.hasAttribute("data-lf-rendered") ||
      !shown(element)
    )
      continue;
    const box = element.offsetHeight;
    const paint = element.getAttribute(STATED_HEIGHT) ?? "";
    element.removeAttribute(STATED_HEIGHT);
    const drawn = element.offsetHeight;
    element.setAttribute(STATED_HEIGHT, paint);
    if (Math.abs(drawn - before) < ROUNDING) continue;
    found.push({
      code: "drawn-height",
      at: locate(element),
      before: Math.round(before),
      drawn,
      box,
    });
  }
  return found;
}

// How tall a block `heldScrollers` adds to a box: taller than any widget's own bound.
const ADDED_BLOCK = 4000;
const WRITTEN_IN = `input, select, ${TEXT_BOX}`;

// Whether `box`'s CSS asks it to scroll vertically. Beside an `auto` inline axis CSS
// computes a `visible` block axis to `auto`, so a box that scrolls only sideways reads
// as a vertical scroller too; with its inline axis set back to `visible` for one read,
// only an asked-for vertical scroll remains.
/** @param {HTMLElement} box */
const asksVerticalScroll = (box) => {
  const style = box.getAttribute("style");
  box.style.setProperty("overflow-x", "visible", "important");
  const asked = userScrollport(getComputedStyle(box).overflowY);
  if (style === null) box.removeAttribute("style");
  else box.setAttribute("style", style);
  return asked;
};

/** @param {Element} box */
const overflowsVertically = (box) => box.scrollHeight > box.clientHeight + ROUNDING;

// Each box in one of `tags`' widgets that holds its own height and scrolls inside it
// without saying so. A widget in ordinary flow grows with its content, and a box that
// needs a scroll of its own declares `--lf-holds-height: 1`, as a bounded block does
// (browser/AGENTS.md, "The page holds still under the user's aim").
//
// A box that scrolls vertically now holds its height, whatever it asked for. A box
// whose CSS asks for vertical scrolling but whose content fits is asked again with more
// content: a tall block is added at its end and taken away in the same task, and a box
// that then overflows kept a height its content did not decide, whether a theme's
// height, a grid track or a percentage of a held parent set it. So an empty widget whose
// rows the log has not supplied yet answers as a full one would, and a box that grows
// into the block, from a minimum height or beside a taller sibling, is not named. A box
// that asks only for sideways scrolling is not asked again, since its height may be its
// drawing's.
//
// A box is its nearest Leaf widget's, across shadow roots, so a vendored component's
// scroller answers to the widget that placed it. A field the user writes in keeps its
// own box as they type, so form controls, text fields and editable regions are left
// out. This writes the page, so only a page nothing reads again, such as the report's
// page of worked examples, is read this way.
/** @param {string[]} tags */
export function heldScrollers(tags) {
  const page = pageDocument();
  if (!page) return [];
  const own = new Set(tags);
  const found = [];
  for (const tree of openRoots(page))
    for (const box of tree.querySelectorAll("*")) {
      if (
        !inPage(box) ||
        !(box instanceof HTMLElement) ||
        box.matches(WRITTEN_IN) ||
        box.isContentEditable
      )
        continue;
      const style = getComputedStyle(box);
      if (
        !userScrollport(style.overflowY) ||
        /^(inline|contents|none)$/.test(style.display) ||
        style.getPropertyValue("--lf-holds-height").trim() === "1" ||
        !shown(box)
      )
        continue;
      /** @type {Element | null} */
      let owner = box;
      while (owner && !owner.localName.startsWith("lf-")) owner = upFrom(owner);
      if (!owner || !own.has(owner.localName)) continue;
      let held = overflowsVertically(box);
      if (!held && asksVerticalScroll(box)) {
        const block = document.createElement("div");
        block.style.cssText =
          `display: block; flex: none; block-size: ${ADDED_BLOCK}px; ` +
          "inline-size: 0; margin: 0; padding: 0; border: 0";
        (box.shadowRoot ?? box).append(block);
        held = overflowsVertically(box);
        block.remove();
      }
      if (held)
        found.push({
          tag: owner.localName,
          id: owner.id,
          at: locate(box),
          height: box.clientHeight,
        });
    }
  return found;
}

// Each element that holds an `lfCommands` Leaf never read, since no `lf-commands` event
// reached Leaf from it, as where the element said so before it was placed. Its keys
// bind nothing and the buttons its rows name do nothing, and nothing else reports it.
// One walk of the document and every open root.
export function unreadCommands() {
  return openRoots(document.documentElement)
    .flatMap((root) => [
      ...(root instanceof Element ? [root] : []),
      ...root.querySelectorAll("*"),
    ])
    .filter(commandsUnread)
    .map((element) => ({ code: "unread-commands", at: locate(element) }));
}

// Each command in one of `tags`' widgets that declares context keys and no
// `bindingBadge`. Context keys are the widget's aliases for pressing a control from
// elsewhere, as an obligation forwards its digits; a key the page never shows works only
// for a user who already knows it (extending-leaf.md, "Commands and keyboard
// routes"). A route without its own `bindingBadge` takes its row's. The reading is the
// declaration, not the keys reachable now, so a command whose keys depend on state is
// read the same in every state. A command belongs to the nearest Leaf widget holding
// the element that declared it, as a box does in `heldScrollers`, so a dependency's
// widget nested in one of `tags`' answers for its own commands.
/** @param {string[]} tags */
export function unshownContextKeys(tags) {
  const own = new Set(tags);
  const found = [];
  const seen = new Set();
  for (const { source, scope } of commandDeclarationsWithin(document.body)) {
    /** @type {Element | null} */
    let owner = source;
    while (owner && !owner.localName.startsWith("lf-")) owner = upFrom(owner);
    if (!owner || !own.has(owner.localName)) continue;
    for (const row of scope.rows)
      for (const command of [row, ...commandRoutes(readAtom, row)]) {
        if (command.contextKeys === undefined) continue;
        const badge =
          command.bindingBadge !== undefined ? command.bindingBadge : row.bindingBadge;
        if (badge !== undefined) continue;
        const key = `${owner.localName}#${owner.id}#${command.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({ tag: owner.localName, id: owner.id, command: command.id });
      }
  }
  return found;
}

// Attributes Leaf's own runtime or the browser may legitimately hold on an
// `AuthoredTree`-owned plain element without violating page-script constraint P2.
const RUNTIME_FOCUS_ATTRS = new Set([
  "data-lf-focus",
  "data-lf-focus-visible",
  "data-lf-focus-within",
  "data-lf-focus-visible-within",
  "data-lf-control-focus",
  "data-lf-control-focus-visible",
  "data-lf-content-start",
  "data-lf-line",
  "data-lf-bar",
  "data-lf-media-url",
  "data-lf-said",
  "data-render-first-box",
]);

/** Strip Leaf-owned `--lf-*` anchor-name declarations from an inline `style` value. */
const withoutLeafStyle = (style) =>
  style
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^anchor-name\s*:\s*--lf-[\w-]+$/i.test(part))
    .join("; ");

const isIgnoredAuthoredAttr = (el, name, value, expected) => {
  if (name in expected) return false;
  if (name === "class") return false;
  if (isPagePaint(name) || RUNTIME_FOCUS_ATTRS.has(name)) return true;
  if (name === "aria-details") return true;
  if (name === "tabindex" && (value === "-1" || value === "0")) return true;
  if (name === "open" && el.localName === "details") return true;
  if (name === "hidden" && value === "until-found") return true;
  if (
    el.localName === "a" &&
    expected.href &&
    opensElsewhere(expected.href) &&
    (name === "target" || name === "rel")
  )
    return true;
  return false;
};

/** Compare settled `AuthoredTree`-owned plain elements against their immutable `Source`
 *  nodes (`readPageSource`), skipping undeclared custom elements (`opaque`), declared
 *  widget hosts (`upgrades(tag)`), atomic markup blocks (`holdsMarkup` / `<template>` /
 *  `<lf-age>`), and Leaf runtime/generated chrome (`[data-lf-gen]`, `[data-lf-runtime]`).
 *  Reports DOM mutations made by page scripts outside those boundaries (P2). */
export function authoredDomMutations() {
  const sourceNodes = readPageSource(readAtom);
  if (!sourceNodes) return [];
  const found = [];
  const MAX_FINDINGS = 20;

  const checkChildren = (parent, expectedChildren) => {
    if (found.length >= MAX_FINDINGS) return;
    /** @type {(Element | string)[]} */
    const live = [];
    for (const child of parent.childNodes) {
      if (child.nodeType === Node.COMMENT_NODE) continue;
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.nodeValue ?? "";
        if (typeof live[live.length - 1] === "string")
          live[live.length - 1] += text;
        else live.push(text);
        continue;
      }
      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = /** @type {Element} */ (child);
        if (
          el.hasAttribute("data-lf-runtime") ||
          el.hasAttribute("data-lf-gen") ||
          el.classList.contains("lf-chrome")
        )
          continue;
        live.push(el);
      }
    }
    /** @type {(import("../../../../browser/runtime/readings/authored-tree.js").SourceElement | string)[]} */
    const expected = [];
    for (const child of expectedChildren) {
      if (typeof child === "string") {
        if (typeof expected[expected.length - 1] === "string")
          expected[expected.length - 1] += child;
        else expected.push(child);
      } else {
        expected.push(child);
      }
    }
    if (live.length !== expected.length) {
      found.push({
        code: "authored-dom-mutation",
        at: locate(parent),
        detail: `expected ${expected.length} authored child node(s), found ${live.length}`,
      });
      return;
    }
    for (let i = 0; i < expected.length && found.length < MAX_FINDINGS; i++) {
      const want = expected[i];
      const got = live[i];
      if (typeof want === "string") {
        if (typeof got !== "string") {
          found.push({
            code: "authored-dom-mutation",
            at: locate(parent),
            detail: `expected text node at child ${i}, found <${got.localName}>`,
          });
        } else if (got !== want) {
          found.push({
            code: "authored-dom-mutation",
            at: locate(parent),
            detail: `text changed from ${JSON.stringify(want.slice(0, 40))} to ${JSON.stringify(got.slice(0, 40))}`,
          });
        }
        continue;
      }
      if (typeof got === "string") {
        found.push({
          code: "authored-dom-mutation",
          at: locate(parent),
          detail: `expected <${want.tag}> at child ${i}, found text`,
        });
        continue;
      }
      if (got.localName !== want.tag) {
        found.push({
          code: "authored-dom-mutation",
          at: locate(got),
          detail: `expected <${want.tag}>, found <${got.localName}>`,
        });
        continue;
      }
      // Skip widget hosts, undeclared custom elements, and atomic markup blocks.
      if (want.opaque || upgrades(want.tag)) continue;
      const expectedAttrs = { ...want.attrs, ...(want.marks ?? {}) };
      for (const { name, value } of got.attributes) {
        if (isIgnoredAuthoredAttr(got, name, value, expectedAttrs)) continue;
        if (!(name in expectedAttrs)) {
          if (name === "style" && withoutLeafStyle(value) === "") continue;
          found.push({
            code: "authored-dom-mutation",
            at: locate(got),
            detail: `added attribute ${name}=${JSON.stringify(value)}`,
          });
          if (found.length >= MAX_FINDINGS) return;
          continue;
        }
        const wantVal = expectedAttrs[name];
        const actualVal = name === "style" ? withoutLeafStyle(value) : value;
        const normalizedWant = name === "style" ? withoutLeafStyle(wantVal) : wantVal;
        if (actualVal !== normalizedWant) {
          found.push({
            code: "authored-dom-mutation",
            at: locate(got),
            detail: `attribute ${name} changed from ${JSON.stringify(wantVal)} to ${JSON.stringify(value)}`,
          });
          if (found.length >= MAX_FINDINGS) return;
        }
      }
      for (const [name, wantVal] of Object.entries(expectedAttrs)) {
        if (name === "open" && got.localName === "details") continue;
        if (name === "hidden" && wantVal === "until-found") continue;
        if (!got.hasAttribute(name)) {
          found.push({
            code: "authored-dom-mutation",
            at: locate(got),
            detail: `removed attribute ${name}`,
          });
          if (found.length >= MAX_FINDINGS) return;
        }
      }
      if (
        want.tag === "template" ||
        want.tag === "lf-age" ||
        want.tag === "script" ||
        want.markup !== undefined
      )
        continue;
      checkChildren(got, want.children);
    }
  };

  checkChildren(document.body, sourceNodes);
  return found;
}
