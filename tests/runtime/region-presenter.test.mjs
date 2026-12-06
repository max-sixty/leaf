/* A document region repaints for the parts it reads, and for no others.

   A `regionPresenter` follows its reading, claiming a paint when a part of it moves.
   These drive one region through the publisher's own phase. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  applicationRegionsPresented,
  applicationState,
  regionPresenter,
  selectPart,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { batched } from "/runtime/base/batched.js";

// A region paints from its reading, which holds a state atom besides the root as the
// thread presenter's holds the comment box's draft.

test("a state atom the reading holds claims the region as it moves, and a publication of nothing it holds claims nothing", async () => {
  const draft = createStateAtom(0);
  const paints = [];
  const region = regionPresenter({
    region: "probe-atom",
    reading: (get) => ({ draft: get(draft.atom) }),
    paint: async (value) => {
      await null;
      paints.push(value.draft);
    },
  });
  await region.present();
  await whenApplicationPresented();
  draft.set(1);
  await whenApplicationPresented();
  applicationState.setPhase(
    applicationState.peek().phase === "offline" ? "waiting" : "offline",
  );
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(paints, [0, 1]);
});

// A publication inside another batch, as in an atom's listener, seals as that batch
// drains, so the page reads as unpresented until the region has claimed. Another atom
// the reading reads is claimed as the batch drains too.
test("inside an outer batch, a publication seals as the batch drains, after its regions claim", async () => {
  const phaseAtom = selectPart((root) => root.phase).atom;
  const other = createStateAtom(0);
  const region = regionPresenter({
    region: "probe-batched",
    reading: (get) => ({ phase: get(phaseAtom), other: get(other.atom) }),
    paint: () => {},
  });
  await region.present();
  await whenApplicationPresented();
  const owed = () => !applicationRegionsPresented(["probe-batched"]);
  let inside;
  batched(() => {
    applicationState.setPhase(
      applicationState.peek().phase === "offline" ? "waiting" : "offline",
    );
    inside = owed();
  });
  assert.equal(inside, true, "the page is unpresented until the publication seals");
  assert.equal(owed(), true, "the region claimed before the seal");
  await whenApplicationPresented();
  batched(() => {
    other.set(1);
    inside = owed();
  });
  assert.equal(inside, false, "the other atom has not been heard within the batch");
  assert.equal(owed(), true, "the other atom claims as the batch drains");
  await whenApplicationPresented();
  region.disconnect();
});

// A reading may read an atom several derivations below what the publication wrote, as a
// widget's reading reads its fold, which reads what the publication wrote. Inside an
// outer batch, such an atom holds its old value until the batch drains, and the region
// still claims the publication's value before the publication seals.
test("inside an outer batch, a reading four derivations below the root claims before the seal", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  const second = Atom.make((get) => `${get(phaseAtom)}`);
  const third = Atom.make((get) => `${get(second)}`);
  const fourth = Atom.make((get) => `${get(third)}`);
  const paints = [];
  const region = regionPresenter({
    region: "probe-deep",
    reading: (get) => ({ phase: get(fourth) }),
    paint: (value) => void paints.push(value.phase),
  });
  await region.present();
  await whenApplicationPresented();
  paints.length = 0;
  const next = applicationState.peek().phase === "offline" ? "waiting" : "offline";
  let inside;
  batched(() => {
    applicationState.setPhase(next);
    inside = applicationRegionsPresented(["probe-deep"]);
  });
  const owed = !applicationRegionsPresented(["probe-deep"]);
  await whenApplicationPresented();
  region.disconnect();
  assert.equal(inside, false, "the page reads as unpresented inside the batch");
  assert.equal(owed, true, "the deep reading claimed before the seal");
  assert.deepEqual(paints, [next]);
});

// A paint that waits draws from its reading after the wait too: a change to the reading
// meanwhile claims the region, which ends the paint, and the next one draws the reading
// as it stands.
test("a change to the reading while a paint waits ends that paint, and the next draws it", async () => {
  const draft = createStateAtom(0);
  const runs = [];
  let release;
  const region = regionPresenter({
    region: "probe-waits",
    reading: (get) => ({ draft: get(draft.atom) }),
    paint: async (value, current) => {
      if (value.draft === 0) await new Promise((resolve) => (release = resolve));
      runs.push({ draft: value.draft, current: current() });
    },
  });
  void region.present();
  await new Promise((resolve) => globalThis.setImmediate(resolve));
  draft.set(1);
  await new Promise((resolve) => globalThis.setImmediate(resolve));
  const before = [...runs];
  release();
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(before, [{ draft: 1, current: true }]);
  assert.deepEqual(runs, [
    { draft: 1, current: true },
    { draft: 0, current: false },
  ]);
});

const turn = () => new Promise((resolve) => globalThis.setImmediate(resolve));

// The thread pass is an Effect that waits, and a write can reach what it reads while it
// waits from a stage after it in the same pass, or from a microtask a stage before it
// queued: the waiting paint ends there and commits nothing, and the paint after it
// commits the reading as it stands.
for (const [writer, writes] of [
  [
    "a later stage in the same pass",
    (/** @type {any} */ x) => ({
      region: "obligations",
      paint: () => {
        if (x.peek() === "old") x.set("new");
      },
    }),
  ],
  [
    "a microtask an earlier stage queued",
    (/** @type {any} */ x) => ({
      region: "projection:chrome",
      paint: () => {
        queueMicrotask(() => {
          if (x.peek() === "old") x.set("new");
        });
      },
    }),
  ],
])
  test(`a write from ${writer} ends a waiting paint, and one paint commits the new value`, async () => {
    const { Effect } = await import("/vendor/effect-ui.js");
    const x = createStateAtom("old");
    const committed = [];
    let release = () => {};
    const thread = regionPresenter({
      region: "thread",
      reading: (get) => ({ x: get(x.atom) }),
      paint: (value) =>
        Effect.gen(function* () {
          if (value.x === "old")
            yield* Effect.promise(() => new Promise((resolve) => (release = resolve)));
          committed.push(value.x);
        }),
    });
    const other = regionPresenter({ reading: () => ({}), ...writes(x) });
    void thread.present();
    void other.present();
    await whenApplicationPresented();
    release();
    await turn();
    await whenApplicationPresented();
    thread.disconnect();
    other.disconnect();
    assert.deepEqual(committed, ["new"]);
  });

// A paint that writes one of its own inputs before it waits has started its successor;
// a write to another input while that one waits ends it in turn.
test("a paint that writes its own input, then waits, is ended by a change to another", async () => {
  const { Effect } = await import("/vendor/effect-ui.js");
  const a = createStateAtom(0);
  const b = createStateAtom("B0");
  const committed = [];
  const releases = [];
  const thread = regionPresenter({
    region: "thread",
    reading: (get) => ({ a: get(a.atom), b: get(b.atom) }),
    paint: (value) =>
      Effect.gen(function* () {
        if (value.a === 0) a.set(1);
        if (value.b === "B0")
          yield* Effect.promise(() => new Promise((resolve) => releases.push(resolve)));
        committed.push({ a: value.a, b: value.b });
      }),
  });
  void thread.present();
  await turn();
  await turn();
  b.set("B1");
  await whenApplicationPresented();
  for (const release of releases) release();
  await turn();
  await whenApplicationPresented();
  thread.disconnect();
  assert.deepEqual(committed, [{ a: 1, b: "B1" }]);
});

// A paint that writes one of its own inputs, before or after it waits, ends at its next
// wait and paints once more with the input as it stands, which settles there.
for (const when of ["before", "after"])
  test(`a paint that writes its own input ${when} it waits paints once more and settles`, async () => {
    const { Effect } = await import("/vendor/effect-ui.js");
    const count = createStateAtom(0);
    const runs = [];
    const ended = [];
    const finished = [];
    const region = regionPresenter({
      region: "probe-self-write",
      reading: (get) => ({ count: get(count.atom) }),
      paint: (value) =>
        Effect.gen(function* () {
          runs.push(value.count);
          if (when === "before" && value.count === 0) count.set(1);
          yield* Effect.promise(() => Promise.resolve());
          if (when === "after" && value.count === 0) count.set(1);
          yield* Effect.promise(() => Promise.resolve());
          finished.push(value.count);
        }).pipe(Effect.onInterrupt(() => Effect.sync(() => ended.push(value.count)))),
    });
    await region.present();
    await whenApplicationPresented();
    await turn();
    await whenApplicationPresented();
    region.disconnect();
    assert.deepEqual(
      { runs, ended, finished },
      { runs: [0, 1], ended: [0], finished: [1] },
    );
  });

test("document stages run in fixed order even when an intermediary stage is idle", async () => {
  let dom = "old";
  const seen = [];
  const projection = regionPresenter({
    region: "projection:chrome",
    reading: () => ({}),
    paint: () => {
      dom = "projected";
      seen.push("projection:chrome");
    },
  });
  const thread = regionPresenter({
    region: "thread",
    reading: () => ({}),
    paint: () => {
      seen.push("thread");
    },
  });
  await thread.present();
  seen.length = 0;
  const annotations = regionPresenter({
    region: "annotations",
    reading: () => ({}),
    paint: () => {
      seen.push(`annotations:${dom}`);
    },
  });
  // Claim downstream before upstream while the intermediary `thread` is idle.
  void annotations.present();
  await projection.present();
  projection.disconnect();
  thread.disconnect();
  annotations.disconnect();
  assert.deepEqual(
    seen,
    ["projection:chrome", "annotations:projected"],
    "annotations runs after projection:chrome even when thread did not claim",
  );
});

test("a reading that trades one field for another is a new reading, though both are undefined", async () => {
  const phaseAtom = selectPart((root) => root.phase).atom;
  applicationState.setPhase("waiting");
  await whenApplicationPresented();
  const paints = [];
  const region = regionPresenter({
    region: "probe-fields",
    reading: (get) =>
      get(phaseAtom) === "waiting" ? { waiting: undefined } : { moved: undefined },
    paint: (value) => paints.push(Object.keys(value)),
  });
  applicationState.setPhase("offline");
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(paints, [["moved"]]);
});

// What a paint writes outside its reading, as the thread pass writes placement and the
// seats it claims, claims no second pass.
test("a paint's write to an atom outside its reading claims nothing", async () => {
  const written = createStateAtom(0);
  let paints = 0;
  const region = regionPresenter({
    region: "probe-writes",
    reading: () => ({}),
    paint: async () => {
      paints += 1;
      written.set(written.peek() + 1);
      await null;
      written.set(written.peek() + 1);
    },
  });
  await region.present();
  await whenApplicationPresented();
  await new Promise((resolve) => globalThis.setImmediate(resolve));
  region.disconnect();
  assert.equal(paints, 1);
});

test("a disconnected region claims nothing more", async () => {
  const count = createStateAtom(0);
  const phaseAtom = selectPart((root) => root.phase).atom;
  const paints = [];
  const region = regionPresenter({
    region: "probe-disconnects",
    reading: (get) => ({ phase: get(phaseAtom), count: get(count.atom) }),
    paint: (value) => void paints.push(value.count),
  });
  await region.present();
  await whenApplicationPresented();
  region.disconnect();
  count.set(1);
  applicationState.setPhase(
    applicationState.peek().phase === "offline" ? "waiting" : "offline",
  );
  await region.present();
  await whenApplicationPresented();
  assert.deepEqual(paints, [0]);
  assert.equal(applicationRegionsPresented(["probe-disconnects"]), true);
});

// A caller landing on what a region draws waits for the region's own commit
// (`committed`), which settles once its paint has drawn, however long the rest of the
// paint waits, and, for a claim a newer one supersedes before it paints, once the newer
// one has drawn.
test("a region's commit settles as its paint draws, and a superseded one's as its successor's does", async () => {
  const draft = createStateAtom(0);
  const drawn = [];
  const releases = [];
  const region = regionPresenter({
    region: "probe-committed",
    reading: (get) => ({ draft: get(draft.atom) }),
    paint: async (value) => {
      drawn.push(value.draft);
      await new Promise((resolve) => releases.push(resolve));
    },
  });
  await region.committed();
  assert.deepEqual(drawn, [], "a region nothing claimed owes no commit");

  void region.present();
  const first = region.committed();
  draft.set(1);
  await first;
  assert.deepEqual(drawn, [1], "the superseded claim's waiter waits for its successor");

  let presented = false;
  void whenApplicationPresented().then(() => (presented = true));
  await turn();
  assert.equal(presented, false, "the paint still waits past its commit");
  for (const release of releases) release();
  await whenApplicationPresented();
  region.disconnect();
});
