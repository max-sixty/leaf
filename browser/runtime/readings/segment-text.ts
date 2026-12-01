/* Pure segment text normalization, raw reading coordinates, and cached word windows.

   `passages.ts` walks the composed DOM into ordered `{node, start, end}` segments and
   indexes them into a `PageReading` string with `EDGE` markers between abutting runs and
   sorted `fences` at cell boundaries. This module owns the pure operations over those
   segments and coordinates, with no DOM mutation state:

   - Turning segments into normalized prose (`readSegments`), copyable lines
     (`linesFrom`), and UTF-8-safe code-point slices (`cut`).
   - Mapping between positions in `raw`, segments, DOM points, and cell fences
     (`firstPassing`, `segmentAt`, `pointAt`, `spanOf`, `fenceEdge`, `withinCell`).
   - Reading lazy cached word windows and bounded neighbourhoods (`wordsBetween`,
     `neighbourhood`) so quote verification and display excerpts never re-read the whole
     document. */

import { CLOSING, COLLAPSE, OPENING } from "../state/kernel-facts.js";

export type RawSegment = {
  node: Text;
  start: number;
  end: number;
  block: Element | null;
  textBlock: Element | null;
  words: Element | null;
  gen: Element | null;
  breakBefore?: boolean;
};
export type IndexedRawSegment<S extends RawSegment = RawSegment> = S & {
  rawStart: number;
};
export type SearchableReading<S extends RawSegment = RawSegment> = {
  raw: string;
  positions: WeakMap<Text, number>;
  fences: number[];
  segments: IndexedRawSegment<S>[];
};
export type Point<S extends RawSegment = RawSegment> = {
  node: Text;
  offset: number;
  segment: S;
};
export type TextPoint = { node: Text; offset: number };
export type TextUnit = { text: string; start: TextPoint; end: TextPoint };
export type Visit = (node: Text, offset: number, length: number) => void;

// The first index from `from` whose item passes `test`, where `test` fails for every
// item before that index and passes for every one after it. The reading holds its
// segments, and the frame its marks, in `readingOrder`, so a test of whether one falls
// after a point in that order has this form, and a binary search answers it in about
// twenty comparisons on a page of two million segments.
export function firstPassing<T>(
  items: readonly T[],
  test: (item: T) => boolean,
  from: number = 0,
) {
  let lo = from;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (test(items[mid] as T)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Whether the reading reads a space between two runs of words: a line break between
// them, or their being read in different elements (`enter`, `words`). passages.py reads
// the same.
export const spacedFrom = (segment: RawSegment, previous: RawSegment) =>
  Boolean(segment.breakBefore) || segment.words !== previous.words;

// Whether the words the reading shows have a space between two runs: where it reads one
// (`spacedFrom`), and at an edge where two elements outside any text block meet, as a
// chip meets its title or a label its value, which a page most often draws apart. No
// space goes before a closing mark or after an opening one, so
// `<strong>Leave it</strong>; the send` reads "Leave it; the send"
// (`$passages.why-closing-and-opening`). An edge inside a text block shows as nothing,
// as `set<em>up</em>` reads "setup". A quote of either spelling resolves the same
// (`scan`), and passages.py shows the same (`_write`).
const shownApart = (segment: RawSegment, previous: RawSegment) =>
  spacedFrom(segment, previous) ||
  ((segment.textBlock ?? segment.node.parentElement) !==
    (previous.textBlock ?? previous.node.parentElement) &&
    !CLOSING.has(segment.node.data[segment.start] ?? "") &&
    !OPENING.has(previous.node.data[previous.end - 1] ?? ""));

export const COLLAPSIBLE = new RegExp(`^(?:${COLLAPSE.source})$`, "u");

// The normalized reading and, when requested, one DOM span for each character in it.
// A block boundary or explicit line break contributes the same collapsed space as
// authored whitespace, mapped to the start of the segment after it. Text and its DOM
// route come from this one walk,
// so a consumer that paints a reading cannot disagree with `quoteFrom` about its words.
// `visit` hears where each character stands and how much text precedes it, before the
// character is read: a space a collapsed run or a block's edge leaves goes in ahead of the
// next word, so it falls after that word's place. `after` continues a reading past the
// segment it names: the first segment's edge is weighed against it, and whitespace at the
// start owes a space as it would with words behind it. Where none stand behind, that space
// is at the reading's start, which a reader of a span drops.
export function readSegments(
  segments: readonly RawSegment[],
  mapCharacters: false,
  visit?: Visit,
  after?: RawSegment,
): string;
export function readSegments(
  segments: readonly RawSegment[],
  mapCharacters: true,
): { text: string; units: TextUnit[] };
export function readSegments(
  segments: readonly RawSegment[],
  mapCharacters: boolean,
  visit?: Visit,
  after?: RawSegment,
) {
  let text = "";
  const units: TextUnit[] = [];
  let pendingSpace: { start: TextPoint; end: TextPoint } | null = null;
  const push = (character: string, start: TextPoint, end: TextPoint) => {
    if (COLLAPSIBLE.test(character)) {
      if (text || after)
        pendingSpace = pendingSpace
          ? { start: pendingSpace.start, end }
          : { start, end };
      return;
    }
    if (pendingSpace) {
      text += " ";
      if (mapCharacters) units.push({ text: " ", ...pendingSpace });
      pendingSpace = null;
    }
    text += character;
    if (mapCharacters) units.push({ text: character, start, end });
  };
  let previous = after;
  for (const seg of segments) {
    if (previous && shownApart(seg, previous)) {
      const point = { node: seg.node, offset: seg.start };
      push(" ", point, point);
    }
    let offset = seg.start;
    for (const character of seg.node.data.slice(seg.start, seg.end)) {
      const end = offset + character.length;
      visit?.(seg.node, offset, text.length);
      push(character, { node: seg.node, offset }, { node: seg.node, offset: end });
      offset = end;
    }
    previous = seg;
  }
  return mapCharacters ? { text, units } : text;
}

// Cutting one to length is the caller's business and always by code point: half a surrogate
// pair is a character no UTF-8 file can hold, and a quote is written to one.
export const cut = (text: string, from: number, to: number) =>
  [...text].slice(from, to).join("");

// Copyable words use the same segments as prose, with the walk's computed line
// boundaries and whitespace. They need no DOM-coordinate map; quote readings above
// keep their own normalization unchanged.
export function linesFrom(
  segments: readonly (RawSegment & { lineBefore?: string; whiteSpace?: string })[],
) {
  let text = "";
  let separator = "";
  for (const segment of segments) {
    if (segment.lineBefore && text)
      separator = segment.lineBefore === "\n" || separator === "\n" ? "\n" : "\t";
    const { whiteSpace } = segment;
    const collapses =
      whiteSpace === "preserve" || whiteSpace === "break-spaces"
        ? null
        : whiteSpace === "preserve-breaks"
          ? /[\t\r\f ]/
          : /[\t\n\r\f ]/;
    for (const character of segment.node.data.slice(segment.start, segment.end)) {
      if (collapses?.test(character)) {
        if (text && !text.endsWith("\n")) separator ||= " ";
        continue;
      }
      if (whiteSpace === "preserve-breaks" && character === "\n" && separator === " ")
        separator = "";
      text += separator + character;
      separator = "";
    }
  }
  return text;
}

// Find `quote` among `segments`; returns the segments it covers, or none. The quote's own
// whitespace is treated as elastic and the page's is not, which is the asymmetry the
// problem actually has. The same passage gets written down with a break where the source
// wrapped it, with one where the rendering broke a block, and with none where two blocks
// abut, so a gap in the quote has to match any gap in the page or none at all — otherwise
// every producer has to agree on whitespace, and that agreement is the one this file kept
// getting wrong. The converse is not true: where the quote runs two words together the
// page may not, or a short quote starts matching inside longer words — "never" finding the
// tail of "on every", in a different paragraph.
// So a gap has to match whitespace: the page's own, or the space the reading reads
// where a block ends or a line breaks (`quoteFrom`), which the raw text holds as one.
// An inline element's boundary is not a gap — `<span>one</span><span>two</span>` reads
// `onetwo`, as the file's reading does — but it leaves no character behind and may fall
// anywhere, so the raw text holds an edge for it, which a gap may run through and which
// may fall between the characters of a single word: `<strong>bold</strong>text` reads as
// one word and is quoted as one. Without that floor a gap could match nothing at all,
// so "set up" would find "setup" in an earlier sentence and anchor there for good.
export const EDGE = "\u0000"; // no document holds one, so it can't collide with page text

// The way back from the reading to the page is its segments and where each one starts in
// `raw`: each segment carries its `rawStart` alongside its DOM coordinates,
// and the one raw character after each segment but the last is an EDGE. Every question
// of the form "which node and offset is raw[i]" goes through `segmentAt`.
//
// The last segment starting at or before `i`, or -1 before the first.
function segmentAt<S extends RawSegment>(
  { segments }: SearchableReading<S>,
  i: number,
) {
  return firstPassing(segments, (segment) => segment.rawStart > i) - 1;
}

// Where raw[i] came from, as `{node, offset, segment}`, or null for an EDGE or a position
// outside the reading.
export function pointAt<S extends RawSegment>(
  reading: SearchableReading<S>,
  i: number,
): Point<S> | null {
  const segment = reading.segments[segmentAt(reading, i)];
  if (!segment) return null;
  const offset = i - segment.rawStart;
  return offset < segment.end - segment.start
    ? { node: segment.node, offset: segment.start + offset, segment }
    : null;
}

// The characters of raw[lo..hi) as segments, so a neighbourhood can be read back with the
// same function that wrote it down. Edges hold no character and are simply absent.
export function spanOf<S extends RawSegment>(
  reading: SearchableReading<S>,
  lo: number,
  hi: number,
): S[] {
  const { segments } = reading;
  const out: S[] = [];
  let seg;
  for (let k = Math.max(0, segmentAt(reading, lo)); (seg = segments[k]); k++) {
    const from = seg.rawStart;
    if (from >= hi) break;
    const a = Math.max(lo, from);
    const b = Math.min(hi, from + seg.end - seg.start);
    if (b > a)
      out.push({
        ...seg,
        start: seg.start + a - from,
        end: seg.start + b - from,
        breakBefore: Boolean(seg.breakBefore && a === from),
      });
  }
  return out;
}

// The fence a neighbourhood of `at` stops at: the last at or before it, else the reading's
// start, or the first at or after it, else its end. Fences stand in reading order.
export function fenceEdge(
  { fences, raw }: Pick<SearchableReading, "fences" | "raw">,
  at: number,
  before: boolean,
) {
  let low = 0;
  let high = fences.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((fences[middle] as number) < at) low = middle + 1;
    else high = middle;
  }
  if (!before) return fences[low] ?? raw.length;
  return fences[low] === at ? at : (fences[low - 1] ?? 0);
}

// Whether no fence stands strictly inside raw[from..to).
export const withinCell = (
  text: Pick<SearchableReading, "fences" | "raw">,
  from: number,
  to: number,
) => fenceEdge(text, from + 1, false) >= to;

// As much collapsed text as the caller asked for, however much raw text that takes.
// A fixed raw budget reads less than the capture wrote wherever whitespace runs dense — an
// indented line inside a <pre> — and the right occurrence then confirms none of its own
// neighbours.
//
// Counted in code points, the unit `cut` slices the window this returns by, so a
// neighbourhood holding an emoji holds as many characters as it was asked for.
export function neighbourhood<S extends RawSegment>(
  reading: SearchableReading<S>,
  at: number,
  want: number,
  before: boolean,
) {
  const edge = fenceEdge(reading, at, before);
  for (let raw = want * 2; ; raw *= 2) {
    const lo = before ? Math.max(edge, at - raw) : at;
    const hi = before ? at : Math.min(edge, at + raw);
    const text = readSegments(spanOf(reading, lo, hi), false);
    if ([...text].length >= want || (before ? lo === edge : hi === edge)) return text;
  }
}

// The words of raw[lo..hi) as `quoteFrom` reads its span: the whole reading's words
// between the two places, less the space ahead of the first.
export function wordsBetween<S extends RawSegment>(
  reading: SearchableReading<S>,
  lo: number,
  hi: number,
) {
  let words = "";
  for (let k = Math.floor(lo / PIECE); k * PIECE < hi; k++) {
    const { text, places } = wordsPiece(reading, k);
    const start = k * PIECE;
    const from = places[Math.max(lo, start) - start] as number;
    const to = places[Math.min(hi, start + PIECE) - start] as number;
    words += text.slice(from, to);
  }
  return words.startsWith(" ") ? words.slice(1) : words;
}

// The reading's words are kept in pieces of this much raw text, each read the first time
// something asks for words in it, so a question about a few places reads only around them.
const PIECE = 4096;
const readPieces: WeakMap<
  readonly IndexedRawSegment[],
  Map<number, { text: string; places: Int32Array }>
> = new WeakMap();

// Piece `k`: the words the whole reading has for raw[k·PIECE..(k+1)·PIECE), read from a
// little before it, and where each raw place in it falls among them, as `visit` hears it.
function wordsPiece<S extends RawSegment>(reading: SearchableReading<S>, k: number) {
  const { segments, raw } = reading;
  let pieces = readPieces.get(segments);
  if (!pieces) readPieces.set(segments, (pieces = new Map()));
  const kept = pieces.get(k);
  if (kept) return kept;
  const lo = k * PIECE;
  const hi = Math.min(raw.length, lo + PIECE);
  // The read starts at the last character before the piece and continues the whole reading
  // after the segment that reading read before it, so it reaches the piece as that reading
  // does: owing a space or not, after the same block.
  let held = segmentAt(reading, lo - 1);
  let last;
  while ((last = segments[held]) && last.end === last.start) held--;
  let from = last ? Math.min(lo, last.rawStart + last.end - last.start) - 1 : lo;
  if (isPair(raw, from - 1)) from -= 1;
  // A pair the piece's end divides is read whole here, and its second half is the next
  // piece's start, where the words after the pair begin.
  const end = isPair(raw, hi - 1) ? hi + 1 : hi;
  const places = new Int32Array(hi - lo + 1).fill(-1);
  let node: Text | undefined;
  let base = 0;
  const visit = (at: Text, offset: number, length: number) => {
    if (at !== node) base = reading.positions.get((node = at)) as number;
    const place = base + offset - lo;
    if (place >= 0 && place < places.length) places[place] = length;
  };
  const after = segments[segmentAt(reading, from - 1)];
  const text = readSegments(spanOf(reading, from, end), false, visit, after);
  // A place that holds no character — an edge between segments, a pair's second half, the
  // piece's end — falls where the next character does.
  let next = text.length;
  for (let i = hi - lo; i >= 0; i--) {
    const place = places[i] as number;
    places[i] = next = place < 0 ? next : place;
  }
  const piece = { text, places };
  pieces.set(k, piece);
  return piece;
}

// Whether raw[i] and raw[i + 1] are the two halves of one character.
const isPair = (raw: string, i: number) =>
  i >= 0 &&
  /[\uD800-\uDBFF]/.test(raw.charAt(i)) &&
  /[\uDC00-\uDFFF]/.test(raw.charAt(i + 1));
