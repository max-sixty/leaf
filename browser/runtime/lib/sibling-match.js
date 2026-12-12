/* Compiled from sibling-match.ts by build/typescript.mjs; edit that file. */ /* Which held sibling each new one stands for, wherever Leaf draws new markup over old:
   the page's revisions and a Markdown reading, as Source (records/source-revision.ts),
   and a message's or a file's rendered nodes (dom/dom-children.ts). What a pair keeps,
   such as its node, its focus and the words typed into it, is the caller's. */
import { diffArrays } from "/vendor/jsdiff.esm.js";

/** A node, and a `key` equal for two that are the same: an element's `id`, or else all
 *  it holds. */


/** Each node of `wanted` with the node of `held` it stands for. A key that each list
 *  holds once pairs wherever it moved. Between those pairs, equal keys pair in order. In
 *  each gap still left, siblings of one kind pair first with first, by the first of
 *  `kinds` and then the next, so a rewrite never takes the node of a sibling beyond one
 *  that didn't change. With no kinds, a changed sibling pairs with nothing. */
export function matchSiblings   (
  held                       ,
  wanted                       ,
  kinds                                         ,
)            {
  const matches = new Map      ();
  const taken = new Set   ();
  const pair = (from            , to            ) => {
    matches.set(to.node, from.node);
    taken.add(from.node);
  };

  const guess = (before          , after          ) => {
    for (const kindOf of kinds) {
      const waiting = Map.groupBy(before, ({ node }) =>
        taken.has(node) ? null : kindOf(node),
      );
      waiting.delete(null);
      for (const to of after) {
        if (matches.has(to.node)) continue;
        const from = waiting.get(kindOf(to.node))?.shift();
        if (from) pair(from, to);
      }
    }
  };
  const align = (
    before          ,
    after          ,
    [same, ...looser]                                                            ,
  ) => {
    if (!before.length || !after.length) return;
    if (!same) return guess(before, after);
    const met = inOrder(before, after, same);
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

  const single = singles(held);
  for (const [key, to] of singles(wanted)) {
    const from = single.get(key);
    if (from && to) pair(from, to);
  }
  align(held, wanted, [
    (from, to) => matches.get(to.node) === from.node,
    (from, to) => from.key === to.key,
  ]);
  return matches;
}

/** Each key `list` holds, with its sibling, or null where several share it. */
function singles   (list                       ) {
  const found = new Map                           ();
  for (const sibling of list)
    found.set(sibling.key, found.has(sibling.key) ? null : sibling);
  return found;
}

// The walk costs the square of the edits it finds. Past this many, as in a long table
// whose every row changed, only the ends of two lists pair.
const MOST_EDITS = 500;

/** The places of the pairs a least edit of `before` into `after` leaves standing, in
 *  order. The ends pair before the walk, so an edit to one of several identical siblings
 *  leaves each of the others on its own node. */
function inOrder   (
  before              ,
  after              ,
  same                                  ,
) {
  const met                                    = [];
  const shorter = Math.min(before.length, after.length);
  let lead = 0;
  while (lead < shorter && same(before[lead] , after[lead] )) met.push([lead, lead++]);
  let trail = 0;
  while (trail < shorter - lead && same(before.at(-1 - trail) , after.at(-1 - trail) ))
    trail++;
  const [beforeEnd, afterEnd] = [before.length - trail, after.length - trail];
  let a = lead;
  let b = lead;
  for (const run of diffArrays(
    before.slice(lead, beforeEnd),
    after.slice(lead, afterEnd),
    { comparator: same, maxEditLength: MOST_EDITS },
  ) ?? []) {
    if (run.removed) a += run.value.length;
    else if (run.added) b += run.value.length;
    else for (let i = 0; i < run.value.length; i++) met.push([a++, b++]);
  }
  for (let i = 0; i < trail; i++) met.push([beforeEnd + i, afterEnd + i]);
  return met;
}
