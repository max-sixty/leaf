/**
 * Where a revision leaves the words a thread quotes, read from the page's files before
 * and after it.
 *
 * The words alone can't say. Once a figure changes, the only copy of the old one can be
 * another row's. So the passage is found by what the revision kept exactly, and only
 * where that stands once in each: its whole row or block, its sentence, or the names of
 * its cell. A passage that is only like the old one is the agent's to judge, so the
 * thread goes to its element and the agent is told to place it.
 */
import { WORD_REACH, wholeWords } from "../../browser/runtime/shared/whole-words";
import {
  ANCHOR_CONTEXT_CHARS,
  type CapturedAnchor,
  type TextSpan,
  copies,
  quoteContext,
} from "./anchor-capture";
import {
  type HtmlElement,
  ancestorElements,
  elementAttrs,
  isHtmlElement,
} from "./html";
import { COLLAPSE_RE, type PassagePlace, type Passages } from "./passages";

interface QuotedAnchor {
  readonly element: string | null;
  readonly quote: string;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
}

const letters = (text: string): string => text.replace(COLLAPSE_RE, "");

/** Whether a copy stands as words of its own. Words end where an element does, as in the
 *  browser's reading, so a struck word isn't part of the one put in beside it. */
const isWhole = ({ text, edges }: Passages, { start, end }: TextSpan): boolean =>
  wholeWords(
    edges.has(start) ? "" : text.slice(Math.max(0, start - WORD_REACH), start),
    text.slice(start, end),
    edges.has(end) ? "" : text.slice(end, end + WORD_REACH),
  );

/** The copies among `spans` whose words beside them are exactly those stored. */
const agreeing = (
  passages: Passages,
  { prefix, suffix }: Pick<QuotedAnchor, "prefix" | "suffix">,
  spans: ReadonlyArray<TextSpan>,
): ReadonlyArray<TextSpan> => {
  const [ahead, behind] = [letters(prefix ?? ""), letters(suffix ?? "")];
  const reach = Math.max(prefix?.length ?? 0, suffix?.length ?? 0, 1);
  return spans.filter(({ start, end }) => {
    const beside = quoteContext(passages, start, end, reach);
    const [before, after] = [letters(beside.prefix), letters(beside.suffix)];
    return (
      (prefix === undefined || (ahead ? before.endsWith(ahead) : before === "")) &&
      (suffix === undefined || (behind ? after.startsWith(behind) : after === ""))
    );
  });
};

/** The copy the browser puts the anchor on (`findQuote`, readings/quote-search.ts), of
 *  those in `spans`. */
const standing = (
  passages: Passages,
  anchor: QuotedAnchor,
  spans: ReadonlyArray<TextSpan>,
): TextSpan | undefined => {
  const stored = anchor.prefix !== undefined || anchor.suffix !== undefined;
  const told = stored ? agreeing(passages, anchor, spans) : [];
  const [copy, other] = told.length
    ? told
    : spans.filter((span) => isWhole(passages, span));
  return other ? undefined : copy;
};

/** An anchor on `span`, with as many of the words beside it as tell it from the other
 *  copies, or undefined where none do. */
const anchorOn = (
  passages: Passages,
  element: string | null,
  { start, end }: TextSpan,
): CapturedAnchor | undefined => {
  const { text } = passages;
  const quote = text.slice(start, end);
  const spans = copies(passages, quote, element);
  for (let chars = ANCHOR_CONTEXT_CHARS; ; chars *= 2) {
    const beside = quoteContext(passages, start, end, chars);
    const [copy, other] = agreeing(passages, beside, spans);
    if (copy?.start === start && !other) return { element, quote, ...beside };
    if (chars > text.length) return undefined;
  }
};

const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });

const childrenOf = (node: HtmlElement, ...tags: ReadonlyArray<string>) =>
  node.childNodes.filter(isHtmlElement).filter(({ tagName }) => tags.includes(tagName));
const cellsOf = (row: HtmlElement) => childrenOf(row, "td", "th");
const around = (node: HtmlElement, ...tags: ReadonlyArray<string>) =>
  [node, ...ancestorElements(node)].find(({ tagName }) => tags.includes(tagName));

/** What stands under each key, and null where two things do. */
type Once<T> = Map<string, T | null>;

/** A number that counts rows, in the table or in the sheet it came from. Once a row
 *  comes, goes or moves, it is another row's, so it names none. */
const ROW_NUMBER = /^[#(]?\d+[.)]?$/;

/** What can be found again in another revision: each block by its words, each cell by
 *  its row and column, and each description by its term. */
const indexOf = ({ text, places }: Passages) => {
  const blocks = new Map<HtmlElement, TextSpan>();
  const alike: Once<PassagePlace> = new Map();
  for (const { node, ...span } of places) {
    const words = text.slice(span.start, span.end);
    const start = span.start + words.length - words.trimStart().length;
    const place = { node, start, end: start + words.trim().length };
    blocks.set(node, place);
    // A block that only wraps another says the same words, not the words again.
    const same = alike.get(words.trim());
    alike.set(words.trim(), same === undefined || same?.start === start ? place : null);
  }
  const says = (node: HtmlElement | undefined): string => {
    const at = node && blocks.get(node);
    return at ? text.slice(at.start, at.end) : "";
  };

  const names = new Map<HtmlElement, string>();
  const named: Once<HtmlElement> = new Map();
  const name = (node: HtmlElement, holder: HtmlElement, ...by: Array<string>) => {
    if (by.includes("")) return;
    const key = JSON.stringify([elementAttrs(holder).id, ...by]);
    names.set(node, key);
    named.set(key, named.has(key) ? null : node);
  };
  const nodes = [...blocks.keys()];
  const trs = nodes.filter(({ tagName }) => tagName === "tr");
  for (const [table, [top, ...rows]] of Map.groupBy(trs, (row) =>
    around(row, "table"),
  )) {
    const headings = cellsOf(top!);
    const spans = [top!, ...rows].flatMap(cellsOf).some((cell) => {
      const { colspan, rowspan } = elementAttrs(cell);
      return colspan !== undefined || rowspan !== undefined;
    });
    if (!table || spans || headings.some(({ tagName }) => tagName !== "th")) continue;
    for (const cell of headings) name(cell, table, says(cell));
    for (const row of rows) {
      const cells = cellsOf(row);
      const title = says(cells.find(({ tagName }) => tagName === "th") ?? cells[0]);
      if (ROW_NUMBER.test(title)) continue;
      cells.forEach((cell, i) => name(cell, table, title, says(headings[i])));
    }
  }
  for (const list of nodes.filter(({ tagName }) => tagName === "dl")) {
    let term: HtmlElement | undefined;
    for (const node of childrenOf(list, "dt", "dd"))
      if (node.tagName === "dt") term = node;
      else name(node, list, says(term));
  }

  /** The innermost block around `span`. */
  const blockAt = ({ start, end }: TextSpan) =>
    [...blocks].findLast(([, at]) => at.start <= start && end <= at.end);
  /** The whole sentence around `span`, where one holds it all. */
  const sentenceAt = (span: TextSpan): TextSpan | undefined => {
    const [, block] = blockAt(span) ?? [];
    if (!block) return undefined;
    const at = sentences
      .segment(text.slice(block.start, block.end))
      .containing(span.start - block.start);
    const start = block.start + at!.index;
    const end = start + at!.segment.trimEnd().length;
    return span.end <= end ? { start, end } : undefined;
  };
  return { blocks, alike, says, names, named, blockAt, sentenceAt };
};
const indexes = new WeakMap<Passages, ReturnType<typeof indexOf>>();
const indexed = (passages: Passages) => indexes.getOrInsertComputed(passages, indexOf);

/** Where the words at `stood` are on `after`, as far as it says so exactly. */
const placeNow = (
  before: Passages,
  after: Passages,
  stood: TextSpan,
): TextSpan | undefined => {
  const [then, next] = [indexed(before), indexed(after)];
  // `from` says what `to` does, so the words stand as far into one as into the other.
  const alongside = (from: TextSpan, to: TextSpan): TextSpan => ({
    start: to.start + stood.start - from.start,
    end: to.start + stood.end - from.start,
  });
  const unchanged = (node: HtmlElement) =>
    then.alike.get(then.says(node)) ? next.alike.get(then.says(node)) : undefined;
  const inSentence = (): TextSpan | undefined => {
    const was = then.sentenceAt(stood);
    if (!was) return undefined;
    const words = before.text.slice(was.start, was.end);
    const only = (passages: Passages): TextSpan | undefined => {
      const [copy, other] = copies(passages, words, null).filter((span) => {
        const whole = indexed(passages).sentenceAt(span);
        return whole?.start === span.start && whole.end === span.end;
      });
      return other ? undefined : copy;
    };
    const is = only(before) && only(after);
    return is && alongside(was, is);
  };

  const block = then.blockAt(stood);
  if (!block) return undefined;
  const cell = around(block[0], "td", "th", "dd");
  if (!cell) {
    const same = unchanged(block[0]);
    return same ? alongside(block[1], same) : inSentence();
  }

  const from = then.blocks.get(cell)!;
  const row = around(cell, "tr");
  const kept = row && unchanged(row);
  const twin = kept && next.blocks.get(cellsOf(kept.node)[cellsOf(row).indexOf(cell)]!);
  if (twin) return alongside(from, twin);
  const name = then.names.get(cell) ?? "";
  const now = then.named.get(name) && next.named.get(name);
  if (!now) return undefined;
  const to = next.blocks.get(now)!;
  return then.says(cell) === next.says(now) ? alongside(from, to) : to;
};

/**
 * Where the anchor stands on `after`, having stood on `before`: undefined where it finds
 * its own words, and otherwise the anchor that says where its passage is now, which is
 * its element alone where nothing exact does.
 */
export const passageNow = (
  before: Passages,
  after: Passages,
  anchor: QuotedAnchor,
): CapturedAnchor | undefined => {
  const { element, quote } = anchor;
  const held = copies(before, quote, element);
  // Words the files didn't hold, such as those a widget draws, are the browser's to find.
  if (held.length === 0) return undefined;
  const stood = standing(before, anchor, held);
  const now = standing(after, anchor, copies(after, quote, element));
  // Several copies and nothing to tell them apart: one left doesn't say it was this one.
  if (!stood && !now) return undefined;
  const place = stood && placeNow(before, after, stood);
  if (place && now?.start === place.start && now.end === place.end) return undefined;
  return (place && anchorOn(after, element, place)) ?? { element };
};
