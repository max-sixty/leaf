/* Quote spelling, Aho–Corasick search, incremental carry, and exact-context resolution.

   A quote's copies are found in the reading's letters (`spell`, `scan`), kept with the
   reading: a few quotes by the platform's string search, many by one automaton over
   every quote's spelling, in time with the page however long or many the quotes, so the
   stored quote is never truncated: it is the passage the user selected. The copies of
   the quotes anchor placement keeps are carried from one reading to the next through
   the span the two differ in (`carry`), so a change to the page is searched only around
   it, and a change is carried only where it touches a copy (`told`). A change that
   touches no copy and no word a resolution read beside one moves none, so the index
   keeps the reading it last carried to, and the next carry spans every change since:
   each later change to the index has to keep that true. An anchor asked of a reading
   again has the answer it had (`findQuote`).

   The page's walk (`PageWalk`, passages.ts) owns the live document reading and
   instantiates this engine via `createQuoteIndex` so quote search stays decoupled from
   DOM watching. */

import { isText, under } from "../lib/shadow-tree.js";
import { COLLAPSE, COLLAPSE_CHARS } from "../state/kernel-facts.js";
import {
  COLLAPSIBLE,
  EDGE,
  fenceEdge,
  firstPassing,
  pointAt,
  spanOf,
  withinCell,
  wordsBetween,
} from "./segment-text.js";
import type {
  IndexedRawSegment,
  RawSegment,
  SearchableReading,
} from "./segment-text.js";

// A quote names text, not a place, and a page is free to say the same thing twice. Where it
// does, the words on either side decide which occurrence was meant. A unified diff holds
// the same line on both sides by construction, so without this, commenting on a fixed line
// would mark the broken one — the user's objection attached to the code they were objecting
// to, and stored that way. Section scoping cannot reach it, because both sides of a diff
// live under one id. Context rather than an offset: an offset goes stale silently when the
// page is revised, while neighbours can be checked against the page as it now stands — see
// `holds` for what checking them means, and what it deliberately refuses to do.
// An anchor carrying none resolves its quote only when it has a
// single candidate, since there is no evidence that can identify one repeated copy.
//
// Context identifies a passage only when its neighbours are still exactly what they were.
// A partial match is not weak evidence for the right copy — it is evidence the page moved
// on, and acting on it is how a comment ends up somewhere it was never made: a revision
// that rewrites the sentence beside the anchored copy can leave an untouched copy elsewhere
// matching better, and the comment would follow it there. Demanding the whole stored
// context prevents that: without one exact contextual match, only a quote with a sole
// candidate resolves, and repeated candidates resolve to no passage rather than
// inheriting document order (`resolveAnchor` stands them on their section).
//
// Rare, not impossible. The bar is however much was stored, and the capture reads the
// neighbours out of the reading the search uses: the whole document, where a section is a
// filter on where a passage may sit, not on what surrounds it, or a datum's own words
// (`pageText`). So both sides are full except against that reading's ends. Anchors written
// before context reached past the section carry a side clipped at that edge; they confirm
// at that shorter bar, which is the bar they were stored under.
//
// The bar is what the capture actually produces, not a number picked to fit: across every
// selection in the shipped examples, an unmodified page confirms its stored context in full.
//
// An empty side is the case worth stating, because reading it as an absent constraint is
// what sends a comment to a copy it was never made on. The capture reads the reading the
// search reads, so a side comes out empty only where the passage had nothing at all beside
// it there: the top or bottom of the page or of the datum, the one place no capture can
// give two sides to. That is not a missing constraint but the tightest one there is, and
// it is checkable — a candidate confirms it by also having nothing there, which exactly
// one occurrence does. Refusing to read it that way handed the last copy's mark to the
// first.
//
// A side is read from the words the reading keeps (`wordsBetween`), the words a fresh read
// of the span gives, until it holds as many code units as `want` — the unit endsWith
// compares in. Only copies that need telling apart are asked about, but a capture asks
// about every copy at each width it tries, and the copies of a repeated paragraph agree
// for thousands of characters before one differs.
//
// What a copy's sides were read from is kept on it (`near`), so the index of quotes
// asks them again only once a change lands there (`carry`).
//
// A side's letters (`letters`, `want` less its spaces) are compared first, outward from
// the copy through raw, and a letter that differs refutes it: the side's words hold the
// reading's letters there in order and nothing else but spaces, so no read of words can
// spell `want` past it, and only a change from that letter to the copy can make it. The
// copies of a word the user selected mostly differ in the letter beside them, so telling
// 17,000 of them apart costs about as many comparisons rather than reading every word
// around them.
const holds = <S extends RawSegment>(
  reading: SearchableReading<S>,
  at: number,
  want: string,
  letters: string,
  before: boolean,
  copy?: Copy,
) => {
  const read = (lo: number, hi: number) => {
    if (copy)
      copy.near = copy.near
        ? [Math.min(copy.near[0], lo), Math.max(copy.near[1], hi)]
        : [lo, hi];
  };
  const differs = lettersDiffer(reading.raw, at, letters, before);
  if (differs) {
    read(...differs);
    return false;
  }
  const edge = fenceEdge(reading, at, before);
  // One character is all it takes to refute an empty side, and asking for none would answer
  // with none: doubling zero never grows.
  const enough = want.length || 1;
  for (let raw = 2 * enough; ; raw *= 2) {
    const lo = before ? Math.max(edge, at - raw) : at;
    const hi = before ? at : Math.min(edge, at + raw);
    const there = wordsBetween(reading, lo, hi);
    if (there.length >= enough || (before ? lo === edge : hi === edge)) {
      read(lo, hi);
      if (!want) return there === "";
      return before ? there.endsWith(want) : there.startsWith(want);
    }
  }
};

// The raw span from raw place `at` out to the first letter, read away from it, that is
// not `letters`' letter there, read the same way: before it for the words ahead of a
// copy, from it for those after. Null where raw spells all of them.
function lettersDiffer(
  raw: string,
  at: number,
  letters: string,
  before: boolean,
): [number, number] | null {
  let i = before ? at : at - 1;
  for (let k = 0; k < letters.length; k++) {
    if (before) while (--i >= 0 && kindOf(raw.charCodeAt(i)) !== 0);
    else while (++i < raw.length && kindOf(raw.charCodeAt(i)) !== 0);
    const wanted = letters.charCodeAt(before ? letters.length - 1 - k : k);
    if (i >= 0 && i < raw.length && raw.charCodeAt(i) === wanted) continue;
    return before ? [Math.max(i, 0), at] : [at, Math.min(i + 1, raw.length)];
  }
  return null;
}

// Where a quote's words stand. Its spelling is its letters, its words run together, and
// the page is spelled alike: each character but whitespace and edges. A copy of the
// quote stands wherever the page spells it and parts its letters as the quote does: a
// space or an edge where the quote has a space, and nothing or an edge where it has
// none. An edge is where two inline elements meet, and only the page's CSS says whether
// a word ends there, so it reads either way. The places are found in the reading's own letters (`spell`), and each
// is held to its quote's spaces there (`copyAt`).
//
// What a code unit is to a quote: 0 a letter, 1 an edge, 2 whitespace by the rule a
// quote is split into words by. Each code unit is put to the rule once.
const unitKinds = new Uint8Array(0x10000).fill(3);
function kindOf(code: number) {
  let kind = unitKinds[code];
  if (kind === 3) {
    const unit = String.fromCharCode(code);
    unitKinds[code] = kind = unit === EDGE ? 1 : COLLAPSIBLE.test(unit) ? 2 : 0;
  }
  return kind as number;
}
const gapAt = (raw: string, i: number) => kindOf(raw.charCodeAt(i)) !== 0;

type Spelled = { spelling: string; marks: Int32Array };

// A run of a reading's letters, raw's characters but its gaps (`kindOf`), each word run
// into the next, and where each STEP-th of them stands in raw (`marks`), so a place
// among the letters is a place in the reading again by a walk of fewer than STEP
// letters (`rawAt`). A quote's copies are searched for in the letters as a string, by
// the platform's string search where the quotes are few (`eachPlace`), and a copy's
// neighbours are told apart by them first (`holds`). Spelling the 4 MB of a text
// document takes 15 ms in Chromium and 30 ms in Firefox, against 90 ms for one pass of
// the automaton over its characters; a whole reading's letters are kept with it
// (`spelledReading`), and a change spells only around itself (`carry`).
const STEP = 32;
// The letters of raw[lo..end), taken out by the platform's own replace, which keeps every
// code unit as it stands, and the marks counted after.
const GAPS = new RegExp(`[${EDGE}${COLLAPSE_CHARS}]+`, "g");
// A quote's or a reading's spelling: its letters, its words run together. Two quotes
// spelled alike can stand on the same words.
export const spellingOf = (text: string) => text.replace(GAPS, "");
function spell(raw: string, lo: number, end: number): Spelled {
  const spelling = spellingOf(
    lo === 0 && end === raw.length ? raw : raw.slice(lo, end),
  );
  const marks = new Int32Array(Math.ceil(spelling.length / STEP));
  for (let i = lo, n = 0; n < spelling.length; i++) {
    const code = raw.charCodeAt(i);
    if ((unitKinds[code] === 3 ? kindOf(code) : unitKinds[code]) !== 0) continue;
    if (n % STEP === 0) marks[n / STEP] = i;
    n += 1;
  }
  return { spelling, marks };
}
const spellings = new WeakMap<SearchableReading, Spelled>();
function spelledReading(reading: SearchableReading) {
  let spelled = spellings.get(reading);
  if (!spelled)
    spellings.set(reading, (spelled = spell(reading.raw, 0, reading.raw.length)));
  return spelled;
}
// Where letter `s` of a run spelled from `raw` stands in raw.
function rawAt(raw: string, { marks }: Spelled, s: number) {
  let i = marks[Math.floor(s / STEP)] as number;
  for (let k = s % STEP; k > 0; k--) while (kindOf(raw.charCodeAt(++i)) !== 0);
  return i;
}
// The raw place just past `count` letters at or after `at`, or raw's end.
function lettersFrom(raw: string, at: number, count: number) {
  let i = at;
  for (let seen = 0; i < raw.length && seen < count; i++) if (!gapAt(raw, i)) seen += 1;
  return i;
}
// The place `count` of the page's letters before `at`, or its start.
function lettersBefore(raw: string, at: number, count: number) {
  let i = at;
  for (let seen = 0; i > 0 && seen < count;) if (!gapAt(raw, --i)) seen += 1;
  return i;
}
// The copy of a quote whose letters start at letter `s` of a run spelled from the
// reading, where the reading parts them as the quote does: whatever parts each letter
// from the one before (nothing, an edge or whitespace) is held to the quote's space or
// none there. Null where it parts them otherwise.
function copyAt(
  reading: SearchableReading,
  spelled: Spelled,
  entry: QuoteEntry,
  s: number,
): Copy | null {
  const { raw } = reading;
  let i = rawAt(raw, spelled, s);
  const from = i;
  for (let j = 1; j < entry.spelling.length; j++) {
    let parted = 0;
    for (let kind; (kind = kindOf(raw.charCodeAt(++i))) !== 0;)
      if (kind > parted) parted = kind;
    if (parted === (entry.spaced[j] ? 0 : 2)) return null;
  }
  return { from, to: i + 1, fenced: !withinCell(reading, from, i + 1), near: null };
}

// An automaton over a set of strings (Aho–Corasick): a trie of their code units, each
// state's longest proper suffix that is also a state (`fail`), and the nearest such
// suffix at which a string ends (`link`). One pass over a run of code units then hears
// every place each string ends in it, copies that overlap included, in time with the
// run, the strings' total length and the places found, however many of the strings
// share a start or how many lengths they come in.
type Automaton<E> = {
  edges: Map<number, number>;
  fail: number[];
  link: number[];
  ends: (E[] | null)[];
  depth: number[];
};
// A state's transitions are keyed in one map by the state and the code unit together.
const edgeKey = (state: number, code: number) => state * 0x10000 + code;
function automatonOf<E>(strings: Iterable<readonly [string, E]>): Automaton<E> {
  const edges = new Map<number, number>();
  const [fail, link, parent, code, depth] = [[0], [0], [0], [0], [0]];
  const ends: (E[] | null)[] = [null];
  for (const [string, entry] of strings) {
    let state = 0;
    for (let t = 0; t < string.length; t++) {
      const unit = string.charCodeAt(t);
      let next = edges.get(edgeKey(state, unit));
      if (next === undefined) {
        next = fail.length;
        edges.set(edgeKey(state, unit), next);
        fail.push(0);
        link.push(0);
        ends.push(null);
        parent.push(state);
        code.push(unit);
        depth.push((depth[state] as number) + 1);
      }
      state = next;
    }
    (ends[state] ??= []).push(entry);
  }
  // Each state's suffix links from those of the states above it, shallowest first.
  const states = [...fail.keys()].slice(1);
  states.sort((a, b) => (depth[a] as number) - (depth[b] as number));
  for (const state of states) {
    const unit = code[state] as number;
    let suffix = 0;
    for (let at = parent[state] as number; at !== 0;) {
      at = fail[at] as number;
      const next = edges.get(edgeKey(at, unit));
      if (next !== undefined) {
        suffix = next;
        break;
      }
    }
    fail[state] = suffix;
    link[state] = ends[suffix] ? suffix : (link[suffix] as number);
  }
  return { edges, fail, link, ends, depth };
}
// Every place in a run of code units where one of an automaton's strings starts: its
// entry, and the place of its first code unit.
function runAutomaton<E>(
  { edges, fail, link, ends, depth }: Automaton<E>,
  length: number,
  codeAt: (t: number) => number,
  take: (entry: E, start: number) => void,
) {
  let state = 0;
  for (let t = 0; t < length; t++) {
    const unit = codeAt(t);
    for (;;) {
      const next = edges.get(edgeKey(state, unit));
      if (next !== undefined) {
        state = next;
        break;
      }
      if (state === 0) break;
      state = fail[state] as number;
    }
    for (let at = ends[state] ? state : link[state]; at; at = link[at])
      for (const entry of ends[at] ?? []) take(entry, t + 1 - (depth[at] as number));
  }
}

// Every place each of `strings` starts in `text`, copies that overlap included, with the
// entry it came with, each string's in order. A few strings are each found by the
// platform's string search, which in the 3.3 million letters of a 4 MB text document
// takes under 1 ms a string, against 60 to 90 ms for one pass of an automaton; more are
// found by one pass of an automaton over them all (`automaton`, built where none is
// handed in), so finding many strings costs the text and the strings, not their product.
const FEW = 32;
export function eachPlace<E>(
  text: string,
  strings: readonly (readonly [string, E])[],
  take: (entry: E, start: number) => void,
  automaton: () => Automaton<E> = () => automatonOf(strings),
) {
  if (strings.length > FEW) {
    runAutomaton(automaton(), text.length, (t) => text.charCodeAt(t), take);
    return;
  }
  for (const [string, entry] of strings)
    if (string)
      for (let at = text.indexOf(string); at >= 0; at = text.indexOf(string, at + 1))
        take(entry, at);
}

type Copy = {
  from: number;
  to: number;
  fenced: boolean;
  near: [number, number] | null;
};
type QuoteEntry = {
  quote: string;
  spelling: string;
  spaced: Uint8Array;
  copies: Copy[];
};

// A quote's spelling, and which of its letters a space stands before.
function quoteEntry(quote: string): QuoteEntry | null {
  const words = quote.split(COLLAPSE).filter(Boolean);
  if (!words.length) return null;
  const spelling = words.join("");
  const spaced = new Uint8Array(spelling.length);
  let at = 0;
  for (const word of words.slice(0, -1)) spaced[(at += word.length)] = 1;
  return { quote, spelling, spaced, copies: [] };
}
const spellingsOf = (entries: Iterable<QuoteEntry>) =>
  [...entries].map((entry) => [entry.spelling, entry] as const);
const quotesAutomaton = (entries: Iterable<QuoteEntry>): Automaton<QuoteEntry> =>
  automatonOf(spellingsOf(entries));
const widestOf = (entries: Iterable<QuoteEntry>) => {
  let widest = 0;
  for (const { spelling } of entries) widest = Math.max(widest, spelling.length);
  return widest;
};

// Quotes searched for together (`scan`): each spelling with its entry, the widest of
// them, and the automaton over them, made where first needed unless one is handed in.
type Searched = {
  readonly spellings: readonly (readonly [string, QuoteEntry])[];
  readonly widest: number;
  readonly automaton: () => Automaton<QuoteEntry>;
};
function searched(
  entries: readonly QuoteEntry[],
  automaton?: () => Automaton<QuoteEntry>,
): Searched {
  const spellings = spellingsOf(entries);
  let made: Automaton<QuoteEntry> | null = null;
  return {
    spellings,
    widest: widestOf(entries),
    automaton: automaton ?? (() => (made ??= automatonOf(spellings))),
  };
}

// Every copy of `entries`' quotes that starts in raw[lo..hi): each place the page spells
// a quote and parts its letters as the quote does, and whether a fence parts it. The
// whole reading is searched in its kept letters, a span of it in letters spelled from
// the span on to as many letters past it as the widest quote holds.
/** @param automaton the automaton over `entries` */
function scan(
  reading: SearchableReading,
  { spellings, widest, automaton }: Searched,
  lo: number,
  hi: number,
  take: (entry: QuoteEntry, copy: Copy) => void,
) {
  const { raw } = reading;
  const spelled =
    lo === 0 && hi >= raw.length
      ? spelledReading(reading)
      : spell(raw, lo, lettersFrom(raw, hi, widest));
  eachPlace(
    spelled.spelling,
    spellings,
    (entry, s) => {
      const copy = copyAt(reading, spelled, entry, s);
      if (copy && copy.from < hi) take(entry, copy);
    },
    automaton,
  );
}

// Where two readings of the page part, as the span of each that differs. Before it both
// hold the same characters, in the same text nodes at the same offsets and in the same
// blocks, with the same fences, and after it they do again, everything there standing
// moved by the difference in their lengths. A change to the page's text, to the edges or
// fences between its words, or to the order its trees are read in shows here by the
// reading's own rules, since it is the readings that are compared. Null where nothing
// differs.
function changedSpan<S extends RawSegment>(
  was: SearchableReading<S>,
  now: SearchableReading<S>,
): { from: number; was: number; now: number } | null {
  const [a, b] = [was.raw, now.raw];
  const shift = b.length - a.length;
  const shorter = Math.min(a.length, b.length);
  const same = (x: IndexedRawSegment<S>, y: IndexedRawSegment<S>, by: number) =>
    x.node === y.node &&
    x.start === y.start &&
    x.end === y.end &&
    x.rawStart + by === y.rawStart &&
    x.block === y.block &&
    x.textBlock === y.textBlock &&
    x.words === y.words &&
    x.gen === y.gen;
  let from = 0;
  while (from < shorter && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  for (let k = 0; k < was.segments.length || k < now.segments.length; k++) {
    const x = was.segments[k];
    const y = now.segments[k];
    // A segment begins at the edge before it, which says where it stands.
    const start = Math.max(0, Math.min(x?.rawStart ?? from, y?.rawStart ?? from) - 1);
    if (start >= from) break;
    if (!x || !y || !same(x, y, 0)) {
      from = start;
      break;
    }
  }
  for (let k = 0; ; k++) {
    const x = was.fences[k];
    const y = now.fences[k];
    if (x === undefined && y === undefined) break;
    if (x === y) {
      if ((x as number) >= from) break;
      continue;
    }
    from = Math.min(from, x ?? from, y ?? from);
    break;
  }
  let back = 0;
  while (
    back < shorter - from &&
    a.charCodeAt(a.length - 1 - back) === b.charCodeAt(b.length - 1 - back)
  )
    back++;
  for (let k = 1; k <= was.segments.length && k <= now.segments.length; k++) {
    const x = was.segments[was.segments.length - k] as IndexedRawSegment<S>;
    const y = now.segments[now.segments.length - k] as IndexedRawSegment<S>;
    const xEnd = x.rawStart + x.end - x.start;
    if (a.length - xEnd >= back) break;
    if (!same(x, y, shift)) {
      back = Math.min(back, a.length - xEnd, b.length - (y.rawStart + y.end - y.start));
      break;
    }
  }
  for (let k = 1; ; k++) {
    const x = was.fences[was.fences.length - k];
    const y = now.fences[now.fences.length - k];
    if (x === undefined && y === undefined) break;
    if (x !== undefined && x + shift === y) {
      if (x < a.length - back) break;
      continue;
    }
    // A fence that moved is a change at the edge it stands at.
    if (x !== undefined) back = Math.min(back, Math.max(0, a.length - x - 1));
    if (y !== undefined) back = Math.min(back, Math.max(0, b.length - y - 1));
    break;
  }
  const span = { from, was: a.length - back, now: b.length - back };
  return span.was === from && span.now === from ? null : span;
}

type PieceIndex<S extends RawSegment> = {
  reading: SearchableReading<S>;
  entries: Map<string, QuoteEntry>;
  // The kept quotes a search has asked of this reading, for which the index keeps it.
  asked: Set<string>;
  automaton: Automaton<QuoteEntry> | null;
};

/** Where a change to the page's words landed, as the walk tells the index of quotes
 * (`told`): the text nodes it wrote or took out (`written`), and those of them that may
 * have left the place they were read in (`left`), as words taken out, or out of the
 * reading, or moved to another slot; where in the walk's order it changed what is read
 * now (`regions`, which the walk reads, `QuoteIndexHost.around`), or null where it
 * changed how the whole page reads, as the vocabulary does; and the elements whose own
 * id changed (`renamed`). */
export type Landing<R> = {
  readonly written: ReadonlySet<Node>;
  readonly left: ReadonlySet<Node>;
  readonly regions: readonly R[] | null;
  readonly renamed: ReadonlySet<Element>;
};
/** The words around where a change landed, as one reading, and the raw span of the
 * words that stand where it landed, empty where it only took words out. */
export type Around<S extends RawSegment> = {
  reading: SearchableReading<S>;
  from: number;
  to: number;
};

type QuoteIndexHost<S extends RawSegment, R> = {
  pieceKey: (reading: SearchableReading<S>) => Element | undefined;
  pieceReading: (key: Element) => SearchableReading<S> | null;
  current: (reading: SearchableReading<S>, key: Element) => boolean;
  holdsSlot: (node: Node) => boolean;
  /** Whether the element piece `key` is of still stands in the page's reading. */
  stands: (key: Element) => boolean;
  /** Where `node` stands in the walk's order now, as a region of it alone. */
  place: (node: Node) => R | null;
  /** The pieces among those `kept` names whose readings hold `region`. */
  piecesOver: (region: R, kept: (key: Element) => boolean) => Iterable<Element>;
  /** The words of `region` in piece `key`'s reading and `reach` letters of its words on
   *  each side, or what the piece holds where it ends sooner. */
  around: (region: R, key: Element, reach: number) => Around<S>;
};

const NOTHING = new Set<Node>();

// The quotes anchor placement keeps (`trackQuotes`), each with every copy it has in each
// current reading a search asks for it (`current`): the frame's, where a quote in prose
// stands, and a datum's own, where a quote in that datum stands (`pageText`), whether
// the datum is a part or stands in one or in the frame. A reading's copies are found by
// one pass over it for every quote it lacks, when a search first asks it for one, and
// are carried from one reading of the same words to the next through what changed
// between the two (`carry`).
//
// The walk tells the index where each change to the page's words landed (`told`), and
// the index answers with the kept quotes it moved, carrying only the pieces it touched.
// The walk reads the words of where a change landed and the widest kept quote's worth of
// letters on each side of it, in its own order (`host.around`). A change touches a
// piece where a copy of a kept quote, or the words a resolution read beside one
// (`near`), stands in a text node it wrote, took out or stands in now; where one stood
// across it, as both the words before it and after it that the piece read before hold
// one (`heldNodes`); or where those words now hold a copy over it (`lands`), as a widget
// putting words back a task after it took them out makes. Words a change took from
// their place, out of the page, out of the reading or into another slot, are found
// where the piece last read them: a copy stood across them where the words beside them
// there held one, and one may now stand where those words meet what follows them now
// (`leaves`). A change that touches no piece moves no copy and no `near`, so the index
// keeps the reading it last carried to, and the next carry, by a change that touches
// the piece or a search that asks it, spans every change since. A change elsewhere, as a counter a widget redraws each
// frame, reads its own words and the widest quote's worth on each side.
export function createQuoteIndex<S extends RawSegment, R>(host: QuoteIndexHost<S, R>) {
  const index = {
    quotes: new Set<string>(),
    // By the element each reading is of (`pieceKey`).
    pieces: new Map<Element, PieceIndex<S>>(),
  };
  // The kept quotes, spelled for every change's search (`lands`), with the widest of
  // them, which is as far as a copy over a change can reach past it, and the automaton
  // over them: made as the quotes the index keeps change (`trackQuotes`), so a change to
  // the page builds none of them.
  const spelledQuotes = (quotes: Iterable<string>) => {
    const entries = [...quotes].flatMap((quote) => quoteEntry(quote) ?? []);
    const automaton = quotesAutomaton(entries);
    return searched(entries, () => automaton);
  };
  let kept = spelledQuotes([]);
  // Each text node a piece's copies of a kept quote stand in, or the words a resolution
  // read beside one (`near`), with the pieces and the quotes: made from the pieces as
  // first asked, and made again once a carry moves them or a resolution reads further.
  type Held = { pieces: Set<Element>; quotes: Set<string> };
  let held: Map<Node, Held> | null = null;
  function heldNodes() {
    if (held) return held;
    const nodes = new Map<Node, Held>();
    const hold = (
      { segments }: SearchableReading<S>,
      lo: number,
      hi: number,
      key: Element,
      quote: string,
    ) => {
      const first = Math.max(0, firstPassing(segments, (s) => s.rawStart > lo) - 1);
      for (let i = first; i < segments.length; i++) {
        const segment = segments[i] as IndexedRawSegment<S>;
        if (segment.rawStart >= hi) break;
        let at = nodes.get(segment.node);
        if (!at)
          nodes.set(segment.node, (at = { pieces: new Set(), quotes: new Set() }));
        at.pieces.add(key);
        at.quotes.add(quote);
      }
    };
    for (const [key, { reading, entries }] of index.pieces)
      for (const { quote, copies } of entries.values())
        for (const { from, to, near } of copies) {
          hold(reading, from, to, key, quote);
          if (near) hold(reading, near[0], near[1], key, quote);
        }
    return (held = nodes);
  }

  // A quote the index keeps, asked of a current reading, is found in that reading's index,
  // with every other quote it keeps that the reading lacks. Any other quote, as a draft's
  // before anchor placement keeps it, or one asked of a reading the page has moved on from, is
  // found by a pass of its own, kept with the reading, since a capture asks it at each
  // width of context; the index takes it from there when it comes to keep the quote.
  const askedOf = new WeakMap<SearchableReading<S>, Map<string, QuoteEntry | null>>();
  const chosen: WeakMap<
    SearchableReading<S>,
    Map<string, Map<Element | null, Copy | null>>
  > = new WeakMap();

  // Each of `quotes`' copies in a piece: those a pass of its own found in this reading
  // already (`askedOf`), and the rest by one search of its letters for all of them (`scan`).
  function addQuotes(piece: PieceIndex<S>, quotes: Iterable<string>) {
    const { reading, entries } = piece;
    const asked = askedOf.get(reading);
    const fresh: QuoteEntry[] = [];
    for (const quote of quotes) {
      const known = asked?.has(quote);
      const found = known ? asked?.get(quote) : quoteEntry(quote);
      asked?.delete(quote); // the index carries it from here
      if (found) entries.set(quote, found);
      if (found && !known) fresh.push(found);
    }
    piece.automaton = null;
    held = null;
    if (fresh.length)
      scan(reading, searched(fresh), 0, reading.raw.length, (entry, copy) =>
        entry.copies.push(copy),
      );
  }

  // A piece's index brought to `now` from the reading it was last brought to, and the
  // quotes whose copies that moved. A copy before the change stands where it stood, one
  // after it stands moved by what the change put in or took out, and one the change
  // touched is gone; the copies there are now are read from the change and as many
  // letters before it as the widest quote holds, since a copy that starts further back
  // ends before the change. A text node the change wrote (`written`) counts as changed
  // wherever it stands in both, since its copies' ranges moved, and with the node, its
  // place inside or outside a section. Each quote whose copies moved has changed, and so
  // has one with a change in the words a resolution read beside a copy of it.
  function carry(
    piece: PieceIndex<S>,
    now: SearchableReading<S>,
    written: ReadonlySet<Node> = NOTHING,
  ) {
    const was = piece.reading;
    piece.reading = now;
    const moved = new Set<QuoteEntry>();
    if (was === now || !piece.entries.size) return moved;
    held = null;
    const parted = changedSpan(was, now);
    // Where the change starts, and how far from each reading's end it stops.
    let from = parted?.from ?? Infinity;
    let back = parted ? was.raw.length - parted.was : Infinity;
    for (const node of written) {
      const at = isText(node) ? now.positions.get(node) : undefined;
      if (at === undefined || !was.positions.has(node as Text)) continue;
      from = Math.min(from, at);
      back = Math.min(back, now.raw.length - at - (node as Text).data.length);
    }
    if (from === Infinity) return moved;
    const span = { was: was.raw.length - back, now: now.raw.length - back };
    const shift = span.now - span.was;
    for (const entry of piece.entries.values()) {
      const copies: Copy[] = [];
      let changed = false;
      for (const copy of entry.copies) {
        const { near } = copy;
        if (near && near[0] <= span.was && near[1] >= from) changed = true;
        if (copy.to <= from) copies.push(copy);
        else if (copy.from >= span.was) {
          copies.push({
            from: copy.from + shift,
            to: copy.to + shift,
            fenced: copy.fenced,
            near: near && [near[0] + shift, near[1] + shift],
          });
        } else changed = true;
      }
      entry.copies = copies;
      if (changed) moved.add(entry);
    }
    const entries = [...piece.entries.values()];
    const quotes = searched(
      entries,
      () => (piece.automaton ??= quotesAutomaton(entries)),
    );
    scan(
      now,
      quotes,
      lettersBefore(now.raw, from, quotes.widest),
      span.now,
      (entry, copy) => {
        if (copy.to <= from) return; // standing before the change, as it stood
        entry.copies.push(copy);
        moved.add(entry);
      },
    );
    for (const entry of moved)
      entry.copies = entry.copies
        .map((copy) => ({ ...copy, near: null }))
        .sort((left, right) => left.from - right.from);
    return moved;
  }

  // Keep the index for these quotes, each quote anchor placement's threads name: a quote it
  // names no longer is let go, and a reading none of those left was asked of with it.
  function trackQuotes(quotes: Iterable<string>) {
    const next = new Set(quotes);
    if (next.size === index.quotes.size && [...next].every((q) => index.quotes.has(q)))
      return;
    index.quotes = next;
    kept = spelledQuotes(next);
    held = null;
    for (const [key, piece] of index.pieces) {
      for (const quote of piece.entries.keys())
        if (!index.quotes.has(quote)) piece.entries.delete(quote);
      for (const quote of piece.asked)
        if (!index.quotes.has(quote)) piece.asked.delete(quote);
      // A reading no kept quote was asked of is read again by no change.
      if (!piece.asked.size) index.pieces.delete(key);
    }
  }

  // Whether a change that landed at `region` touches piece `key`, which last read
  // `before` (`carry`), asked of the words around it as the walk reads them
  // (`host.around`): whether a copy, or the words a resolution read beside one, stands
  // in the words that stand there now (`heldNodes`); whether one stood across it, held
  // in the words the piece read before that stand nearest it on both sides; or whether
  // a copy of a kept quote now stands over it.
  function lands(
    region: R,
    key: Element,
    before: SearchableReading<S>,
    nodes: Map<Node, Held>,
  ) {
    const { reading, from, to } = host.around(region, key, kept.widest);
    const { raw, segments } = reading;
    const first = firstPassing(segments, (s) => s.rawStart >= from);
    let last = first;
    for (; last < segments.length; last++) {
      const segment = segments[last] as IndexedRawSegment<S>;
      if (segment.rawStart >= to) break;
      if (nodes.has(segment.node)) return true;
    }
    const read = (at: number) => before.positions.has((segments[at] as S).node);
    let previous = first - 1;
    while (previous >= 0 && !read(previous)) previous -= 1;
    let next = last;
    while (next < segments.length && !read(next)) next += 1;
    const ahead = nodes.get(segments[previous]?.node as Node)?.quotes;
    const behind = nodes.get(segments[next]?.node as Node)?.quotes;
    if (ahead && behind && [...ahead].some((quote) => behind.has(quote))) return true;
    let over = false;
    scan(reading, kept, lettersBefore(raw, from, kept.widest), to, (_, copy) => {
      over ||= copy.to > from;
    });
    return over;
  }

  // Whether words a change took from where piece `key` last read them (`before`) touch
  // it, asked of each run of them there: whether the words that stood on both sides of
  // the run held one copy across it (`heldNodes`), or whether a copy now stands where
  // the nearer of those words, still standing, meets what follows it now (`lands`), as
  // a quote's halves do once the words between them are taken out, out of the reading
  // or into another slot.
  function leaves(
    left: ReadonlySet<Node>,
    key: Element,
    before: SearchableReading<S>,
    nodes: Map<Node, Held>,
  ) {
    const { segments, positions } = before;
    const at: number[] = [];
    for (const node of left) {
      const raw = isText(node) ? positions.get(node) : undefined;
      if (raw !== undefined)
        at.push(firstPassing(segments, (s) => s.rawStart > raw) - 1);
    }
    at.sort((a, b) => a - b);
    for (let i = 0; i < at.length;) {
      let last = at[i] as number;
      const first = last;
      while (i < at.length && (at[i] as number) <= last + 1) last = at[i++] as number;
      const ahead = segments[first - 1]?.node;
      const behind = segments[last + 1]?.node;
      const quotes = nodes.get(ahead as Node)?.quotes;
      const across = nodes.get(behind as Node)?.quotes;
      if (quotes && across && [...quotes].some((quote) => across.has(quote)))
        return true;
      const site = ahead?.isConnected ? ahead : behind?.isConnected ? behind : null;
      const region = site && host.place(site);
      if (region && lands(region, key, before, nodes)) return true;
    }
    return false;
  }

  // The kept quotes a change to the page moved (`Landing`): those whose copies, or the
  // words a resolution read beside one, each piece it touched holds otherwise once
  // carried to the page as it reads now (`carry`), placed or not; those a piece no
  // longer read held copies of; and those with a copy standing under an element whose
  // own id changed, whose place that may move.
  function told({ written, left, regions, renamed }: Landing<R>) {
    const quotes = new Set<string>();
    if (!index.pieces.size) return quotes;
    const nodes = heldNodes();
    const touched = new Set<Element>();
    if (!regions) for (const key of index.pieces.keys()) touched.add(key);
    else {
      for (const node of written)
        for (const key of nodes.get(node)?.pieces ?? []) touched.add(key);
      const open = (key: Element) => index.pieces.has(key) && !touched.has(key);
      // The pieces the change landed in, where any words it moved stood.
      const landed = new Set<Element>();
      for (const region of regions)
        for (const key of host.piecesOver(region, open)) {
          landed.add(key);
          const piece = index.pieces.get(key) as PieceIndex<S>;
          if (lands(region, key, piece.reading, nodes)) touched.add(key);
        }
      if (left.size)
        for (const key of landed) {
          const piece = index.pieces.get(key) as PieceIndex<S>;
          if (!touched.has(key) && leaves(left, key, piece.reading, nodes))
            touched.add(key);
        }
    }
    for (const element of renamed)
      for (const [node, { quotes: there }] of nodes)
        if (under(node, element)) for (const quote of there) quotes.add(quote);
    if (!touched.size) return quotes;
    for (const [key, piece] of index.pieces) {
      const now = host.stands(key) ? touched.has(key) && host.pieceReading(key) : null;
      if (now !== null) {
        if (now) for (const { quote } of carry(piece, now, written)) quotes.add(quote);
        continue;
      }
      index.pieces.delete(key);
      held = null;
      for (const { quote, copies } of piece.entries.values())
        if (copies.length) quotes.add(quote);
    }
    return quotes;
  }

  function copiesOf(text: SearchableReading<S>, quote: string) {
    const key = host.pieceKey(text);
    if (key && index.quotes.has(quote) && host.current(text, key)) {
      let piece = index.pieces.get(key);
      if (!piece)
        index.pieces.set(
          key,
          (piece = {
            reading: text,
            entries: new Map(),
            asked: new Set(),
            automaton: null,
          }),
        );
      carry(piece, text);
      piece.asked.add(quote);
      const { entries } = piece;
      if (!entries.has(quote))
        addQuotes(
          piece,
          [...index.quotes].filter((wanted) => !entries.has(wanted)),
        );
      const kept = entries.get(quote);
      if (kept) return kept;
    }
    let asked = askedOf.get(text);
    if (!asked) askedOf.set(text, (asked = new Map()));
    if (asked.has(quote)) return asked.get(quote) ?? null;
    const entry = quoteEntry(quote);
    if (entry)
      scan(text, searched([entry]), 0, text.raw.length, (_, copy) =>
        entry.copies.push(copy),
      );
    asked.set(quote, entry);
    return entry;
  }

  // The copies of a quote the reading holds under `within`, or anywhere without one, that
  // a stored quote may name: each one past the last, and none a fence parts
  // (`findQuote`). Every copy in the words of an element under `within` stands under it,
  // unless a slot of the element's own tree shows it words from outside it.
  function candidatesOf(
    text: SearchableReading<S>,
    entry: QuoteEntry,
    within: Element | null | undefined,
  ) {
    const key = host.pieceKey(text);
    const all =
      !within || (key !== undefined && under(key, within) && !host.holdsSlot(key));
    const candidates: Copy[] = [];
    let end = -1;
    for (const copy of entry.copies) {
      const inside =
        all ||
        (under(pointAt(text, copy.from)?.node, within) &&
          under(pointAt(text, copy.to - 1)?.node, within));
      if (!inside || copy.from < end) continue;
      end = copy.to;
      if (!copy.fenced) candidates.push(copy);
    }
    return candidates;
  }

  // How many copies of a quote the reading shows under `within`, as `findQuote` counts
  // the ones it chooses among.
  function quoteCopies(
    text: SearchableReading<S>,
    quote: string,
    within?: Element | null,
  ) {
    const entry = copiesOf(text, quote);
    return entry ? candidatesOf(text, entry, within).length : 0;
  }

  function findQuote(
    text: SearchableReading<S>,
    quote: string,
    anchor: { prefix?: string; suffix?: string },
    within?: Element | null,
  ): S[] {
    const [pre, post] = [anchor.prefix, anchor.suffix];
    // The copies first, every time: asking them is what brings a quote the index has
    // come to keep into it (`copiesOf`), so a change to it is heard.
    const entry = copiesOf(text, quote);
    // An anchor asked of a reading again has the answer it had, which is kept with the
    // reading: a selection's anchor is asked by everything that shows or acts on it.
    let asked = chosen.get(text);
    if (!asked) chosen.set(text, (asked = new Map()));
    const question = JSON.stringify([quote, pre ?? null, post ?? null]);
    let answers = asked.get(question);
    if (!answers) asked.set(question, (answers = new Map()));
    const known = answers.get(within ?? null);
    if (known !== undefined) return known ? spanOf(text, known.from, known.to) : [];
    if (!entry) {
      answers.set(within ?? null, null);
      return [];
    }
    // A unique exact-context occurrence wins. If no context survives, a sole quote
    // occurrence is still identifiable; two are not. Document order is not identity:
    // guessing the first copy after the intended one's neighbours changed quietly moves
    // a comment to words it was never made on. The copies are taken in order within the
    // section, each one past the last, so copies that overlap are one, the first: that is
    // the quote repeating itself, as "aa" does in "aaa", not the page saying it twice. A
    // copy a fence parts takes its place in that order and is no candidate, so the copy
    // after it is the one past it (tests/quote_cases.json holds the cases). Context is
    // read only to tell copies apart: a sole candidate is the answer
    // whatever its neighbours say, and a second exact one settles that none is unique.
    // An empty side says the copy's cell holds nothing there, and an absent side says
    // nothing at all, as an agent's quote leaves both where the page's files don't hold
    // its words once (anchor_capture.py): it names words, not one copy of them, so only a
    // sole copy answers it.
    const candidates = candidatesOf(text, entry, within);
    const exact = [];
    const [preLetters, postLetters] = [pre, post].map((side) =>
      side?.replace(COLLAPSE, ""),
    );
    for (const hit of candidates.length > 1 ? candidates : []) {
      if (
        (pre !== undefined &&
          !holds(text, hit.from, pre, preLetters as string, true, hit)) ||
        (post !== undefined &&
          !holds(text, hit.to, post, postLetters as string, false, hit))
      )
        continue;
      exact.push(hit);
      if (exact.length > 1) break;
    }
    // Telling copies apart read words beside them (`near`), which a change there touches.
    if (candidates.length > 1) held = null;
    const found =
      candidates.length === 1 ? candidates[0] : exact.length === 1 ? exact[0] : null;
    answers.set(within ?? null, found ?? null);
    // The characters the match covers, cut out of the index the same way a neighbourhood is —
    // walking the segments a second time to rebuild the span would be a second answer to
    // "which text is this", and the two disagree wherever an edge falls inside the match.
    return found ? spanOf(text, found.from, found.to) : [];
  }

  return { told, trackQuotes, quoteCopies, findQuote };
}
