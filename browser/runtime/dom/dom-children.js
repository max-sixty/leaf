/* Compiled from dom-children.ts by build/typescript.mjs; edit that file. */ /* Retained DOM child reconciliation.

   Every placement here goes through dom-move.js: `move` keeps focus in a node it moves,
   and `setChildLists` puts the page's selection back with `holdSelection`. dom-move.js
   is the runtime's, and a library module imports only the modules beside it, so this
   module stays in the runtime (browser/runtime/AGENTS.md, "The library of shared web code"). */
import { elementKind, matchSiblings,              } from "../lib/sibling-match.js";
import { holdSelection, move } from "./dom-move.js";

// Make `parent`'s children `nodes`, in order, without moving a node already in place.
export function setChildren(parent                   , nodes                ) {
  setChildLists([[parent, nodes]]);
}

// Whether `parent`'s children are `nodes`, in order.
const standsAs = (parent                   , nodes                 ) => {
  let child = parent.firstChild;
  for (const node of nodes) {
    if (child !== node) return false;
    child = child.nextSibling;
  }
  return child === null;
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
  if (placed.every(([parent, nodes]) => standsAs(parent, nodes))) return;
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

// Order this renderer's children without taking ownership of their siblings.
export function orderChildren(parent                   , nodes                 ) {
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
  const matches = matchSiblings(held.map(sibling), wanted.map(sibling));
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
  setChildren(live, placed);
}

// Put `nodes` in order under `parent`, walking past the children `passed` names, and
// moving only a node that is not already where it belongs. A retained move within one
// shadow-including tree preserves native state where the browser supports it (`move`),
// but the browser still lays the node out afresh, which loses the reader's place where
// its scroll anchoring stood on that node. So the elements that stay are the most that
// can (`staying`), and text moves around them: a redraw that drops a section moves the
// whitespace that stood after it, and one that moves a paragraph past several others
// moves that paragraph alone.
function order(
  parent                   ,
  nodes                 ,
  passed                          = () => false,
) {
  const stay = staying(parent, nodes);
  let cursor = parent.firstChild;
  for (const node of nodes) {
    while (cursor && passed(cursor)) cursor = cursor.nextSibling;
    if (node === cursor) cursor = cursor.nextSibling;
    // Whatever stands between is moved after it, where it belongs.
    else if (stay.has(node)) cursor = node.nextSibling;
    else move(parent, node, cursor);
  }
}



// The longest run of `nodes`' elements already in order under `parent`: a longest
// increasing subsequence of their places. `ends` holds, for each length, the run that
// ends soonest, so a binary search finds the one a node lengthens.
function staying(parent      , nodes                 ) {
  const places = new Map([...parent.childNodes].map((node, place) => [node, place]));
  const ends        = [];
  for (const node of nodes) {
    const place = places.get(node             );
    if (place === undefined || !(node instanceof Element)) continue;
    let [length, longest] = [0, ends.length];
    while (length < longest) {
      const middle = (length + longest) >> 1;
      if (ends[middle] .place < place) length = middle + 1;
      else longest = middle;
    }
    ends[length] = { node, place, before: ends[length - 1] };
  }
  const stay = new Set      ();
  for (let run = ends.at(-1); run; run = run.before) stay.add(run.node);
  return stay;
}

// A template's tree is its content fragment, not its children; `childNodes` is empty
// however much markup it holds.
const tree =                 (node   )                       =>
  node instanceof HTMLTemplateElement ? node.content : node;

// Only where the two disagree, so an attribute both carry alike is not written.
function patchAttributes(live         , after         ) {
  for (const name of live.getAttributeNames())
    if (!after.hasAttribute(name)) live.removeAttribute(name);
  for (const { name, value } of after.attributes)
    if (live.getAttribute(name) !== value) live.setAttribute(name, value);
}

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
// reindented source leaves equal, with where a link leads.
const sibling = (node      )                => {
  if (node instanceof CharacterData)
    return { node, key: `${node.nodeType}:${node.data}`, kind: `#${node.nodeType}` };
  if (!(node instanceof Element))
    throw new Error("Authored child nodes must be elements or character data");
  const kind = elementKind(node.localName, (name) => node.getAttribute(name));
  if (node.id) return { node, key: `${node.localName}#${node.id}`, kind };
  const words = tree(node).textContent.replace(COLLAPSE, " ").trim();
  const href = node.getAttribute("href") ?? "";
  return { node, key: `1:${node.localName}:${href}:${words}`, kind };
};
