# Finding a comment's words: a plain design

Written before reading `quote-search.ts`, `segment-text.ts`, `passage-search.ts` or
`passages.ts`, from `SOUL.md`, the `AGENTS.md` files, `events.md` ("Anchors") and
`validation.md` ("Passages").

## What a person can count on

1. **Unique words.** Words the page holds once carry the comment, whatever stands
   beside them now. Words that are only part of a longer word are still the words.
2. **Repeated words.** The words stored either side pick the copy. An empty side means
   the passage met the edge of its text. A side that was never stored says nothing.
   Where the sides don't settle it, no copy is picked: a wrong place is worse than none.
3. **The words were rewritten or cut.** The comment stands on its element, or in Threads
   if the element has gone. It never moves to words that only look similar.
4. **The words beside them were rewritten.** A unique quote stays. A repeated one stays
   while one copy still fits its stored sides better than every other.
5. **An unrelated part of the page changed.** Nothing moves. Adding a second copy of
   the words elsewhere doesn't take a comment whose own sides still fit.
6. **A widget draws or changes its words.** The comment follows the words the page now
   shows; when they come back, so does the comment. The words are the page's as drawn,
   without Leaf's own chrome.
7. **A view, tab or fold opens or closes.** The words are there whether or not they are
   shown, so the comment's place doesn't change, only whether it can be painted.
8. **Spelling.** Runs of whitespace, line breaks in the source, and where one tag ends
   and another begins make no difference to whether words match.
9. A result depends on the page as it stands, not on the path that led there.

## Design

- One reading of the page is a list of text runs (text node, offset) and one normalized
  string, with one array from each letter of the string to its run and offset. It is made
  when a consumer first asks after the page changed, and dropped at the next change.
- `find(quote, prefix, suffix, element)`: normalize the three strings the same way; walk
  the element's part of the string with `indexOf`, or the whole string if the element has
  gone or doesn't hold it; one hit is the answer; several are scored by how much of each
  stored side agrees; a single best wins, a tie is nowhere.
- A hit becomes a `Range` through the array, by its first and last letters.
- Nothing is carried between readings. A change of any size reads the page's text again
  and searches each quote again. The cost is (letters) + (quotes × letters scanned by
  `indexOf`), which is native and runs at a few GB/s on one-byte strings: 300 quotes over
  a megabyte is expected at 50–150 ms, over 100 KB at 5–15 ms. Measuring settles it.

If the string is what costs, the text of each block is the natural unit to keep, held in
a `WeakMap` by element. That would be the custom cache `AGENTS.md` warns of, so only the
figures could justify it.
