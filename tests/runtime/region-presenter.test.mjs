/* A document region repaints for the parts it reads, and for no others.

   An `applicationPresenter`'s native effects follow its reading and its paint's
   synchronous code, and a `regionPresenter` follows its reading, claiming a paint when
   a part of it moves. These drive one region through the publisher's own phase. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  applicationPresenter,
  applicationRegionsPresented,
  applicationState,
  readPart,
  regionPresenter,
  selectPart,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { createStateAtom } from "/runtime/base/state-atom.js";

const phase = readPart((root) => root.phase);

test("a region repaints when a part its paint read moves, and not for another", async () => {
  const paints = [];
  const region = applicationPresenter({
    region: "probe-moves",
    reading: () => true,
    paint: () => {
      paints.push(phase());
      return true;
    },
  });
  applicationState.setPhase("waiting");
  await region.present();
  await whenApplicationPresented();
  applicationState.setPhase("offline");
  await whenApplicationPresented();
  assert.deepEqual(paints, ["waiting", "offline"]);
  const host = applicationState.read().hostAvailable;
  applicationState.setHostAvailable(!host);
  await whenApplicationPresented();
  assert.notEqual(applicationState.read().hostAvailable, host);
  assert.deepEqual(paints, ["waiting", "offline"]);
  region.disconnect();
});

test("a paint that moves a part it read paints again with the part as it stands", async () => {
  applicationState.setPhase("waiting");
  const paints = [];
  const region = applicationPresenter({
    region: "probe-publishes",
    reading: () => true,
    paint: () => {
      const now = phase();
      paints.push(now);
      if (now === "waiting") applicationState.setPhase("offline");
      return now;
    },
  });
  await region.present();
  await whenApplicationPresented();
  assert.deepEqual(paints, ["waiting", "offline"]);
  region.disconnect();
});

test("a reading that moves a part it read is refused", () => {
  applicationState.setPhase("waiting");
  assert.throws(
    () =>
      applicationPresenter({
        region: "probe-reading",
        reading: () => {
          if (phase() === "waiting") applicationState.setPhase("offline");
          return true;
        },
        paint: () => true,
      }),
    /reading moved a part it read/,
  );
});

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
    applicationState.read().phase === "offline" ? "waiting" : "offline",
  );
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(paints, [0, 1]);
});

// A publication inside another Atom batch seals before the batch drains. A part of the
// root the reading reads is claimed as the publication ends, before the seal; another
// atom it reads is claimed as the batch drains, which is why the thread presenter's
// reading holds every part of the root its paint draws as a part of the root.
test("inside an outer Atom batch, a reading's root part claims before the seal and another atom as the batch drains", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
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
  Atom.batch(() => {
    applicationState.setPhase(
      applicationState.read().phase === "offline" ? "waiting" : "offline",
    );
    inside = owed();
  });
  assert.equal(inside, true, "the reading's part claims before the publication seals");
  await whenApplicationPresented();
  Atom.batch(() => {
    other.set(1);
    inside = owed();
  });
  assert.equal(inside, false, "the other atom has not been heard within the batch");
  assert.equal(owed(), true, "the other atom claims as the batch drains");
  await whenApplicationPresented();
  region.disconnect();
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

test("explicit presentation rereads mechanical inputs without duplicate claims", async () => {
  let mounted = false;
  const paints = [];
  const region = applicationPresenter({
    region: "probe-mechanical-reading",
    reading: () => (mounted ? "mounted" : null),
    paint: (value) => paints.push(value),
  });
  mounted = true;
  await region.present();
  await whenApplicationPresented();
  assert.deepEqual(paints, ["mounted"]);
  await region.present();
  await whenApplicationPresented();
  assert.deepEqual(paints, ["mounted", "mounted"]);
  region.disconnect();
});

test("document stages run in fixed order even when an intermediary stage is idle", async () => {
  let dom = "old";
  const seen = [];
  const projection = applicationPresenter({
    region: "projection:chrome",
    reading: () => true,
    paint: () => {
      dom = "projected";
      seen.push("projection:chrome");
    },
  });
  const thread = applicationPresenter({
    region: "thread",
    reading: () => true,
    paint: () => {
      seen.push("thread");
    },
  });
  await thread.present();
  seen.length = 0;
  const annotations = applicationPresenter({
    region: "annotations",
    reading: () => true,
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

test("a paint advancing a version it does not read claims no second pass", async () => {
  // An owner's commit advances the version its readers follow, inside the paint that
  // commits. `tick` writes without reading, so the paint is not subscribed to its own
  // write; `x.value += 1` reads first, and claims the region again for nothing.
  const { tick } = await import("/runtime/state/version-signal.js");
  const { signal } = await import("/vendor/signals-core.js");
  const paints = { ticked: 0, added: 0 };
  const ticked = signal(0);
  const added = signal(0);
  const quiet = applicationPresenter({
    region: "probe-tick",
    reading: () => true,
    paint: () => {
      paints.ticked += 1;
      tick(ticked);
    },
  });
  const noisy = applicationPresenter({
    region: "probe-added",
    reading: () => true,
    paint: () => {
      paints.added += 1;
      // Once, as an owner whose commit moved something does; `+=` would spin forever.
      if (paints.added === 1) added.value = added.value + 1;
    },
  });
  await quiet.present();
  await noisy.present();
  await whenApplicationPresented();
  await new Promise((resolve) => setTimeout(resolve, 0));
  quiet.disconnect();
  noisy.disconnect();
  assert.equal(paints.ticked, 1);
  assert.equal(paints.added, 2, "reading the version first subscribes the paint");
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
    applicationState.read().phase === "offline" ? "waiting" : "offline",
  );
  await region.present();
  await whenApplicationPresented();
  assert.deepEqual(paints, [0]);
  assert.equal(applicationRegionsPresented(["probe-disconnects"]), true);
});
