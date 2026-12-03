import assert from "node:assert/strict";
import test from "node:test";
import { Atom, AtomRegistry } from "/vendor/effect-ui.js";
import { computed, effect, signal } from "/vendor/signals-core.js";
import {
  createApplicationPublisher,
  share,
  shareFold,
} from "../../browser/runtime/base/snapshot.js";
import { createPresentationCoordinator } from "../../browser/runtime/base/presentation.js";

for (const kind of ["semantic", "presentation"]) {
  test(`${kind} observers own their reads during registration and notification`, async () => {
    const initial = {
      document: {},
      authoritative: null,
      unresolved: [],
      effective: { count: 0 },
      semanticEpoch: 0,
    };
    const app = createApplicationPublisher(initial);
    const part = app.select((root) => root.authoritative);
    const clock = signal(7);
    const coordinator = createPresentationCoordinator({
      reportFailure: (reason) => {
        throw reason;
      },
    });
    const publication = coordinator.begin({}, 0);
    const selected = app.select((root) => {
      part.read();
      clock.value;
      return root.effective.count;
    });
    const source = kind === "semantic" ? selected : coordinator;
    const ownReads = [];
    const observe = () => {
      // The observer can read the whole root outside its own paint collection.
      assert.equal(app.read().document, initial.document);
      part.read();
      clock.value;
      ownReads.push([part.read(), clock.value]);
    };
    let subscriptions = 0;
    let stopSource;
    const stop = effect(() => {
      subscriptions++;
      stopSource = source.subscribe(observe);
    });
    if (kind === "semantic") {
      app.publish({ ...initial, effective: { count: 1 }, semanticEpoch: 1 });
    } else {
      // A seal with nothing claimed presents the page, so subscribers hear it, a
      // microtask on.
      coordinator.seal(publication);
      await Promise.resolve();
    }
    assert.equal(
      subscriptions,
      1,
      "observer reads do not subscribe the registering effect",
    );
    assert.ok(ownReads.length >= 2);
    assert.deepEqual(ownReads, [
      [null, 7],
      [null, 7],
    ]);
    stopSource();
    stop();
  });
}

test("publisher replaces one immutable reading before subscribers run", () => {
  const activity = { state: "waiting" };
  const initial = {
    document: { revision: 1 },
    authoritative: { activity, through: 0 },
    unresolved: [],
    effective: { decision: "open" },
    semanticEpoch: 0,
  };
  const publisher = createApplicationPublisher(initial);
  const decision = publisher.select((state) => state.effective.decision);
  const delivery = publisher.select((state) => state.unresolved.length);
  const seen = [];
  const dispose = decision.subscribe((value) =>
    seen.push([value, delivery.read(), publisher.read().semanticEpoch]),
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
  assert.equal(publisher.read().authoritative.activity, activity);
  assert.throws(() => {
    publisher.read().unresolved[0].attempt = "corrupt";
  }, TypeError);
  assert.throws(() => {
    publisher.read().effective.decision = "corrupt";
  }, TypeError);
  publisher.publish({
    ...pending,
    unresolved: [],
    authoritative: { activity, through: 1 },
  });
  assert.equal(seen.length, 2);
  assert.equal(delivery.read(), 0);
  dispose();
  publisher.publish({ ...initial, semanticEpoch: 2 });
  assert.equal(seen.length, 2);
  assert.equal(decision.read(), "open");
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
  const publisher = createApplicationPublisher(initial);
  const thread = publisher.select((root) => root.effective.thread);
  const pair = publisher.select((root) => [
    root.effective.thread.collection.threads[0],
    root.document.revision,
  ]);
  const heard = [];
  thread.subscribe((value) => heard.push(["thread", value]));
  pair.subscribe((value) => heard.push(["pair", value]));
  const initialThread = thread.read();
  const initialPair = pair.read();
  publisher.publish({
    ...initial,
    effective: {
      thread: { collection: { threads: [{ id: "t1", words: ["hello"] }] } },
      widgets: new Map([["board", { state: { column: "done" } }]]),
    },
  });
  assert.equal(thread.read(), initialThread);
  assert.equal(pair.read(), initialPair);
  assert.equal(heard.length, 2);
  publisher.publish({
    ...initial,
    effective: {
      thread: { collection: { threads: [{ id: "t1", words: ["hello", "again"] }] } },
      widgets: new Map([["board", { state: { column: "done" } }]]),
    },
  });
  assert.notEqual(thread.read(), initialThread);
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

// A fold hands back a subtree it made before where its inputs held still, and sharing
// the fold's result (`shareFold`) answers it from the last time without reading it
// again. That answer holds only against the value it was shared as.
test("a subtree shared before is answered from that sharing only against its value", () => {
  const shared = { list: [{ id: 1 }], meta: { kept: true } };
  const next = { list: [{ id: 1 }], meta: { kept: true } };
  assert.equal(shareFold(shared, next), shared);
  assert.equal(shareFold(shared, next), shared);
  // Against another value it shares with that one, as a reader of it compares.
  const other = { list: [{ id: 2 }], meta: { kept: true } };
  const against = shareFold(other, next);
  assert.deepEqual(against, next);
  assert.equal(against.meta, other.meta);
  assert.equal(against.list, next.list);
  assert.equal(shareFold(shared, next), shared);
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
  const publisher = createApplicationPublisher({
    document,
    authoritative: {},
    unresolved: [],
    effective: {},
    semanticEpoch: 0,
  });
  const selected = publisher
    .select(() =>
      Object.freeze({
        nested: { count: 1 },
        members: new Set([{ id: "message" }]),
      }),
    )
    .read();
  assert.throws(() => {
    selected.nested.count = 2;
  }, TypeError);
  assert.throws(() => {
    selected.members.add("extra");
  }, TypeError);
  assert.throws(() => {
    [...selected.members][0].id = "changed";
  }, TypeError);
  const reading = publisher.read();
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
  assert.equal(doubledPart.read(), 6);
  stopAtom();
});

test("Effect subscribers see fresh Preact computeds, tolerate nested read(), and do not strand Preact effects on throw", () => {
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
  const computedCount = computed(() => count.read());
  const computedEpoch = computed(() => publisher.read().semanticEpoch);

  // 1. Preact computeds read inside an Effect subscriber reflect the new publication,
  // and calling `.read()` after a nested `publish()` does not throw `Cycle detected`.
  const observed = [];
  const stopSub = count.subscribe((value) => {
    observed.push([value, computedCount.value, computedEpoch.value]);
    if (value === 2) {
      publisher.publish({
        ...publisher.peek(),
        effective: { count: 3, label: "three" },
        semanticEpoch: 2,
      });
      // Re-reading after a nested publish inside an Effect commit must stay consistent
      // and never trigger a Preact cycle error.
      assert.equal(count.read(), 3);
      assert.equal(label.read(), "three");
    }
  });
  const settled = publisher.publish({
    ...initial,
    effective: { count: 2, label: "two" },
    semanticEpoch: 1,
  });
  assert.equal(settled.effective.count, 3);
  assert.deepEqual(observed, [
    [1, 1, 0],
    [2, 2, 1],
    [3, 3, 2],
  ]);
  stopSub();

  // 2. A Preact effect reading two selections coalesces in one batch and can trigger a
  // nested publish seen synchronously by both graphs.
  const preactSeen = [];
  const stopEffect = effect(() => {
    const c = count.read();
    const l = label.read();
    preactSeen.push(`${c}:${l}`);
    if (c === 4) {
      publisher.publish({
        ...publisher.peek(),
        effective: { count: 5, label: "five" },
        semanticEpoch: 4,
      });
    }
  });
  publisher.publish({
    ...publisher.peek(),
    effective: { count: 4, label: "four" },
    semanticEpoch: 3,
  });
  assert.deepEqual(preactSeen, ["3:three", "4:four", "5:five"]);
  assert.equal(registry.get(count.atom), 5);
  stopEffect();

  // 3. A throwing Effect subscriber still flushes Preact effects and computeds.
  const flushed = [];
  const stopAfterThrow = effect(() => {
    flushed.push(computedCount.value);
  });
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
  assert.deepEqual(flushed, [5, 6]);
  assert.equal(computedCount.value, 6);
  stopThrower();
  stopAfterThrow();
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
  assert.equal(risky.read(), "ok");
  assert.equal(runs, 3);
});
