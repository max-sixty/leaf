/* What a new version of a long text document's text changes in its rows: which rows
   give way to which new ones (`changes`), and the keyed rows and runs the view draws
   for it (`relist`), so a line the text leaves keeps its row and its node. */

import assert from "node:assert/strict";
import test from "node:test";

import {
  changes,
  lineCount,
  relist,
} from "../../packages/default/widgets/lf-text-document.js";

/** Lines ending in a newline each, as a text ending in one is read. */
const lines = (/** @type {string[]} */ text) => ({
  text,
  endings: text.map(() => "\n"),
});
const numbered = (count, word = "line") =>
  Array.from({ length: count }, (_, at) => `${word} ${at}`);

test("added and removed rows give way where they stand", () => {
  assert.deepEqual(changes(lines(["a", "b", "c"]), lines(["new", "a", "b", "c"])), [
    { at: 0, removed: 0, to: 0, added: 1 },
  ]);
  assert.deepEqual(changes(lines(["a", "b", "c"]), lines(["a", "c"])), [
    { at: 1, removed: 1, to: 1, added: 0 },
  ]);
  assert.deepEqual(changes(lines(["a", "b"]), lines(["a", "b"])), []);
});

test("a run of rows replaced by others is one change, however many it adds", () => {
  assert.deepEqual(changes(lines(["a", "b", "c", "d"]), lines(["a", "B", "C", "d"])), [
    { at: 1, removed: 2, to: 1, added: 2 },
  ]);
  assert.deepEqual(changes(lines(["a", "b", "c"]), lines(["a", "X", "Y", "c"])), [
    { at: 1, removed: 1, to: 1, added: 2 },
  ]);
  // Changes apart stay apart, so each touches only its own rows.
  assert.deepEqual(changes(lines(["a", "b", "c"]), lines(["new", "a", "B", "c"])), [
    { at: 0, removed: 0, to: 0, added: 1 },
    { at: 1, removed: 1, to: 2, added: 1 },
  ]);
});

test("a row whose ending changes is a changed row", () => {
  const before = { text: ["a", "b"], endings: ["\n", "\n"] };
  const after = { text: ["a", "b"], endings: ["\r\n", "\n"] };
  assert.deepEqual(changes(before, after), [{ at: 0, removed: 1, to: 0, added: 1 }]);
});

test("a rewrite past the walk's cap gives up rather than walk every line", () => {
  const before = lines(numbered(2_000));
  assert.equal(changes(before, lines(numbered(1_500, "rewritten"))), null);
  // A few edits across the same text are well within it.
  const edited = before.text.map((line, at) => (at % 500 ? line : `${line} edited`));
  assert.deepEqual(
    changes(before, lines(edited)),
    [0, 500, 1_000, 1_500].map((at) => ({ at, removed: 1, to: at, added: 1 })),
  );
});

test("the press under a document counts the rows its listing draws", () => {
  for (const [text, count] of [
    ["", 1],
    ["one", 1],
    ["one\n", 1],
    ["one\r\n", 1],
    ["a\r\nb\rc\n\nd", 5],
    ["\r\r\n\n", 3],
  ])
    assert.equal(lineCount(text), count, JSON.stringify(text));
});

const EMPTY = { runs: [], made: 0 };
/** The listing of `text` drawn after the listings of each text before it. */
const listed = (/** @type {string[]} */ ...texts) =>
  texts.reduce((listing, text) => relist(listing, text), EMPTY);
const rowsOf = (/** @type {any} */ listing) => listing.runs.flatMap((run) => run.rows);
const joined = (/** @type {string[]} */ text) =>
  text.map((line) => `${line}\n`).join("");

test("a listing's rows hold the text exactly, a line a row, in runs of 128", () => {
  for (const text of ["", "one", "one\n", "a\r\nb\rc\n\nd", "\r\r\n\n"]) {
    const rows = rowsOf(listed(text));
    assert.equal(rows.map((row) => row.text + row.end).join(""), text);
    assert.equal(rows.length, lineCount(text), JSON.stringify(text));
  }
  const listing = listed(joined(numbered(300)));
  assert.deepEqual(
    listing.runs.map((run) => run.rows.length),
    [128, 128, 44],
  );
});

test("a line a new text leaves keeps its row, and an edited line its row's key", () => {
  const before = listed("a\nb\nc\n");
  const after = relist(before, "new\na\nB\nc\n");
  const [a, b, c] = rowsOf(before);
  const [added, keptA, edited, keptC] = rowsOf(after);
  assert.equal(keptA, a);
  assert.equal(keptC, c);
  assert.deepEqual(edited, { key: b.key, text: "B", end: "\n" });
  assert.ok(![a, b, c].some((row) => row.key === added.key));
  // The run that holds the rows keeps its key, and a text that changes nothing keeps
  // the run itself.
  assert.equal(after.runs[0].key, before.runs[0].key);
  assert.equal(relist(after, "new\na\nB\nc\n").runs[0], after.runs[0]);
});

test("lines added at a run's edge stand in runs of their own, moving no row", () => {
  const lines = numbered(128);
  const before = listed(joined(lines));
  const [run] = before.runs;
  // Within twice a run's rows, added lines join the run of the row before them.
  const grown = relist(before, joined([...lines, ...numbered(100, "end")]));
  assert.deepEqual(
    grown.runs.map((held) => [held.key, held.rows.length]),
    [[run.key, 228]],
  );
  // Past it, the run keeps the rows it held, at its head or its end.
  for (const text of [
    [...numbered(200, "top"), ...lines],
    [...lines, ...numbered(200, "end")],
  ]) {
    const after = relist(before, joined(text));
    assert.ok(
      after.runs.includes(run),
      JSON.stringify(after.runs.map((held) => held.key)),
    );
    assert.deepEqual(
      rowsOf(after).map((row) => row.text),
      text,
    );
    assert.ok(after.runs.every((held) => held.rows.length <= 128));
  }
});

test("lines added inside a run past twice its rows split it, keeping its longest stretch", () => {
  const lines = numbered(128);
  const before = listed(joined(lines));
  const [run] = before.runs;
  const text = [...lines.slice(0, 50), ...numbered(200, "pasted"), ...lines.slice(50)];
  const after = relist(before, joined(text));
  assert.deepEqual(
    rowsOf(after).map((row) => row.text),
    text,
  );
  // The 78 rows after the paste keep the run; the 50 before it stand in a new run with
  // the paste's first lines, their rows keeping their keys.
  const kept = after.runs.find((held) => held.key === run.key);
  assert.deepEqual(kept.rows, run.rows.slice(50));
  assert.deepEqual(after.runs[0].rows.slice(0, 50), run.rows.slice(0, 50));
  assert.notEqual(after.runs[0].key, run.key);
  assert.ok(after.runs.every((held) => held.rows.length <= 128));
});

test("past the walk's cap each row takes the line at its place", () => {
  const before = listed(joined(numbered(2_000)));
  const text = numbered(1_500, "rewritten");
  const after = relist(before, joined(text));
  assert.deepEqual(
    rowsOf(after).map((row) => row.text),
    text,
  );
  assert.deepEqual(
    rowsOf(after).map((row) => row.key),
    rowsOf(before)
      .slice(0, 1_500)
      .map((row) => row.key),
  );
  // A text longer than the rows adds its lines past them in runs of their own.
  const longer = relist(before, joined(numbered(2_200, "rewritten")));
  assert.equal(rowsOf(longer).length, 2_200);
  assert.ok(longer.runs.every((held) => held.rows.length <= 256));
});
