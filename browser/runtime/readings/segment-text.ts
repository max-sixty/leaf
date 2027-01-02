/* Pure segment text normalization, raw reading coordinates, and word windows.

   `passages.ts` walks the composed DOM into ordered `{node, start, end}` segments and
   indexes them into a `PageReading` string with `EDGE` markers between abutting runs and
   sorted `fences` at cell boundaries, the `walls` among them. This module owns the pure
   operations over those segments and coordinates, with no DOM mutation state:

   - Turning segments into normalized prose (`readSegments`), copyable lines
     (`linesFrom`), and UTF-8-safe code-point slices (`cut`).
   - Mapping between positions in `raw`, segments, DOM points, and cell fences
     (`firstPassing`, `segmentAt`, `pointAt`, `spanOf`, `unparted`).
   - Reading bounded neighborhoods (`neighborhood`) so quote verification and display
     excerpts never re-read the whole document. */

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
  /** Where the words read beside a passage stop. */
  fences: number[];
  /** The fences no quote crosses. */
  walls: number[];
  segments: IndexedRawSegment<S>[];
};
type Point<S extends RawSegment = RawSegment> = {
  node: Text;
  offset: number;
  segment: S;
};
type TextPoint = { node: Text; offset: number };
export type TextUnit = { text: string; start: TextPoint; end: TextPoint };
/** The characters a caller asks the place of, by node and offset. */
export type Starts = ReadonlyMap<Text, Map<number, number | undefined>>;

// The first index from `from` whose item passes `test`, where `test` fails for every
// item before that index and passes for every one after it. The reading holds its
// segments in `readingOrder`, so a test of whether one falls after a point in that
// order has this form, and a binary search answers it in about twenty comparisons on a
// page of two million segments.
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
// them, or their being read in different elements (`enter`, `words`). The server reads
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
// (quote-search.js), and server/source/passages.ts shows the same.
export const shownApart = (segment: RawSegment, previous: RawSegment) =>
  spacedFrom(segment, previous) ||
  ((segment.textBlock ?? segment.node.parentElement) !==
    (previous.textBlock ?? previous.node.parentElement) &&
    !CLOSING.has(segment.node.data[segment.start] ?? "") &&
    !OPENING.has(previous.node.data[previous.end - 1] ?? ""));

const COLLAPSIBLE = new RegExp(`^(?:${COLLAPSE.source})$`, "u");

// The normalized reading and, when requested, one DOM span for each character in it.
// A block boundary or explicit line break contributes the same collapsed space as
// authored whitespace, mapped to the start of the segment after it. Text and its DOM
// route come from this one walk,
// so a consumer that paints a reading cannot disagree with `quoteFrom` about its words.
// `starts` takes, for each character it asks about, how much text precedes it: a space a
// collapsed run or a block's edge leaves goes in ahead of the next word, so it falls after
// that word's place.
export function readSegments(
  segments: readonly RawSegment[],
  mapCharacters: false,
  starts?: Starts,
): string;
export function readSegments(
  segments: readonly RawSegment[],
  mapCharacters: true,
): { text: string; units: TextUnit[] };
export function readSegments(
  segments: readonly RawSegment[],
  mapCharacters: boolean,
  starts?: Starts,
) {
  let text = "";
  const units: TextUnit[] = [];
  let pendingSpace: { start: TextPoint; end: TextPoint } | null = null;
  const push = (character: string, start: TextPoint, end: TextPoint) => {
    if (COLLAPSIBLE.test(character)) {
      if (text)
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
  let previous: RawSegment | undefined;
  for (const seg of segments) {
    const { node } = seg;
    const edge = { node, offset: seg.start };
    if (previous && shownApart(seg, previous)) push(" ", edge, edge);
    previous = seg;
    const data = node.data.slice(seg.start, seg.end);
    const asked = starts?.get(node);
    // A segment nobody asks the characters of goes in whole, since a log has millions.
    if (!mapCharacters && !asked) {
      const words = data.replace(COLLAPSE, " ");
      const from = words.startsWith(" ") ? 1 : 0;
      const spaceAfter = words.endsWith(" ");
      const said = words.slice(from, spaceAfter ? -1 : undefined);
      if (from) push(" ", edge, edge);
      if (said) {
        if (pendingSpace) text += " ";
        pendingSpace = null;
        text += said;
        if (spaceAfter) push(" ", edge, edge);
      }
      continue;
    }
    let offset = seg.start;
    for (const character of data) {
      const end = offset + character.length;
      if (asked?.has(offset)) asked.set(offset, text.length);
      push(character, { node, offset }, { node, offset: end });
      offset = end;
    }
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
export function segmentAt<S extends RawSegment>(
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

// The characters of raw[lo..hi) as segments, so a neighborhood can be read back with the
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

// The fence a neighborhood of `at` stops at: the last at or before it, else the reading's
// start, or the first at or after it, else its end. Fences stand in reading order.
function fenceEdge(
  { fences, raw }: Pick<SearchableReading, "fences" | "raw">,
  at: number,
  before: boolean,
) {
  const low = firstPassing(fences, (fence) => fence >= at);
  if (!before) return fences[low] ?? raw.length;
  return fences[low] === at ? at : (fences[low - 1] ?? 0);
}

// Whether no wall stands strictly inside raw[from..to).
export const unparted = (
  { walls }: Pick<SearchableReading, "walls">,
  from: number,
  to: number,
) => (walls[firstPassing(walls, (wall) => wall > from)] ?? to) >= to;

// As much collapsed text as the caller asked for, however much raw text that takes.
// A fixed raw budget reads less than the capture wrote wherever whitespace runs dense — an
// indented line inside a <pre> — and the right occurrence then confirms none of its own
// neighbors.
//
// Counted in code points, the unit `cut` slices the window this returns by, so a
// neighborhood holding an emoji holds as many characters as it was asked for.
export function neighborhood<S extends RawSegment>(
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
