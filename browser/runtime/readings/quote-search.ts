/* Where a quote's words stand in a reading, and which copy of them an anchor names.

   A quote and a reading are compared by their letters: their characters without
   whitespace or edges (`spellingOf`). A copy stands wherever the reading holds the
   quote's letters and parts them as the quote does: whitespace or an edge where the
   quote has a space, and nothing or an edge where it has none. An edge is where two
   inline elements meet, and only the page's CSS says whether a word ends there, so it
   reads either way. tests/quote_cases.json holds the cases, which
   server/source/passages.ts answers alike.

   A search reads the whole reading. `keptQuotes` keeps the copies of the quotes anchor
   placement names for as long as the reading stands, and says which of those quotes a
   change can have moved, so only they are searched for again. */

import { isWithin } from "../lib/composed-tree.js";
import { COLLAPSE, COLLAPSE_CHARS } from "../state/kernel-facts.js";
import {
  EDGE,
  neighborhood,
  pointAt,
  segmentAt,
  spacedFrom,
  spanOf,
  unparted,
} from "./segment-text.js";
import type { RawSegment, SearchableReading } from "./segment-text.js";

const GAPS = new RegExp(`[${EDGE}${COLLAPSE_CHARS}]+`, "g");
const SPACE = new RegExp(`[${COLLAPSE_CHARS}]`);
/** A quote's or a reading's letters. Two quotes spelled alike can stand on the same
 *  words. */
export const spellingOf = (text: string) => text.replace(GAPS, "");

type Letters = { spelling: string; places: Int32Array };
type Raw = Pick<SearchableReading, "raw">;
const spelled = new WeakMap<Raw, Letters>();
// A reading's letters, and where each stands in raw.
function lettersOf(reading: Raw): Letters {
  let letters = spelled.get(reading);
  if (!letters) {
    const { raw } = reading;
    const spelling = spellingOf(raw);
    const places = new Int32Array(spelling.length);
    for (let i = 0, n = 0; n < places.length; i++)
      if (raw.charCodeAt(i) === spelling.charCodeAt(n)) places[n++] = i;
    spelled.set(reading, (letters = { spelling, places }));
  }
  return letters;
}

/** Each place `string` starts in `text`, copies that overlap included. */
export function* eachPlace(text: string, string: string) {
  if (string)
    for (let at = text.indexOf(string); at >= 0; at = text.indexOf(string, at + 1))
      yield at;
}

// A copy of a quote: its span of raw, and of the reading's letters.
type Copy = { from: number; to: number; first: number; end: number };

/** Each copy of `quote` in a reading, copies that overlap included. Page search asks it
 *  of its own folding of the page's words (passage-search.js). */
export function* copiesOf(reading: Raw, quote: string): Generator<Copy> {
  const words = quote.split(COLLAPSE).filter(Boolean);
  const spaced = new Set<number>();
  let length = 0;
  for (const word of words) {
    spaced.add(length);
    length += word.length;
  }
  const { raw } = reading;
  const said = words.join(" ");
  const { spelling, places } = lettersOf(reading);
  const place = (n: number) => places[n] as number;
  const partedAlike = (first: number) => {
    if (raw.startsWith(said, place(first))) return true;
    for (let k = 1; k < length; k++) {
      const [last, next] = [place(first + k - 1) + 1, place(first + k)];
      if (spaced.has(k) ? last === next : SPACE.test(raw.slice(last, next)))
        return false;
    }
    return true;
  };
  for (const first of eachPlace(spelling, words.join("")))
    if (partedAlike(first)) {
      const end = first + length;
      yield { from: place(first), to: place(end - 1) + 1, first, end };
    }
}

/** The side of a passage that begins or ends its block, such as a row's whole words: it
 *  says so and nothing of the block beyond, which a sort or a filter changes. */
export const BLOCK_EDGE = "\n";

// Whether a copy that ends or starts at `at` meets the edge of its block there: no word
// stands between it and the nearest run of words the reading sets apart.
function atBlockEdge(reading: SearchableReading, at: number, before: boolean) {
  const { raw, segments } = reading;
  let k = segmentAt(reading, before ? at : at - 1);
  if (!before) k++;
  const apart = () => {
    const [segment, previous] = [segments[k], segments[k - 1]];
    return !segment || !previous || spacedFrom(segment, previous);
  };
  while (!apart()) k += before ? -1 : 1;
  const edge = segments[k]?.rawStart ?? raw.length;
  return !spellingOf(before ? raw.slice(edge, at) : raw.slice(at, edge));
}

// Whether the words on one side of a copy, which ends or starts at `at`, are exactly
// those stored. A partial match is evidence that the page moved on, and acting on it
// would put a comment on words it was never made on. An empty side says the copy meets
// the edge of its cell there, and a side the anchor doesn't store says nothing.
function holds(
  reading: SearchableReading,
  at: number,
  want: string | undefined,
  before: boolean,
) {
  if (want === undefined) return true;
  if (want === BLOCK_EDGE) return atBlockEdge(reading, at, before);
  const there = neighborhood(reading, at, want.length || 1, before);
  if (!want) return there === "";
  return before ? there.endsWith(want) : there.startsWith(want);
}

// The copies an anchor chooses among, of a reading's `copies` of its quote: those under
// `within` that no wall parts. Where copies overlap, as "aa" does in "aaa", only the
// first counts, since that is the quote repeating itself.
function candidates<S extends RawSegment>(
  reading: SearchableReading<S>,
  copies: readonly Copy[],
  within?: Element | null,
) {
  const stands = (at: number) => isWithin(pointAt(reading, at)?.node, within);
  let past = -1;
  return copies.filter(({ from, to }) => {
    if (from < past || (within && !(stands(from) && stands(to - 1)))) return false;
    past = to;
    return unparted(reading, from, to);
  });
}

/** The text nodes the page reads where a change landed, one run of them with no other
 *  text between, and those it reads on each side, nearest first, out to as many letters
 *  as asked or the reading's edge. */
export type Landing = {
  readonly before: readonly Text[];
  readonly within: readonly Text[];
  readonly after: readonly Text[];
};

/** What is known of a kept quote since a change last moved it. */
type KeptQuote = {
  readonly letters: string;
  readonly copies: WeakMap<SearchableReading, readonly Copy[]>;
  /** The text nodes under each copy, and the one each copy runs on into. */
  readonly nodes: Map<Node, Node | undefined>;
  /** The letters of each context stored before and after it, where a reading held
   *  several copies to tell apart. */
  readonly prefixes: Set<string>;
  readonly suffixes: Set<string>;
};
const keptQuote = (quote: string): KeptQuote => ({
  letters: spellingOf(quote),
  copies: new WeakMap(),
  nodes: new Map(),
  prefixes: new Set(),
  suffixes: new Set(),
});

const spell = (nodes: readonly Text[]) =>
  spellingOf(nodes.map(({ data }) => data).join(""));
// Whether a copy of `letters` in `words` holds a letter of words[from..to), or stands
// across it where it is empty.
const standsOver = (words: string, from: number, to: number, letters: string) =>
  words
    .slice(Math.max(0, from - letters.length + 1), to + letters.length - 1)
    .includes(letters);

// Asks of a quote whether a landing can have moved it.
function movedAt({ before, within, after }: Landing) {
  const [ahead, behind] = [spell(before.toReversed()), spell(after)];
  const words = ahead + spell(within) + behind;
  const [from, to] = [ahead.length, words.length - behind.length];
  const [last, next] = [before[0], after[0]];
  return ({ letters, nodes, prefixes, suffixes }: KeptQuote) => {
    // A copy the change made, or one it parted.
    if (standsOver(words, from, to, letters)) return true;
    if (last && next && nodes.get(last) === next) return true;
    // A copy whose context agrees as far as the change.
    if (prefixes.size)
      for (const at of eachPlace(words.slice(to), letters)) {
        const between = words.slice(to, to + at);
        if ([...prefixes].some((prefix) => prefix.endsWith(between))) return true;
      }
    if (suffixes.size)
      for (const at of eachPlace(ahead, letters)) {
        const between = ahead.slice(at + letters.length);
        if ([...suffixes].some((suffix) => suffix.startsWith(between))) return true;
      }
    return false;
  };
}

/** The quotes anchor placement keeps, and the search for a quote. */
export function keptQuotes() {
  let kept = new Map<string, KeptQuote>();
  function copiesIn(reading: SearchableReading, quote: string): readonly Copy[] {
    const entry = kept.get(quote);
    if (!entry) return [...copiesOf(reading, quote)];
    let copies = entry.copies.get(reading);
    if (!copies) {
      entry.copies.set(reading, (copies = [...copiesOf(reading, quote)]));
      const { segments } = reading;
      for (const { from, to } of copies) {
        let k = segmentAt(reading, from);
        for (let at = segments[k]; at; at = segments[++k]) {
          const next = segments[k + 1];
          const on = next && next.rawStart < to;
          if (on || !entry.nodes.has(at.node))
            entry.nodes.set(at.node, on ? next.node : undefined);
          if (!on) break;
        }
      }
    }
    return copies;
  }
  const name = (moved: (quote: KeptQuote) => boolean): ReadonlySet<string> => {
    const names = new Set<string>();
    for (const [quote, entry] of kept) if (moved(entry)) names.add(quote);
    for (const quote of names) kept.set(quote, keptQuote(quote));
    return names;
  };
  return {
    trackQuotes(quotes: Iterable<string>) {
      kept = new Map(
        [...quotes].map((quote) => [quote, kept.get(quote) ?? keptQuote(quote)]),
      );
    },
    /** How many copies `findQuote` chooses among. */
    quoteCopies: <S extends RawSegment>(
      reading: SearchableReading<S>,
      quote: string,
      within?: Element | null,
    ) => candidates(reading, copiesIn(reading, quote), within).length,
    /** The segments of the copy an anchor names, or none: the only one whose stored
     *  sides both hold, or where none do, a sole copy, whatever stands beside it. Where
     *  several do, no copy is named: document order is no identity. */
    findQuote<S extends RawSegment>(
      reading: SearchableReading<S>,
      quote: string,
      { prefix, suffix }: { prefix?: string; suffix?: string },
      within?: Element | null,
    ): S[] {
      const copies = copiesIn(reading, quote);
      const [ahead, behind] = [spellingOf(prefix ?? ""), spellingOf(suffix ?? "")];
      if (copies.length > 1) {
        const entry = kept.get(quote);
        if (prefix !== undefined) entry?.prefixes.add(ahead);
        if (suffix !== undefined) entry?.suffixes.add(behind);
      }
      // The letters beside a copy refute most, so few are looked for in the section.
      const { spelling } = lettersOf(reading);
      const agreeing = copies.filter(
        ({ first, end }) =>
          spelling.endsWith(ahead, first) && spelling.startsWith(behind, end),
      );
      const told: Copy[] = [];
      for (const copy of candidates(reading, agreeing, within))
        if (
          holds(reading, copy.from, prefix, true) &&
          holds(reading, copy.to, suffix, false) &&
          told.push(copy) > 1
        )
          return [];
      const [copy, other] = told.length ? told : candidates(reading, copies, within);
      return copy && !other ? spanOf(reading, copy.from, copy.to) : [];
    },
    /** The kept quotes a change can have moved, each to be asked again: it took the text
     *  `left` out of its place, and landed where `read` says, given how many letters to
     *  read on each side. It may name a quote whose place turns out the same. */
    moved(
      left: ReadonlySet<Node>,
      read: (reach: number) => readonly Landing[],
    ): ReadonlySet<string> {
      if (!kept.size) return new Set();
      let reach = 0;
      for (const { letters, prefixes, suffixes } of kept.values()) {
        reach = Math.max(reach, letters.length);
        for (const side of [...prefixes, ...suffixes])
          reach = Math.max(reach, letters.length + side.length);
      }
      const landings = read(reach);
      const touched = left.union(new Set(landings.flatMap(({ within }) => within)));
      const tests = landings.map(movedAt);
      return name(
        (quote) =>
          !touched.isDisjointFrom(quote.nodes) || tests.some((moves) => moves(quote)),
      );
    },
    /** Every kept quote, for a change that can have moved any. */
    all: () => name(() => true),
  };
}
