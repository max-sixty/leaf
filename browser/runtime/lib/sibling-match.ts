/* Which held sibling each new one stands for, wherever Leaf draws new markup over old:
   the page's revisions and a Markdown reading, as Source (records/source-revision.ts),
   and a message's or a file's rendered nodes (dom/dom-children.ts). What a pair keeps,
   such as its node, its focus and the words typed into it, is the caller's. */
import { diffArrays } from "/vendor/jsdiff.esm.js";

/** A node; a `key` equal for two that are the same, an element's `id` or else all it
 *  holds; its `kind`, which it shares with a rewrite of it, or null where only an equal
 *  key makes two the same (`elementKind`); whether an `id` names it; and the `id`s
 *  inside it, for a page's own markup, where a script may hold what they name. */
export type Sibling<T> = Readonly<{
  node: T;
  key: string;
  kind: string | null;
  named: boolean;
  inside?: readonly string[];
}>;

const PRESSED_OR_FILLED = new Set(["a", "button", "input", "select", "textarea"]);

/** An element's kind: its tag, read with its attributes through `attribute`. A link, a
 *  button or a field has none: kept as a changed one in its place, it would send the
 *  user's press somewhere else, or hold the words they typed for another. */
export const elementKind = (
  tag: string,
  attribute: (name: string) => string | null | undefined,
): string | null =>
  PRESSED_OR_FILLED.has(tag) ||
  (attribute("contenteditable") ?? "false") !== "false"
    ? null
    : tag;

/** Each node of `wanted` with the node of `held` it stands for. A key that each list
 *  holds once pairs wherever it moved, and then two of a kind with an `id` inside them
 *  in common. Between those pairs, equal keys pair in order. In
 *  each gap still left, siblings of one kind pair first with first, so a rewrite never
 *  takes the node of a sibling beyond one that didn't change. There a held element with
 *  an `id` stands for nothing, since the `id` tells it from every other, and one that
 *  has just gained an `id` takes what the unnamed leave: an author often names a page's
 *  sections in a second save, and a script goes on holding what it drew in them. */
export function matchSiblings<T>(
  held: readonly Sibling<T>[],
  wanted: readonly Sibling<T>[],
): Map<T, T> {
  const matches = new Map<T, T>();
  const taken = new Set<T>();
  const pair = (from: Sibling<T>, to: Sibling<T>) => {
    matches.set(to.node, from.node);
    taken.add(from.node);
  };
  type Siblings = readonly Sibling<T>[];
  const guess = (before: Siblings, after: Siblings) => {
    const waiting = Map.groupBy(
      before.filter(({ named }) => !named),
      ({ kind }) => kind,
    );
    waiting.delete(null);
    for (const to of [
      ...after.filter(({ named }) => !named),
      ...after.filter(({ named }) => named),
    ]) {
      const from = waiting.get(to.kind)?.shift();
      if (from) pair(from, to);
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
  const around = new Map<string, Sibling<T>>();
  for (const from of held)
    if (!taken.has(from.node)) for (const id of from.inside ?? []) around.set(id, from);
  for (const to of wanted) {
    if (matches.has(to.node) || to.kind === null) continue;
    for (const id of to.inside ?? []) {
      const from = around.get(id);
      if (!from || from.kind !== to.kind || taken.has(from.node)) continue;
      pair(from, to);
      break;
    }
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
