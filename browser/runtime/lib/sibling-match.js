/* Compiled from sibling-match.ts by build/typescript.mjs; edit that file. */ /* Which held sibling each new one stands for, wherever Leaf draws new markup over old:
   the page's revisions and a Markdown reading, as Source (records/source-revision.ts),
   and a message's or a file's rendered nodes (dom/dom-children.ts). What a pair keeps,
   such as its node, its focus and the words typed into it, is the caller's. */
import { diffArrays } from "/vendor/jsdiff.esm.js";

/** A node; a `key` equal for two that are the same, an element's `id` or else all it
 *  holds; its `kind`, which it shares with a rewrite of it, or null where only an
 *  equal key makes two the same (`elementKind`); and its `signs`, any of which says two
 *  are the same where their keys differ, as they do once a save names one. */







const PRESSED_OR_FILLED = new Set(["a", "button", "input", "select", "textarea"]);

/** An element's kind: its tag, read with its attributes through `attribute`. One with an
 *  `id` has none, since its `id` tells it from every other. Nor has a link, a button or
 *  a field: kept as a changed one in its place, it would send the user's press somewhere
 *  else, or hold the words they typed for another. */
export const elementKind = (
  tag        ,
  attribute                                             ,
)                =>
  attribute("id") ||
  PRESSED_OR_FILLED.has(tag) ||
  (attribute("contenteditable") ?? "false") !== "false"
    ? null
    : tag;

/** Each node of `wanted` with the node of `held` it stands for. A key that each list
 *  holds once pairs wherever it moved, and then so does a sign. Between those pairs, equal
 *  keys pair in order. In each gap still left, siblings of one kind pair first with first,
 *  so a rewrite never takes the node of a sibling beyond one that didn't change. */
export function matchSiblings   (
  held                       ,
  wanted                       ,
)            {
  const matches = new Map      ();
  const taken = new Set   ();
  const pair = (from            , to            ) => {
    matches.set(to.node, from.node);
    taken.add(from.node);
  };

  const guess = (before          , after          ) => {
    const waiting = Map.groupBy(before, ({ kind }) => kind);
    waiting.delete(null);
    for (const to of after) {
      const from = waiting.get(to.kind)?.shift();
      if (from) pair(from, to);
    }
  };
  const align = (
    before          ,
    after          ,
    [valueOf, ...looser]                                               ,
  ) => {
    if (!before.length || !after.length) return;
    if (!valueOf) return guess(before, after);
    const met = inOrder(before.map(valueOf), after.map(valueOf));
    for (const [a, b] of met) pair(before[a] , after[b] );
    let from = 0;
    let to = 0;
    for (const [a, b] of [...met, [before.length, after.length]         ]) {
      align(
        before.slice(from, a).filter(({ node }) => !taken.has(node)),
        after.slice(to, b).filter(({ node }) => !matches.has(node)),
        looser,
      );
      from = a + 1;
      to = b + 1;
    }
  };

  for (const marks of [
    ({ key }            ) => [key],
    ({ signs }            ) => signs?.() ?? [],
  ]) {
    const single = singles(
      held.filter(({ node }) => !taken.has(node)),
      marks,
    );
    for (const [mark, to] of singles(
      wanted.filter(({ node }) => !matches.has(node)),
      marks,
    )) {
      const from = single.get(mark);
      if (from && to && !taken.has(from.node) && !matches.has(to.node)) pair(from, to);
    }
  }
  align(held, wanted, [({ node }) => matches.get(node) ?? node, ({ key }) => key]);
  return matches;
}

/** Each mark `list` holds, with its sibling, or null where several share it. */
function singles   (
  list                       ,
  marks                                            ,
) {
  const found = new Map                           ();
  for (const sibling of list)
    for (const mark of marks(sibling))
      found.set(mark, found.has(mark) ? null : sibling);
  return found;
}

// The walk costs the square of the edits it finds. Past this many, as when a long table
// is sorted, only the ends of two lists pair.
const MOST_EDITS = 500;

/** The places of the equal values that the least edit of `before` into `after` leaves
 *  standing, in order. The ends pair before the walk, so an edit to one of several
 *  identical siblings leaves each of the others on its own node. */
function inOrder(before                    , after                    ) {
  const met                                    = [];
  const shorter = Math.min(before.length, after.length);
  let lead = 0;
  while (lead < shorter && before[lead] === after[lead]) met.push([lead, lead++]);
  let trail = 0;
  while (trail < shorter - lead && before.at(-1 - trail) === after.at(-1 - trail))
    trail++;
  // The walk leaves out each value the other list lacks, so a rewrite isn't an edit to it.
  const between = (list                    , other                      ) =>
    [...list.keys()]
      .slice(lead, list.length - trail)
      .filter((at) => other.has(list[at]));
  const from = between(before, new Set(after));
  const to = between(after, new Set(before));
  let a = 0;
  let b = 0;
  for (const run of diffArrays(
    from.map((at) => before[at]),
    to.map((at) => after[at]),
    { maxEditLength: MOST_EDITS },
  ) ?? []) {
    if (run.removed) a += run.value.length;
    else if (run.added) b += run.value.length;
    else for (let i = 0; i < run.value.length; i++) met.push([from[a++] , to[b++] ]);
  }
  for (let i = trail; i > 0; i--) met.push([before.length - i, after.length - i]);
  return met;
}
