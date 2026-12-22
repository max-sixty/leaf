/* Where a quote's words stand in a reading, and which copy of them an anchor names.

   A quote and a reading are compared by their letters: their characters without
   whitespace or edges (`spellingOf`). A copy stands wherever the reading holds the
   quote's letters and parts them as the quote does: whitespace or an edge where the
   quote has a space, and nothing or an edge where it has none. An edge is where two
   inline elements meet, and only the page's CSS says whether a word ends there, so it
   reads either way. tests/quote_cases.json holds the cases, which passages.py answers
   alike.

   Every question searches the reading it is asked of, and no answer is carried from one
   reading to the next. What `keptQuotes` keeps only says whether a change can have moved
   an answer, so a change away from every quote reads the words around it alone. */

import { under } from "../lib/shadow-tree.js";
import { COLLAPSE, COLLAPSE_CHARS } from "../state/kernel-facts.js";
import {
  EDGE,
  firstPassing,
  neighbourhood,
  pointAt,
  spanOf,
  withinCell,
} from "./segment-text.js";
import type { RawSegment, SearchableReading } from "./segment-text.js";

const GAPS = new RegExp(`[${EDGE}${COLLAPSE_CHARS}]+`, "g");
const SPACE = new RegExp(`[${COLLAPSE_CHARS}]`);
/** A quote's or a reading's letters. Two quotes spelled alike can stand on the same
 *  words. */
export const spellingOf = (text: string) => text.replace(GAPS, "");

type Letters = { spelling: string; places: Int32Array };
const spelled = new WeakMap<SearchableReading, Letters>();
// A reading's letters, and where each stands in raw.
function lettersOf(reading: SearchableReading): Letters {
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

function* copiesOf(reading: SearchableReading, quote: string): Generator<Copy> {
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

// Whether the words on one side of a copy are exactly those stored. A partial match is
// evidence that the page moved on, and acting on it would put a comment on words it was
// never made on. An empty side says the copy meets the edge of its cell there. The
// letters refute most copies, so few have their words read.
function holds(
  reading: SearchableReading,
  { from, to, first, end }: Copy,
  want: string,
  before: boolean,
) {
  const { spelling } = lettersOf(reading);
  const letters = spellingOf(want);
  if (before ? !spelling.endsWith(letters, first) : !spelling.startsWith(letters, end))
    return false;
  const there = neighbourhood(reading, before ? from : to, want.length || 1, before);
  if (!want) return there === "";
  return before ? there.endsWith(want) : there.startsWith(want);
}

// The copies of a quote the reading holds, or holds under `within`, that a stored quote
// may name: each one past the last, so a quote that repeats itself, as "aa" does in
// "aaa", is one copy, and none that a fence parts. `found` hears every copy.
function candidates<S extends RawSegment>(
  reading: SearchableReading<S>,
  quote: string,
  within?: Element | null,
  found?: (copy: Copy) => void,
): Copy[] {
  const copies: Copy[] = [];
  let past = -1;
  for (const copy of copiesOf(reading, quote)) {
    const { from, to } = copy;
    found?.(copy);
    if (from < past) continue;
    if (
      within &&
      !(
        under(pointAt(reading, from)?.node, within) &&
        under(pointAt(reading, to - 1)?.node, within)
      )
    )
      continue;
    past = to;
    if (withinCell(reading, from, to)) copies.push(copy);
  }
  return copies;
}

/** How many copies `findQuote` chooses among. */
export const quoteCopies = <S extends RawSegment>(
  reading: SearchableReading<S>,
  quote: string,
  within?: Element | null,
  found?: (copy: Copy) => void,
) => candidates(reading, quote, within, found).length;

/** The segments of the copy an anchor names, or none. A sole copy is the one whatever
 *  stands beside it, and of several, the only one whose stored sides both hold. Where
 *  none or several do, no copy is named: document order is no identity. A side the
 *  anchor doesn't store says nothing. */
export function findQuote<S extends RawSegment>(
  reading: SearchableReading<S>,
  quote: string,
  { prefix, suffix }: { prefix?: string; suffix?: string },
  within?: Element | null,
  found?: (copy: Copy) => void,
): S[] {
  const copies = candidates(reading, quote, within, found);
  const named: Copy[] = [];
  for (const copy of copies) {
    if (
      copies.length > 1 &&
      ((prefix !== undefined && !holds(reading, copy, prefix, true)) ||
        (suffix !== undefined && !holds(reading, copy, suffix, false)))
    )
      continue;
    named.push(copy);
    if (named.length > 1) return [];
  }
  const [copy] = named;
  return copy ? spanOf(reading, copy.from, copy.to) : [];
}

/** The text nodes the page reads where a change landed, and those it reads on each side,
 *  nearest first, out to as many letters as asked or the reading's edge. */
export type Landing = {
  readonly before: readonly Text[];
  readonly within: readonly Text[];
  readonly after: readonly Text[];
};

type KeptQuote = {
  readonly letters: string;
  /** The text nodes under each copy a search for it found. */
  readonly nodes: Set<Node>;
  /** The most letters of context a search for it read beside a copy. */
  beside: number;
};

/** The quotes anchor placement keeps, and which of them a change can have moved: those
 *  with a copy whose text it wrote, took out or parted, and those with a copy, or the
 *  context beside one, where it landed. It may name a quote whose place turns out the
 *  same, and never misses one that moved. */
export function keptQuotes() {
  let kept = new Map<string, KeptQuote>();
  const holding = (reading: SearchableReading, quote: string) => {
    const nodes = kept.get(quote)?.nodes;
    return (
      nodes &&
      (({ from, to }: Copy) => {
        const { segments } = reading;
        let k = firstPassing(segments, (segment) => segment.rawStart > from) - 1;
        for (let at; (at = segments[k]) && at.rawStart < to; k++) nodes.add(at.node);
      })
    );
  };
  // Asks of each quote whether a landing can have moved it. `landed` holds the text
  // every landing of the change put in, which stood in no copy before.
  function landingOn(
    { before, within, after }: Landing,
    landed: ReadonlySet<Node>,
  ): (quote: KeptQuote) => boolean {
    const spell = (nodes: readonly Text[]) =>
      spellingOf(nodes.map(({ data }) => data).join(""));
    const ahead = spell(before.toReversed());
    const through = ahead + spell(within);
    const words = through + spell(after);
    // A side the change filled as far as was read may hide the text it parted.
    const nearest = [before, after].map(
      (side) => side.find((node) => !landed.has(node)) ?? side[0],
    );
    return ({ letters, nodes, beside }) => {
      const reach = letters.length + beside - 1;
      return (
        nearest.every((node) => node && (nodes.has(node) || landed.has(node))) ||
        words
          .slice(Math.max(0, ahead.length - reach), through.length + reach)
          .includes(letters)
      );
    };
  }
  const name = (moved: (quote: KeptQuote) => boolean) => {
    const names = new Set<string>();
    for (const [quote, entry] of kept)
      if (moved(entry)) {
        names.add(quote);
        entry.nodes.clear();
      }
    return names;
  };
  return {
    trackQuotes(quotes: Iterable<string>) {
      kept = new Map(
        [...quotes].map((quote) => [
          quote,
          { letters: spellingOf(quote), nodes: new Set(), beside: 0 },
        ]),
      );
    },
    quoteCopies: <S extends RawSegment>(
      reading: SearchableReading<S>,
      quote: string,
      within?: Element | null,
    ) => quoteCopies(reading, quote, within, holding(reading, quote)),
    findQuote<S extends RawSegment>(
      reading: SearchableReading<S>,
      quote: string,
      anchor: { prefix?: string; suffix?: string },
      within?: Element | null,
    ) {
      const entry = kept.get(quote);
      if (entry)
        entry.beside = Math.max(
          entry.beside,
          ...[anchor.prefix, anchor.suffix].map((side) =>
            // An empty side is a claim about the next letter.
            side === undefined ? 0 : side.length || 1,
          ),
        );
      return findQuote(reading, quote, anchor, within, holding(reading, quote));
    },
    /** The kept quotes a change can have moved, which took the text `left` out of its
     *  place, and landed where `read` says, given how many letters beside it to read. */
    moved(
      left: ReadonlySet<Node>,
      read: (reach: number) => readonly Landing[],
    ): ReadonlySet<string> {
      if (!kept.size) return new Set();
      const landings = read(
        Math.max(...[...kept.values()].map((q) => q.letters.length + q.beside)),
      );
      const landed = new Set<Node>(landings.flatMap(({ within }) => within));
      const tests = landings.map((landing) => landingOn(landing, landed));
      return name(
        (quote) =>
          !quote.nodes.isDisjointFrom(left) ||
          !quote.nodes.isDisjointFrom(landed) ||
          tests.some((moves) => moves(quote)),
      );
    },
    /** Every kept quote, for a change that can have moved any. */
    all: (): ReadonlySet<string> => name(() => true),
  };
}
