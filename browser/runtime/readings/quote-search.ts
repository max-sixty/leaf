/* Where a quote's words stand in a reading, and which copy of them an anchor names.

   A quote and a reading are compared by their letters: their characters without
   whitespace or edges (`spellingOf`). A copy stands wherever the reading holds the
   quote's letters and parts them as the quote does: whitespace or an edge where the
   quote has a space, and nothing or an edge where it has none. An edge is where two
   inline elements meet, and only the page's CSS says whether a word ends there, so it
   reads either way. tests/quote_cases.json holds the cases, which passages.py answers
   alike.

   Every question searches the reading it is asked of, and nothing is carried from one
   reading to the next. */

import { under } from "../lib/shadow-tree.js";
import { COLLAPSE, COLLAPSE_CHARS } from "../state/kernel-facts.js";
import { EDGE, neighbourhood, pointAt, spanOf, withinCell } from "./segment-text.js";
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
  const { spelling, places } = lettersOf(reading);
  const place = (n: number) => places[n] as number;
  const partedAlike = (first: number) => {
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
// "aaa", is one copy, and none that a fence parts.
function candidates<S extends RawSegment>(
  reading: SearchableReading<S>,
  quote: string,
  within?: Element | null,
): Copy[] {
  const copies: Copy[] = [];
  let past = -1;
  for (const copy of copiesOf(reading, quote)) {
    const { from, to } = copy;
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
) => candidates(reading, quote, within).length;

/** The segments of the copy an anchor names, or none. A sole copy is the one whatever
 *  stands beside it, and of several, the only one whose stored sides both hold. Where
 *  none or several do, no copy is named: document order is no identity. A side the
 *  anchor doesn't store says nothing. */
export function findQuote<S extends RawSegment>(
  reading: SearchableReading<S>,
  quote: string,
  { prefix, suffix }: { prefix?: string; suffix?: string },
  within?: Element | null,
): S[] {
  let copies = candidates(reading, quote, within);
  if (copies.length > 1)
    copies = copies.filter(
      (copy) =>
        (prefix === undefined || holds(reading, copy, prefix, true)) &&
        (suffix === undefined || holds(reading, copy, suffix, false)),
    );
  const [copy, ...more] = copies;
  return copy && !more.length ? spanOf(reading, copy.from, copy.to) : [];
}
