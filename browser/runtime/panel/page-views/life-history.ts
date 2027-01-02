/* What Life draws: the page's history turned to face its passages, so each is followed
 * from the revision that wrote it, through each rewrite, to the one that cut it.
 *
 * A passage is the history's own (page-history.ts), which keeps its number as it is
 * rewritten. What a rewrite made new is what its redline shows as put in. */
import { AsyncResult, Atom, Option } from "/vendor/effect-ui.js";
import { keptQuotes } from "../../readings/quote-search.js";
import { EDGE } from "../../readings/segment-text.js";
import { alignInlineText } from "../../shared/text-alignment.js";
import {
  historyAtom,
  type PageHistory,
  pageLogAtom,
  type PastRevision,
} from "./page-history.js";
import type { Said } from "./page-log.js";

/** One wording of a passage, from the revision at `from` until its next. */
export type Wording = Readonly<{
  from: number;
  words: string;
  /** What it replaced, empty for the first. */
  was: string;
  /** The stretches of it that are new, each as its two ends from 0 to 1. */
  fresh: readonly (readonly [number, number])[];
}>;
export type PassageLife = Readonly<{
  passage: number;
  /** The places in `revisions` of the one that wrote it, and the one that cut it. */
  born: number;
  cut: number | null;
  /** Oldest first. */
  wordings: readonly Wording[];
  /** How many words the last of them has. */
  size: number;
}>;
/** Where something the user said stands: in the revision they saw as they said it, and on
 *  a passage of it, or on none where it was of the page or nothing tells which. */
type Standing = Readonly<{
  column: number;
  passage: number | null;
  /** How far down the passage, from 0 to 1. */
  depth: number;
}>;
/** All that the user said in one place. */
export type Mark = Standing & Readonly<{ said: readonly Said[] }>;
/** The passages of one revision that hold words of their own, in reading order. They are
 *  typed arrays, since a long history has a million places in its columns. */
type Column = Readonly<{
  passages: Int32Array;
  /** How many words stand above each, and last, how many there are in all. */
  tops: Float64Array;
  /** 1 for one that begins a section. */
  opens: Uint8Array;
}>;
export type PageLife = Readonly<{
  revisions: readonly PastRevision[];
  /** One for each of `revisions`. */
  columns: readonly Column[];
  /** The places in `revisions` of the first of each day. */
  days: readonly number[];
  /** How many revisions there are to read, those not read yet included. */
  due: number;
  whole: boolean;
  lives: ReadonlyMap<number, PassageLife>;
  /** How many words the columns have room for: those of the longest revision, or while
   *  more may come, somewhat more, so that the scale seldom changes. */
  room: number;
  stands: ReadonlyMap<Said, Standing>;
  marks: readonly Mark[];
}>;

/** The stretches of `is` that its redline against `was` shows as put in. */
function freshIn(was: string, is: string) {
  const fresh: [number, number][] = [];
  let at = 0;
  for (const { kind, text } of alignInlineText(was, is)) {
    if (kind === "delete") continue;
    const from = at;
    at += text.length;
    if (kind === "insert") fresh.push([from / is.length, at / is.length]);
  }
  return fresh;
}

const columnOf = (
  { passages }: PastRevision,
  lives: ReadonlyMap<number, PassageLife>,
): Column => {
  const sizeOf = (passage: number) => lives.get(passage)!.size;
  const held = passages.filter(({ passage }) => sizeOf(passage));
  const tops = new Float64Array(held.length + 1);
  for (const [i, { passage }] of held.entries())
    tops[i + 1] = tops[i]! + sizeOf(passage);
  return {
    passages: Int32Array.from(held, ({ passage }) => passage),
    tops,
    opens: Uint8Array.from(held, ({ tag }, i) => (i && /^h[1-3]$/.test(tag) ? 1 : 0)),
  };
};

/** The words of some of a revision's passages, as a quote is looked for in the page's. */
function readingOf(passages: PastRevision["passages"]) {
  let rawStart = 0;
  const segments = passages.map(({ passage, words }) => {
    const at = rawStart;
    rawStart += words.length + EDGE.length;
    return {
      ...{ passage, words: null, block: null, textBlock: null, gen: null },
      ...{ node: new Text(words), start: 0, end: words.length },
      ...{ breakBefore: true, rawStart: at },
    };
  });
  const raw = passages.map(({ words }) => words).join(EDGE);
  return {
    raw,
    segments,
    positions: new WeakMap<Text, number>(),
    fences: [],
    walls: [],
  };
}

/** The passage of `revision` that something said stands on, by what the anchor says of the
 *  revision it was made in. A quote is found as it is on the page (`findQuote`), first
 *  under the id it was made in and then anywhere, since the history holds only each
 *  passage's nearest id. What was said of several passages stands on the first. */
function standing({ passages }: PastRevision, { ids, anchor: said }: Said) {
  const anchor = said?.passages?.[0] ?? said;
  const holding = passages.filter(({ words }) => words);
  const under = (id: string) => holding.filter((one) => one.id === id);
  if (!anchor?.quote) {
    const named = [...ids, ...(anchor?.element ? [anchor.element] : [])];
    return { passage: named.flatMap(under)[0]?.passage ?? null, depth: 0.5 };
  }
  const own = anchor.element ? under(anchor.element) : [];
  const { findQuote } = keptQuotes();
  // No words beside a quote start or end in a space as the page is read, though a side
  // can be the edge of its block (readings/quote-search.js, `BLOCK_EDGE`).
  const sides = {
    ...(anchor.prefix !== undefined && {
      prefix: anchor.prefix.trim() || anchor.prefix,
    }),
    ...(anchor.suffix !== undefined && {
      suffix: anchor.suffix.trim() || anchor.suffix,
    }),
  };
  for (const among of [own, holding]) {
    const [found] = findQuote(readingOf(among), anchor.quote, sides);
    if (!found) continue;
    const middle = (found.start + found.end) / 2;
    return { passage: found.passage, depth: middle / found.node.length };
  }
  return { passage: own.length === 1 ? own[0]!.passage : null, depth: 0.5 };
}

/** The life of every passage in what has been read of `history`, out of `due` revisions.
 *  It goes on from `before`, the last reading, where that is the start of this one, so a
 *  history that comes in many pieces has each of its revisions read once. */
export function lifeOf(
  { revisions, whole }: PageHistory,
  due: number,
  said: readonly Said[],
  before?: PageLife,
): PageLife {
  const read = before?.revisions.length ?? 0;
  const start =
    read && before?.revisions.at(-1) === revisions[read - 1] ? before : undefined;
  const lives = new Map(start?.lives);
  const columns = [...(start?.columns ?? [])];
  const days = [...(start?.days ?? [])];
  for (const revision of revisions.slice(columns.length)) {
    const column = columns.length;
    for (const { passage, was, is } of revision.changes) {
      const life = lives.get(passage);
      if (!is) lives.set(passage, { ...life!, cut: column });
      else if (was?.words !== is.words) {
        const wording = {
          from: column,
          words: is.words,
          was: was?.words ?? "",
          fresh: freshIn(was?.words ?? "", is.words),
        };
        lives.set(passage, {
          ...(life ?? { passage, born: column, cut: null }),
          wordings: [...(life?.wordings ?? []), wording],
          size: is.words ? is.words.split(/\s+/).length : 0,
        });
      }
    }
    const day = (at: number) => new Date(at).toDateString();
    if (!column || day(revisions[column - 1]!.at) !== day(revision.at))
      days.push(column);
    columns.push(columnOf(revision, lives));
  }

  const stands = new Map<Said, Standing>();
  for (const one of said) {
    const seen = revisions.findLastIndex((past) =>
      one.revision === null ? past.at <= one.at : past.revision <= one.revision,
    );
    // Until the next revision is read, the last one may not be the one they saw.
    if (!revisions.length || (!whole && seen === revisions.length - 1)) continue;
    const column = Math.max(0, seen);
    stands.set(
      one,
      start?.stands.get(one) ?? { column, ...standing(revisions[column]!, one) },
    );
  }
  const marks = Map.groupBy(
    stands,
    ([, { column, passage }]) => `${column} ${passage}`,
  );

  const most = columns.reduce((top, { tops }) => Math.max(top, tops.at(-1)!), 1);
  return {
    revisions,
    columns,
    days,
    due: whole ? revisions.length : Math.max(due, revisions.length),
    whole,
    lives,
    room: whole ? most : 2 ** (Math.ceil(Math.log2(most) * 2) / 2),
    stands,
    marks: Array.from(marks.values(), (all) => ({
      ...all[0]![1],
      said: all.map(([one]) => one),
    })),
  };
}

/** Whether the view is on show, which it says itself. */
export const lifeShownAtom = Atom.make(false);

/** The page's life. Hidden behind another view it stays as it was, and hears nothing. */
export const lifeAtom = Atom.make((get): AsyncResult.AsyncResult<PageLife, unknown> => {
  const standing = Option.getOrElse(
    get.self<AsyncResult.AsyncResult<PageLife, unknown>>(),
    () => AsyncResult.initial<PageLife, unknown>(true),
  );
  if (!get(lifeShownAtom)) return standing;
  const log = get(pageLogAtom);
  const past = get(historyAtom);
  if (AsyncResult.isFailure(past)) return AsyncResult.failure(past.cause);
  const history = Option.getOrElse(AsyncResult.value(past), (): PageHistory => ({
    revisions: [],
    whole: false,
  }));
  const before = Option.getOrUndefined(AsyncResult.value(standing));
  // A history let go of while the view was hidden is read from its start again.
  if (before?.whole && !history.whole) return standing;
  return AsyncResult.map(log, ({ causes, said }) =>
    lifeOf(history, causes.size, said, before),
  );
});
