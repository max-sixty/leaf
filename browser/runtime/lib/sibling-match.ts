/* Which held sibling each new one stands for, wherever Leaf draws new markup over old:
   the page's revisions and a Markdown reading, as Source (records/source-revision.ts),
   and a message's or a file's rendered nodes (dom/dom-children.ts). What a pair keeps,
   such as its node, its focus and the words typed into it, is the caller's. */
import { diffArrays } from "/vendor/jsdiff.esm.js";

/** A node, and a `key` equal for two that are the same: an element's `id`, or else all
 *  it holds. */
export type Sibling<T> = Readonly<{ node: T; key: string }>;

/** Each node of `wanted` with the node of `held` it stands for. A key that each list
 *  holds once pairs wherever it moved. Between those pairs, equal keys pair in order. In
 *  each gap still left, siblings of one kind pair first with first, by the first of
 *  `kinds` and then the next, so a rewrite never takes the node of a sibling beyond one
 *  that didn't change. With no kinds, a changed sibling pairs with nothing. */
export function matchSiblings<T>(
  held: readonly Sibling<T>[],
  wanted: readonly Sibling<T>[],
  kinds: readonly ((node: T) => string | null)[],
): Map<T, T> {
  const matches = new Map<T, T>();
  const taken = new Set<T>();
  const pair = (from: Sibling<T>, to: Sibling<T>) => {
    matches.set(to.node, from.node);
    taken.add(from.node);
  };
  type Siblings = readonly Sibling<T>[];
  const guess = (before: Siblings, after: Siblings) => {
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
    before: Siblings,
    after: Siblings,
    [valueOf, ...looser]: readonly ((sibling: Sibling<T>) => unknown)[],
  ) => {
    if (!before.length || !after.length) return;
    if (!valueOf) return guess(before, after);
    const met = inOrder(before.map(valueOf), after.map(valueOf));
    for (const [a, b] of met) pair(before[a]!, after[b]!);
    let from = 0;
    let to = 0;
    for (const [a, b] of [...met, [before.length, after.length] as const]) {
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
  align(held, wanted, [({ node }) => matches.get(node) ?? node, ({ key }) => key]);
  return matches;
}

/** Each key `list` holds, with its sibling, or null where several share it. */
function singles<T>(list: readonly Sibling<T>[]) {
  const found = new Map<string, Sibling<T> | null>();
  for (const sibling of list)
    found.set(sibling.key, found.has(sibling.key) ? null : sibling);
  return found;
}

// The walk costs the square of the edits it finds. Past this many, as when a long table
// is sorted, only the ends of two lists pair.
const MOST_EDITS = 500;

/** The places of the equal values that the least edit of `before` into `after` leaves
 *  standing, in order. The ends pair before the walk, so an edit to one of several
 *  identical siblings leaves each of the others on its own node. */
function inOrder(before: readonly unknown[], after: readonly unknown[]) {
  const met: [before: number, after: number][] = [];
  const shorter = Math.min(before.length, after.length);
  let lead = 0;
  while (lead < shorter && before[lead] === after[lead]) met.push([lead, lead++]);
  let trail = 0;
  while (trail < shorter - lead && before.at(-1 - trail) === after.at(-1 - trail))
    trail++;
  // The walk leaves out each value the other list lacks, so a rewrite isn't an edit to it.
  const between = (list: readonly unknown[], other: ReadonlySet<unknown>) =>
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
    else for (let i = 0; i < run.value.length; i++) met.push([from[a++]!, to[b++]!]);
  }
  for (let i = trail; i > 0; i--) met.push([before.length - i, after.length - i]);
  return met;
}
