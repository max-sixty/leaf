/**
 * The page's history: every passage of every revision, read from the files Leaf keeps
 * (`GET /api/history`). It is the one reading that the views of the whole page share,
 * each of which makes its own picture of it.
 *
 * A passage is a block of the page that says anything: an element that stands apart from
 * the words around it, as a paragraph, a list item, a table cell or a widget does
 * (`PassageBlock`). It holds the words its author wrote in that revision, as the
 * browser's `says` reads the same element before the user changes it, so a suggestion
 * they have decided since still holds both its sides.
 *
 * A passage keeps its number for as long as it lasts, through being moved or rewritten,
 * so a reader follows one by its number and matches no words itself. Between two
 * revisions, a passage is the same one where, in this order:
 *
 * - it stands in the same order with the same words and tag, under the same id;
 * - its own element has the same id;
 * - it says the same words elsewhere, which is a move;
 * - it stands among the blocks that one edit changed, near where it did, and keeps most
 *   of its words, the most alike of them first;
 * - it takes the place, in such an edit, of one with the same tag under the same id, as a
 *   table's new figure does of the old one.
 *
 * Any other is new, and one that nothing continues is gone.
 *
 * The browser pairs old and new for two other questions, and neither is this one. Drawing
 * a revision (`shared/sibling-match.ts`) decides which live node each new sibling takes,
 * so it pairs a rewrite by its place alone, within one parent, where a reader of the
 * history is misled by a pair that shares no words. A comparison's `pairByWords` pairs
 * blocks by their words only from a change's two ends, so one put in between two edits
 * parts them. Both rest on diffs bundled for the browser, which the server can't load.
 *
 * Each revision is sent as what it changed in the list before it, the first against none,
 * and as soon as it is read, so the reader of a page of a thousand revisions has the
 * first of them at once. Nothing is stored: a revision costs a parse of its document, and
 * one whose document is as it was costs none.
 */
import { diffArrays } from "diff";
import { Effect, Stream } from "effect";
import * as parse5 from "parse5";
import type { EventRecord } from "../records/events";
import type {
  ServedHistoryPassage,
  ServedHistoryRevision,
} from "../records/served-readings";
import { type PassageBlock, pagePassages } from "./passages";
import type { ComposedRegistry } from "./registry";
import { revisionEvents, storedDocument } from "./revisions";

type Numbered = PassageBlock & { readonly passage: number };
type Splice = ServedHistoryRevision["splices"][number];

// Past this many edits, two lists share too little to line up in order.
const MAX_EDITS = 2_000;
// How far from its old place in an edit a rewritten passage is looked for, which keeps an
// edit of thousands of blocks from comparing each with every other.
const NEAR = 40;

const sent = ({ passage, tag, id, words, says }: Numbered): ServedHistoryPassage => ({
  passage,
  tag,
  id,
  words,
  ...(says === words ? {} : { says }),
});

/** How much of two passages' words both hold, from 0 to 1, or 0 where less than most of
 *  the shorter's stand in the other. */
const likeness = (one: ReadonlySet<string>, other: ReadonlySet<string>) => {
  const both = one.intersection(other).size;
  return both >= 0.6 * Math.min(one.size, other.size)
    ? both / one.union(other).size
    : 0;
};

/** One run of blocks that an edit took out and the run it put there. */
interface Hunk {
  readonly at: number;
  readonly gone: ReadonlyArray<Numbered>;
  readonly come: ReadonlyArray<PassageBlock>;
}

const hunksOf = (was: ReadonlyArray<Numbered>, is: ReadonlyArray<PassageBlock>) => {
  const key = ({ tag, id, says, words }: PassageBlock) =>
    JSON.stringify([tag, id, says, words]);
  const before = was.map(key);
  const after = is.map(key);
  const parts = diffArrays(before, after, { maxEditLength: MAX_EDITS }) ?? [
    { value: before, removed: true, added: false },
    { value: after, removed: false, added: true },
  ];
  const hunks: Array<Hunk> = [];
  let [from, at] = [0, 0];
  for (const [i, { value, added, removed }] of parts.entries()) {
    const last = i > 0 && (parts[i - 1]!.added || parts[i - 1]!.removed);
    const open = last ? hunks.pop()! : { at, gone: [], come: [] };
    if (removed) {
      const gone = [...open.gone, ...was.slice(from, from + value.length)];
      hunks.push({ ...open, gone });
    } else if (added) {
      const come = [...open.come, ...is.slice(at, at + value.length)];
      hunks.push({ ...open, come });
    } else if (last) hunks.push(open);
    if (!added) from += value.length;
    if (!removed) at += value.length;
  }
  return hunks;
};

/** What turned `was` into the blocks `is`, and the list it leaves. `mint` numbers a
 *  passage that continues none. */
const follow = (
  was: ReadonlyArray<Numbered>,
  is: ReadonlyArray<PassageBlock>,
  mint: () => number,
): { readonly list: ReadonlyArray<Numbered>; readonly splices: Array<Splice> } => {
  const hunks = hunksOf(was, is);
  const left = new Set(hunks.flatMap(({ gone }) => gone));
  const numbers = new Map<PassageBlock, number>();
  const continues = (block: PassageBlock, from: Numbered | undefined) => {
    if (from === undefined || !left.delete(from)) return;
    numbers.set(block, from.passage);
  };
  const waiting = () =>
    hunks.flatMap(({ come }) => come).filter((block) => !numbers.has(block));

  const byId = new Map(
    [...left].filter(({ named }) => named).map((one) => [one.id, one]),
  );
  for (const block of waiting()) if (block.named) continues(block, byId.get(block.id));

  const bySays = Map.groupBy(
    [...left].filter(({ named }) => !named),
    ({ says }) => says,
  );
  for (const block of waiting())
    if (!block.named) {
      const same = bySays.get(block.says) ?? [];
      const near = same.findIndex(({ id }) => id === block.id);
      continues(block, same.splice(Math.max(0, near), 1)[0]);
    }

  for (const { gone, come } of hunks) {
    const wordsOf = (block: PassageBlock) => ({
      block,
      words: new Set(block.says.split(" ")),
    });
    const held = gone.map((one) => ({ one, ...wordsOf(one) }));
    const pairs = come.map(wordsOf).flatMap(({ block, words }, i) => {
      if (numbers.has(block)) return [];
      const middle = Math.round((i * gone.length) / come.length);
      return held
        .slice(Math.max(0, middle - NEAR), middle + NEAR)
        .map(({ one, words: old }) => ({ block, one, alike: likeness(old, words) }));
    });
    // The most alike first, and the earlier of two as alike.
    for (const { block, one, alike } of pairs.sort((a, b) => b.alike - a.alike))
      if (alike && left.has(one) && !numbers.has(block)) continues(block, one);
    const place = ({ tag, id, named }: PassageBlock) =>
      named ? null : JSON.stringify([tag, id]);
    const places = Map.groupBy(
      gone.filter((one) => left.has(one)),
      place,
    );
    for (const block of come)
      if (!numbers.has(block) && !block.named)
        continues(block, places.get(place(block))?.shift());
  }

  const list: Array<Numbered> = [];
  const splices: Array<Splice> = [];
  let from = 0;
  for (const { at, gone, come } of hunks) {
    const kept = at - list.length;
    list.push(...was.slice(from, from + kept));
    from += kept + gone.length;
    const add = come.map((block) => ({
      ...block,
      passage: numbers.get(block) ?? mint(),
    }));
    list.push(...add);
    splices.push({ at, drop: gone.length, add: add.map(sent) });
  }
  list.push(...was.slice(from));
  return { list, splices };
};

/** Finds the block of `is` that stands where the block at an index of `was` stood: the
 *  one it continues as, or else, where an edit took it out, one of the new blocks the edit
 *  put there. Those replace the ones it took out in order, and the last stands for any
 *  left over, as where two paragraphs become one. Null where the edit put none. */
export const placesTaken = (
  was: ReadonlyArray<PassageBlock>,
  is: ReadonlyArray<PassageBlock>,
) => {
  const fresh = -1;
  const { list, splices } = follow(
    was.map((block, passage) => ({ ...block, passage })),
    is,
    () => fresh,
  );
  return (index: number): PassageBlock | null => {
    const at = list.findIndex(({ passage }) => passage === index);
    if (at !== -1) return is[at]!;
    let grown = 0;
    for (const { at, drop, add } of splices) {
      const from = at - grown;
      if (from <= index && index < from + drop) {
        const added = is.filter(
          (_, i) => at <= i && i < at + add.length && list[i]!.passage === fresh,
        );
        const kept = list.filter(({ passage }) => from <= passage && passage < index);
        return added[index - from - kept.length] ?? added.at(-1) ?? null;
      }
      grown += add.length - drop;
    }
    return null;
  };
};

interface Held {
  readonly document: string;
  readonly packages: string;
  readonly registry: ComposedRegistry;
  readonly list: ReadonlyArray<Numbered>;
}

/** Each revision `events` put live, in order, as it is read. */
export const readPageHistory = (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
) => {
  let passages = 0;
  const mint = () => ++passages;
  return Stream.fromIterable(revisionEvents(events)).pipe(
    Stream.rechunk(1),
    Stream.mapAccumEffect(
      () => null as Held | null,
      (held, [revision, { activation = "", ts }]) =>
        Effect.gen(function* () {
          // A long history leaves the server free to answer others between revisions.
          yield* Effect.yieldNow;
          const stored = yield* storedDocument(pageDir, activation);
          const { document, packages } = stored;
          const line = (splices: ServedHistoryRevision["splices"]) => [
            { revision, activation, ts, splices },
          ];
          if (held?.document === document && held.packages === packages)
            return [held, line([])] as const;
          const registry =
            held?.packages === packages ? held.registry : yield* stored.readRegistry;
          // Without source positions, which take most of a parse's time.
          const tree = parse5.parse(yield* stored.readHtml, { scriptingEnabled: true });
          const { blocks } = pagePassages({ tree }, registry);
          const { list, splices } = follow(held?.list ?? [], blocks, mint);
          return [{ document, packages, registry, list }, line(splices)] as const;
        }),
    ),
  );
};
