import assert from "node:assert/strict";
import test from "node:test";
import { Atom, AtomRegistry } from "/vendor/effect-ui.js";
import { createApplicationPublisher } from "../../browser/runtime/base/snapshot.js";

test("publisher replaces one immutable reading before subscribers run", () => {
  const activity = { state: "waiting" };
  const initial = {
    document: { revision: 1 },
    authoritative: { activity, through: 0 },
    unresolved: [],
    effective: { decision: "open" },
  };
  const registry = AtomRegistry.make();
  const publisher = createApplicationPublisher(initial, { registry });
  const decision = publisher.select((state) => state.effective.decision);
  const delivery = publisher.select((state) => state.unresolved.length);
  const seen = [];
  const dispose = decision.subscribe((value) =>
    seen.push([value, registry.get(delivery.atom)]),
  );
  const pending = {
    ...initial,
    unresolved: [{ attempt: "choose-a" }],
    effective: { decision: "a" },
  };

  assert.equal(publisher.publish(pending), pending);
  assert.deepEqual(seen, [
    ["open", 0],
    ["a", 1],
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
  publisher.publish({ ...initial, document: { revision: 2 } });
  assert.equal(seen.length, 2);
  assert.equal(registry.get(decision.atom), "open");
});

test("publisher skips no-op publishes and selections hear only their own part move", () => {
  const initial = {
    document: { revision: 1 },
    authoritative: {},
    unresolved: [],
    effective: {
      thread: { collection: { threads: [{ id: "t1", words: ["hello"] }] } },
      widgets: new Map([["board", { state: { column: "todo" } }]]),
    },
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

  let changes = 0;
  const noop = publisher.publish(
    {
      document: { revision: 1 },
      authoritative: {},
      unresolved: [],
      effective: {
        thread: { collection: { threads: [{ id: "t1", words: ["hello"] }] } },
        widgets: new Map([["board", { state: { column: "todo" } }]]),
      },
    },
    () => {
      changes += 1;
    },
  );
  assert.equal(noop, publisher.peek());
  assert.equal(changes, 0);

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
  });
  assert.equal(childRuns, 1);
  assert.deepEqual(atomSeen, ["n=2"]);

  // Changing `count` to 2 triggers the Effect subscriber, which synchronously publishes
  // `count: 3` before the outer `publish()` returns the final settled snapshot.
  const settled = publisher.publish({
    ...publisher.peek(),
    effective: { count: 2, unrelated: 1 },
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
  };
  const publisher = createApplicationPublisher(initial, { registry });
  const count = publisher.select((root) => root.effective.count);
  const label = publisher.select((root) => root.effective.label);

  const observed = [];
  const stopSub = count.subscribe((value) => {
    observed.push([value, publisher.peek().effective.label]);
    if (value === 2) {
      publisher.publish({
        ...publisher.peek(),
        effective: { count: 3, label: "three" },
      });
      // Read again after a nested publish, a selection says the newest root.
      assert.equal(registry.get(count.atom), 3);
      assert.equal(registry.get(label.atom), "three");
    }
  });
  const settled = publisher.publish({
    ...initial,
    effective: { count: 2, label: "two" },
  });
  assert.equal(settled.effective.count, 3);
  assert.deepEqual(observed, [
    [1, "one"],
    [2, "two"],
    [3, "three"],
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
  publisher.publish({ ...initial, effective: { bad: false } });
  assert.equal(registry.get(risky.atom), "ok");
  assert.equal(registry.get(risky.atom), "ok");
  assert.equal(runs, 3);
});
