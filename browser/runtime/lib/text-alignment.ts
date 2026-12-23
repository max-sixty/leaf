/* Lossless, language-aware alignment of whole-text states, which a block's inline
 * version comparison, suggested-edit emphasis and Markdown source mapping share. Each
 * caller renders the runs in its own surface. */

import { diffCleanupSemantic, diffMain } from "/vendor/diff-match-patch.esm.js";
import { diffArrays } from "/vendor/jsdiff.esm.js";

// One lossless text alignment for every widget that needs to explain a sequence of
// whole-text states. Intl.Segmenter keeps the language-aware units this runtime already
// assumes. Word-level alignment maps each segment to a single BMP code unit and runs
// diff-match-patch's semantic cleanup so matching spaces and short incidental words
// coalesce into readable phrases instead of alternating 1-word pills ("the [best]
// [right] [time] [moment] to"). Non-word granularities (sentences, graphemes) keep
// jsdiff's exact array alignment. Both paths are capped deterministically by token
// budget rather than wall time: a very large rewrite returns one replacement instead of
// freezing the page. Joining same+delete reconstructs `before`, and joining same+insert
// reconstructs `after`, exactly.
//
// The unit is the caller's, because the two texts it holds decide what a difference
// between them can mean. Successive edits of one draft or suggestion differ by words,
// and words are the smallest thing that says where. Two versions of a paragraph differ
// by having been rewritten, and a word walk over a rewrite can still interleave
// unrelated clauses: sentences are what a rewrite works in, so `alignInlineText` marks
// a rewritten sentence whole and refines a replaced sentence only where most of the old
// sentence survives.
export const textUnits = new Intl.Segmenter(undefined, { granularity: "word" });
export const sentenceUnits = new Intl.Segmenter(undefined, {
  granularity: "sentence",
});
// The most edits the walk tries before it gives up and returns one replacement. A
// widget that walks whole lines with jsdiff passes the same cap.
export const MAX_EDIT_LENGTH = 1_000;

// Contiguous BMP range free of ASCII alphanumerics, Unicode whitespace, line breaks
// and UTF-16 surrogates, so diffCleanupSemantic scores token boundaries without false
// whitespace/newline hits and every token encodes as one code unit.
const TOKEN_BASE = 0x3001;
const TOKEN_LIMIT = 0xd7ff - TOKEN_BASE;
const NO_TIMEOUT = Object.freeze({ diffTimeout: 0 });

export type TextRun = { kind: "same" | "delete" | "insert"; text: string };

function wholeReplacement(before: string, after: string): TextRun[] {
  const replaced: TextRun[] = [
    { kind: "delete", text: before },
    { kind: "insert", text: after },
  ];
  return replaced.filter((run) => run.text);
}

function alignWords(
  before: string,
  after: string,
  left: readonly string[],
  right: readonly string[],
  maxEditLength: number,
): TextRun[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];
  if (!before || !after) return wholeReplacement(before, after);

  let prefix = 0;
  const minLength = Math.min(left.length, right.length);
  while (prefix < minLength && left[prefix] === right[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < minLength - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  )
    suffix++;
  if (
    left.length - prefix - suffix + (right.length - prefix - suffix) >
    maxEditLength * 2
  )
    return wholeReplacement(before, after);

  const ids = new Map<string, number>();
  const tokens: string[] = [];
  const encode = (parts: readonly string[]) => {
    let encoded = "";
    for (const token of parts) {
      let id = ids.get(token);
      if (id === undefined) {
        if (tokens.length >= TOKEN_LIMIT) return null;
        id = tokens.length;
        ids.set(token, id);
        tokens.push(token);
      }
      encoded += String.fromCharCode(TOKEN_BASE + id);
    }
    return encoded;
  };
  const encodedLeft = encode(left);
  const encodedRight = encode(right);
  if (encodedLeft === null || encodedRight === null)
    return wholeReplacement(before, after);

  const diffs = diffMain(encodedLeft, encodedRight, NO_TIMEOUT, false);
  diffCleanupSemantic(diffs);
  const runs: TextRun[] = [];
  for (const [op, encoded] of diffs) {
    if (!encoded) continue;
    let text = "";
    for (let i = 0; i < encoded.length; i++)
      text += tokens[encoded.charCodeAt(i) - TOKEN_BASE] ?? "";
    if (!text) continue;
    const kind: TextRun["kind"] = op === 1 ? "insert" : op === -1 ? "delete" : "same";
    const last = runs.at(-1);
    if (last?.kind === kind) last.text += text;
    else runs.push({ kind, text });
  }
  return runs;
}

export function alignText(
  before: string,
  after: string,
  units: Intl.Segmenter = textUnits,
  maxEditLength: number = MAX_EDIT_LENGTH,
): TextRun[] {
  const left = [...units.segment(before)].map((part) => part.segment);
  const right = [...units.segment(after)].map((part) => part.segment);
  if (units === textUnits) return alignWords(before, after, left, right, maxEditLength);
  const changes = diffArrays(left, right, { maxEditLength });
  if (!changes) return wholeReplacement(before, after);
  return changes
    .map((change): TextRun => ({
      kind: change.added ? "insert" : change.removed ? "delete" : "same",
      text: change.value.join(""),
    }))
    .filter((run) => run.text);
}

// A version comparison starts at sentences so a rewritten paragraph stays readable,
// then refines a replaced sentence only where most of the old sentence survives. That
// makes a local clause or word edit genuinely inline without letting incidental words
// such as "the" shred two different sentences into alternating fragments.
export function alignInlineText(before: string, after: string) {
  const coarse = alignText(before, after, sentenceUnits)[Symbol.iterator]();
  const runs: TextRun[] = [];
  const push = (run: TextRun) => {
    const last = runs.at(-1);
    if (last?.kind === run.kind) last.text += run.text;
    else runs.push({ ...run });
  };
  let current = coarse.next();
  while (!current.done) {
    const run = current.value;
    const next = coarse.next();
    if (run.kind !== "delete" || next.done || next.value.kind !== "insert") {
      push(run);
      current = next;
      continue;
    }
    const replacement = next.value;
    const fine = alignText(run.text, replacement.text);
    const retained = fine
      .filter((part) => part.kind === "same")
      .reduce((length, part) => length + part.text.length, 0);
    if (retained >= Math.min(run.text.length, replacement.text.length) * 0.6)
      fine.forEach(push);
    else {
      push(run);
      push(replacement);
    }
    current = coarse.next();
  }
  return runs;
}

type TextEdit = { from: number; to: number; insert: string };

// Sentences, with the space round each as a part of its own, so adding or taking out a
// sentence leaves the one before it unchanged.
const sentenceParts = (text: string) =>
  [...sentenceUnits.segment(text)].flatMap(({ segment }) =>
    segment.split(/(^\s+|\s+$)/).filter(Boolean),
  );

// The edits that turn `before` into `after`. A space matches only after the same sentence,
// since one matched by itself can split a rewrite into halves a merge refuses apart.
function sentenceEdits(before: string, after: string) {
  const marked = (text: string) =>
    sentenceParts(text).reduce<string[]>((parts, part) => {
      parts.push(part.trim() ? part : `${part}\0${parts.at(-1)}`);
      return parts;
    }, []);
  const edits: TextEdit[] = [];
  let at = 0;
  for (const { added, removed, value } of diffArrays(marked(before), marked(after))) {
    const text = value.map((part) => part.split("\0", 1)[0]).join("");
    const last = edits.at(-1);
    if (added && last?.to === at) last.insert = text;
    else if (added) edits.push({ from: at, to: at, insert: text });
    else if (removed) edits.push({ from: at, to: at + text.length, insert: "" });
    if (!added) at += text.length;
  }
  for (const edit of edits) {
    const space = /\s*$/.exec(before.slice(edit.from, edit.to))?.[0] ?? "";
    if (!space || !edit.insert.endsWith(space)) continue;
    edit.to -= space.length;
    edit.insert = edit.insert.slice(0, -space.length);
  }
  return edits;
}

/** `own`, which began as `was`, with the changes that turned `was` into `now`, except
 *  any that changes or moves a sentence `own` changed too, where `own` stands. */
export function mergeSentences(was: string, own: string, now: string) {
  const mine = sentenceEdits(was, own);
  const theirs = sentenceEdits(was, now);
  const refused = theirs.filter((edit) =>
    mine.some(({ from, to, insert }) => {
      if (to <= edit.from || edit.to <= from) {
        if (from !== edit.from || to !== edit.to) return false;
        const added = sentenceParts(insert);
        return sentenceParts(edit.insert).every((part) => added.includes(part));
      }
      if (from <= edit.from && edit.to <= to) return true;
      // The space between two sentences may go with either, so sharing it is no conflict.
      const start = Math.max(from, edit.from);
      const end = Math.min(to, edit.to);
      if (was.slice(start, end).trim()) return true;
      if (!was.slice(edit.from, start).trim()) edit.from = end;
      else if (!was.slice(end, edit.to).trim()) edit.to = start;
      else return true;
      return false;
    }),
  );
  // Refusing half of a move would lose or double the sentence, so the other half goes too.
  const moves = (from: TextEdit, to: TextEdit) =>
    sentenceParts(was.slice(from.from, from.to)).some(
      (part) => part.trim() && sentenceParts(to.insert).includes(part),
    );
  for (const edit of refused)
    refused.push(
      ...theirs.filter(
        (other) =>
          !refused.includes(other) && (moves(edit, other) || moves(other, edit)),
      ),
    );
  return [...mine, ...theirs.filter((edit) => !refused.includes(edit))]
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .reduceRight(
      (text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to),
      was,
    );
}

/** The one edit that turns `was` into `put`, starting at `at` in the document: the run
 *  between their longest common prefix and the longest common suffix that doesn't overlap
 *  it. */
export function differing(
  was: string,
  put: string,
  at: number = 0,
): { from: number; to: number; insert: string } {
  const most = Math.min(was.length, put.length);
  let head = 0;
  while (head < most && was[head] === put[head]) head++;
  let tail = 0;
  while (
    tail < most - head &&
    was[was.length - 1 - tail] === put[put.length - 1 - tail]
  )
    tail++;
  return {
    from: at + head,
    to: at + was.length - tail,
    insert: put.slice(head, put.length - tail),
  };
}
