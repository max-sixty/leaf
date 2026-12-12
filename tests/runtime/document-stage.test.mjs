/* A document region repaints for the parts it reads, and for no others.

   A `documentStage` follows its reading, claiming a paint when a part of it moves.
   These drive one stage through the document pass atom. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  applicationRegionsPresented,
  applicationState,
  documentChangesAtom,
  documentStage,
  presentDocumentReaders,
  selectPart,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";

// A region paints from its reading, which holds a state atom besides the root as the
// thread presenter's holds the comment box's draft.

test("a state atom the reading holds claims the region as it moves, and a publication of nothing it holds claims nothing", async () => {
  const draft = createStateAtom(0);
  const paints = [];
  const region = documentStage({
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

// Inside an outer Atom batch, the publication stays unsealed until the batch drains,
// when both root parts and non-root atoms claim their stages before sealing.
test("inside an outer Atom batch, root parts and other atoms claim as the batch drains", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  const other = createStateAtom(0);
  const region = documentStage({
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
      applicationState.peek().phase === "offline" ? "waiting" : "offline",
    );
    inside = owed();
  });
  assert.equal(inside, true, "the unsealed publication keeps the region unpresented");
  assert.equal(owed(), true, "the root part claims before the publication seals");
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
  const region = documentStage({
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

// A stage's Effect paint can wait on work. While it waits, a later stage in the same
// pass, or a microtask an earlier stage queued, can write to what it reads. The waiting
// paint then ends without committing, and the next paint commits the reading as it
// stands.
for (const [writer, waitingRegion, writes] of [
  [
    "a later stage in the same pass",
    "thread",
    (/** @type {any} */ x) => ({
      region: "annotations",
      paint: () => {
        if (x.peek() === "old") x.set("new");
      },
    }),
  ],
  [
    "a microtask an earlier stage queued",
    "annotations",
    (/** @type {any} */ x) => ({
      region: "thread",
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
    const waiting = documentStage({
      region: waitingRegion,
      reading: (get) => ({ x: get(x.atom) }),
      paint: (value) =>
        Effect.gen(function* () {
          if (value.x === "old")
            yield* Effect.promise(() => new Promise((resolve) => (release = resolve)));
          committed.push(value.x);
        }),
    });
    const other = documentStage({ reading: () => ({}), ...writes(x) });
    void waiting.present();
    void other.present();
    await whenApplicationPresented();
    release();
    await turn();
    await whenApplicationPresented();
    waiting.disconnect();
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
  const thread = documentStage({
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
    const region = documentStage({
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
  // How many passes have presented the document's readers (`documentChangesAtom`).
  const { registry } = documentRuntime;
  const unfollow = registry.subscribe(documentChangesAtom, () => {});
  const presented = () => registry.get(documentChangesAtom);
  const before = presented();
  const seen = [];
  const thread = documentStage({
    region: "thread",
    reading: () => ({}),
    paint: () => {
      seen.push("thread");
    },
  });
  await thread.present();
  seen.length = 0;
  const annotations = documentStage({
    region: "annotations",
    reading: () => ({}),
    paint: () => {
      seen.push(`annotations:${presented() - before}`);
    },
  });
  // Claim downstream before upstream while the intermediary `thread` is idle.
  void annotations.present();
  await presentDocumentReaders();
  thread.disconnect();
  annotations.disconnect();
  unfollow();
  assert.deepEqual(
    seen,
    ["annotations:1"],
    "annotations runs after document:readers even when thread did not claim",
  );
});

test("a reading that trades one field for another is a new reading, though both are undefined", async () => {
  const phaseAtom = selectPart((root) => root.phase).atom;
  applicationState.setPhase("waiting");
  await whenApplicationPresented();
  const paints = [];
  const region = documentStage({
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
  const region = documentStage({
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
  const region = documentStage({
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
  const region = documentStage({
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

test("present() inside an outer Atom.batch claims synchronously so committed() waits for the paint", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  let paints = 0;
  const stage = documentStage({
    region: "probe-present-in-batch",
    reading: () => ({ ok: true }),
    paint: () => {
      paints += 1;
    },
  });
  let atCommit;
  Atom.batch(() => {
    void stage.present();
    atCommit = stage.committed().then(() => paints);
  });
  assert.equal(await atCommit, 1);
  stage.disconnect();
});

test("a throwing stage reading seals the presentation and leaves later passes responsive", async () => {
  const { readApplicationPresentation } =
    await import("/runtime/state/semantic-state.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  let shouldThrow = false;
  const bad = documentStage({
    region: "probe-throwing-reading",
    reading: (get) => {
      const phase = get(phaseAtom);
      if (shouldThrow) throw new Error("boom in reading");
      return { phase };
    },
    paint: () => {},
  });
  let paints = 0;
  const healthy = documentStage({
    region: "probe-healthy-after-throw",
    reading: () => ({ ok: true }),
    paint: () => {
      paints += 1;
    },
  });
  shouldThrow = true;
  assert.throws(
    () =>
      applicationState.setPhase(
        applicationState.peek().phase === "offline" ? "waiting" : "offline",
      ),
    /boom in reading/,
  );
  assert.equal(readApplicationPresentation().sealed, true);
  bad.disconnect();
  shouldThrow = false;
  await healthy.present();
  assert.equal(paints, 1);
  healthy.disconnect();
  let ran = false;
  await new Promise((resolve) => setTimeout(() => ((ran = true), resolve()), 0));
  assert.equal(ran, true);
  assert.equal(await whenApplicationPresented(), "presented");
});

test("a document stage reads DOM committed by an Effect UI view fed by the same publication", async (t) => {
  const { Atom, Html, Schema } = await import("/vendor/effect-ui.js");
  const { mountChrome } = await import("/runtime/readings/effect-root.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  const Badge = Html.component({
    name: "PhaseBadge",
    props: Schema.Struct({ phase: Schema.String }),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => h.span.children(h.props.phase),
  });
  applicationState.setPhase("waiting");
  await whenApplicationPresented();
  const host = document.createElement("div");
  document.body.append(host);
  const propsAtom = Atom.make((get) => ({ phase: get(phaseAtom) }));
  const view = mountChrome(Badge, host, propsAtom);
  const observed = [];
  const stage = documentStage({
    region: "probe-after-effect-flush",
    reading: (get) => ({ phase: get(phaseAtom) }),
    paint: ({ phase }) => {
      observed.push(`${phase}:${host.textContent}`);
    },
  });
  t.after(() => {
    stage.disconnect();
    view.close();
    host.remove();
  });

  applicationState.setPhase("offline");
  await whenApplicationPresented();
  applicationState.setPhase("waiting");
  await whenApplicationPresented();
  applicationState.setPhase("offline");
  await whenApplicationPresented();
  assert.deepEqual(observed, ["offline:offline", "waiting:waiting", "offline:offline"]);
});

test("a publication from an unrelated atom listener is claimed before returning, and a no-op opens no presentation", async () => {
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const { readApplicationPresentation, watchPresentation } =
    await import("/runtime/state/semantic-state.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  const stage = documentStage({
    region: "probe-listener-pub",
    reading: (get) => ({ phase: get(phaseAtom) }),
    paint: () => {},
  });
  await stage.present();
  await whenApplicationPresented();
  const presented = () => {
    const { sealed, pending } = readApplicationPresentation();
    return { sealed, owed: pending.includes("probe-listener-pub") };
  };
  const trigger = createStateAtom(0);
  const stop = documentRuntime.registry.subscribe(trigger.atom, (value) => {
    if (value === 1) {
      applicationState.setPhase(
        applicationState.peek().phase === "offline" ? "waiting" : "offline",
      );
    } else if (value === 2) {
      applicationState.setHostAvailable(applicationState.peek().hostAvailable);
    }
  });
  try {
    trigger.set(1);
    assert.deepEqual(presented(), { sealed: true, owed: true });
    await whenApplicationPresented();
    assert.deepEqual(presented(), { sealed: true, owed: false });

    const heard = [];
    const stopHeard = watchPresentation(() => heard.push(presented()));
    heard.length = 0;
    trigger.set(2);
    const returned = presented();
    await turn();
    stopHeard();
    assert.deepEqual(returned, { sealed: true, owed: false });
    assert.deepEqual(heard, []);
  } finally {
    stop();
    stage.disconnect();
  }
});

test("a region claimed as an outer batch drains joins the publication's pass, and whenDocumentPresented waits for batched stage paints", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
  const {
    attachApplicationPresentation,
    presentDocument,
    readApplicationPresentation,
    watchPresentation,
    whenDocumentPresented,
  } = await import("/runtime/state/semantic-state.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  let lastPainted = null;
  let paints = 0;
  const stage = documentStage({
    region: "probe-batch-join",
    reading: (get) => ({ phase: get(phaseAtom) }),
    paint: ({ phase }) => {
      lastPainted = phase;
      paints += 1;
    },
  });
  await stage.present();
  await whenApplicationPresented();

  const targetPhase =
    applicationState.peek().phase === "offline" ? "waiting" : "offline";
  let painted;
  Atom.batch(() => {
    applicationState.setPhase(targetPhase);
    painted = whenDocumentPresented().then(() => lastPainted);
  });
  assert.equal(await painted, targetPhase);

  const beforePresent = paints;
  await presentDocument();
  assert.equal(
    paints,
    beforePresent + 1,
    "presentDocument claims the stage even when its reading did not change",
  );

  const heard = [];
  const stopHeard = watchPresentation(() =>
    heard.push(readApplicationPresentation().pending.includes("page:root")),
  );
  heard.length = 0;
  const trigger = createStateAtom(0);
  let root;
  let commit;
  const stop = documentRuntime.registry.subscribe(trigger.atom, (value) => {
    if (value !== 1) return;
    root = attachApplicationPresentation("page:root");
    commit = root.present();
  });
  try {
    Atom.batch(() => {
      applicationState.setHostAvailable(!applicationState.peek().hostAvailable);
      trigger.set(1);
    });
    await turn();
    assert.deepEqual(heard, [], "the page root has not committed");
    commit.resolve();
    await whenApplicationPresented();
    await turn();
    assert.deepEqual(heard, [false]);
  } finally {
    stop();
    stopHeard();
    root?.disconnect();
    stage.disconnect();
  }
});
