/* The world a runtime module is imported into by `pnpm run test:runtime`.

   A fold needs no browser, but the modules holding folds are written for one: they sit
   in files that also reach for `document`, `customElements`, or a DOM type at module
   scope, and an import that found none of those would fail before any test ran.
   happy-dom supplies the document object model itself — nodes, trees, selectors,
   ranges, and the geometry types — in this process.

   Bun's test runner preloads this module (`.config/bunfig.runtime.toml`) in the fresh
   global object it gives each test file, so no file meets another's page. A process
   compiles a module once for all the files it runs.

   The runtime's imports resolve through the same composed paths as a served page
   (`tests/served-paths.mjs`), but for Effect UI: a test loads the package the
   vendored bundle is built from (`build/entries/effect-ui/entry.mjs`) without the
   bundle's `production` condition, so Effect UI's development checks run in tests and
   a widget and `effect/ui/testing` share one copy of it, as an app's components and
   their tests do.

   A test that draws a widget also imports `boot.mjs`, for the seat and the application
   Leaf's boot gives a page before any widget draws.

   This is not Chrome, and which readings may be asked of it is `tests/AGENTS.md`'s,
   under "Put each assertion at the boundary that owns it". */

import { dirname, resolve } from "node:path";
import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { file, plugin } from "bun";
import { mock } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { applyEdits, effectUiAdaptations } from "../../build/vendor.mjs";
import { served, typescriptSource } from "../served-paths.mjs";
import assert from "./assert.mjs";

// happy-dom's timers run the callbacks due together back to back, where a browser runs
// each task's microtasks before the next task, as the platform's own timers do.
const { setTimeout, clearTimeout, setInterval, clearInterval } = globalThis;
GlobalRegistrator.register({ url: "https://leaf.test/" });
Object.assign(globalThis, { setTimeout, clearTimeout, setInterval, clearInterval });
// happy-dom says a script drives it, and Leaf counts nothing such a browser shows as read
// (transport/person-reading.js). A test drives the page as its user does.
Object.defineProperty(window.Navigator.prototype, "webdriver", {
  configurable: true,
  get: () => false,
});
// happy-dom does not implement custom element states. These tests inspect DOM
// ownership rather than :state() styling, so keep the native state's set semantics.
HTMLElement.prototype.attachInternals ??= function () {
  return { states: new Set() };
};
// happy-dom does not implement `Element.prototype.setHTMLUnsafe`, which every browser
// engine ships and Leaf uses for detached fragment parsing.
Element.prototype.setHTMLUnsafe ??= function (html) {
  this.innerHTML = html;
};
// happy-dom answers `nodeName` on each kind of node and "" on `Node` itself, whose
// getter DOMPurify reads every node by.
Object.defineProperty(Node.prototype, "nodeName", {
  configurable: true,
  get() {
    let kind = Object.getPrototypeOf(this);
    while (!Object.hasOwn(kind, "nodeName")) kind = Object.getPrototypeOf(kind);
    return kind === Node.prototype ? "" : Reflect.get(kind, "nodeName", this);
  },
});
// happy-dom assigns a host's children to its slots, by name or by `assign()`, but
// answers no `assignedSlot`, so the runtime's climb through the rendered tree
// (`renderedParent`) would pass every slot by. A node's slot is the one in its parent's
// open shadow tree whose assignment holds it, as in a browser.
for (const { prototype } of [Element, Text])
  Object.defineProperty(prototype, "assignedSlot", {
    configurable: true,
    get() {
      const slots = this.parentElement?.shadowRoot?.querySelectorAll("slot") ?? [];
      return [...slots].find((slot) => slot.assignedNodes().includes(this)) ?? null;
    },
  });
// Its flattened assignment leaves out a slot's own children where nothing is assigned
// to it, which Chromium and Firefox put in its place, as the DOM's "find flattened
// slottables" does; a slot outside a shadow tree flattens to nothing in all three.
const { assignedNodes, assignedElements } = window.HTMLSlotElement.prototype;
/** @param {HTMLSlotElement} slot @returns {Node[]} */
const flattened = (slot) => {
  if (!(slot.getRootNode() instanceof ShadowRoot)) return [];
  const assigned = assignedNodes.call(slot);
  return (assigned.length ? assigned : [...slot.childNodes]).flatMap((node) =>
    node instanceof window.HTMLSlotElement && node.getRootNode() instanceof ShadowRoot
      ? flattened(node)
      : node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE
        ? [node]
        : [],
  );
};
window.HTMLSlotElement.prototype.assignedNodes = function (options) {
  return options?.flatten ? flattened(this) : assignedNodes.call(this);
};
window.HTMLSlotElement.prototype.assignedElements = function (options) {
  return options?.flatten
    ? flattened(this).filter((node) => node.nodeType === Node.ELEMENT_NODE)
    : assignedElements.call(this);
};
// happy-dom shows a dialog modally but matches no `:modal`, which every engine matches
// while the dialog stands open and modal in the page; the runtime reads a native
// layer's kind by it (lib/shadow-tree.js, `nativeLayerKind`). Nor does it announce the
// change with `beforetoggle`, which every engine fires as a dialog opens or closes and
// the runtime hears a layer by (dom/layer-stack.js, `hearLayers`).
const shownModally = new WeakSet();
const { showModal, close } = window.HTMLDialogElement.prototype;
const announce = (dialog, newState) => {
  const event = new window.Event("beforetoggle");
  Object.assign(event, { newState, oldState: newState === "open" ? "closed" : "open" });
  dialog.dispatchEvent(event);
};
window.HTMLDialogElement.prototype.showModal = function () {
  if (!this.open) announce(this, "open");
  showModal.call(this);
  shownModally.add(this);
};
window.HTMLDialogElement.prototype.close = function (...args) {
  if (this.open) announce(this, "closed");
  shownModally.delete(this);
  return close.apply(this, args);
};
const matches = window.Element.prototype.matches;
window.Element.prototype.matches = function (selector) {
  if (selector === ":modal" || selector === "dialog:modal")
    return shownModally.has(this) && this.open && this.isConnected;
  return matches.call(this, selector);
};
// An element laid out `display: contents` generates no box, so every engine answers
// that it is not visible, and gives it no focus unless it hands focus on; happy-dom
// reads only its ancestors.
const checkVisibility = window.Element.prototype.checkVisibility;
const boxless = (element) => window.getComputedStyle(element).display === "contents";
window.Element.prototype.checkVisibility = function (options) {
  return !boxless(this) && checkVisibility.call(this, options);
};
const focus = window.HTMLElement.prototype.focus;
window.HTMLElement.prototype.focus = function (options) {
  if (!boxless(this) || this.shadowRoot?.delegatesFocus) focus.call(this, options);
};
// happy-dom answers no composed range, which every engine ships and the runtime reads a
// selection by (`pageRange`). An end in a shadow root the caller doesn't name moves out
// to its host's edge, after the host for the range's end, as the DOM's rescoping does.
window.Selection.prototype.getComposedRanges ??= function ({ shadowRoots = [] } = {}) {
  if (!this.rangeCount) return [];
  const range = this.getRangeAt(0);
  /** @param {Node} node @param {number} offset @param {boolean} end */
  const rescoped = (node, offset, end) => {
    for (
      let root = node.getRootNode();
      root instanceof ShadowRoot && !shadowRoots.includes(root);
      root = node.getRootNode()
    ) {
      const { host } = root;
      node = /** @type {Node} */ (host.parentNode);
      offset = [...node.childNodes].indexOf(host) + (end ? 1 : 0);
    }
    return [node, offset];
  };
  const [startContainer, startOffset] = rescoped(
    range.startContainer,
    range.startOffset,
    false,
  );
  const [endContainer, endOffset] = rescoped(range.endContainer, range.endOffset, true);
  return [{ startContainer, startOffset, endContainer, endOffset }];
};
// Nor an element's `part`, the token list of its `part` attribute, which every engine
// ships and dom/css-anchors.js names an anchored part with. As a DOMTokenList does, a change
// writes the attribute unless it is absent and stays empty, and tokens split at ASCII
// whitespace alone.
if (!("part" in Element.prototype))
  Object.defineProperty(Element.prototype, "part", {
    configurable: true,
    get() {
      const tokens = () =>
        (this.getAttribute("part") ?? "").split(/[\t\n\f\r ]+/).filter(Boolean);
      /** @param {string[]} list */
      const write = (list) => {
        if (list.length || this.hasAttribute("part"))
          this.setAttribute("part", [...new Set(list)].join(" "));
      };
      return {
        contains: (/** @type {string} */ token) => tokens().includes(token),
        add: (/** @type {string[]} */ ...added) => write([...tokens(), ...added]),
        remove: (/** @type {string[]} */ ...gone) =>
          write(tokens().filter((token) => !gone.includes(token))),
      };
    },
  });
// happy-dom has no StaticRange or Custom Highlight API either, which the runtime builds
// for spans it reads (readings/passages.js) and paints (comment-marks.js, syntax.js).
// happy-dom also creates a fresh `CSS` object on each read unless pinned here.
globalThis.StaticRange ??= class StaticRange {
  /** @param {{startContainer: Node, startOffset: number, endContainer: Node, endOffset: number}} init */
  constructor({ startContainer, startOffset, endContainer, endOffset }) {
    Object.assign(this, { startContainer, startOffset, endContainer, endOffset });
  }
};
globalThis.Highlight ??= class Highlight extends Set {
  priority = 0;
  /** @param {...AbstractRange} ranges */
  constructor(...ranges) {
    super(ranges);
  }
};
if (!("highlights" in globalThis.CSS))
  Object.defineProperty(globalThis, "CSS", {
    value: Object.assign(globalThis.CSS, { highlights: new Map() }),
    configurable: true,
  });
// Nor does it parse an `@layer` block, which every engine ships and Leaf's vendor build
// puts CodeMirror's styles in (build/vendor.mjs), so a comment field holding words could
// not build its editor here (text-field.js). A block goes in as one holding its rules
// unlayered, which a world that lays nothing out reads the same.
export function unlayerRule(rule) {
  if (!rule.toLowerCase().includes("@layer")) return rule;
  const tokens = tokenize({ css: rule });
  let out = "";
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token[0] === TokenType.EOF) break;
    if (token[0] === TokenType.AtKeyword && token[4].value.toLowerCase() === "layer") {
      let j = i + 1;
      while (
        j < tokens.length &&
        tokens[j][0] !== TokenType.OpenCurly &&
        tokens[j][0] !== TokenType.Semicolon &&
        tokens[j][0] !== TokenType.EOF
      ) {
        j++;
      }
      if (j < tokens.length && tokens[j][0] === TokenType.OpenCurly) {
        out += "@media all {";
        i = j;
        continue;
      }
    }
    out += token[1];
  }
  return out;
}

const { insertRule } = window.CSSStyleSheet.prototype;
window.CSSStyleSheet.prototype.insertRule = function (rule, index) {
  return insertRule.call(this, unlayerRule(rule), index);
};
// Nothing is laid out here, so every box is whatever a test states. The window is the
// one box this world states itself, as a browser does: the root reports its size, and
// the visual viewport, which happy-dom lacks and dom/geometry.js reads (`shownWindow`) and
// listens to (`whenNone`), covers it unzoomed.
for (const [name, size] of [
  ["clientWidth", () => innerWidth],
  ["clientHeight", () => innerHeight],
])
  Object.defineProperty(document.documentElement, name, {
    configurable: true,
    get: size,
  });
const viewport = new window.EventTarget();
for (const [name, read] of Object.entries({
  offsetLeft: () => 0,
  offsetTop: () => 0,
  pageLeft: () => scrollX,
  pageTop: () => scrollY,
  width: () => document.documentElement.clientWidth,
  height: () => document.documentElement.clientHeight,
  scale: () => 1,
}))
  Object.defineProperty(viewport, name, { configurable: true, get: read });
window.visualViewport ??= viewport;
// Nor does it have the Navigation API, whose current entry a dialog that belongs to the
// place it opened on reads (records/dialog-opening.js), and whose state a page that can't
// start does (prepaint.js). This world stands on one entry, which holds no state, and
// never moves.
window.navigation ??= Object.assign(new window.EventTarget(), {
  currentEntry: { key: "only", url: location.href, getState: () => undefined },
});
// Asked for the focus of a shadow tree that doesn't hold it, happy-dom throws as it climbs
// past the document, or past an element that left the page with the focus. An engine
// answers null, and CodeMirror asks from a timer after its box is gone.
const { get: focusIn } = Object.getOwnPropertyDescriptor(
  ShadowRoot.prototype,
  "activeElement",
);
Object.defineProperty(ShadowRoot.prototype, "activeElement", {
  configurable: true,
  get() {
    try {
      return focusIn.call(this);
    } catch {
      return null;
    }
  },
});
// Nor does happy-dom answer `reportError`, which every engine ships and the runtime calls where
// one reader's failure must not stop the rest. As in a browser, it fires a cancelable
// `error` event at the window, and the console shows an error no listener cancelled.
// Bun's own fails the test that is running.
globalThis.reportError = (error) => {
  const message = error instanceof Error ? error.message : String(error);
  const event = new window.ErrorEvent("error", { error, message, cancelable: true });
  if (window.dispatchEvent(event)) console.error(error);
};
// Nor does it end an event's path where its related target does, as the DOM's dispatch
// does in every engine: a node hears an event only where the event's target and its
// related target, each retargeted against that node, differ. So focus moving between
// two nodes of one shadow tree reaches no node outside that tree. happy-dom's window
// dispatches through a method of its own, which this leaves as it is.
/** @param {Node} root @param {Node} node */
const shadowIncludingAncestor = (root, node) => {
  let at = /** @type {Node | null} */ (node);
  while (at && at !== root)
    at = at.parentNode ?? (at instanceof ShadowRoot ? at.host : null);
  return at === root;
};
/** @param {Node} node @param {Node} against */
const retargeted = (node, against) => {
  let root = node.getRootNode();
  while (root instanceof ShadowRoot && !shadowIncludingAncestor(root, against)) {
    node = root.host;
    root = node.getRootNode();
  }
  return node;
};
// The EventTarget class happy-dom's nodes inherit, which the global one extends.
const eventTargets = Object.getPrototypeOf(window.Node.prototype);
const { dispatchEvent } = eventTargets;
eventTargets.dispatchEvent = function (/** @type {Event} */ event) {
  const related = /** @type {{relatedTarget?: unknown}} */ (event).relatedTarget;
  if (event.eventPhase !== Event.NONE && related instanceof Node) {
    const [target] = event.composedPath();
    const at = this instanceof Node ? this : document;
    if (target instanceof Node && retargeted(target, at) === retargeted(related, at))
      return !event.defaultPrevented;
  }
  return dispatchEvent.call(this, event);
};
// Nor does it run animations, so none is under way.
document.getAnimations ??= () => [];
// Nor does it load fonts, so its document has no font set to hear one load from.
if (!("fonts" in document))
  Object.defineProperty(document, "fonts", { value: new window.EventTarget() });
// happy-dom's computed style is the declared style: no initial values, and no
// shorthand expanded. The runtime names the values it acts on, so a property left
// unset reads as its initial value, but it reads overflow per axis, which a test may
// declare with the shorthand. So each axis computes as CSS says: from its own
// declaration or the shorthand, and `visible` (or `clip`) beside an axis that scrolls
// computes `auto` (or `hidden`).
const SCROLLING = /^(auto|scroll|hidden)$/;
const declaredStyle = window.getComputedStyle.bind(window);
window.getComputedStyle = (element, pseudo) => {
  const style = declaredStyle(element, pseudo);
  // Read at each access, as a browser's computed style is live.
  const axis = (name) => {
    const [x = "visible", y = x] = style.overflow.split(/\s+/).filter(Boolean);
    const declared = {
      overflowX: style.overflowX || x,
      overflowY: style.overflowY || y,
    };
    const other = declared[name === "overflowX" ? "overflowY" : "overflowX"];
    if (!SCROLLING.test(other)) return declared[name];
    return { visible: "auto", clip: "hidden" }[declared[name]] ?? declared[name];
  };
  return new Proxy(style, {
    get(target, key) {
      if (key === "overflowX" || key === "overflowY") return axis(key);
      const value = Reflect.get(target, key, target);
      if (value === "" && Object.hasOwn(UNTRANSFORMED, key)) return UNTRANSFORMED[key];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
};
// A box's transforms compute to their initial values where nothing declares them, which
// a scroll's axes read (dom/element-axes.js) to carry a glide's travel to the window.
const UNTRANSFORMED = { rotate: "none", scale: "none", transform: "none", zoom: "1" };
// The bundle a page serves, however a module spells its path, and what a test loads
// in its place.
const BUNDLE = served("/vendor/effect-ui.js");
const EFFECT_UI = resolve(import.meta.dir, "../../build/entries/effect-ui/entry.mjs");

// `/widgets/<tag>.js` as a test registered it (test-widgets.mjs), by tag. Bun keeps a
// module by its path, so each registration has a path of its own.
export const testWidgets = new Map();

// The file a specifier written in a test, the runtime or a package names, its `.ts`
// source where it has one.
function sourceOf(specifier, parent) {
  const file =
    served(specifier, parent) ??
    // A new `.ts` module works even before its `.js` is compiled.
    (specifier.endsWith(".js")
      ? served(`${specifier.slice(0, -3)}.ts`, parent)
      : undefined) ??
    (specifier.startsWith(".") ? resolve(dirname(parent), specifier) : undefined);
  return file === BUNDLE ? EFFECT_UI : file && typescriptSource(file);
}

// A test's comparisons go through `assert.mjs`, which writes a node as its opening tag. A
// plugin is never asked for one of Bun's own modules.
mock.module("node:assert/strict", () => ({ default: assert, ...assert }));

plugin({
  name: "leaf-served-page",
  setup(build) {
    build.onResolve(
      { filter: /^(?:\/(?:runtime|vendor|widgets)|\.\.?)\// },
      (asked) => {
        if (asked.importer.includes("/node_modules/")) return;
        const [specifier, query] = asked.path.split("?");
        const tag = /^\/widgets\/([a-z0-9-]+)\.js$/.exec(specifier)?.[1];
        const registered = testWidgets.get(tag);
        if (registered)
          return {
            path: `${tag}/${registered.registration}`,
            namespace: "test-widget",
          };
        const path = sourceOf(specifier, asked.importer);
        return path && { path: query ? `${path}?${query}` : path };
      },
    );
    build.onLoad({ filter: /./, namespace: "test-widget" }, ({ path }) => {
      const tag = path.split("/")[0];
      const { source, component } = testWidgets.get(tag);
      return source === undefined
        ? { loader: "object", exports: { default: component } }
        : { loader: "js", contents: source };
    });
    for (const edit of effectUiAdaptations())
      build.onLoad({ filter: edit.file }, async ({ path }) => ({
        loader: "js",
        contents: applyEdits(await file(path).text(), edit),
      }));
  },
});

// What a delivered document's prepaint declares before any module runs
// (`runtime/prepaint.js`): the page's storage scope, "" for a page at the origin's root.
document.documentElement.dataset.lfPageScope = "";
await import("../../browser/runtime/prepaint.js");
// And the runtime sheets every delivery carries (`deliverySheets` in
// `server/serving/delivery.ts`), which `runtime/base/stylesheets.js` constructs as it
// evaluates. Nothing here is laid out, so their rules are empty.
const sheets = document.createElement("script");
sheets.type = "application/json";
sheets.dataset.lfRuntime = "";
sheets.dataset.lfSheets = "";
sheets.textContent = JSON.stringify({ chrome: "", marks: "" });
document.head.append(sheets);
