import assert from "node:assert/strict";
import test from "node:test";
import { Atom, AtomRegistry } from "/vendor/effect-ui.js";
import {
  createApplicationPublisher,
  share,
} from "../../browser/runtime/base/snapshot.js";

test("publisher replaces one immutable reading before subscribers run", () => {
  const activity = { state: "waiting" };
  const initial = {
    document: { revision: 1 },
    authoritative: { activity, through: 0 },
    unresolved: [],
    effective: { decision: "open" },
    semanticEpoch: 0,
  };
  const registry = AtomRegistry.make();
  const publisher = createApplicationPublisher(initial, { registry });
  const decision = publisher.select((state) => state.effective.decision);
  const delivery = publisher.select((state) => state.unresolved.length);
  const seen = [];
  const dispose = decision.subscribe((value) =>
    seen.push([value, registry.get(delivery.atom), publisher.peek().semanticEpoch]),
  );
  const pending = {
    ...initial,
    unresolved: [{ attempt: "choose-a" }],
    effective: { decision: "a" },
    semanticEpoch: 1,
  };

  assert.equal(publisher.publish(pending), pending);
  assert.deepEqual(seen, [
    ["open", 0, 0],
    ["a", 1, 1],
  ]);
  assert.equal(publisher.peek().authoritative.activity, activity);
  assert.throws(() => {
    publisher.peek().unresolved[0].attempt = "corrupt";
  }, TypeError);
  assert.throws(() => {
    publisher.peek().effective.decision = "corrupt";
  }, TypeError);
  publisher.publish({
    ...pending,
    unresolved: [],
    authoritative: { activity, through: 1 },
  });
  assert.equal(seen.length, 2);
  assert.equal(registry.get(delivery.atom), 0);
  dispose();
  publisher.publish({ ...initial, semanticEpoch: 2 });
  assert.equal(seen.length, 2);
  assert.equal(registry.get(decision.atom), "open");
});

test("publisher shares unchanged subtrees, so a selection hears only its own part move", () => {
  const initial = {
    document: { revision: 1 },
    authoritative: {},
    unresolved: [],
    effective: {
      thread: { collection: { threads: [{ id: "t1", words: ["hello"] }] } },
      widgets: new Map([["board", { state: { column: "todo" } }]]),
    },
    semanticEpoch: 0,
  };
  const registry = AtomRegistry.make();
  const publisher = createApplicationPublisher(initial, { registry });
  const thread = publisher.select((root) => root.effective.thread);
  const pair = publisher.select((root) => [
    root.effective.thread.collection.threads[0],
    root.document.revision,
  ]);
  const heard = [];
  thread.subscribe((value) => heard.push(["thread", value]));
  pair.subscribe((value) => heard.push(["pair", value]));
  const initialThread = registry.get(thread.atom);
  const initialPair = registry.get(pair.atom);
  publisher.publish({
    ...initial,
    effective: {
      thread: { collection: { threads: [{ id: "t1", words: ["hello"] }] } },
      widgets: new Map([["board", { state: { column: "done" } }]]),
    },
  });
  assert.equal(registry.get(thread.atom), initialThread);
  assert.equal(registry.get(pair.atom), initialPair);
  assert.equal(heard.length, 2);
  publisher.publish({
    ...initial,
    effective: {
      thread: { collection: { threads: [{ id: "t1", words: ["hello", "again"] }] } },
      widgets: new Map([["board", { state: { column: "done" } }]]),
    },
  });
  assert.notEqual(registry.get(thread.atom), initialThread);
  assert.deepEqual(
    heard.slice(2).map(([name]) => name),
    ["thread", "pair"],
  );
});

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

test("publisher secures collection keys, members and selected descendants", () => {
  const key = { id: "thread" };
  const collection = new Map([[key, { words: ["kept"] }]]);
  const document = Object.freeze({ collection });
  const registry = AtomRegistry.make();
  const publisher = createApplicationPublisher(
    {
      document,
      authoritative: {},
      unresolved: [],
      effective: {},
      semanticEpoch: 0,
    },
    { registry },
  );
  const selected = registry.get(
    publisher.select(() =>
      Object.freeze({
        nested: { count: 1 },
        members: new Set([{ id: "message" }]),
      }),
    ).atom,
  );
  assert.throws(() => {
    selected.nested.count = 2;
  }, TypeError);
  assert.throws(() => {
    selected.members.add("extra");
  }, TypeError);
  assert.throws(() => {
    [...selected.members][0].id = "changed";
  }, TypeError);
  const reading = publisher.peek();
  assert.throws(() => {
    [...reading.document.collection.keys()][0].id = "changed";
  }, TypeError);
  assert.throws(() => {
    reading.document.collection.get(key).words.push("changed");
  }, TypeError);
  assert.throws(() => {
    reading.document.collection.set("extra", {});
  }, TypeError);
});

test("publisher selections back Effect Atoms in the supplied registry, stay selective, and propagate nested publishes synchronously", () => {
  const registry = AtomRegistry.make();
  const initial = {
    document: { revision: 1 },
    authoritative: { agent: "Claude" },
    unresolved: [],
    effective: { count: 1, unrelated: 0 },
    semanticEpoch: 0,
  };
  const publisher = createApplicationPublisher(initial, { registry });
  const countPart = publisher.select((root) => root.effective.count);
  let childRuns = 0;
  const doubledPart = publisher.select((count) => {
    childRuns += 1;
    return count * 2;
  }, countPart);

  // Effect Atoms derive directly from `selection.atom` inside the shared registry.
  const labelAtom = Atom.make((get) => `n=${get(doubledPart.atom)}`);
  const atomSeen = [];
  const stopAtom = registry.subscribe(
    labelAtom,
    (value) => {
      atomSeen.push(value);
      // Nested publish inside an Effect subscriber updates synchronously before
      // the outer publish returns.
      if (value === "n=4") {
        publisher.publish({
          ...publisher.peek(),
          effective: { count: 3, unrelated: 1 },
          semanticEpoch: 2,
        });
      }
    },
    { immediate: true },
  );

  // Unrelated publications keep `countPart` identical and skip re-running `doubledPart`.
  assert.equal(childRuns, 1);
  publisher.publish({
    ...initial,
    effective: { count: 1, unrelated: 1 },
    semanticEpoch: 1,
  });
  assert.equal(childRuns, 1);
  assert.deepEqual(atomSeen, ["n=2"]);

  // Changing `count` to 2 triggers the Effect subscriber, which synchronously publishes
  // `count: 3` before the outer `publish()` returns the final settled snapshot.
  const settled = publisher.publish({
    ...publisher.peek(),
    effective: { count: 2, unrelated: 1 },
    semanticEpoch: 1,
  });
  assert.deepEqual(atomSeen, ["n=2", "n=4", "n=6"]);
  assert.equal(settled.effective.count, 3);
  assert.equal(publisher.peek().effective.count, 3);
  assert.equal(registry.get(doubledPart.atom), 6);
  stopAtom();
});

test("an Effect subscriber that publishes again reads the newest root, and one that throws leaves the root it threw at", () => {
  const registry = AtomRegistry.make();
  const initial = {
    document: {},
    authoritative: null,
    unresolved: [],
    effective: { count: 1, label: "one" },
    semanticEpoch: 0,
  };
  const publisher = createApplicationPublisher(initial, { registry });
  const count = publisher.select((root) => root.effective.count);
  const label = publisher.select((root) => root.effective.label);

  const observed = [];
  const stopSub = count.subscribe((value) => {
    observed.push([value, publisher.peek().semanticEpoch]);
    if (value === 2) {
      publisher.publish({
        ...publisher.peek(),
        effective: { count: 3, label: "three" },
        semanticEpoch: 2,
      });
      // Read again after a nested publish, a selection says the newest root.
      assert.equal(registry.get(count.atom), 3);
      assert.equal(registry.get(label.atom), "three");
    }
  });
  const settled = publisher.publish({
    ...initial,
    effective: { count: 2, label: "two" },
    semanticEpoch: 1,
  });
  assert.equal(settled.effective.count, 3);
  assert.deepEqual(observed, [
    [1, 0],
    [2, 1],
    [3, 2],
  ]);
  stopSub();

  const stopThrower = registry.subscribe(count.atom, (value) => {
    if (value === 6) throw new Error("subscriber failed");
  });
  assert.throws(
    () =>
      publisher.publish({
        ...publisher.peek(),
        effective: { count: 6, label: "six" },
        semanticEpoch: 5,
      }),
    /subscriber failed/,
  );
  assert.equal(registry.get(count.atom), 6);
  stopThrower();
});

test("publisher selection does not cache a throwing derivation", () => {
  const registry = AtomRegistry.make();
  const initial = {
    document: {},
    authoritative: null,
    unresolved: [],
    effective: { bad: true },
    semanticEpoch: 0,
  };
  const publisher = createApplicationPublisher(initial, { registry });
  let runs = 0;
  const risky = publisher.select((root) => {
    runs += 1;
    if (root.effective.bad) throw new Error("boom");
    return "ok";
  });
  assert.throws(() => registry.get(risky.atom), /boom/);
  assert.throws(() => registry.get(risky.atom), /boom/);
  assert.equal(runs, 2);
  publisher.publish({ ...initial, effective: { bad: false }, semanticEpoch: 1 });
  assert.equal(registry.get(risky.atom), "ok");
  assert.equal(registry.get(risky.atom), "ok");
  assert.equal(runs, 3);
});
