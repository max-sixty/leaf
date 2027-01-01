/* What Unseen says the user has had on screen, from the page's trace and its history, and
   how it lays the page out. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { valueDigest } from "/runtime/lib/digest.js";
import { nextRevision } from "/runtime/panel/page-views/page-history.js";
import { layOut } from "/runtime/panel/page-views/unseen.js";
import { readShown, standingsOf } from "/runtime/panel/page-views/unseen-history.js";

const MINUTE = 60_000;
/** @param {number} minute */
const at = (minute) => new Date(minute * MINUTE).toISOString();

/** A page's history, each revision a minute after the last, from the words of its
 *  passages in order. A `null` is a passage it doesn't have yet.
 *  @param {(string | null)[][]} versions */
const historyOf = (...versions) => {
  /** @type {ReturnType<typeof nextRevision>[]} */
  const revisions = [];
  for (const [i, version] of versions.entries()) {
    const add = version.flatMap((words, passage) =>
      words === null ? [] : [{ passage, tag: "p", id: null, words }],
    );
    const before = revisions.at(-1)?.passages ?? [];
    revisions.push(
      nextRevision(before, {
        revision: i + 1,
        activation: `r${i + 1}-0`,
        ts: at(i + 1),
        splices: [{ at: 0, drop: before.length, add }],
      }),
    );
  }
  return { revisions, whole: true };
};
/** A row that ended at `minute` and had each of `words` on screen all its ten seconds.
 *  @param {number} minute @param {string[]} words */
const row = (minute, ...words) => ({
  type: /** @type {const} */ ("on_screen"),
  ts: at(minute),
  observed_at: at(minute),
  ms: 10_000,
  passages: words.map((each) => ({ words: valueDigest(each), ms: 10_000 })),
});
/** @param {string} says */
const block = (says) => ({ tag: "p", id: null, says, words: says });
/** @param {number} minute */
const acted = (minute) =>
  /** @type {any} */ ({ id: "s", kind: "seen", author: "user", ts: at(minute) });
/** @param {ReturnType<typeof standingsOf>} standings */
const kinds = (standings) => standings.map((one) => one?.kind ?? null);

test("a passage is new, rewritten since the wording last on screen, or as it was", () => {
  const history = historyOf(
    ["Boats leave at six.", "Nine pounds."],
    ["Boats leave at seven.", "Nine pounds."],
    ["Boats leave at eight.", "Nine pounds.", "Dogs travel free."],
  );
  const standings = standingsOf(
    ["Boats leave at eight.", "Nine pounds.", "Dogs travel free."].map(block),
    history,
    [acted(2.5)],
    readShown([
      row(1.5, "Boats leave at six.", "Nine pounds."),
      row(2.5, "Boats leave at seven.", "Nine pounds."),
    ]),
  );
  assert.deepEqual(kinds(standings), ["changed", "seen", "new"]);
  assert.deepEqual(
    standings[0]?.runs.filter(({ kind }) => kind !== "same").map(({ text }) => text),
    ["seven", "eight"],
  );
  assert.equal(standings[1]?.ms, 20_000);
});

test("words the user decided or edited count as seen, in either wording", () => {
  const history = historyOf(["Leave at six seven.", "Six crew.", "Two boats."]);
  const shown = ["Leave at seven.", "Six crew."];
  const standings = standingsOf(
    ["Leave at seven.", "Seven crew.", "Three boats."].map(block),
    history,
    [],
    readShown([row(2, ...shown)]),
  );
  assert.deepEqual(kinds(standings), ["seen", "seen", "new"]);
});

test("what may have been on screen before records began goes unmarked", () => {
  const history = historyOf(
    ["Boats."],
    ["Boats.", "Fares."],
    ["Boats.", "Fares.", "Dogs."],
  );
  const blocks = ["Boats.", "Fares.", "Dogs.", "A widget’s words."].map(block);
  const rows = readShown([row(2.5, "Fares.")]);
  assert.deepEqual(kinds(standingsOf(blocks, history, [acted(1.5)], rows)), [
    null,
    "seen",
    "new",
    null,
  ]);
  // With nobody there before the first row, nothing was missed.
  assert.deepEqual(kinds(standingsOf(blocks, history, [acted(2.6)], rows)), [
    "new",
    "seen",
    "new",
    null,
  ]);
});

test("a block that holds others is not rewritten where only they are", () => {
  const outer = (/** @type {string} */ inner) => ({
    passage: 1,
    tag: "li",
    id: null,
    words: "Boats",
    says: `Boats ${inner}`,
  });
  const line = (/** @type {number} */ revision, /** @type {string} */ inner) => ({
    revision,
    activation: `r${revision}-0`,
    ts: at(revision),
    splices: [{ at: 0, drop: revision - 1 && 1, add: [outer(inner)] }],
  });
  const first = nextRevision([], line(1, "six"));
  const second = nextRevision(first.passages, line(2, "seven"));
  const standings = standingsOf(
    [{ tag: "li", id: null, says: "Boats seven", words: null }],
    { revisions: [first, second], whole: true },
    [],
    readShown([row(1.5, "Boats six")]),
  );
  assert.deepEqual(kinds(standings), ["seen"]);
});

test("the page stands whole in its columns, cut between passages and after no heading", () => {
  const bands = Array.from({ length: 100 }, (_, i) => ({
    from: i * 100,
    to: i * 100 + 90,
    heading: i % 5 === 0,
  }));
  const page = { area: { x: 0, y: 0, width: 800, height: 9990 }, bands };
  const starts = (/** @type {ReturnType<typeof layOut>} */ { columns }) =>
    columns.slice(1).map(({ from }) => bands.findIndex((band) => band.to > from));

  const wide = layOut(page, 850, 900);
  assert.ok(wide.columns.length > 1);
  for (const { from, to } of wide.columns)
    assert.ok((to - from) * wide.scale <= 901, "a column runs past the room");
  for (const first of starts(wide)) assert.ok(!bands[first - 1]?.heading);

  // A phone has room for one, which scrolls.
  const phone = layOut({ ...page, area: { ...page.area, width: 360 } }, 344, 340);
  assert.equal(phone.columns.length, 1);
});
