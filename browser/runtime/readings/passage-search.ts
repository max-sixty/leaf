/* Live user page search and language-aware display context around a passage.

   Finds the page's visible/revealable search matches in reading order
   (`pageMatches`), keeping CSS visibility rules out of the shared passage reading, and
   extracts bounded word-aligned display context (`contextAround`) for Search and Design
   descriptions. */

import {
  builtIn,
  closingStyle,
  closings,
  drawn,
  isHTML,
  renderedParent,
  skipper,
  viewHolder,
} from "../shared/shadow-tree.js";
import { textUnits } from "../lib/text-alignment.js";
import { excerptWords } from "../lib/text-format.js";
import { COLLAPSE, COLLAPSE_CHARS } from "../state/kernel-facts.js";
import { spanIn, wholePage } from "./passages.js";
import type { PageReading, Segment } from "./passages.js";
import { EDGE, firstPassing, neighborhood, spanOf, unparted } from "./segment-text.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Search finds a word however its letters are written, as the browser's own find does.
// The platform's collator says which letters are one: in either case, in full or half
// width, with or without accents or vowel points, and in any script's digits. It also
// says which characters are no letter at all, such as the tatweel that stretches an
// Arabic word or a soft hyphen, while a Hindi vowel sign is a letter of its own. Its
// `usage: "search"` is made for whole words: asked of one letter, it reads 국 as 구 and,
// in Safari, a Thai vowel as nothing. The collator reads a small, voiced or katakana kana
// as the plain one, which no reader's find does for all three, so kana stay as written.
// It reads in English for everyone: "und" means the browser's own language, and Korean's
// order takes thousands of Chinese characters for one letter.
const letters = new Intl.Collator("en", { sensitivity: "base" });
const KANA = /[\p{sc=Hira}\p{sc=Kana}\u3099\u309a]/u;
// The first letter met of each that the collator reads as one, in its order, and ""
// for what is no letter. ASCII comes first, since `foldLetters` takes it as it is.
const met = [""];
function firstMet(letter: string) {
  const at = firstPassing(met, (other) => letters.compare(other, letter) >= 0);
  const other = met[at];
  if (other !== undefined && !letters.compare(other, letter)) return other;
  met.splice(at, 0, letter);
  return letter;
}
for (let code = 32; code < 127; code++) firstMet(String.fromCharCode(code));
const MARKED = /\P{ASCII}\p{M}*|\p{ASCII}\p{M}+/gu;
const folds = new Map<string, string>();
function foldLetter(written: string) {
  let folded = folds.get(written);
  if (folded === undefined) {
    // Lowercase first, so that ẞ is read as ß, whose capitals are SS.
    folded = Array.from(written.toLowerCase().normalize("NFKD"), (letter) =>
      KANA.test(letter) ? letter : firstMet(letter),
    )
      .join("")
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
const foldedReadings = new WeakMap<PageReading, Folded>();
function foldReading(reading: PageReading) {
  let folded = foldedReadings.get(reading);
  if (!folded) foldedReadings.set(reading, (folded = foldLetters(reading.raw)));
  return folded;
}

// Search counts the words its travel can reveal, but not source data CSS hides. A box
// that hides itself until travel opens it (shared/shadow-tree.js, `closings`), such as a
// closed popover, a `hidden="until-found"` fold or an unchosen authored view, vetoes no
// word by the style its closing gives it (`closingStyle`), and a shut details gives
// what it holds none. A hidden view of a generated view switcher (`data-lf-gen`, such as
// a Markdown document's inactive Source or Preview tab) stays closed to search, so `/`
// and `n` match only the active reading instead of flipping the view. A style the page
// sets beside a closing still vetoes, as a block its CSS hides in a narrow window does
// once the Skim dial folds it too. Keep that
// presentation question out of the shared
// reading: stored quote resolution and file comparisons do not read styles.
// display: contents has no box of its own yet still speaks through its children, and
// visibility may be restored by a descendant, so neither is an ancestor veto.
//
// A style read inside content the browser skips makes it style everything the skipping
// box holds to answer. So a word that a box skips is asked of that box (`skipper`): a shut
// details, a `hidden="until-found"` fold, or a `content-visibility: auto` box off screen,
// where the box is `visibility: visible` and no `hidden` inside it stays shut. Asked of
// its own element, a word in each of thirty closed worktrees had the browser style all
// 145,000 elements they held within the search's first letter. The CSS inside such a box
// goes unread until the box draws, in either direction: a word it hides counts, and a word
// it shows under a `hidden` element doesn't. A word in a `display: none` box, such as a
// closed tab's panel, is asked of its own element, since the browser then styles only
// that element and those around it.
//
// Whether travel shows `el`, a member of a widget's views it doesn't show.
const liftsView = (el: Element) =>
  el.hasAttribute("data-lf-view") && !viewHolder(el)?.hasAttribute("data-lf-gen");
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
      .filter((closing) => closing !== "view" || liftsView(el))
      .map((closing) => closingStyle[closing]);
    const css = style(el);
    const result =
      (css.display !== "none" || lifts.includes("display")) &&
      (css.contentVisibility !== "hidden" || lifts.includes("contentVisibility")) &&
      canReveal(renderedParent(el));
    reachable.set(el, result);
    return result;
  };
  // Whether `box`, which `skipper` names, skips all it holds but a details' summary. An
  // `auto` box on screen is named too for what stands undrawn in it for another reason.
  const skipping = new Map<Element, boolean>();
  const skips = (box: Element) => {
    let value = skipping.get(box);
    if (value === undefined) {
      const { contentVisibility } = style(box);
      skipping.set(
        box,
        (value =
          isHTML(box, "details") ||
          contentVisibility === "hidden" ||
          (contentVisibility === "auto" && ![...builtIn(box, "children")].some(drawn))),
      );
    }
    return value;
  };
  // Whether a plain `hidden` that travel doesn't lift stands between `el` and `box`.
  const hiddenWithin = (el: Element | null, box: Element): boolean => {
    if (!el || el === box) return false;
    const hidden = el.getAttribute("hidden");
    const shut =
      hidden !== null && hidden.toLowerCase() !== "until-found" && !liftsView(el);
    return shut || hiddenWithin(renderedParent(el), box);
  };
  // The element a word under `parent` is asked of: the box that skips it, or null where
  // `hidden` leaves nothing to ask; else `parent` itself.
  const askedFor = new Map<Element, Element | null>();
  const asking = (parent: Element) => {
    let asked = askedFor.get(parent);
    if (asked === undefined) {
      const box = skipper(parent);
      asked =
        box && skips(box) && style(box).visibility === "visible"
          ? hiddenWithin(parent, box)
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
// (quote-search.js), and no match crossing a wall — so choosing a result
// produces exactly the kind of segments capture and resolution use.
function findText(text: PageReading, query: string): Segment[][] {
  const words = foldLetters(query).text.split(COLLAPSE).filter(Boolean);
  if (!words.length) return [];
  const found: Segment[][] = [];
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
  const { text: folded, places } = foldReading(text);
  for (let match; (match = pattern.exec(folded));) {
    const from = places[match.index] as number;
    // A letter written as several, or with marks after it, is found whole.
    let end = match.index + match[0].length;
    while (places[end] === places[end - 1]) end++;
    const to = places[end] ?? text.raw.length;
    const segments = spanOf(text, from, to);
    if (unparted(text, from, to) && segments.every(searchable)) {
      pattern.lastIndex = end;
      found.push(segments);
      // A rejected match must not consume the beginning of a reachable one.
    } else {
      const start = folded.slice(match.index, match.index + 2);
      const point = start[Symbol.iterator]().next();
      if (!point.done) pattern.lastIndex = match.index + point.value.length;
    }
  }
  return found;
}

/** Every match of a search over the page's words, in reading order. */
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
    const neighborhoodPoints = [...neighborhood(text, at, budget, backwards)];
    const points = backwards
      ? neighborhoodPoints.slice(-budget)
      : neighborhoodPoints.slice(0, budget);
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
