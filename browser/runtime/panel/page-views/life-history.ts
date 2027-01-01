/* What Life draws: the page's history turned to face its passages, so each is followed
 * from the revision that wrote it, through each rewrite, to the one that cut it.
 *
 * A passage is the history's own (page-history.ts), which keeps its number as it is
 * rewritten. A rewrite is read by sentence, so a clause changed in a long paragraph is a
 * small thing and the paragraph written anew a large one. */
import { AsyncResult, Atom, Option } from "/vendor/effect-ui.js";
import { elementById } from "../../readings/passages.js";
import { sentenceUnits } from "../../shared/text-alignment.js";
import { runtimeAtoms } from "../../state/context.js";
import { pageServerAtom } from "./dialog.js";
import { historyAtom, type PageHistory, type PastRevision } from "./page-history.js";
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
  /** The places in `revisions` of the first and last that hold it. */
  born: number;
  last: number;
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
  /** The words of the revision that holds the most. */
  most: number;
  /** The words of the last revision, and all those ever written. */
  now: number;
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

/** The life of every passage in what has been read of `history`, out of `due` revisions.
 *  `before` is the last reading of the same history, whose wordings this one takes as they
 *  are, so a history that comes in many pieces has each of its sentences read once. */
export function lifeOf(
  { revisions, whole }: PageHistory,
  due: number,
  said: readonly Said[],
  before?: PageLife,
): PageLife {
  const lives = new Map<number, { born: number; last: number; wordings: Wording[] }>();
  const sizes = new Map<ServedHistoryPassage, number>();
  const columns: Column[] = [];
  const days: number[] = [];
  let day = "";
  let ever = 0;
  for (const [column, revision] of revisions.entries()) {
    const { changes } = revision;
    const read = before?.revisions[column] === revision;
    for (const { passage, was, is } of changes) {
      if (!is) {
        lives.get(passage)!.last = column - 1;
        continue;
      }
      const size = was?.words === is.words ? sizes.get(was)! : countWords(is.words);
      sizes.set(is, size);
      if (was && was.words === is.words) continue;
      const wording = (read &&
        before.lives.get(passage)?.wordings.find(({ from }) => from === column)) || {
        from: column,
        words: is.words,
        was: was?.words ?? "",
        fresh: freshIn(was?.words ?? "", is.words),
      };
      for (const [from, to] of wording.fresh) ever += size * (to - from);
      const life = lives.get(passage);
      if (life) life.wordings.push(wording);
      else lives.set(passage, { born: column, last: Infinity, wordings: [wording] });
    }
    columns.push((read && before.columns[column]) || columnOf(revision, sizes));
    const date = new Date(revision.at).toDateString();
    if (date !== day) days.push(column);
    day = date;
  }
  const totals = columns.map(({ tops }) => tops.at(-1)!);
  const end = revisions.length - 1;
  const stood = new Map<string, number>();
  const marks = said.flatMap((one) => {
    const { at, words, thread } = one;
    const seen = revisions.findLastIndex((revision) => revision.at <= at);
    // Until the next revision is read, the last one may not be the one they saw.
    if (!revisions.length || (!whole && seen === end)) return [];
    const column = Math.max(0, seen);
    const place = standing(revisions[column]!, one);
    const key = `${column} ${place.passage} ${place.depth}`;
    const beside = stood.get(key) ?? 0;
    stood.set(key, beside + 1);
    return [{ at, words, thread, column, ...place, beside }];
  });
  return {
    revisions,
    columns,
    days,
    due: whole ? revisions.length : Math.max(due, revisions.length),
    whole,
    lives: new Map(
      Array.from(lives, ([passage, life]) => [
        passage,
        { passage, ...life, last: Math.min(life.last, end) },
      ]),
    ),
    most: totals.reduce((a, b) => Math.max(a, b), 1),
    now: totals.at(-1) ?? 0,
    ever: Math.round(ever),
    marks,
  };
}

/** What the user said, and how many revisions the log tells of. */
const logAtom = Atom.make((get) => {
  get(runtimeAtoms.revision);
  return get(pageServerAtom)!.requestJson("GET /api/events", {
    what: "the page’s log",
  });
});

export const lifeAtom = Atom.make((get): AsyncResult.AsyncResult<PageLife, unknown> => {
  const log = get(logAtom);
  const before = Option.getOrUndefined(
    Option.flatMap(
      get.self<AsyncResult.AsyncResult<PageLife, unknown>>(),
      AsyncResult.value,
    ),
  );
  const past = get(historyAtom);
  if (AsyncResult.isFailure(past)) return AsyncResult.failure(past.cause);
  const history = Option.getOrElse(AsyncResult.value(past), (): PageHistory => ({
    revisions: [],
    whole: false,
  }));
  return AsyncResult.map(log, (events) => {
    // A drawing costs as much as all that has been read, so one waits until it would add
    // a twentieth, which keeps a long history's drawings from holding up the page.
    const { length } = history.revisions;
    if (before && !history.whole && length < before.revisions.length * 1.05)
      return before;
    const { causes, said } = readLog(events);
    // What is said of a widget or a section stands with the first thing inside it.
    const inside = (id: string) =>
      Array.from(elementById(id)?.querySelectorAll("[id]") ?? [], (el) => el.id);
    return lifeOf(
      history,
      causes.size,
      said.map((one) => ({ ...one, ids: [...one.ids, ...one.ids.flatMap(inside)] })),
      before,
    );
  });
});
