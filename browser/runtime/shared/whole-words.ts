/* Whether a quote's words, found in a longer text, are words there too, or stand inside
   a longer word or number, as “680” does in “£1,680” and “ship” in “shipping”. Such a
   copy is other words, so where nothing else picks it, it is never the quote
   (readings/quote-search.ts, server/source/passage-moves.ts). */

const words = new Intl.Segmenter(undefined, { granularity: "word" });

/** How much of the text on each side decides it: more than any word is long. */
export const WORD_REACH = 64;

export function wholeWords(before: string, quote: string, after: string) {
  const text = before + quote + after;
  const segments = words.segment(text);
  return [before.length, text.length - after.length].every(
    (at) => at === 0 || at === text.length || segments.containing(at)?.index === at,
  );
}
