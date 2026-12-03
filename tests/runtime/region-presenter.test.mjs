/* A document region repaints for the parts its paint read, and for no others.

   An `applicationPresenter`'s native effects follow its reading and its paint's
   synchronous code, and a `regionPresenter` follows what its paint reads through the
   `get` it is handed, claiming a paint when one of those parts moves. These drive one
   region through the publisher's own phase. */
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
import { tickClock } from "/runtime/state/presence.js";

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

// A region paints from its reading and follows what else its paint reads through the
// `get` it is handed, after an await too, as the thread presenter reads the comment
// box's draft and the ages its messages show.
const hostAtom = selectPart((root) => root.hostAvailable).atom;

test("a part a paint reads through its get after it waits is followed", async () => {
  const seen = [];
  const region = regionPresenter({
    region: "probe-awaits",
    reading: () => ({}),
    paint: async (value, current, get) => {
      await null;
      seen.push(get(hostAtom));
    },
  });
  const before = applicationState.read().hostAvailable;
  await region.present();
  await whenApplicationPresented();
  applicationState.setHostAvailable(!before);
  await whenApplicationPresented();
  // A publication that moves nothing the paint read claims nothing.
  applicationState.setPhase(
    applicationState.read().phase === "offline" ? "waiting" : "offline",
  );
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(seen, [before, !before]);
});

// A publication inside another Atom batch seals before the batch drains. A part of the
// root the reading reads is claimed as the publication ends, before the seal; a part only
// the paint reads is claimed as the batch drains, which is why the thread presenter's
// reading holds every part of the root its paint reads.
test("inside an outer Atom batch, a reading's part claims before the seal and a paint's as the batch drains", async () => {
  const { Atom } = await import("/vendor/effect-ui.js");
  const phaseAtom = selectPart((root) => root.phase).atom;
  const region = regionPresenter({
    region: "probe-batched",
    reading: (get) => ({ phase: get(phaseAtom) }),
    paint: (value, current, get) => void get(hostAtom),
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
    applicationState.setHostAvailable(!applicationState.read().hostAvailable);
    inside = owed();
  });
  assert.equal(inside, false, "the paint's part has not been heard within the batch");
  assert.equal(owed(), true, "the paint's part claims as the batch drains");
  await whenApplicationPresented();
  region.disconnect();
});

test("a paint follows only what it read, and a paint replaced follows nothing", async () => {
  const host = createStateAtom(0);
  const other = createStateAtom(0);
  const paints = [];
  let release;
  const region = regionPresenter({
    region: "probe-replaced",
    reading: () => ({}),
    paint: async (value, current, get) => {
      const at = paints.push(get(host.atom)) - 1;
      // The first paint waits, and reads `other` only once a later paint has begun.
      if (at === 0) {
        await new Promise((resolve) => (release = resolve));
        get(other.atom);
      }
    },
  });
  void region.present();
  await Promise.resolve();
  await Promise.resolve();
  // Heard while the first paint waits, and painted once a claim replaces it.
  host.set(1);
  void region.present();
  await whenApplicationPresented();
  release();
  await whenApplicationPresented();
  other.set(1);
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(paints, [0, 1]);
});

test("a region repaints when the words of an age its paint shows change, not at each tick", async () => {
  const { agoWith, clockNow } = await import("/runtime/state/presence.js");
  const words = [];
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    const said = new Date(clockNow() - 2 * 60_000).toISOString();
    const region = regionPresenter({
      region: "probe-ages",
      reading: () => ({}),
      paint: async (value, current, get) => {
        await null;
        words.push(agoWith(get, said));
      },
    });
    await region.present();
    await whenApplicationPresented();
    const tick = () =>
      tickClock((message) => {
        throw new Error(message);
      });
    // A tick a few seconds on says what the last one said.
    now += 5_000;
    await tick();
    await whenApplicationPresented();
    now += 60_000;
    await tick();
    await whenApplicationPresented();
    region.disconnect();
    assert.deepEqual(words, ["2m ago", "3m ago"]);
  } finally {
    Date.now = realNow;
  }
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

// A paint that writes what it read, before or after it waits, is not superseded by its
// own write: it paints to the end, and the region paints once more after it.
test("a paint's write to what it read paints again once the paint has settled", async () => {
  const count = createStateAtom(0);
  const runs = [];
  const region = regionPresenter({
    region: "probe-writes",
    reading: () => ({}),
    paint: async (value, current, get) => {
      const seen = get(count.atom);
      if (seen === 0) count.set(1);
      await null;
      runs.push({ seen, current: current() });
    },
  });
  await region.present();
  await whenApplicationPresented();
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(runs, [
    { seen: 0, current: true },
    { seen: 1, current: true },
  ]);
});

// A change the paint didn't make, heard while it waits, as on a widget's preparation,
// claims the region at once rather than waiting for that paint to finish.
test("a change heard while a paint waits claims the region at once", async () => {
  const count = createStateAtom(0);
  const runs = [];
  let release;
  const region = regionPresenter({
    region: "probe-waits",
    reading: () => ({}),
    paint: async (value, current, get) => {
      const seen = get(count.atom);
      if (seen === 0) await new Promise((resolve) => (release = resolve));
      runs.push({ seen, current: current() });
    },
  });
  void region.present();
  await new Promise((resolve) => globalThis.setImmediate(resolve));
  count.set(1);
  await new Promise((resolve) => globalThis.setImmediate(resolve));
  const before = [...runs];
  release();
  await whenApplicationPresented();
  region.disconnect();
  assert.deepEqual(before, [{ seen: 1, current: true }]);
  assert.deepEqual(runs, [
    { seen: 1, current: true },
    { seen: 0, current: false },
  ]);
});

test("a disconnected region claims nothing more, for its reading or its paint", async () => {
  const count = createStateAtom(0);
  const phaseAtom = selectPart((root) => root.phase).atom;
  const paints = [];
  const region = regionPresenter({
    region: "probe-disconnects",
    reading: (get) => ({ phase: get(phaseAtom) }),
    paint: (value, current, get) => void paints.push(get(count.atom)),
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
