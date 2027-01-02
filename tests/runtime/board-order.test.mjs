/* A position record places its unit on a coordinate of its own.

   Each card's latest move stands at its own fold coordinate, and undo withdraws one of
   them. The container order has to come out of those moves in force alone, whichever
   others stand beside them: an index counted the siblings another move had left, so
   withdrawing that move re-read the index against a different column. Each gesture here
   is dispatched the way lf-board does it, as `rankAt` over the state the user was
   looking at. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { authoredRank, rankAt } from "/runtime/shared/rank.js";
import { Equal } from "/vendor/effect-ui.js";
import { foldWidgetStates } from "/runtime/state/projection/model.js";

// The rank cases `server/records/cross-runtime-folds.test.ts` holds the server to, so the append
// door admits what this module computes and both runtimes rank authored units alike.
const cases = JSON.parse(readFileSync(new URL("../rank_cases.json", import.meta.url)));
const RANK = new RegExp(`^(?:${cases.pattern})$`);

test("authored ranks and computed keys follow the rules the append door reads", () => {
  for (const [index, rank] of cases.authored) assert.equal(authoredRank(index), rank);
  for (const rank of cases.invalid) assert.doesNotMatch(rank, RANK);
  // A key between every two valid neighbors, and past either end, is itself valid.
  const valid = [...cases.valid].sort();
  for (const rank of valid) assert.match(rank, RANK);
  for (let i = 0; i <= valid.length; i += 1) {
    const [before, after] = [valid[i - 1], valid[i]];
    const ranks = { ...(before && { b: before }), ...(after && { a: after }) };
    const units = [...(before ? ["b"] : []), ...(after ? ["a"] : [])];
    const key = rankAt({ value: { c: units }, ranks }, "c", before ? 1 : 0, "u");
    assert.match(key, RANK);
    if (before) assert.ok(before < key, `${before} < ${key}`);
    if (after) assert.ok(key < after, `${key} < ${after}`);
  }
});

const record = { kind: "position", within: "lf-column" };
const spec = { unit: "unit", record };
const authored = new Map([
  [
    "board",
    {
      state: {
        move: {
          value: { todo: ["a", "b", "c", "d"], done: [] },
          ranks: { a: "1", b: "2", c: "3", d: "4" },
          units: {},
        },
      },
      specs: new Map([["move", spec]]),
    },
  ],
]);

// A board the user drives: each move lands where the column shows it, and undo
// withdraws that one move.
function board() {
  const moves = [];
  const state = () =>
    foldWidgetStates(authored, {
      classified: new Map(),
      desired: new Map(
        moves
          .filter((m) => !m.withdrawn)
          .map((m) => [JSON.stringify(["board", m.unit, "move"]), m]),
      ),
    }).get("board").state.move;
  return {
    move(card, to, index) {
      const detail = { unit: card, value: to, rank: rankAt(state(), to, index, card) };
      const e = {
        id: `m${moves.length}`,
        seq: moves.length,
        widget: "board",
        verb: "move",
        detail,
      };
      moves.push({ unit: card, spec, e, value: to });
      return moves.at(-1);
    },
    undo(move) {
      move.withdrawn = true;
    },
    order: () => state().value,
  };
}

test("undoing one card's move leaves another card where its own move put it", () => {
  const b = board();
  const d = b.move("d", "todo", 0);
  b.move("c", "todo", 1);
  assert.deepEqual(b.order().todo, ["d", "c", "a", "b"]);
  b.undo(d);
  assert.deepEqual(b.order().todo, ["c", "a", "b", "d"]);
});

test("moving a card again leaves the cards placed against it as the user saw them", () => {
  const b = board();
  b.move("d", "todo", 0);
  b.move("c", "todo", 1);
  b.move("d", "todo", 3);
  assert.deepEqual(b.order().todo, ["c", "a", "b", "d"]);
});

test("two cards moved to the top keep their order when the first is undone", () => {
  const b = board();
  const c = b.move("c", "todo", 0);
  b.move("b", "todo", 0);
  assert.deepEqual(b.order().todo, ["b", "c", "a", "d"]);
  b.undo(c);
  assert.deepEqual(b.order().todo, ["b", "a", "c", "d"]);
});

test("a card moved across columns keeps its place when its neighbor returns", () => {
  const b = board();
  const a = b.move("a", "done", 0);
  b.move("c", "done", 1);
  assert.deepEqual(b.order(), { todo: ["b", "d"], done: ["a", "c"] });
  b.undo(a);
  assert.deepEqual(b.order(), { todo: ["a", "b", "d"], done: ["c"] });
});

test("repeated drops at one place keep finding a rank between their neighbors", () => {
  const b = board();
  // Forty alternating drops between a and whatever sits second, each landing there.
  for (let i = 0; i < 40; i += 1) {
    const card = i % 2 ? "b" : "c";
    b.move(card, "todo", 1);
    assert.equal(b.order().todo.indexOf(card), 1, `drop ${i + 1}`);
  }
  assert.deepEqual(b.order().todo, ["a", "b", "c", "d"]);
});

// A column that only grows at one end: each key sorts past the
// last and stays short, since an open end steps a digit rather than halving the gap.
for (const end of ["tail", "head"]) {
  test(`two thousand drops at the ${end} keep their keys ordered and short`, () => {
    const state = { value: { pile: [] }, ranks: {} };
    for (let i = 0; i < 2000; i += 1) {
      const unit = `u${i}`;
      const at = end === "tail" ? state.value.pile.length : 0;
      state.ranks[unit] = rankAt(state, "pile", at, unit);
      state.value.pile.splice(at, 0, unit);
    }
    const keys = state.value.pile.map((unit) => state.ranks[unit]);
    for (const key of keys) assert.match(key, RANK);
    for (let i = 1; i < keys.length; i += 1) assert.ok(keys[i - 1] < keys[i], keys[i]);
    assert.ok(Math.max(...keys.map((key) => key.length)) <= 60);
  });
}

// The position fold's cases `server/records/cross-runtime-folds.test.ts` holds `foldedPositions` to:
// authored containers and the moves in force, in log order, give each container's order.
for (const { name, authored: containers, moves, order } of cases.folds) {
  test(`the shared fold: ${name}`, () => {
    const ranks = Object.fromEntries(
      Object.values(containers).flatMap((units) =>
        units.map((unit, index) => [unit, authoredRank(index)]),
      ),
    );
    const snapshot = new Map([
      [
        "board",
        {
          state: { move: { value: structuredClone(containers), ranks, units: {} } },
          specs: new Map([["move", spec]]),
        },
      ],
    ]);
    const desired = new Map(
      moves.map(({ card, to, rank, translated = null }, seq) => [
        JSON.stringify(["board", card, "move"]),
        {
          unit: card,
          spec,
          rank: translated,
          value: to,
          e: {
            id: `m${seq}`,
            seq,
            widget: "board",
            verb: "move",
            detail: { unit: card, value: to, rank },
          },
        },
      ]),
    );
    const move = foldWidgetStates(snapshot, {
      classified: new Map(),
      desired,
    }).get("board").state.move;
    assert.deepEqual(move.value, order);
  });
}

test("a widget nothing moved compares equal to its last folding", () => {
  const other = { state: { note: { action: "note", value: "x" } }, specs: new Map() };
  const both = new Map([...authored, ["other", other]]);
  const e = {
    id: "m0",
    seq: 0,
    widget: "board",
    verb: "move",
    detail: { unit: "a", value: "done", rank: "5" },
  };
  const coordinate = JSON.stringify(["board", "a", "move"]);
  const entry = { unit: "a", spec, e, value: "done" };
  const first = foldWidgetStates(both, { classified: new Map(), desired: new Map() });
  const moved = foldWidgetStates(both, {
    classified: new Map(),
    desired: new Map([[coordinate, entry]]),
  });
  assert.equal(Equal.equals(moved.get("other"), first.get("other")), true);
  assert.equal(Equal.equals(moved.get("board"), first.get("board")), false);
  assert.deepEqual(moved.get("board").state.move.value.done, ["a"]);
  // The same entry in force again, in a new projection, compares equal.
  const again = foldWidgetStates(both, {
    classified: new Map(),
    desired: new Map([[coordinate, entry]]),
  });
  assert.equal(Equal.equals(again.get("board"), moved.get("board")), true);
});
