/* Live user page search and language-aware display context around a passage.

   Streams the page's visible/revealable search matches in reading order
   (`pageMatches`), keeping CSS visibility rules out of the shared passage reading, and
   extracts bounded word-aligned display context (`contextAround`) for Search and Design
   descriptions. */

import {
  builtIn,
  closestAcross,
  closingStyle,
  closings,
  drawn,
  renderedParent,
  skipper,
  viewHolder,
} from "../lib/shadow-tree.js";
import { textUnits } from "../lib/text-alignment.js";
import { excerptWords } from "../lib/words.js";
import { COLLAPSE, COLLAPSE_CHARS } from "../state/kernel-facts.js";
import { spanIn, wholePage } from "./passages.js";
import type { PageReading, Segment } from "./passages.js";
import { EDGE, neighbourhood, spanOf, withinCell } from "./segment-text.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Search finds a word however its letters are written, as the browser's own find does:
// in either case, in full or half width, and with or without its accents or vowel
// points. The collator says which marks only accent a letter, since a Hindi vowel sign
// is a letter of its own. A kana's voicing mark makes another letter, which only the
// Japanese reader's find, and no collator, says.
const letters = new Intl.Collator("und", { sensitivity: "base" });
const MARKED = /\P{ASCII}\p{M}*|\p{ASCII}\p{M}+/gu;
const folds = new Map<string, string>();
function foldLetter(written: string) {
  let folded = folds.get(written);
  if (folded === undefined) {
    folded = written
      .normalize("NFKD")
      .replace(/(?![\u3099\u309a])\p{M}/gu, (mark) =>
        letters.compare("a", `a${mark}`) ? mark : "",
      )
      .normalize("NFC")
      .toUpperCase();
    folds.set(written, folded);
  }
  return folded;
}

type Folded = { text: string; places: number[] };
// Words as search compares them, and where the letter behind each character starts.
function foldLetters(raw: string): Folded {
  const places: number[] = [];
  const parts: string[] = [];
  let read = 0;
  const plain = (end: number) => {
    parts.push(raw.slice(read, end).toUpperCase());
    for (; read < end; read++) places.push(read);
  };
  for (const { 0: written, index } of raw.matchAll(MARKED)) {
    plain(index);
    const folded = foldLetter(written);
    parts.push(folded);
    for (let i = 0; i < folded.length; i++) places.push(index);
    read = index + written.length;
  }
  plain(raw.length);
  return { text: parts.join(""), places };
}
// A page's words fold a piece at a time, none cutting a letter from its marks, and each
// piece is a step that finds nothing, so a search can pause between two.
const PIECES = /[^]{1,10000}\p{M}*/gu;
const foldedReadings = new WeakMap<PageReading, Folded>();
function* foldReading(reading: PageReading): Generator<null, Folded> {
  const kept = foldedReadings.get(reading);
  if (kept) return kept;
  const parts: string[] = [];
  const places: number[] = [];
  for (const { 0: piece, index } of reading.raw.matchAll(PIECES)) {
    const folded = foldLetters(piece);
    parts.push(folded.text);
    for (const place of folded.places) places.push(index + place);
    yield null;
  }
  const folded = { text: parts.join(""), places };
  foldedReadings.set(reading, folded);
  return folded;
}

// Search counts the words its travel can reveal, but not source data CSS hides. A box
// that hides itself until travel opens it (lib/shadow-tree.js, `closings`), such as a
// closed popover, a `hidden="until-found"` fold or an unchosen authored view, vetoes no
// word by the style its closing gives it (`closingStyle`), and a shut details gives
// what it holds none. A hidden view of a generated view holder (`data-lf-gen`, such as
// a Markdown document's inactive Source or Preview tab) stays closed to search, so `/`
// and `n` match only the active reading instead of flipping the view. A style the page
// sets beside a closing still vetoes, as a block its CSS hides in a narrow window does
// once the Skim dial folds it too. Keep that
// presentation question out of the shared
// reading: stored quote resolution and file comparisons do not read styles.
// display: contents has no box of its own yet still speaks through its children, and
// visibility may be restored by a descendant, so neither is an ancestor veto.
//
// A style read inside content the browser skips makes Chromium style everything the
// skipping box holds to answer it. So a word in a `content-visibility: auto` box that
// is skipping what it holds, off screen, is asked of that box where the box is
// `visibility: visible`, after the `hidden` attributes over the word. A long text
// document's rows stand in such runs (lf-text-document.js, `run`), and each run's
// forced style also recounted the line numbers of every run styled before it: over the
// 616 runs of an 80,000-line document, from 6 ms a run to 32, 11.6 s in all. CSS inside
// an off-screen `auto` box goes unread until the box draws, in either direction: a word
// it hides counts, and a word it shows under a `hidden` element doesn't. Leaf's own
// `auto` boxes are those runs, whose rows hold only text. A word in a fold (a closed
// tab's `hidden` panel, a `hidden="until-found"` fold, a shut details, a closed
// popover) is still asked of its own element, though the browser styles what the fold
// holds to answer, since widgets hide words there by CSS: asking the fold instead added
// 56 matches to a search for "the" on the corpus (2,651 against 2,595), from widgets
// such as lf-playground and lf-chart.
function searchableWords() {
  const styles = new Map();
  const reachable = new Map();
  const style = (el: Element) => {
    let value = styles.get(el);
    if (!value) styles.set(el, (value = getComputedStyle(el)));
    return value;
  };
  const canReveal = (el: Element | null): boolean => {
    if (!el) return true;
    const kept = reachable.get(el);
    if (kept !== undefined) return kept;
    const lifts = closings(el, el)
      .filter(
        (closing) => closing !== "view" || !viewHolder(el)?.hasAttribute("data-lf-gen"),
      )
      .map((closing) => closingStyle[closing]);
    const css = style(el);
    const result =
      (css.display !== "none" || lifts.includes("display")) &&
      (css.contentVisibility !== "hidden" || lifts.includes("contentVisibility")) &&
      canReveal(renderedParent(el));
    reachable.set(el, result);
    return result;
  };
  // Whether an `auto` box is skipping what it holds: none of its children is drawn.
  const skipping = new Map<Element, boolean>();
  const skips = (box: Element) => {
    let value = skipping.get(box);
    if (value === undefined)
      skipping.set(
        box,
        (value =
          style(box).contentVisibility === "auto" &&
          ![...builtIn(box, "children")].some(drawn)),
      );
    return value;
  };
  // The element a word under `parent` is asked of: the off-screen `auto` box that skips
  // it (`skipper`), where that box is `visibility: visible` and no `hidden` element
  // stands over the word, which leaves nothing to ask (null); else `parent` itself.
  const askedFor = new Map<Element, Element | null>();
  const asking = (parent: Element) => {
    let asked = askedFor.get(parent);
    if (asked === undefined) {
      const box = skipper(parent);
      asked =
        box && skips(box) && style(box).visibility === "visible"
          ? closestAcross(parent, '[hidden]:not([hidden="until-found"])')
            ? null
            : box
          : parent;
      askedFor.set(parent, asked);
    }
    return asked;
  };
  return ({ node }: Segment) => {
    const parent = renderedParent(node);
    const asked = parent && asking(parent);
    return !!asked && style(asked).visibility === "visible" && canReveal(asked);
  };
}

// Every occurrence of a user's search, as passages in the page reading. This is not
// anchor resolution: a search is allowed to find repeated words, while a stored anchor
// must identify one occurrence or detach. It does keep the passage reader's other rules —
// elastic whitespace, an edge read inside a word or as a gap between two
// (quote-search.js), and no match crossing an opaque passage fence — so choosing a result
// produces exactly the kind of segments capture and resolution use. Each is found as it
// is asked for, and a match the page doesn't show is a step that finds nothing (null).
function* findText(text: PageReading, query: string): Generator<Segment[] | null> {
  const words = foldLetters(query).text.split(COLLAPSE).filter(Boolean);
  if (!words.length) return;
  // A gap is whitespace and edges in any order, as one character class: a nested
  // quantifier such as `(?:[ws]+|edge)+` tries every split of a whitespace run, so a
  // word followed by a long run, and not by the next word, takes time exponential in
  // the run's length.
  const pattern = new RegExp(
    words
      .map((w) => [...w].map(escape).join(`${EDGE}*`))
      .join(`[${COLLAPSE_CHARS}${EDGE}]+`),
    "gu",
  );
  const searchable = searchableWords();
  const { text: folded, places } = yield* foldReading(text);
  for (let match; (match = pattern.exec(folded));) {
    const from = places[match.index] as number;
    // A letter written as several, or with marks after it, is found whole.
    let end = match.index + match[0].length;
    while (places[end] === places[end - 1]) end++;
    const to = places[end] ?? text.raw.length;
    const segments = spanOf(text, from, to);
    if (withinCell(text, from, to) && segments.every(searchable)) {
      pattern.lastIndex = end;
      yield segments;
      // A rejected match must not consume the beginning of a reachable one.
    } else {
      const start = folded.slice(match.index, match.index + 2);
      const point = start[Symbol.iterator]().next();
      if (!point.done) pattern.lastIndex = match.index + point.value.length;
      yield null;
    }
  }
}

// Every match of a search over the page's words, in reading order. Each is found as it is
// asked for, so whoever asks can take them a few at a time: checking each match of a query
// that matches a great many times is one the page shows (`searchableWords`) can take
// seconds. The matches are of the page's reading as it stood when the search began, and
// its reader asks again once the page's words have changed.
export const pageMatches = (query: string) => findText(wholePage(), query);

// How many characters of the words on each side of something a description of it
// says.
export const AROUND = 28;
// Display context completes its outer language-aware word within the local window.
// Oversized tokens use the existing bounded excerpt; stored anchors retain their exact
// character windows. Search and Design descriptions share this presentation reading.
export function contextAround(
  text: PageReading,
  segments: readonly Segment[],
  { before = AROUND, after = AROUND }: { before?: number; after?: number } = {},
) {
  const [start, end] = spanIn(text, segments);
  function side(at: number, length: number, backwards: boolean) {
    if (!length) return "";
    const budget = length * 2 + 1;
    const neighbourhoodPoints = [...neighbourhood(text, at, budget, backwards)];
    const points = backwards
      ? neighbourhoodPoints.slice(-budget)
      : neighbourhoodPoints.slice(0, budget);
    const context = points.join("");
    const boundary = backwards
      ? points.slice(0, Math.max(0, points.length - length)).join("").length
      : points.slice(0, length).join("").length;
    const word = textUnits
      .segment(context)
      .containing(backwards ? boundary : boundary - 1);
    const outer = word?.isWordLike
      ? backwards
        ? word.index
        : word.index + word.segment.length
      : boundary;
    const reachesEdge = backwards ? outer === 0 : outer === context.length;
    if (reachesEdge && points.length >= budget) {
      // An unfinished token at the local reading's edge cannot justify reading the
      // whole passage. The caller supplies the visible/spoken outer ellipsis.
      const excerpt = excerptWords(
        backwards ? points.toReversed().join("") : context,
        length,
      ).slice(0, -1);
      return backwards ? [...excerpt].toReversed().join("") : excerpt;
    }
    return (backwards ? context.slice(outer) : context.slice(0, outer)).trim();
  }
  return { before: side(start, before, true), after: side(end, after, false) };
}
