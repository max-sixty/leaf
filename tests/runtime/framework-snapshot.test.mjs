import assert from "node:assert/strict";
import test from "node:test";
import { share } from "../../browser/runtime/base/snapshot.js";

test("sharing a list keeps each item the prior list holds, wherever it moved", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const added = { id: "new" };
  const shared = share(items, [added, ...items.toReversed()]);
  assert.deepEqual(
    shared.map((item) => items.includes(item)),
    [false, true, true, true],
  );
  assert.equal(shared[0], added);
  // An item equal to the one that stood at its place, but a new object, is the
  // prior's.
  const [first] = share(items, [{ id: "a" }]);
  assert.equal(first, items[0]);
});

// A reading's records arrive as new objects, and one a list loses or gains, such as an
// obligation leaving the user's, shifts each record after it to its neighbour's place.
test("sharing a list keeps each record equal to the prior one of its name", () => {
  const records = [
    { id: "a", status: "open" },
    { id: "b", status: "open" },
    { id: "c", status: "open" },
  ];
  const fresh = () => structuredClone(records);
  /** @param {unknown[]} next */
  const priorOf = (next) =>
    share(records, next).map((record) => records.indexOf(record));

  const lost = fresh().slice(1);
  lost[1].status = "answered";
  assert.deepEqual(priorOf(lost), [1, -1], "a record that changed is the new one");
  const gained = fresh();
  gained.splice(1, 0, { id: "new", status: "open" });
  assert.deepEqual(priorOf(gained), [0, -1, 1, 2]);
  assert.deepEqual(priorOf(fresh().toReversed()), [2, 1, 0]);
  // Records named by the event each holds, as the server's patch names them.
  const held = records.map((event) => ({ event }));
  const reread = structuredClone(held).toReversed();
  assert.deepEqual(
    share(held, reread).map((record) => held.indexOf(record)),
    [2, 1, 0],
  );

  // A list whose records go by no names, or share one, is compared place by place.
  const unnamed = [{ text: "x" }, { id: "b" }];
  assert.equal(share(unnamed, [{ text: "x" }])[0], unnamed[0]);
  const twice = [
    { id: "a", status: "open" },
    { id: "b", status: "open" },
  ];
  const [one, other] = share(twice, [
    { id: "a", status: "open" },
    { id: "a", status: "open" },
  ]);
  assert.equal(one, twice[0]);
  assert.notEqual(other, one, "two places stay two objects");
});

// The fold puts one obligation record in the inventory and again in its thread and On Me,
// and a reader may look a record up in one and find it in another by identity.
test("a record the next reading holds in several places is one object in all of them", () => {
  const answered = { id: "w", answer: { value: ["a"], event: null } };
  const prior = {
    all: [answered],
    attention: { id: "u", answer: { value: ["a"], event: null } },
  };
  // A record that changed is one object wherever it stands.
  const changed = { id: "w", answer: { value: ["a"], event: { id: "e1" } } };
  const moved = share(prior, { all: [changed], attention: changed });
  assert.equal(moved.attention, moved.all[0]);
  assert.deepEqual(moved.attention, changed);
  // An unchanged record keeps its identity in every place, one it is new to included,
  // whether the fold made it again or handed on the published one, and wherever it
  // moved in its list.
  for (const same of [structuredClone(answered), answered]) {
    const kept = share(prior, { all: [same], attention: same });
    assert.equal(kept.all[0], answered);
    assert.equal(kept.attention, answered);
  }
  const shifted = share(
    { all: [prior.attention, answered], attention: prior.attention },
    { all: [answered], attention: answered },
  );
  assert.equal(shifted.attention, answered);
  // A constant empty list handed to several places is no record: each place keeps the
  // empty list it held, so a reading equal to the last is the last.
  const NONE = Object.freeze([]);
  const emptied = { a: [], b: { list: [] } };
  assert.equal(share(emptied, { a: NONE, b: { list: NONE } }), emptied);
});

test("sharing keeps a JSON field named __proto__ an own field", () => {
  const prior = JSON.parse('{"kept": {"a": 1}, "__proto__": {"x": 1}}');
  const next = JSON.parse('{"kept": {"a": 1}, "__proto__": {"x": 2}}');
  const shared = share(prior, next);
  assert.equal(Object.getPrototypeOf(shared), Object.prototype);
  assert.ok(Object.hasOwn(shared, "__proto__"));
  assert.deepEqual(Object.getOwnPropertyDescriptor(shared, "__proto__").value, {
    x: 2,
  });
  assert.equal(shared.kept, prior.kept);
});
