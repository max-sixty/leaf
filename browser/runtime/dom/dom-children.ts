/* Retained DOM child reconciliation.

   Every placement here goes through dom-move.js: `move` keeps focus in a node it moves,
   and `setChildLists` puts the page's selection back with `holdSelection`. dom-move.js
   is the runtime's, and a library module imports only the modules beside it, so this
   module stays in the runtime (browser/runtime/AGENTS.md, "The library of shared web code"). */
import { diffArrays } from "/vendor/jsdiff.esm.js";
import { holdSelection, move } from "./dom-move.js";

/** Source/live correspondence retains the native kind established by capture and matching. */
export class SourcePairs extends WeakMap<Node, Node> {
  constructor() {
    super();
  }
  get(source: Element): Element | undefined;
  get(source: CharacterData): CharacterData | undefined;
  get(source: Node): Node | undefined;
  get(source: Node) {
    return super.get(source);
  }

  set(source: Element, live: Element): this;
  set(source: CharacterData, live: CharacterData): this;
  set(source: Node, live: Node) {
    return super.set(source, live);
  }

  require(source: Element): Element;
  require(source: CharacterData): CharacterData;
  require(source: Node): Node;
  require(source: Node) {
    const live = this.get(source);
    if (!live) throw new Error("The authored source has no paired native node");
    return live;
  }

  /** Pair native nodes at the source-capture boundary. */
  pair(source: Node, live: Node) {
    if (source instanceof Element && live instanceof Element)
      return this.set(source, live);
    if (
      source instanceof CharacterData &&
      live instanceof CharacterData &&
      source.nodeType === live.nodeType
    )
      return this.set(source, live);
    throw new Error(
      "An authored source and its live node must have the same native kind",
    );
  }
}

// Make `parent`'s children `nodes`, in order, without moving a node already in place.
export function setChildren(parent: Node & ParentNode, nodes: Iterable<Node>) {
  setChildLists([[parent, nodes]]);
}

// Whether `parent`'s leading children are `nodes`, in order (`exact` also requires
// nothing after them).
const leadsAs = (parent: Node & ParentNode, nodes: readonly Node[], exact = false) => {
  let child = parent.firstChild;
  for (const node of nodes) {
    if (child !== node) return false;
    child = child.nextSibling;
  }
  return !exact || child === null;
};

// `setChildren` for several `[parent, nodes]` lists at once, where a node can change
// lists: it moves straight from the parent it leaves to the one it joins, keeping the
// user in it, where one list at a time would remove it before the next placed
// it. Ordering walks past a stale node, so no survivor moves for it; once every list is
// placed, what still stands in a list's parent is a node no list holds, and is removed.
// Lists are placed in the order given, so name a parent before any list inside it: a
// node then moves into a parent that is already connected. A page selection inside a
// moved node goes back once the nodes have landed (`holdSelection`), before anything
// the caller does next edits their text. Lists that already stand as given are left
// alone, the selection unread: a renderer gives the same lists on every pass, and where
// the page holds no selection, Chromium lays the page out for a read of it.
export function setChildLists(
  lists: readonly (readonly [Node & ParentNode, Iterable<Node>])[],
) {
  const placed = lists.map(([parent, nodes]) => [parent, [...nodes]] as const);
  if (placed.every(([parent, nodes]) => leadsAs(parent, nodes, true))) return;
  const restore = holdSelection(
    (function* () {
      for (const [, nodes] of placed) yield* nodes;
    })(),
  );
  for (const [parent, nodes] of placed) orderChildren(parent, nodes);
  for (const [parent, nodes] of placed) {
    const keep = new Set(nodes);
    for (const child of [...parent.childNodes]) if (!keep.has(child)) child.remove();
  }
  restore?.();
}

// Make `nodes` `parent`'s first children, in order, ahead of whatever else stands
// there, without moving a node already in place, as an Effect UI view adopts nodes it
// holds beside what it draws (readings/effect-root.ts, `adoptNodes`). Leading children
// that already stand as given are left alone, the selection unread (`setChildLists`).
export function leadChildren(parent: Node & ParentNode, nodes: Iterable<Node>) {
  const list = [...nodes];
  if (leadsAs(parent, list)) return;
  const restore = holdSelection(list);
  order(parent, list);
  restore?.();
}

// Order this renderer's children without taking ownership of their siblings.
export function orderChildren(parent: Node & ParentNode, nodes: Iterable<Node>) {
  const owned = new Set(nodes);
  order(parent, nodes, (node) => !owned.has(node));
}

// Replace a renderer-owned subtree with `nodes`, keeping every node the new subtree
// leaves alone and rewriting a changed text node's differing run in place (`writeText`),
// matched as `matchNodes` matches siblings. The caller owns every descendant's
// attributes and contents; controls with independent state belong outside it. A caller
// that drew its subtree whole before, as setting `innerHTML` does, passes `bounded`: a
// list whose diff would cost more than `BOUNDED_DIFF_WORK` is then replaced, so an edit
// rewriting every paragraph costs the list's length rather than its square.
export function setRenderedChildren(
  parent: Node & ParentNode,
  nodes: Iterable<Node>,
  { bounded = false }: { bounded?: boolean } = {},
) {
  const after = document.createDocumentFragment();
  after.append(...nodes);
  reconcile(parent, after, bounded ? BOUNDED_DIFF_WORK : Infinity);
}

// Makes `live`'s children the nodes `after` holds, keeping each live node a node of
// `after` matches and writing what differs into it. A stylesheet's parsed rules belong
// to CSSOM, so a changed one is replaced rather than written.
function reconcile(live: Node & ParentNode, after: Node, work: number) {
  const held = [...live.childNodes];
  const wanted = [...after.childNodes];
  const matches = matchNodes(held, wanted, work);
  const kept = new Set(wanted.map((node) => matches.get(node)));
  for (const node of held) if (!kept.has(node)) live.removeChild(node);
  const placed: Node[] = [];
  for (const node of wanted) {
    const match = matches.get(node);
    if (!match) placed.push(node);
    else if (match instanceof CharacterData) {
      writeText(match, (node as CharacterData).data);
      placed.push(match);
    } else if (
      match instanceof Element &&
      match.matches('style, link[rel~="stylesheet" i]') &&
      !match.isEqualNode(node)
    ) {
      live.removeChild(match);
      placed.push(node);
    } else if (match instanceof Element && node instanceof Element) {
      patchAttributes(match, node);
      reconcile(tree(match), tree(node), work);
      placed.push(match);
    }
  }
  order(live, placed);
}

// Put `nodes` in order under `parent`, walking past the children `passed` names, and
// moving only a node that is not already where it belongs. A retained move within one
// shadow-including tree preserves native state where the browser supports it (`move`),
// but the browser still lays the node out afresh, and Firefox then anchors scrolling on
// whatever ends the viewport. So the nodes that stay are the most that can, elements
// before text (`staying`): a revision that drops a section moves the whitespace that
// stood after it, not each section below.
function order(
  parent: Node & ParentNode,
  nodes: Iterable<Node>,
  passed: (node: Node) => boolean = () => false,
) {
  const list = [...nodes];
  const stay = staying(parent, list);
  let cursor = parent.firstChild;
  for (const node of list) {
    while (cursor && passed(cursor)) cursor = cursor.nextSibling;
    if (node === cursor) cursor = cursor.nextSibling;
    // Whatever stands between is moved after it, where it belongs.
    else if (stay.has(node)) cursor = node.nextSibling;
    else move(parent, node, cursor);
  }
}

type Chain = { node: Node; weight: number; previous: Chain | null };

// The heaviest run of `nodes` already in order under `parent`: an increasing subsequence
// of their places, where an element outweighs every text node together. Of runs that
// weigh the same it keeps the later nodes, so a swap moves the earlier of the two, as a
// cursor walk does. A Fenwick tree holds the heaviest run ending at or before each place,
// so a long list costs n log n.
function staying(parent: Node, nodes: readonly Node[]) {
  const places: Map<Node, number> = new Map(
    [...parent.childNodes].map((node, at) => [node, at + 1]),
  );
  const size = places.size;
  const best: (Chain | undefined)[] = new Array(size + 1);
  let last: Chain | null = null;
  for (const node of nodes) {
    const place = places.get(node);
    if (!place) continue;
    let before: Chain | null = null;
    for (let i = place - 1; i > 0; i -= i & -i) {
      const candidate = best[i];
      if (candidate && (!before || candidate.weight >= before.weight))
        before = candidate;
    }
    const weight =
      (node.nodeType === Node.ELEMENT_NODE ? nodes.length + 1 : 1) +
      (before?.weight ?? 0);
    const chain: Chain = { node, weight, previous: before };
    for (let i = place; i <= size; i += i & -i) {
      const held = best[i];
      if (!held || weight >= held.weight) best[i] = chain;
    }
    if (!last || weight >= last.weight) last = chain;
  }
  const stay = new Set();
  for (let chain = last; chain; chain = chain.previous) stay.add(chain.node);
  return stay;
}

// A template's tree is its content fragment, not its children; `childNodes` is empty
// however much markup it holds.
const tree = <T extends Node>(node: T): T | DocumentFragment =>
  node instanceof HTMLTemplateElement ? node.content : node;

// Only where the two disagree. An attribute both carry is left exactly as the page has
// it, which is how anything a script wrote beside the renderer's own survives.
function patchAttributes(live: Element, after: Element) {
  const before = [...live.attributes].map(({ name, value }) => [name, value] as const);
  for (const [name, value] of before) {
    if (after.hasAttribute(name)) continue;
    if (name === "class") live.classList.remove(...tokens(value));
    else if (name === "style") restyle(live, value, "");
    else live.removeAttribute(name);
  }
  for (const { name, value } of after.attributes) {
    const held = live.getAttribute(name);
    if (held === value) continue;
    // Classes and inline declarations are sets the page shares with the runtime, so
    // only the renderer's own members move.
    if (name === "class") {
      live.classList.remove(...tokens(held ?? ""));
      live.classList.add(...tokens(value));
    } else if (name === "style") restyle(live, held ?? "", value);
    else live.setAttribute(name, value);
  }
}

// The runtime and page scripts write properties of their own inline on authored
// elements, `body`'s included (readings/content-layout.js), so a revision
// writes whatever the live element holds that neither the old text nor the new one
// declares, then the author's new text, in one write. The carried part goes as
// serialized text, since a shorthand written with `var()` reads back empty longhand by
// longhand, so moving declarations by name drops it. The author's text comes last,
// where it ends the attribute as it would alone: a `calc(` or quote it leaves open
// still closes at the end, and its `margin-inline-start` beats a script's
// `margin-left`, which the names alone don't match.
function restyle(live: Element, held: string, next: string) {
  const parse = (text: string) => {
    const parsed = document.createElement("div").style;
    parsed.cssText = text;
    return parsed;
  };
  const names = (declared: CSSStyleDeclaration) =>
    Array.from({ length: declared.length }, (_, at) => declared.item(at));
  const carried = parse(live.getAttribute("style") ?? "");
  for (const property of [...names(parse(held)), ...names(parse(next))])
    carried.removeProperty(property);
  const text = [carried.cssText, next.trim()].filter(Boolean).join(" ");
  if (text) live.setAttribute("style", text);
  else live.removeAttribute("style");
}

// Source text, so any run of whitespace separates two classes.
const tokens = (value: string) => value.split(/\s+/).filter(Boolean);

// Only the run of words that actually changed. Assigning `data` replaces the node's
// whole content, and the platform's replace-data step collapses every Range endpoint
// inside what it replaced — which is the user's own selection, in exactly the
// paragraph a revision rewrote while they were reading it. Trimming to the differing
// middle leaves every offset on either side of it where it was, so a selection over
// words the revision kept survives the words beside it changing.
function writeText(node: CharacterData, next: string) {
  const held = node.data;
  if (held === next) return;
  let prefix = 0;
  while (prefix < held.length && prefix < next.length && held[prefix] === next[prefix])
    prefix += 1;
  let suffix = 0;
  while (
    suffix < held.length - prefix &&
    suffix < next.length - prefix &&
    held[held.length - suffix - 1] === next[next.length - suffix - 1]
  )
    suffix += 1;
  node.replaceData(
    prefix,
    held.length - prefix - suffix,
    next.slice(prefix, next.length - suffix),
  );
}

/** Each node of `wanted` paired with the node of `held` it stands for (`wanted` to
 *  `held`): an element by its id first, since an id is a name the author gave; then the
 *  siblings that did not change at all, pinned by an exact signature (`signature`), so a
 *  list of paragraphs stays still when one is inserted among them; then, in each gap
 *  between those pins, by kind alone (`pairInGap`), which pairs a paragraph with its own
 *  rewrite. `work` bounds what one sibling diff may cost (`editBudget`). */
export function matchNodes(
  held: readonly Node[],
  wanted: readonly Node[],
  work: number,
) {
  const matches = new SourcePairs();
  const matched = new Set<Node>();
  const byId = new Map<string, Element>();
  for (const node of held)
    if (node instanceof Element && node.id && !byId.has(node.id))
      byId.set(node.id, node);
  for (const node of wanted) {
    if (!(node instanceof Element) || !node.id) continue;
    const match = byId.get(node.id);
    if (!match || match.localName !== node.localName || matched.has(match)) continue;
    matches.set(node, match);
    matched.add(match);
  }
  alignRest(
    held.filter((node) => !matched.has(node)),
    wanted.filter((node) => !matches.has(node)),
    matches,
    work,
  );
  return matches;
}

// A sibling diff costs the lists' length times the edits between them: an edit that
// rewrote every paragraph cost the square of the list's length.
const BOUNDED_DIFF_WORK = 2 ** 18;
const editBudget = (
  held: readonly unknown[],
  wanted: readonly unknown[],
  work: number,
) => Math.max(1, Math.floor(work / (held.length + wanted.length + 1)));

/** jsdiff's unchanged runs pair these two source positions. */
function diffNode(nodes: readonly Node[], index: number) {
  const node = nodes[index];
  if (!node) throw new Error("A child diff named a source position outside its input");
  return node;
}

const COLLAPSE = /\s+/g;

// Exact enough that two of them being equal means the revision left this sibling alone,
// and loose enough that reindenting the source does not unpin the whole list. Both sides
// are authored markup, so every word under the node is the author's to compare.
const signature = (node: Node) => {
  if (node instanceof CharacterData) return `${node.nodeType}:${node.data}`;
  if (!(node instanceof Element))
    throw new Error("Authored child nodes must be elements or character data");
  const words = tree(node).textContent;
  return `1:${node.localName}#${node.id}:${words.replace(COLLAPSE, " ").trim()}`;
};

function alignRest(
  held: readonly Node[],
  wanted: readonly Node[],
  matches: SourcePairs,
  work: number,
) {
  let heldAt = 0;
  let wantedAt = 0;
  let gapHeld: Node[] = [];
  let gapWanted: Node[] = [];
  const closeGap = () => {
    pairInGap(gapHeld, gapWanted, matches, work);
    gapHeld = [];
    gapWanted = [];
  };
  const runs = diffArrays(held.map(signature), wanted.map(signature), {
    maxEditLength: editBudget(held, wanted, work),
  });
  for (const run of runs ?? []) {
    const count = run.value.length;
    if (run.added) gapWanted.push(...wanted.slice(wantedAt, (wantedAt += count)));
    else if (run.removed) gapHeld.push(...held.slice(heldAt, (heldAt += count)));
    else {
      closeGap();
      for (let at = 0; at < count; at++)
        matches.pair(diffNode(wanted, wantedAt + at), diffNode(held, heldAt + at));
      heldAt += count;
      wantedAt += count;
    }
  }
  closeGap();
}

// Inside one edited stretch: these are the siblings the revision rewrote, and a rewrite
// is still the element it rewrote. Diffed rather than walked in step, because a stretch
// holds insertions too and a cursor meets them in the two ways that cost a user their
// node. A sibling of another kind above the one they are reading — a heading, a list, an
// unnamed widget — is nothing the cursor can pair, so it spends the cursor and the
// user's own paragraph is left with no partner and removed. A sibling of the same kind
// above it takes the pairing that belonged to the paragraph below.
//
// Compared rather than keyed, because what may pair here is not an equality. Two elements
// the source names differently are never each other; an element named on one side only is
// that name being given or taken away, which is a thing to do to an element. A key can
// state the first or the second and not both — `p#a` would have to equal `p` while `p#a`
// differs from `p#b` — so the rule travels as the comparator it is.
function pairInGap(held: Node[], wanted: Node[], matches: SourcePairs, work: number) {
  let heldAt = 0;
  let wantedAt = 0;
  const runs = diffArrays(held, wanted, {
    comparator: interchangeable,
    maxEditLength: editBudget(held, wanted, work),
  });
  for (const run of runs ?? []) {
    const count = run.value.length;
    if (run.added) wantedAt += count;
    else if (run.removed) heldAt += count;
    else {
      for (let at = 0; at < count; at++)
        matches.pair(diffNode(wanted, wantedAt + at), diffNode(held, heldAt + at));
      heldAt += count;
      wantedAt += count;
    }
  }
}

const interchangeable = (held: Node, wanted: Node) =>
  held.nodeType === wanted.nodeType &&
  (!(held instanceof Element) ||
    (wanted instanceof Element &&
      held.localName === wanted.localName &&
      !(held.id && wanted.id)));
