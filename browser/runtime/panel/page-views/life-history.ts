/* What Life draws: the page's history turned to face its passages, so each is followed
 * from the revision that wrote it, through each rewrite, to the one that cut it.
 *
 * A passage is the history's own (page-history.ts), which keeps its number as it is
 * rewritten. A rewrite is read by sentence, so a clause changed in a long paragraph is a
 * small thing and the paragraph written anew a large one. */
import { AsyncResult, Atom, Option } from "/vendor/effect-ui.js";
import { elementById } from "../../readings/passages.js";
import { sentenceUnits } from "../../shared/text-alignment.js";
import {
  historyAtom,
  logAtom,
  type PageHistory,
  type PastRevision,
} from "./page-history.js";
import { readLog } from "./place-history.js";
import type { ServedHistoryPassage } from "../../../types/contract.js";

/** One wording of a passage, from the revision at `from` until its next. */
type Wording = Readonly<{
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
}>;
/** Something the user said or chose, at the revision they saw as they did. */
export type Mark = Readonly<{
  at: number;
  words: string;
  /** Null for a choice. */
  thread: string | null;
  column: number;
  /** Null where it was about the whole page. */
  passage: number | null;
  /** How far down the passage it stands, from 0 to 1. */
  depth: number;
  /** How many of the marks before it stand in the same place. */
  beside: number;
}>;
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
  /** How many words each passage holds of its own. */
  sizes: ReadonlyMap<ServedHistoryPassage, number>;
  /** How many words the columns have room for: those of the longest revision, or while
   *  more may come, somewhat more, so that the scale seldom changes. */
  room: number;
  /** All the words ever written. */
  ever: number;
  marks: readonly Mark[];
}>;

// A passage's words are collapsed (server/source/passages.ts), so a space parts two.
function countWords(words: string) {
  let count = words ? 1 : 0;
  for (let at = words.indexOf(" "); at >= 0; at = words.indexOf(" ", at + 1))
    count += 1;
  return count;
}

/** The sentences of `is` that `was` doesn't hold, as stretches of it. */
function freshIn(was: string, is: string) {
  if (!was) return [[0, 1]] as const;
  const held = new Set(
    Array.from(sentenceUnits.segment(was), ({ segment }) => segment.trim()),
  );
  const fresh: [number, number][] = [];
  for (const { segment, index } of sentenceUnits.segment(is)) {
    if (held.has(segment.trim())) continue;
    const from = index / is.length;
    const to = (index + segment.length) / is.length;
    const last = fresh.at(-1);
    if (last?.[1] === from) last[1] = to;
    else fresh.push([from, to]);
  }
  return fresh;
}

const columnOf = (
  { passages }: PastRevision,
  sizes: ReadonlyMap<ServedHistoryPassage, number>,
): Column => {
  const held = passages.filter((one) => sizes.get(one));
  const tops = new Float64Array(held.length + 1);
  for (const [i, one] of held.entries()) tops[i + 1] = tops[i]! + sizes.get(one)!;
  return {
    passages: Int32Array.from(held, ({ passage }) => passage),
    tops,
    opens: Uint8Array.from(held, ({ tag }, i) => (i && /^h[1-3]$/.test(tag) ? 1 : 0)),
  };
};

type Said = Readonly<{
  at: number;
  /** The revision they saw as they said it, where the log says. */
  revision: number | null;
  words: string;
  thread: string | null;
  ids: readonly string[];
  quote: string;
}>;
/** Where in `revision` something said of `ids` and `quote` stands. */
function standing({ passages }: PastRevision, { ids, quote }: Said) {
  const all = ({ words, says = words }: ServedHistoryPassage) => says;
  const holding = passages.filter(({ words }) => words);
  const named = ids.flatMap((id) => holding.filter((one) => one.id === id));
  const quotes = (one: ServedHistoryPassage) => all(one).includes(quote);
  const found = quote ? (named.find(quotes) ?? holding.find(quotes)) : undefined;
  if (!found) return { passage: named[0]?.passage ?? null, depth: 0.5 };
  const middle = all(found).indexOf(quote) + quote.length / 2;
  return { passage: found.passage, depth: middle / all(found).length };
}
function marksOf({ revisions, whole }: PageHistory, said: readonly Said[]): Mark[] {
  const stood = new Map<string, number>();
  return said.flatMap((one) => {
    const { at, revision, words, thread } = one;
    const seen = revisions.findLastIndex((past) =>
      revision === null ? past.at <= at : past.revision <= revision,
    );
    // Until the next revision is read, the last one may not be the one they saw.
    if (!revisions.length || (!whole && seen === revisions.length - 1)) return [];
    const column = Math.max(0, seen);
    const place = standing(revisions[column]!, one);
    const key = `${column} ${place.passage} ${place.depth}`;
    const beside = stood.get(key) ?? 0;
    stood.set(key, beside + 1);
    return [{ at, words, thread, column, ...place, beside }];
  });
}

/** The life of every passage in what has been read of `history`, out of `due` revisions.
 *  It goes on from `before`, the last reading, where that is the start of this one, so a
 *  history that comes in many pieces has each of its revisions read once. */
export function lifeOf(
  history: PageHistory,
  due: number,
  said: readonly Said[],
  before?: PageLife,
): PageLife {
  const { revisions, whole } = history;
  const read = before?.revisions.length ?? 0;
  const start =
    read && before?.revisions.at(-1) === revisions[read - 1] ? before : undefined;
  const lives = new Map(start?.lives);
  const sizes = new Map(start?.sizes);
  const columns = [...(start?.columns ?? [])];
  const days = [...(start?.days ?? [])];
  let ever = start?.ever ?? 0;
  for (const revision of revisions.slice(columns.length)) {
    const column = columns.length;
    for (const { passage, was, is } of revision.changes) {
      const life = lives.get(passage);
      if (!is) {
        lives.set(passage, { ...life!, cut: column });
        continue;
      }
      const same = was?.words === is.words;
      const size = same ? sizes.get(was)! : countWords(is.words);
      sizes.set(is, size);
      if (same) continue;
      const fresh = freshIn(was?.words ?? "", is.words);
      for (const [from, to] of fresh) ever += size * (to - from);
      const wording = { from: column, words: is.words, was: was?.words ?? "", fresh };
      lives.set(
        passage,
        life
          ? { ...life, wordings: [...life.wordings, wording] }
          : { passage, born: column, cut: null, wordings: [wording] },
      );
    }
    const day = (at: number) => new Date(at).toDateString();
    if (!column || day(revisions[column - 1]!.at) !== day(revision.at))
      days.push(column);
    columns.push(columnOf(revision, sizes));
  }
  const most = columns.reduce((top, { tops }) => Math.max(top, tops.at(-1)!), 1);
  return {
    revisions,
    columns,
    days,
    due: whole ? revisions.length : Math.max(due, revisions.length),
    whole,
    lives,
    sizes,
    room: whole ? most : 2 ** (Math.ceil(Math.log2(most) * 2) / 2),
    ever,
    marks: marksOf(history, said),
  };
}

/** What the user said, and how many revisions the log tells of. */
const saidAtom = Atom.make((get) =>
  AsyncResult.map(get(logAtom), (events) => {
    const { causes, said } = readLog(events);
    // What is said of a widget or a section stands with the first thing inside it.
    const inside = (id: string) => [
      id,
      ...Array.from(elementById(id)?.querySelectorAll("[id]") ?? [], (el) => el.id),
    ];
    return {
      due: causes.size,
      said: said.map(({ ids, anchor, ...one }) => ({
        ...one,
        ids: [...ids, anchor?.element ?? []].flat().flatMap(inside),
        quote: anchor?.quote ?? "",
      })),
    };
  }),
);

/** Whether the view is on show, which it says itself. */
export const lifeShownAtom = Atom.make(false);

/** The page's life. Hidden behind another view it stays as it was, and hears nothing. */
export const lifeAtom = Atom.make((get): AsyncResult.AsyncResult<PageLife, unknown> => {
  const standing = Option.getOrElse(
    get.self<AsyncResult.AsyncResult<PageLife, unknown>>(),
    () => AsyncResult.initial<PageLife, unknown>(true),
  );
  if (!get(lifeShownAtom)) return standing;
  const log = get(saidAtom);
  const past = get(historyAtom);
  if (AsyncResult.isFailure(past)) return AsyncResult.failure(past.cause);
  const history = Option.getOrElse(AsyncResult.value(past), (): PageHistory => ({
    revisions: [],
    whole: false,
  }));
  const before = Option.getOrUndefined(AsyncResult.value(standing));
  // A history let go of while the view was hidden is read from its start again.
  if (before?.whole && !history.whole) return standing;
  return AsyncResult.map(log, ({ due, said }) => lifeOf(history, due, said, before));
});
