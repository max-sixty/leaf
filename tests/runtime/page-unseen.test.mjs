/* What Unseen says the user has had on screen, from the page's trace and its history, and
   how it lays the page out. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { valueDigest } from "/runtime/lib/digest.js";
import { nextRevision } from "/runtime/panel/page-views/page-history.js";
import { layOut } from "/runtime/panel/page-views/map.js";
import { readPassages } from "/runtime/panel/page-views/trace-reading.js";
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
/** A row that ended at `minute` and had each of `words` on screen all its ten seconds,
 *  touched as it ended.
 *  @param {number} minute @param {string[]} words */
const row = (minute, ...words) => ({
  type: /** @type {const} */ ("on_screen"),
  ts: at(minute),
  observed_at: at(minute),
  ms: 10_000,
  last_input_ms: 10_000,
  focused: true,
  passages: words.map((each) => ({ words: valueDigest(each), ms: 10_000 })),
});
/** @param {string} says */
const block = (says) => ({ tag: "p", id: null, says, words: says });
/** @param {number} minute */
const acted = (minute) =>
  /** @type {any} */ ({ event: { author: "user" }, at: minute * MINUTE });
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
  assert.equal(standings[0]?.was, "Boats leave at seven.");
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
  // What was rewritten since is new, however old the passage is.
  const rewrite = historyOf(["Boats."], ["Boats."], ["Ships."]);
  assert.deepEqual(kinds(standingsOf([block("Ships.")], rewrite, [acted(1.5)], rows)), [
    "new",
  ]);
  // With nobody there before the first row, nothing was missed.
  assert.deepEqual(kinds(standingsOf(blocks, history, [acted(2.6)], rows)), [
    "new",
    "seen",
    "new",
    null,
  ]);
});

test("a first look too short to record leaves a new page's passages new", () => {
  const history = historyOf(["Boats."]);
  // The page's server noted the agent's activity before the look.
  const activity = {
    type: /** @type {const} */ ("activity"),
    ts: at(1.1),
    presence: "here",
    state: "idle",
    step: null,
    turn_opened: null,
    turn_closed: null,
  };
  const rows = readShown([activity, row(5, "Elsewhere.")]);
  assert.deepEqual(kinds(standingsOf([block("Boats.")], history, [acted(1.2)], rows)), [
    "new",
  ]);
});

test("a page left open counts as on screen only while somebody was at it", () => {
  const HOUR = 60 * MINUTE;
  /** @param {number} from @param {number} ms @param {number | null} touched
   *  @param {Record<string, number>} passages @param {boolean} focused */
  const open = (from, ms, touched, passages, focused = true) => ({
    type: /** @type {const} */ ("on_screen"),
    ts: new Date(from + ms).toISOString(),
    observed_at: new Date(from + ms).toISOString(),
    ms,
    ...(touched === null ? {} : { last_input_ms: touched }),
    focused,
    passages: Object.entries(passages).map(([words, shown]) => ({
      words: valueDigest(words),
      ms: shown,
    })),
  });
  const night = 8 * HOUR;
  const shown = readPassages([
    // Ten minutes at the page, the last of them at its foot, then nobody until morning.
    open(0, night, 10 * MINUTE, { top: 9 * MINUTE, foot: night - 9 * MINUTE }),
    // The agent rewrote it as they slept, twice.
    open(night, 5 * MINUTE, null, { three: 5 * MINUTE }),
    open(night + 5 * MINUTE, HOUR, null, { four: HOUR }),
    open(night + HOUR + 5 * MINUTE, 2 * MINUTE, MINUTE, { morning: 2 * MINUTE }),
  ]);
  assert.deepEqual(
    ["top", "foot", "three", "four", "morning"].map(
      (words) => shown.get(valueDigest(words)) ?? 0,
    ),
    [9 * MINUTE, MINUTE, 0, 0, 2 * MINUTE],
  );
  // Left beside a terminal, and read without a touch as they came back to it.
  const back = readPassages([
    open(0, HOUR, 5 * MINUTE, { top: HOUR }, false),
    open(HOUR, MINUTE, null, { behind: MINUTE }, false),
    open(HOUR + MINUTE, 2 * MINUTE, null, { news: 2 * MINUTE }),
  ]);
  assert.equal(back.get(valueDigest("behind")), undefined);
  assert.equal(back.get(valueDigest("news")), 2 * MINUTE);
  // Opened and never touched, its first screen was still shown to somebody.
  const once = readPassages([open(0, HOUR, null, { top: HOUR })]);
  assert.ok((once.get(valueDigest("top")) ?? 0) > 0);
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

test("the page stands whole in its columns, cut between parts and after no heading", () => {
  const parts = Array.from({ length: 100 }, (_, i) => ({
    box: { x: 0, y: i * 100, width: 800, height: 90 },
    heading: i % 5 === 0,
  }));
  const area = { x: 0, y: 0, width: 800, height: 9990 };
  const lane = { least: 14, most: 14 };
  const wide = layOut(area, parts, { width: 850, height: 900 }, 0.24, lane);
  assert.ok(wide.columns.length > 1);
  for (const { from, to, parts: held } of wide.columns) {
    assert.ok((to - from) * wide.scale <= 901, "a column runs past the room");
    assert.ok(!parts[held.at(-1) ?? 0]?.heading, "a column ends with a heading");
  }

  // A phone has room for one, which fills it and scrolls.
  const width = 344;
  const phone = layOut(
    { ...area, width: 360 },
    parts,
    { width, height: 340 },
    0.5,
    lane,
  );
  assert.equal(phone.columns.length, 1);
  assert.equal(Math.round(phone.scale * 360 + phone.lane), width);
});
