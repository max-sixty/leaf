/* Compiled from dom-children.ts by build/typescript.mjs; edit that file. */ /* Retained DOM child reconciliation.

   Every placement here goes through dom-move.js: `move` keeps focus in a node it moves,
   and `setChildLists` puts the page's selection back with `holdSelection`. dom-move.js
   is the runtime's, and a library module imports only the modules beside it, so this
   module stays in the runtime (browser/runtime/AGENTS.md, "The library of shared web code"). */
import { matchSiblings,              } from "../lib/sibling-match.js";
import { holdSelection, move } from "./dom-move.js";

// Make `parent`'s children `nodes`, in order, without moving a node already in place.
export function setChildren(parent                   , nodes                ) {
  setChildLists([[parent, nodes]]);
}

// Whether `parent`'s leading children are `nodes`, in order (`exact` also requires
// nothing after them).
const leadsAs = (parent                   , nodes                 , exact = false) => {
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
  lists                                                           ,
) {
  const placed = lists.map(([parent, nodes]) => [parent, [...nodes]]         );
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
export function leadChildren(parent                   , nodes                ) {
  const list = [...nodes];
  if (leadsAs(parent, list)) return;
  const restore = holdSelection(list);
  order(parent, list);
  restore?.();
}

// Order this renderer's children without taking ownership of their siblings.
export function orderChildren(parent                   , nodes                ) {
  const owned = new Set(nodes);
  order(parent, nodes, (node) => !owned.has(node));
}

// Replace a renderer-owned subtree with `nodes`, keeping every node the new subtree
// leaves alone and rewriting a changed text node's differing run in place (`writeText`),
// matched as a page revision's siblings are (lib/sibling-match.ts, `matchSiblings`). The
// caller owns every descendant's attributes and contents; controls with independent
// state belong outside it.
export function setRenderedChildren(parent                   , nodes                ) {
  const after = document.createDocumentFragment();
  after.append(...nodes);
  reconcile(parent, after);
}

// Makes `live`'s children the nodes `after` holds, keeping each live node a node of
// `after` matches and writing what differs into it. A stylesheet's parsed rules belong
// to CSSOM, so a changed one is replaced rather than written.
function reconcile(live                   , after      ) {
  const held = [...live.childNodes];
  const wanted = [...after.childNodes];
  const matches = matchSiblings(held.map(sibling), wanted.map(sibling), [kind]);
  const kept = new Set(matches.values());
  for (const node of held) if (!kept.has(node)) live.removeChild(node);
  const placed         = [];
  for (const node of wanted) {
    const match = matches.get(node);
    if (!match) placed.push(node);
    else if (match instanceof CharacterData) {
      writeText(match, (node                 ).data);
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
      reconcile(tree(match), tree(node));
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
  parent                   ,
  nodes                ,
  passed                          = () => false,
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



// The heaviest run of `nodes` already in order under `parent`: an increasing subsequence
// of their places, where an element outweighs every text node together. Of runs that
// weigh the same it keeps the later nodes, so a swap moves the earlier of the two, as a
// cursor walk does. A Fenwick tree holds the heaviest run ending at or before each place,
// so a long list costs n log n.
function staying(parent      , nodes                 ) {
  const places                    = new Map(
    [...parent.childNodes].map((node, at) => [node, at + 1]),
  );
  const size = places.size;
  const best                        = new Array(size + 1);
  let last               = null;
  for (const node of nodes) {
    const place = places.get(node);
    if (!place) continue;
    let before               = null;
    for (let i = place - 1; i > 0; i -= i & -i) {
      const candidate = best[i];
      if (candidate && (!before || candidate.weight >= before.weight))
        before = candidate;
    }
    const weight =
      (node.nodeType === Node.ELEMENT_NODE ? nodes.length + 1 : 1) +
      (before?.weight ?? 0);
    const chain        = { node, weight, previous: before };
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
const tree =                 (node   )                       =>
  node instanceof HTMLTemplateElement ? node.content : node;

// Only where the two disagree. An attribute both carry is left exactly as the page has
// it, which is how anything a script wrote beside the renderer's own survives.
function patchAttributes(live         , after         ) {
  const before = [...live.attributes].map(({ name, value }) => [name, value]         );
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
function restyle(live         , held        , next        ) {
  const parse = (text        ) => {
    const parsed = document.createElement("div").style;
    parsed.cssText = text;
    return parsed;
  };
  const names = (declared                     ) =>
    Array.from({ length: declared.length }, (_, at) => declared.item(at));
  const carried = parse(live.getAttribute("style") ?? "");
  for (const property of [...names(parse(held)), ...names(parse(next))])
    carried.removeProperty(property);
  const text = [carried.cssText, next.trim()].filter(Boolean).join(" ");
  if (text) live.setAttribute("style", text);
  else live.removeAttribute("style");
}

// Source text, so any run of whitespace separates two classes.
const tokens = (value        ) => value.split(/\s+/).filter(Boolean);

// Only the run of words that actually changed. Assigning `data` replaces the node's
// whole content, and the platform's replace-data step collapses every Range endpoint
// inside what it replaced — which is the user's own selection, in exactly the
// paragraph a revision rewrote while they were reading it. Trimming to the differing
// middle leaves every offset on either side of it where it was, so a selection over
// words the revision kept survives the words beside it changing.
function writeText(node               , next        ) {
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

const COLLAPSE = /\s+/g;

// A node and what says another is the same one: its `id`, or else its words, which a
// reindented source leaves equal.
const sibling = (node      )                => {
  if (node instanceof CharacterData)
    return { node, key: `${node.nodeType}:${node.data}` };
  if (!(node instanceof Element))
    throw new Error("Authored child nodes must be elements or character data");
  if (node.id) return { node, key: `${node.localName}#${node.id}` };
  const words = tree(node).textContent.replace(COLLAPSE, " ").trim();
  return { node, key: `1:${node.localName}:${words}` };
};

// What an edit leaves equal in a node it rewrites: that it is text, or which element it
// is. An `id` tells its element from every other, so one pairs by nothing else.
const kind = (node      ) =>
  node instanceof Element ? (node.id ? null : node.localName) : `#${node.nodeType}`;
