/**
 * How Leaf changes a page's words for the agent, where the turn-end check
 * (`turn-end-check.ts`) finds a passage that no longer fits the work. Leaf starts a
 * change only while no turn has opened since the check read the conversation, and
 * activates the result as it activates an agent's save. There are two kinds:
 *
 * - A fix (`fixPage`), where the check gave the words to change and their replacement
 *   and Leaf can place them.
 * - A repair fork (`repairPrompt`), for the stale passages left on a page. It is a
 *   spawn fork (`instructions.ts`), which works with the session's tools and
 *   permissions and judges, as the agent would, whether each change is its to make. One
 *   starts per page, so two never edit the same source.
 *
 * Where words changed, one line tells the agent which (`activatedLine`), so that it can
 * revert them or carry them into a file it builds the page from. For a repair, those
 * words come from comparing the page's revisions (`diffChanges`), not from the fork's
 * account. Where a repair changed none, the agent hears why (`repaired` in
 * `turn-end-check.ts`).
 *
 * If the user or the agent opens a turn while a repair runs, both may edit the page,
 * and the line then gives the agent's own edits as the repair's. Leaf accepts this rare
 * overlap.
 *
 * The maintainer chose a fork over waking the session, since each wake spends a turn of
 * the agent the user is working with. The maintainer also chose a plain spawn fork over
 * an agent type of Leaf's own, with a brief and a guard on its tools. That agent type
 * cost fewer tokens for each repair, but in a trial it fixed fewer passages than an
 * agent that held the conversation, and the maintainer judged it more machinery than it
 * was worth.
 */
import { diffArrays } from "diff";
import { Effect, type FileSystem, Path, type PlatformError } from "effect";
import type { RefusedError } from "../platform/refusals";
import { activateCheckedEvent } from "../records/activation";
import type { EventRefusedError } from "../records/findings";
import { type PageReading, pageReading } from "../records/projection";
import { checkSource } from "../records/source-checks";
import type {
  DuplicateEventIdError,
  PageTransactionHandle,
} from "../records/transaction";
import { copies } from "../source/anchor-capture";
import {
  type HtmlNode,
  type SourceDocument,
  escapeHtml,
  isHtmlElement,
  isHtmlText,
  parseSourceDocument,
} from "../source/html";
import { COLLAPSE_RE, type Passages, collapse, pagePassages } from "../source/passages";
import { type RevisionCache, requireRevision } from "../source/revisions";
import { atomicReplaceFiles } from "../storage/files";
import { WORDS_SCHEMA } from "./instructions";

export const REPAIRED_SCHEMA = {
  type: "object",
  properties: {
    undone: { anyOf: [{ type: "null" }, WORDS_SCHEMA] },
  },
  required: ["undone"],
  additionalProperties: false,
} as const;

export interface WordChange {
  readonly old: string;
  readonly new: string;
}

export interface RepairFindingItem {
  readonly summary: string;
  readonly quote: string;
  readonly edit?:
    | { readonly words: string; readonly replacement: string }
    | null
    | undefined;
}

/** Prompt for a spawn repair fork fixing stale passages. */
export const repairPrompt = (
  pageDir: string,
  items: ReadonlyArray<RepairFindingItem>,
): string => {
  const source = `${pageDir}/index.html`;
  const found = items.map((item) => {
    const quoted = item.quote
      ? ` It rests on these words of the conversation: "${item.quote}"`
      : "";
    const tried = item.edit
      ? ` The check's fix, which Leaf couldn't make: "${item.edit.words}" to "${item.edit.replacement}".`
      : "";
    return `- ${item.summary}${quoted}${tried}`;
  });
  return [
    `Leaf started you, a fork of this conversation, to repair the page at ${pageDir}. ` +
      "You are not the agent: do only this repair, then answer. Leaf tells the agent what you changed.",
    `Leaf's turn-end check found the page out of date here:\n${found.join("\n")}`,
    `The page's source is ${source}, and Leaf activates what you save there. ` +
      `Change only that file, or a file of the page's under ${pageDir}/page where the passage is there, ` +
      "and leave Leaf's records in the page's directory alone.",
    "1. Find each passage: search the source for words the finding quotes or names, then read only the lines around the matches. A page can run to megabytes, so never read it whole.\n" +
      "2. Check that what the finding calls out of date still is, against the page as it reads now. Where it isn't, or the fix needs a choice only the agent or the user can make, or a change to Leaf's records, such as a thread or a task, change nothing.\n" +
      "3. Otherwise rewrite only what the finding names, with Edit, in the page's own register and markup. Keep every element and its id: change words, not structure.",
    'Reply with only this JSON object, no code fence: {"undone": "<what you left undone, and why>" or null}',
  ].join("\n\n");
};

interface ArrayChangeSpan {
  w1: number;
  w2: number;
  v1: number;
  v2: number;
}

/**
 * Compute word-level `{ old, new }` differences between two block-per-line
 * page texts, merging gaps narrower than 3 words and
 * attaching a neighbor word to pure insertions/deletions so neither side is empty.
 */
export const diffChanges = (
  before: string,
  after: string,
): ReadonlyArray<WordChange> => {
  const aLines = before.split("\n");
  const bLines = after.split("\n");
  const lineParts = diffArrays(aLines, bLines);

  const found: Array<WordChange> = [];
  let i = 0;
  let j = 0;
  let idx = 0;

  while (idx < lineParts.length) {
    const part = lineParts[idx]!;
    if (!part.added && !part.removed) {
      i += part.value.length;
      j += part.value.length;
      idx += 1;
      continue;
    }

    const i1 = i;
    const j1 = j;
    while (
      idx < lineParts.length &&
      (lineParts[idx]!.added || lineParts[idx]!.removed)
    ) {
      const p = lineParts[idx]!;
      if (p.removed) i += p.value.length;
      if (p.added) j += p.value.length;
      idx += 1;
    }
    const i2 = i;
    const j2 = j;

    const oldWords = aLines
      .slice(Math.max(i1 - 1, 0), i2 + 1)
      .join(" ")
      .split(/\s+/)
      .filter(Boolean);
    const newWords = bLines
      .slice(Math.max(j1 - 1, 0), j2 + 1)
      .join(" ")
      .split(/\s+/)
      .filter(Boolean);

    const wordParts = diffArrays(oldWords, newWords);
    const spans: Array<ArrayChangeSpan> = [];
    let wi = 0;
    let vi = 0;
    let wIdx = 0;

    while (wIdx < wordParts.length) {
      const wp = wordParts[wIdx]!;
      if (!wp.added && !wp.removed) {
        wi += wp.value.length;
        vi += wp.value.length;
        wIdx += 1;
        continue;
      }
      const w1 = wi;
      const v1 = vi;
      while (
        wIdx < wordParts.length &&
        (wordParts[wIdx]!.added || wordParts[wIdx]!.removed)
      ) {
        const cur = wordParts[wIdx]!;
        if (cur.removed) wi += cur.value.length;
        if (cur.added) vi += cur.value.length;
        wIdx += 1;
      }
      const w2 = wi;
      const v2 = vi;
      const prev = spans[spans.length - 1];
      if (prev !== undefined && w1 - prev.w2 < 3) {
        prev.w2 = w2;
        prev.v2 = v2;
      } else {
        spans.push({ w1, w2, v1, v2 });
      }
    }

    for (const span of spans) {
      let { w1, w2, v1, v2 } = span;
      if (w1 === w2 || v1 === v2) {
        if (w1 > 0 && v1 > 0) {
          w1 -= 1;
          v1 -= 1;
        } else {
          w2 = Math.min(w2 + 1, oldWords.length);
          v2 = Math.min(v2 + 1, newWords.length);
        }
      }
      found.push({
        old: oldWords.slice(w1, w2).join(" "),
        new: newWords.slice(v1, v2).join(" "),
      });
    }
  }
  return found;
};

/** Agent-facing notification line describing activated word repairs. */
export const activatedLine = (
  pagePath: string,
  changes: ReadonlyArray<WordChange>,
  items: ReadonlyArray<Pick<RepairFindingItem, "summary">>,
): string => {
  const said = changes.map((c) => `"${c.old}" to "${c.new}"`);
  const listed =
    said.length === 1
      ? said[0]!
      : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`;
  const summaries = items.map((item) => item.summary.replace(/\.+$/, "")).join("; ");
  return (
    `Leaf's turn-end check changed ${listed} in ${pagePath}/index.html and activated it ` +
    `(${summaries}). Revert or edit it if wrong, and carry it into any file you build this page from.`
  );
};

const TAG_OPEN_RE = /<[A-Za-z/!?]/;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const PRIVATE_FIRST = 0xf0000;
const PRIVATE_LAST = 0xffffd;
const PRIVATE_RE = /[\u{F0000}-\u{FFFFD}]/gu;

const changedSpan = (words: string, put: string): readonly [number, number, string] => {
  let prefix = 0;
  const minLen = Math.min(words.length, put.length);
  while (prefix < minLen && words[prefix] === put[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    words[words.length - 1 - suffix] === put[put.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const start = words.lastIndexOf(" ", prefix - 1) + 1;
  const nextSpace = words.indexOf(" ", words.length - suffix);
  const end = nextSpace < 0 ? words.length : nextSpace;
  return [
    start,
    end,
    put.slice(start, put.length - (words.length - end)).trim(),
  ] as const;
};

interface TextRun {
  readonly start: number;
  readonly end: number;
  readonly preformatted: boolean;
}

const textRuns = (node: HtmlNode, preformatted = false): ReadonlyArray<TextRun> => {
  if (isHtmlText(node)) {
    const at = node.sourceCodeLocation;
    return at ? [{ start: at.startOffset, end: at.endOffset, preformatted }] : [];
  }
  if (!("childNodes" in node)) return [];
  const pre = preformatted || (isHtmlElement(node) && node.tagName === "pre");
  return node.childNodes.flatMap((child) => textRuns(child, pre));
};

/** Every place the source writes `words` as whole words within one run of text. */
const sourcePlaces = (
  document: SourceDocument,
  words: string,
): ReadonlyArray<TextRun> => {
  const pattern = words
    .split(" ")
    .map((word) =>
      [...word]
        .map((ch) => (WORD_CHAR_RE.test(ch) ? ch : `(?:&#?\\w+;|${RegExp.escape(ch)})`))
        .join(""),
    )
    .join(COLLAPSE_RE.source);
  const chars = [...words];
  const before = WORD_CHAR_RE.test(chars[0]!) ? "(?<![\\p{L}\\p{N}])" : "";
  const after = WORD_CHAR_RE.test(chars.at(-1)!) ? "(?![\\p{L}\\p{N}])" : "";
  const re = new RegExp(before + pattern + after, "gu");
  return textRuns(document.tree)
    .flatMap(({ start, end, preformatted }) =>
      [...document.html.slice(start, end).matchAll(re)].map((match) => ({
        start: start + match.index,
        end: start + match.index + match[0].length,
        preformatted,
      })),
    )
    .sort((a, b) => a.start - b.start);
};

/**
 * Where the source writes the `words` the user reads at `target`.
 *
 * Some copies never show, such as one in the title or in a body the user rewrote. So a
 * private-use character the page doesn't hold goes before each copy, and the copy whose
 * mark comes out at `target` when the marked page is read is the one the user reads.
 */
const placeRead = (
  document: SourceDocument,
  words: string,
  target: number,
  passages: Passages,
  read: (html: string) => Passages,
): TextRun | undefined => {
  const source = document.html;
  const places = sourcePlaces(document, words);
  const held = new Set(source + passages.text);
  const byMark = new Map<string, TextRun>();
  let code = PRIVATE_FIRST;
  let marked = "";
  let last = 0;
  for (const place of places) {
    while (held.has(String.fromCodePoint(code))) code += 1;
    if (code > PRIVATE_LAST) return undefined;
    const mark = String.fromCodePoint(code);
    code += 1;
    byMark.set(mark, place);
    marked += source.slice(last, place.start) + mark;
    last = place.start;
  }
  let seen = 0;
  for (const found of read(marked + source.slice(last)).text.matchAll(PRIVATE_RE)) {
    const place = byMark.get(found[0]);
    if (place === undefined) continue;
    if (found.index - seen === target) return place;
    seen += found[0].length;
  }
  return undefined;
};

/**
 * The page's source with `edit` made, and the words changed, or `undefined` where Leaf
 * can't make it safely.
 *
 * The page must show the edit's words exactly once, and must then read as before apart
 * from the words that change, with as many blocks. Only those words are swapped, keeping
 * the source's whitespace between them. Refuses new words that hold a tag, which would
 * show as text, and a change to how many words stand among a `<pre>`'s line breaks,
 * since which line each belongs on is a guess.
 */
const fixedSource = (
  page: PageReading,
  edit: { readonly words: string; readonly replacement: string },
): readonly [string, WordChange] | undefined => {
  const { document, registry, loggedWords } = page;
  const read = (html: string) =>
    pagePassages(parseSourceDocument(html), registry, {
      ...loggedWords,
      popoversOpen: true,
    });

  const words = collapse(edit.words);
  const put = collapse(edit.replacement);
  const passages = page.passages();
  const found = copies(passages, words, null);
  if (words === put || found.length !== 1) return undefined;

  const [start, end, replacement] = changedSpan(words, put);
  if (TAG_OPEN_RE.test(replacement)) return undefined;
  const old = words.slice(start, end);
  const at = found[0]!.start;
  const target = at + start;
  const place = placeRead(document, old, target, passages, read);
  if (place === undefined) return undefined;

  const parts = replacement.length > 0 ? replacement.split(" ") : [];
  const before = document.html.slice(0, place.start);
  const after = document.html.slice(place.end);
  const gaps = document.html.slice(place.start, place.end).match(COLLAPSE_RE) ?? [];
  const beside = [
    ...gaps,
    before.slice(before.trimEnd().length),
    after.slice(0, after.length - after.trimStart().length),
  ];
  if (
    place.preformatted &&
    parts.length !== gaps.length + 1 &&
    beside.some((gap) => /[\r\n]/.test(gap))
  ) {
    return undefined;
  }

  const swapped = parts
    .map((part, i) => (i > 0 ? (gaps[i - 1] ?? " ") : "") + escapeHtml(part, false))
    .join("");
  const fixed = before + swapped + after;
  const reading = read(fixed);
  const shown = collapse(
    passages.text.slice(0, target) + replacement + passages.text.slice(at + end),
  );
  if (reading.text !== shown || reading.breaks.size !== passages.breaks.size) {
    return undefined;
  }
  return [fixed, { old, new: replacement }];
};

const utf8Encoder = new TextEncoder();

/**
 * Make a stale passage's fix (`fixedSource`) and activate it, inside `txn`. Returns
 * `null` where Leaf can't make it or the page's check refuses it. The source is left as
 * it was then, and where activating the fix fails.
 */
export const fixPage = Effect.fn("pageRepair.fixPage")(function* (
  pageDir: string,
  txn: PageTransactionHandle,
  edit: { readonly words: string; readonly replacement: string },
): Effect.fn.Return<
  WordChange | null,
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache
> {
  const pathService = yield* Path.Path;
  const indexPath = pathService.join(pageDir, "index.html");
  const write = (html: string) =>
    atomicReplaceFiles([{ path: indexPath, data: utf8Encoder.encode(html) }]);
  const activated = Effect.gen(function* () {
    const checked = yield* checkSource(pageDir, txn.events);
    if (checked.errors.length > 0) return null;
    if (!checked.revision.unchanged) {
      yield* activateCheckedEvent(txn, checked, {
        kind: "activation",
        author: "page",
      });
    }
    return checked.reading;
  });

  const reading = yield* activated;
  if (reading === null) return null;
  const revision = yield* requireRevision(pageDir, txn.events);
  const made = fixedSource(pageReading(reading, txn.events, revision), edit);
  if (made === undefined) return null;
  const [fixed, change] = made;

  const putBack = write(reading.document.html).pipe(Effect.ignore);
  yield* write(fixed);
  if ((yield* activated.pipe(Effect.onError(() => putBack))) === null) {
    yield* putBack;
    return null;
  }
  return change;
});
