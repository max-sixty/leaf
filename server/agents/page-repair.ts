/**
 * Page word repairs driven by the turn-end check.
 *
 * Uses `diffArrays` from `diff` for word-level diffs and `parse5` source
 * locations for safe single-occurrence text-node swaps that preserve
 * whitespace and reject HTML tags or ambiguous `<pre>` rewraps.
 */
import { diffArrays } from "diff";
import { Effect, FileSystem, Path, type PlatformError } from "effect";
import * as parse5 from "parse5";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import type { RefusedError } from "../platform/refusals";
import { activateCheckedEvent, withActivatedPage } from "../records/activation";
import type { EventRefusedError } from "../records/findings";
import { checkSource } from "../records/source-checks";
import type {
  DuplicateEventIdError,
  PageTransactionHandle,
} from "../records/transaction";
import { collapse } from "../source/passages";
import type { RevisionCache } from "../source/revisions";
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

/** Prompt for a spawn repair fork fixing stale passages (`page_repair.prompt`). */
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
 * page texts (`page_repair.changes`), merging gaps narrower than 3 words and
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

/** Agent-facing notification line describing activated word repairs (`page_repair.activated`). */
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
const WS_GAP_RE = /\s+/g;

const escapeHtmlText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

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

const extractVisibleText = (html: string): string => {
  const tree = parse5.parse(html);
  const out: Array<string> = [];
  const walk = (node: parse5.DefaultTreeAdapterTypes.Node) => {
    if (parse5.defaultTreeAdapter.isTextNode(node)) {
      out.push(node.value);
      return;
    }
    if (parse5.defaultTreeAdapter.isElementNode(node)) {
      if (
        node.tagName === "script" ||
        node.tagName === "style" ||
        node.tagName === "head" ||
        node.tagName === "noscript"
      ) {
        return;
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(tree);
  return collapse(out.join(" "));
};

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Apply a single-occurrence safe word replacement directly in HTML source,
 * preserving existing source whitespace between tokens, refusing tags in the
 * replacement and ambiguous `<pre>` newline changes.
 */
export const fixedSource = (
  source: string,
  edit: { readonly words: string; readonly replacement: string },
): readonly [string, WordChange] | undefined => {
  const words = collapse(edit.words);
  const put = collapse(edit.replacement);
  if (words.length === 0 || words === put) return undefined;

  const visible = extractVisibleText(source);
  const firstIdx = visible.indexOf(words);
  if (firstIdx === -1 || visible.indexOf(words, firstIdx + 1) !== -1) {
    return undefined;
  }

  const [start, end, replacement] = changedSpan(words, put);
  if (TAG_OPEN_RE.test(replacement)) return undefined;
  const old = words.slice(start, end);
  if (old.length === 0) return undefined;

  const tree = parse5.parse(source, { sourceCodeLocationInfo: true });
  const textRuns: Array<{
    readonly start: number;
    readonly end: number;
    readonly pre: boolean;
  }> = [];
  const collectRuns = (node: parse5.DefaultTreeAdapterTypes.Node, inPre: boolean) => {
    if (parse5.defaultTreeAdapter.isTextNode(node)) {
      const loc = node.sourceCodeLocation;
      if (loc !== undefined && loc !== null) {
        textRuns.push({ start: loc.startOffset, end: loc.endOffset, pre: inPre });
      }
      return;
    }
    if (parse5.defaultTreeAdapter.isElementNode(node)) {
      if (
        node.tagName === "script" ||
        node.tagName === "style" ||
        node.tagName === "head" ||
        node.tagName === "noscript"
      ) {
        return;
      }
      const nextPre = inPre || node.tagName === "pre";
      for (const child of node.childNodes) collectRuns(child, nextPre);
      return;
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) collectRuns(child, inPre);
    }
  };
  collectRuns(tree, false);

  const wordTokens = old.split(" ");
  const tokenPattern = wordTokens
    .map((token) =>
      [...token]
        .map((ch) =>
          /[A-Za-z0-9]/.test(ch) ? escapeRegex(ch) : `(?:&#?\\w+;|${escapeRegex(ch)})`,
        )
        .join(""),
    )
    .join("\\s+");
  const leftEdge = /[A-Za-z0-9]/.test(old[0]!) ? "(?<![A-Za-z0-9])" : "";
  const rightEdge = /[A-Za-z0-9]/.test(old[old.length - 1]!) ? "(?![A-Za-z0-9])" : "";
  const re = new RegExp(`${leftEdge}${tokenPattern}${rightEdge}`, "g");

  const matches: Array<{
    readonly start: number;
    readonly end: number;
    readonly text: string;
    readonly pre: boolean;
  }> = [];
  for (const run of textRuns) {
    const slice = source.slice(run.start, run.end);
    re.lastIndex = 0;
    for (let m = re.exec(slice); m !== null; m = re.exec(slice)) {
      matches.push({
        start: run.start + m.index,
        end: run.start + m.index + m[0].length,
        text: m[0],
        pre: run.pre,
      });
    }
  }
  if (matches.length !== 1) return undefined;

  const hit = matches[0]!;
  const parts = replacement.length > 0 ? replacement.split(" ") : [];
  const gaps = hit.text.match(WS_GAP_RE) ?? [];
  const before = source.slice(0, hit.start);
  const after = source.slice(hit.end);
  const trailingBefore = before.slice(before.trimEnd().length);
  const leadingAfter = after.slice(0, after.length - after.trimStart().length);
  const beside = [...gaps, trailingBefore, leadingAfter];

  if (
    hit.pre &&
    parts.length !== gaps.length + 1 &&
    beside.some((g) => g.includes("\n") || g.includes("\r"))
  ) {
    return undefined;
  }

  const spaces = [...gaps, ...Array.from({ length: parts.length }, () => " ")].slice(
    0,
    Math.max(parts.length - 1, 0),
  );
  const swapped: Array<string> = parts.length > 0 ? [escapeHtmlText(parts[0]!)] : [];
  for (let idx = 1; idx < parts.length; idx += 1) {
    swapped.push(spaces[idx - 1]!, escapeHtmlText(parts[idx]!));
  }

  const fixed = `${before}${swapped.join("")}${after}`;
  const expectedVisible = collapse(
    visible.slice(0, firstIdx + start) + replacement + visible.slice(firstIdx + end),
  );
  if (extractVisibleText(fixed) !== expectedVisible) {
    return undefined;
  }
  return [fixed, { old, new: replacement }] as const;
};

const utf8Encoder = new TextEncoder();

/**
 * Apply a single-passage word fix to `<pageDir>/index.html` and activate it,
 * restoring the original bytes if activation fails.
 */
export const fixPage = Effect.fn("pageRepair.fixPage")(function* (
  pageDir: string,
  edit: { readonly words: string; readonly replacement: string },
  options?: {
    readonly alreadyLocked?: boolean | undefined;
    readonly txn?: PageTransactionHandle | undefined;
  },
): Effect.fn.Return<
  WordChange | null,
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | FileLockError
  | LockTimeoutError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;

  const run = Effect.gen(function* () {
    const txn = options?.txn;
    if (txn !== undefined) {
      const pre = yield* checkSource(pageDir, txn.events);
      if (pre.errors.length > 0) return null;
    } else {
      const pre = yield* withActivatedPage(pageDir, ({ activation }) =>
        Effect.succeed(activation),
      );
      if (pre.error !== null) return null;
    }

    const indexPath = pathService.join(pageDir, "index.html");
    const original = yield* fs
      .readFileString(indexPath)
      .pipe(Effect.orElseSucceed(() => undefined));
    if (original === undefined) return null;

    const made = fixedSource(original, edit);
    if (made === undefined) return null;
    const [fixed, change] = made;

    yield* atomicReplaceFiles([{ path: indexPath, data: utf8Encoder.encode(fixed) }]);

    if (txn !== undefined) {
      const post = yield* checkSource(pageDir, txn.events);
      if (post.errors.length > 0) {
        yield* atomicReplaceFiles([
          { path: indexPath, data: utf8Encoder.encode(original) },
        ]).pipe(Effect.ignore);
        return null;
      }
      if (!post.revision.unchanged) {
        yield* activateCheckedEvent(txn, post, {
          kind: "activation",
          author: "page",
        });
      }
      return change;
    }

    const post = yield* withActivatedPage(pageDir, ({ activation }) =>
      Effect.succeed(activation),
    );
    if (post.error !== null) {
      yield* atomicReplaceFiles([
        { path: indexPath, data: utf8Encoder.encode(original) },
      ]).pipe(Effect.ignore);
      return null;
    }
    return change;
  });

  return options?.alreadyLocked === true
    ? yield* run
    : yield* fileLock.withLock(pageDir, () => run, { directory: true });
});
