/* Leaf's root: the page's body drawn as one Effect UI tree (readings/authored-tree.ts),
   from the document its server sent, each widget in it a seat in that tree
   (effect-widget.ts). Every view is drawn from one source, the first included, so a
   revision is new source the tree reconciles with what stands, and Effect UI keeps
   every node the revision left alone, with the focus, caret, selection, typed words
   and highlights in it.

   The first view. The browser paints the served HTML as it parses it. Once the page's
   widget modules have loaded, `mountPage` draws the body from that same HTML, as the
   version controller holds it (features/version-patch.js, `captureInitialDocument`),
   in place of what the browser painted, and carries across what a user already did to
   the painted nodes, as a reload's handoff does (records/carry.js), and to the controls
   with no id that a handoff can't name, through the source node standing where each
   stood (`carryUnnamed`).

   A revision. `revisePage` gives the tree the source of the revision arriving. Each
   element of it keeps the key of the element it rewrote, so Effect UI keeps that
   element's node: an id names an element outright, an element the revision left alone
   is pinned by its words, and the rest of each run of siblings pairs by kind
   (dom/dom-children.js, `matchNodes`). An element the revision left alone keeps its
   value whole, so the tree draws nothing under it, and an attribute that differs only
   by the address each revision was delivered at keeps the value it has, so an image
   the revision never touched never loads again. What the runtime wrote among an
   element's classes stays where the author's change to them moves only the author's.
   A widget no seat draws, a custom element its module defines with nothing of Leaf's,
   builds from its children as it connects and holds what it built, so one the revision
   rewrites is drawn anew, as a reload would draw it (`drawnAnew`). So is a widget whose
   markup the revision binds to other data, since its inputs keep the binding they first
   read (host/data.js, `dataReader`).
   The revision presents as one region (`document:revision`): a ticket is taken before
   the tree is given the source, and resolved once Effect UI's flush has committed, and
   the document's readers then hear that it changed (`presentDocument`).

   What each source node stands for. Once a draw has committed, each node of the source
   is paired with the live node the tree drew for it (`pairs`, which comparisons and
   readings of the page's own nodes read), each widget that reads its children as
   passage parts is fenced (readings/passages.js, `fencePassageParts`), and each child a
   widget's view places away from its element is held to that element as its authored
   parent (records/projection/authored.js). A widget's view places its children after
   its own draw, so they are paired as it places them (base/widget-roots.js,
   `hearPlacements`). */
import {
  dressed,
  freshKey,
  holdsMarkup,
  mountTree,
  sealed,
  seated,
  sourceElement,
  type SourceElement,
  type SourceNode,
} from "../readings/authored-tree.js";
import { matchNodes, type SourcePairs } from "../dom/dom-children.js";
import { afterDraw } from "../readings/effect-root.js";
import {
  attachApplicationPresentation,
  presentDocument,
} from "../state/semantic-state.js";
import { bindingAttributes, declarationFor, upgrades } from "../state/registry.js";
import { renderMarkdown } from "../lib/markdown.js";
import { dataBody } from "../lib/data-body.js";
import { fencePassageParts, LEAF_SURFACE } from "../readings/passages.js";
import { hearPlacements, placedChildren } from "../base/widget-roots.js";
import { pageLinks } from "./page-markdown.js";
import { authoredParents } from "./projection/authored.js";
import { captureCarry, restoreCarry, type CarryRecord } from "./carry.js";
import { reloadAt } from "./history.js";
import { paintDeclaredWords } from "./declared-words.js";
import { inputs } from "../base/inputs.js";
import { holdCurrentLocation } from "../dom/focus-holds.js";

// ---------- the source ----------

// A declared Markdown body's `<pre>` drawn as its rendering, as delivery first paints
// it (`mark_declared`), or null where `pre` is no such body.
const markdownBody = (pre: Element, key: string): SourceElement | null => {
  const holder = pre.parentElement;
  if (pre.localName !== "pre" || !holder) return null;
  if (declarationFor(holder)?.content !== "markdown") return null;
  const words = dataBody(holder);
  return sealed({
    tag: "div",
    key,
    attrs: Object.freeze({ class: "lf-markdown-body", "data-lf-source-words": words }),
    children: Object.freeze([]),
    markup: renderMarkdown(words, pageLinks, false),
  });
};

// The nodes a tree draws of a source parent: its elements and text, in order.
const sourceNodes = (parent: Node): ChildNode[] =>
  [
    ...(parent instanceof HTMLTemplateElement ? parent.content : parent).childNodes,
  ].filter(
    (node) => node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE,
  );

// The source of `parent`'s children with fresh keys throughout.
const freshChildren = (parent: Node): readonly SourceNode[] =>
  sealed(
    sourceNodes(parent).map((node) =>
      node.nodeType === Node.TEXT_NODE
        ? (node as Text).data
        : freshTree(node as Element),
    ),
  );
const freshTree = (element: Element): SourceElement => {
  const markdown = markdownBody(element, freshKey());
  if (markdown) return markdown;
  if (holdsMarkup(element)) return sourceElement(element);
  return sealed({
    tag: element.localName,
    key: freshKey(),
    attrs: attributesOf(element),
    children: freshChildren(element),
  });
};
const attributesOf = (element: Element) => {
  const attrs: Record<string, string> = {};
  for (const { name, value } of element.attributes) attrs[name] = value;
  return Object.freeze(attrs);
};

// Delivery writes the revision's own root into every page and media reference, so the
// same `<img>` differs between two revisions that never touched it. A value read past
// that root is the value; an inline classic script's `data:` file is padded to its line.
const deferredScript = "data:text/javascript;charset=utf-8,";
const unrooted = (value: string, root: string | null) => {
  if (value.startsWith(deferredScript)) {
    value =
      deferredScript + value.slice(deferredScript.length).replace(/^(?:%0A)+/, "");
    if (root) value = value.split(encodeURIComponent(root)).join("%2F");
  }
  return root && value.includes(root) ? value.split(root).join("/") : value;
};

/** The two revisions' delivery roots, which their references are read past. */
export type Roots = { readonly held: string | null; readonly arriving: string | null };

const sameValue = (held: string, value: string, roots: Roots) =>
  unrooted(held, roots.held) === unrooted(value, roots.arriving);

// Whether two source elements are spelled the same way, read past the address each
// revision was delivered at. A template's markup is its content, which isn't among its
// children, so it is compared too.
function sameMarkup(before: Element, after: Element, roots: Roots): boolean {
  if (before.isEqualNode(after) && sameTemplates(before, after)) return true;
  const strip = (element: Element, root: string | null) => {
    const copy = element.ownerDocument.importNode(element, true);
    if (!root) return copy;
    for (const node of [copy, ...copy.querySelectorAll("*")]) {
      if (node.matches("style, script"))
        node.textContent = unrooted(node.textContent, root);
      for (const attribute of node.attributes)
        attribute.value = unrooted(attribute.value, root);
    }
    return copy;
  };
  const held = strip(before, roots.held);
  const arriving = strip(after, roots.arriving);
  return held.isEqualNode(arriving) && sameTemplates(held, arriving);
}
function sameTemplates(before: Element, after: Element): boolean {
  const templates = (node: Element) =>
    [node, ...node.querySelectorAll("template")].filter(
      (each) => each instanceof HTMLTemplateElement,
    );
  const held = templates(before);
  const arriving = templates(after);
  return (
    held.length === arriving.length &&
    held.every((template, at) =>
      template.content.isEqualNode((arriving[at] as HTMLTemplateElement).content),
    )
  );
}

// Whether a revision that rewrites `before` as `after` draws it anew (the header).
const drawnAnew = (before: Element, after: Element) => {
  if (!upgrades(after.localName)) return false;
  if (!seated(after.localName)) return true;
  const inputs = Object.values(declarationFor(after)?.inputs ?? {});
  return inputs
    .flatMap(bindingAttributes)
    .some((name) => before.getAttribute(name) !== after.getAttribute(name));
};

/** The source of `after`'s children, keeping each key and value the source of
 *  `before`'s children, `held`, gave the element it rewrote (the header). `rewrote`
 *  hears each element of `before` and the element of `after` that rewrites it. */
function reviseSource(
  before: Node,
  held: readonly SourceNode[],
  after: Node,
  roots: Roots,
  rewrote: (before: Element, after: Element) => void = () => {},
): readonly SourceNode[] {
  const was = sourceNodes(before);
  const now = sourceNodes(after);
  const matches = matchNodes(was, now, Infinity);
  const heldOf = new Map(was.map((node, at) => [node, held[at]] as const));
  return sealed(
    now.map((node) => {
      if (node.nodeType === Node.TEXT_NODE) return (node as Text).data;
      const element = node as Element;
      const match = matches.get(element) as Element | undefined;
      const prior = match && heldOf.get(match);
      if (!match || !prior || typeof prior === "string") return freshTree(element);
      if (sameMarkup(match, element, roots)) return prior;
      if (drawnAnew(match, element)) return freshTree(element);
      rewrote(match, element);
      const markdown = markdownBody(element, prior.key);
      if (markdown) return markdown;
      const attrs: Record<string, string> = {};
      for (const { name, value } of element.attributes) {
        const kept = prior.attrs[name];
        attrs[name] =
          kept !== undefined && sameValue(kept, value, roots) ? kept : value;
      }
      if (holdsMarkup(element))
        return sealed({
          ...sourceElement(element, () => prior.key),
          attrs: Object.freeze(attrs),
        });
      return sealed({
        tag: element.localName,
        key: prior.key,
        attrs: Object.freeze(attrs),
        children: reviseSource(match, prior.children, element, roots, rewrote),
      });
    }),
  );
}

// ---------- what each source node stands for ----------

// The live nodes standing for a source element's `count` children: where the widget's
// view placed them, for a widget whose view places them (base/widget-roots.js), else
// the element's own children past the nodes Leaf put among them.
const liveChildren = (live: Element, count: number): (Node | undefined)[] => {
  const placed = placedChildren(live);
  if (placed) return Array.from({ length: count }, (_, at) => placed.get(at));
  return [...live.childNodes].filter(
    (node) =>
      (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.ELEMENT_NODE) &&
      !(
        node instanceof Element &&
        (node.hasAttribute("data-lf-gen") ||
          node.hasAttribute("data-lf-prepaint") ||
          node.matches(LEAF_SURFACE))
      ),
  );
};

// Each live node to the source node the tree drew it from, so a widget's placed
// children pair as its view places them, and a revision can say what it keeps. Each
// revision's binding starts the map afresh: a source node holds its whole revision, and
// the pairs hold each of its live nodes, so a node a revision removed that something
// still holds, as an animation holds the heading it flashes, would otherwise hold every
// node of the revision it left.
let sourceOf = new WeakMap<Node, Node>();
let pairing: SourcePairs | null = null;

// Pairs `source` with `live` and each source node under it with the live node the tree
// drew for it, fencing each widget whose children are passage parts and holding each
// child a widget's view placed to that widget (the header).
function bind(source: Node, live: Node, pairs: SourcePairs) {
  pairs.pair(source, live);
  sourceOf.set(live, source);
  if (!(live instanceof Element) || !(source instanceof Element) || holdsMarkup(source))
    return;
  const held = sourceNodes(source);
  const drawn = liveChildren(live, held.length);
  const placed = placedChildren(live);
  if (upgrades(live.localName)) {
    if (!declarationFor(live)?.verbatim)
      fencePassageParts(
        live,
        drawn.filter((node): node is Element => node instanceof Element),
      );
  }
  held.forEach((node, at) => {
    const peer = drawn[at];
    if (!peer || peer.nodeType !== node.nodeType) return;
    if (placed && peer instanceof Element) authoredParents.set(peer, live);
    bind(node, peer, pairs);
  });
}

hearPlacements((widget) => {
  const source = sourceOf.get(widget);
  if (pairing && source && widget.isConnected) return bind(source, widget, pairing);
  // A widget in a tree of its own, as in an agent's message, holds what its view placed
  // as the page's widgets do.
  const placed = [...(placedChildren(widget)?.values() ?? [])].filter(
    (node): node is Element => node instanceof Element,
  );
  for (const node of placed) authoredParents.set(node, widget);
  if (upgrades(widget.localName) && !declarationFor(widget)?.verbatim)
    fencePassageParts(widget, placed);
});

/** Whether drawing the revision whose body is `after` in place of the one whose body
 *  is `before` leaves `node` as the user has it: whether the revision keeps the element
 *  the tree drew nearest over it and every element over that one, and, where the tree
 *  drew `node` itself, leaves its markup alone, since the user's work in it rests on
 *  that markup, as an editor's on its attributes and a comment's quote on the words of
 *  its section. A node the tree drew nothing over is no part of the body it draws, and
 *  stays. */
export function retains(
  before: Element,
  after: Element,
  node: Node | null | undefined,
  roots: Roots,
) {
  if (!node?.isConnected) return false;
  let at: Node | null = node;
  let drawn: Node | undefined;
  while (at && !(drawn = sourceOf.get(at))) at = at.parentNode;
  if (!drawn || drawn === before) return true;
  const chain: Node[] = [];
  for (let up: Node | null = drawn; up && up !== before; up = up.parentNode)
    chain.unshift(up);
  if (chain[0]?.parentNode !== before) return false;
  let held: Node = before;
  let wanted: Node = after;
  for (const step of chain) {
    const matches = matchNodes(sourceNodes(held), sourceNodes(wanted), Infinity);
    const next = sourceNodes(wanted).find((node) => matches.get(node) === step);
    if (!next) return false;
    // An element the revision leaves alone keeps everything under it, and one it draws
    // anew keeps nothing.
    if (
      next instanceof Element &&
      step instanceof Element &&
      sameMarkup(step, next, roots)
    )
      return true;
    if (next instanceof Element && step instanceof Element && drawnAnew(step, next))
      return false;
    held = step;
    wanted = next;
  }
  return node !== at;
}

// ---------- the page ----------

type Page = {
  readonly tree: ReturnType<typeof mountTree>;
  nodes: readonly SourceNode[];
};
let page: Page | null = null;
// What the user did to the page's controls before the root drew it (`mountPage`).
let carried: readonly CarryRecord[] = [];

/** Draw the body from `source`, the inert copy of the document as served, in place of
 *  what the browser painted, and pair each source node with what the tree drew. */
export function mountPage(source: Element, pairs: SourcePairs) {
  const body = document.body;
  // Where the user is in what the browser painted, with its caret, goes to the node the
  // tree draws for the source node standing there, as the same place under a new node
  // (dom/focus-holds.js), so work waiting on the user's place, as a reload's arrival
  // does, follows them there.
  const place = holdCurrentLocation();
  const standing = place && sameIn(body, place.node, source);
  const carry = captureCarry(body, source);
  const unnamed = carryUnnamed(body, source);
  const nodes = freshChildren(source);
  // A tree that can't draw a revision, as where a page's script took a node it drew out
  // of its place, is drawn afresh by reloading the page, which carries what the user was
  // doing as any reload Leaf asks for does (records/history.js).
  const tree = mountTree(body, nodes, () => reloadAt(new URL(location.href)));
  pairing = pairs;
  bind(source, body, pairs);
  restoreCarry(carry.records.map(({ focus, ...record }) => record))();
  carried = carry.records;
  unnamed(pairs);
  const drawn = standing && pairs.get(standing);
  if (place && drawn instanceof Element) place.restore(drawn);
  // A block whose markup a revision writes again is dressed again, as the first was.
  dressed((element) => void paintDeclaredWords(element));
  page = { tree, nodes };
}

// The state of each control with no id that a user changed before the root drew the
// body, which a carry record can't name, moves to the node the tree drew for the source
// node standing where the control stood.
function carryUnnamed(body: Element, source: Element) {
  const moves: { at: Element; state: ControlState }[] = [];
  for (const control of body.querySelectorAll(
    "input, textarea, select, details, [contenteditable]",
  )) {
    if (control.id) continue;
    const at = sameIn(body, control, source);
    if (!(at instanceof Element) || at.localName !== control.localName) continue;
    const state = inputs.controlState(control);
    if (
      state === null ||
      JSON.stringify(state) === JSON.stringify(inputs.controlState(at))
    )
      continue;
    moves.push({ at, state });
  }
  return (pairs: SourcePairs) => {
    for (const { at, state } of moves) {
      const live = pairs.get(at);
      if (live) inputs.putControlState(live, state);
    }
  };
}

// The node under `to` standing where `node` stands under `from`, child by child.
const sameIn = (from: Node, node: Node, to: Node): Node | undefined => {
  if (node === from) return to;
  const parent = node.parentNode;
  const peer = parent ? sameIn(from, parent, to) : undefined;
  return peer && sourceNodes(peer)[sourceNodes(parent!).indexOf(node as ChildNode)];
};

/** Draw the revision whose body is `after` in place of the one whose body is `before`,
 *  and pair each node of `after` with the live node standing for it once the tree has
 *  drawn it. Resolves once the tree has drawn it and the region has presented. */
export async function revisePage(
  before: Element,
  after: Element,
  pairs: SourcePairs,
  roots: Roots,
) {
  if (!page) throw new Error("leaf: the page's root stands nowhere");
  const current = page;
  // The classes the runtime wrote on each element whose authored classes the revision
  // changes, put back once the tree has written the author's.
  const kept: [Element, string[]][] = [];
  const nodes = reviseSource(before, current.nodes, after, roots, (was, now) => {
    const held = was.getAttribute("class");
    const live = pairs.get(was);
    if (!live || held === now.getAttribute("class")) return;
    const authored = new Set(held?.split(/\s+/));
    const own = [...live.classList].filter((token) => !authored.has(token));
    if (own.length) kept.push([live, own]);
  });
  const region = attachApplicationPresentation("document:revision");
  try {
    const ticket = region.present();
    current.nodes = nodes;
    current.tree.revise(nodes);
    await afterDraw(() => {
      for (const [live, own] of kept) live.classList.add(...own);
      sourceOf = new WeakMap();
      bind(after, document.body, pairs);
    });
    ticket.resolve(undefined);
    await ticket.ready;
    void presentDocument();
  } finally {
    region.disconnect();
  }
}

/** Page-script rule A: the server serves each page script inert
 *  (`revision_delivery.inert_page_scripts`), and each runs here once, in document
 *  order, once the root's draw has settled, its widgets' first draws and placements
 *  included, and before the page interface first stands. A copy runs in the inert
 *  script's place, so `document.currentScript` and its neighbours are where the author
 *  wrote them, then leaves, so the tree holds only what it drew. The document has said
 *  `DOMContentLoaded`, and maybe `load`, by then, so a listener a script adds for
 *  either as it runs hears it once the script has run, as on any page (`hearLate`).
 *  The document doesn't say either again, which would restart every library that
 *  heard it already, as a diagram library rendering the page's diagrams over the
 *  tree's. A revision runs nothing. */
export async function runPageScripts() {
  // The draws a seat starts follow one another in microtasks, all settled by the next
  // task. A script a page script copies in later runs no more than a copy does on any
  // page.
  await new Promise((resolve) => setTimeout(resolve));
  hearLate();
  for (const drawn of document.querySelectorAll<HTMLScriptElement>(
    'script[type="text/x-leaf-inert"]',
  ))
    if (drawn.isConnected) await runScript(drawn);
  // What the user did before the root drew the page is newer than the value a script
  // starts a control with, as where scripts ran while the page parsed, so it stands
  // again where the user hasn't changed the control since (base/document-inputs.js,
  // `edited`).
  for (const { id, name, state } of carried) {
    const node = document.getElementById(id);
    if (!state || node?.localName !== name || inputs.edited(node)) continue;
    if (JSON.stringify(inputs.controlState(node)) !== JSON.stringify(state))
      inputs.putControlState(node, state);
  }
  carried = [];
}

// The copy running, which Leaf waits on before it starts the next. A listener added
// while it runs for an event the document said before it ran (`said`) is its own, and
// hears the event once it has run (`heard`): a module runs with no
// `document.currentScript`, so this is how a listener names its script.
let running: HTMLScriptElement | null = null;
type Late = {
  target: EventTarget;
  type: string;
  listener: EventListenerOrEventListenerObject;
};
let owed: Late[] = [];
const MARK = "leaf.pageScript";

const said = (target: EventTarget, type: string) =>
  type === "DOMContentLoaded"
    ? (target === document || target === window) && document.readyState !== "loading"
    : type === "load" && target === window && document.readyState === "complete";

// Notes each listener the running copy adds for an event already said.
function hearLate() {
  const add = window.EventTarget.prototype.addEventListener;
  for (const target of [document, window] as EventTarget[])
    target.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      add.call(this, type, listener, options);
      if (running && listener && said(this, type))
        owed.push({ target: this, type, listener });
    };
}

// Each listener owed an event already said hears it, as dispatch would call it, a
// failure reported as dispatch reports one.
function heard() {
  const late = owed;
  owed = [];
  for (const { target, type, listener } of late) {
    const event = new Event(type);
    try {
      if (typeof listener === "function") listener.call(target, event);
      else listener.handleEvent(event);
    } catch (error) {
      reportError(error);
    }
  }
}

// Runs a copy of the inert script `drawn` in its place, as the browser would run it,
// and returns once it has run.
async function runScript(drawn: HTMLScriptElement) {
  const live = document.createElement("script");
  for (const { name, value } of drawn.attributes)
    if (name !== "type" && name !== "data-lf-type") live.setAttribute(name, value);
  if (drawn.dataset.lfType) live.type = drawn.dataset.lfType;
  const inline = live.type === "module" && !live.src;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  // A script from a file, as delivery makes every classic one, says `load` once it has
  // run, a module once its body has run up to its first top-level `await`, or says
  // `error`, as an inline module also does where an import fails to load. An inline
  // module says nothing as it runs, so its copy says where its body starts and where
  // it ends: it has run as a module file has by the task after its body starts, or by
  // its end where that comes first, so a body that awaits what a later script does
  // waits for no later script. One that throws is over once the window hears the throw.
  const ran = new Promise((done) => {
    live.addEventListener("load", done, { signal });
    live.addEventListener("error", done, { signal });
    if (!inline) return;
    Reflect.set(window, Symbol.for(MARK), (starts: boolean) =>
      starts ? setTimeout(done) : done(undefined),
    );
    window.addEventListener("error", done, { signal });
  });
  const mark = `globalThis[Symbol.for("${MARK}")]`;
  live.text = inline ? `${mark}(true);${drawn.text}\n;${mark}(false);` : drawn.text;
  running = live;
  drawn.before(live);
  if (live.src || inline) await ran;
  lifetime.abort();
  running = null;
  heard();
  // An inline module leaves in a later task, so its coming and going is no write that
  // changes nothing.
  if (inline) setTimeout(() => live.remove());
  else live.remove();
}
