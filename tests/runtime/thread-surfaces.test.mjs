import assert from "node:assert/strict";
import test from "node:test";

import { effect } from "/vendor/signals-core.js";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { readAtom } from "/runtime/base/state-atom.js";
import {
  claimed,
  composeThread,
  prepareSurfaces,
  registerThreadSeat,
  releaseThreadSeats,
  seatHold,
} from "/runtime/records/thread/surfaces.js";
import { readThreadRecords } from "/runtime/state/thread/model.js";
import { servedThread } from "../served.mjs";

// Every card draws its reply box; this stands in for the box's input wiring, which
// composing-input.test.mjs covers.
const wireInput = () =>
  Object.assign(() => {}, {
    value: () => "",
    button: () => null,
    load() {},
    cancelDictation() {},
  });

// A thread of one comment about the element `section` names, as the publisher reads it.
const threadAbout = (id, section) =>
  readThreadRecords(
    [
      servedThread(
        [
          {
            id,
            kind: "comment",
            author: "user",
            text: "Seat me",
            anchor: { section },
            seq: 1,
            ts: "2026-03-01T12:00:00Z",
          },
        ],
        { anchor: { section }, seat: section },
      ),
    ],
    { registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [],
  )[0];

// What a surface asks of the page: a composer standing in no outlet, but for what
// `composition` says of it.
const surfaceCommands = (composition = {}) => ({
  composition: {
    active: () => null,
    outlet: () => null,
    node: () => null,
    open: () => {},
    seat: () => false,
    restore() {},
    ...composition,
  },
  read: {
    observeMessage: () => () => {},
    observeFeedback: () => () => {},
    observeSummary: () => () => {},
  },
  reply: { wireInput },
  reaction: {},
  placedAt: () => null,
  invalidate() {},
  reveal() {},
});

test("a mounted seat tracks its hold label and rescues the composer on release or unmount", async () => {
  // Unmounting a `ThreadSeat` or tearing down an Effect UI root (`releaseThreadSeats`)
  // rescues any active composer synchronously before the outlet node leaves the document.
  // Releasing an unrelated subtree leaves the composer where it stands.
  const owner = document.createElement("section");
  owner.id = "release-owner";
  const thread = threadAbout("released", owner.id);
  const row = document.createElement("div");
  const outlet = document.createElement("div");
  const sibling = document.createElement("div");
  row.append(outlet);
  owner.append(row, sibling);
  const stranger = document.createElement("section");
  document.body.append(owner, stranger);
  /** @type {Element | null} */
  let seated = null;
  let restores = 0;
  const commands = surfaceCommands({
    outlet: () => seated,
    restore: () => void restores++,
  });
  const seat = registerThreadSeat(
    owner,
    { outlet, datum: null, hold: "Send & pause" },
    commands,
  );
  try {
    assert.equal(seatHold(outlet), "Send & pause");
    seat.update({ datum: null, hold: "Send & hold" });
    assert.equal(seatHold(outlet), "Send & hold");
    const commitSeating = prepareSurfaces(
      readAtom,
      { phase: "ready", threads: [thread] },
      commands,
      {
        placedAtWith: (_get, id) =>
          id === thread.id
            ? { status: "exact", kind: "element", element: owner, place: owner }
            : null,
        pendingAtWith: () => null,
      },
    );
    commitSeating();
    seated = outlet;
    restores = 0;
    releaseThreadSeats(sibling);
    assert.equal(restores, 0, "the composer stands outside the sibling node");
    releaseThreadSeats(stranger);
    assert.equal(restores, 0, "another element's subtree answers for no outlet here");
    releaseThreadSeats(row);
    assert.equal(restores, 1, "the composer leaves the outlet under the released row");
    seated = stranger;
    releaseThreadSeats(document.body);
    assert.equal(restores, 1, "a composer outside this surface's outlets stays put");
    // Unregistering while the composer sits in the outlet also restores it and clears hold.
    seated = outlet;
    seat.unregister();
    assert.equal(restores, 2, "unmounting the seat restores the active composer");
    assert.equal(seatHold(outlet), null, "unmounting clears the outlet's hold label");
  } finally {
    seat.unregister();
    owner.remove();
    stranger.remove();
  }
});

test("a paint follows the threads a declarative seat claims and releases", async () => {
  // The margin lists a thread no seat draws (`features/annotation-inventory.js`), so its
  // paint reads `claimed`. Nothing else tells it a commit seated or released a thread:
  // the thread pass paints no region but its own, and the margin's presenter repaints
  // when a reading its paint followed moves.
  const owner = document.createElement("section");
  owner.id = "rail";
  const thread = threadAbout("seated", owner.id);
  const outlet = document.createElement("div");
  owner.append(outlet);
  document.body.append(owner);
  const commands = surfaceCommands();
  const seat = registerThreadSeat(owner, { outlet, datum: null, hold: null }, commands);
  const placements = {
    placedAtWith: (_get, id) =>
      id === thread.id
        ? { status: "exact", kind: "element", element: owner, place: owner }
        : null,
    pendingAtWith: () => null,
  };
  const readings = [];
  const stop = effect(() => readings.push(claimed(thread.id)));
  try {
    assert.deepEqual(readings, [false]);
    // The thread pass prepares and commits inside its own paint, reading through the
    // paint's `get` (`records/thread/presentation.js`), so a commit that followed what
    // it moves would have the pass claim a second one.
    let passes = 0;
    const pass = Atom.make((get) => {
      passes += 1;
      if (passes === 1) {
        const commitSeating = prepareSurfaces(
          get,
          { phase: "ready", threads: [thread] },
          commands,
          placements,
        );
        assert.deepEqual(readings, [false], "preparation claims nothing");
        commitSeating();
      }
      return passes;
    });
    documentRuntime.registry.subscribe(pass, () => {}, { immediate: true })();
    assert.equal(passes, 1, "the pass that commits follows nothing the commit moved");
    assert.deepEqual(
      readings,
      [false, true],
      "the commit that seats the thread is followed",
    );
    prepareSurfaces(
      readAtom,
      { phase: "ready", threads: [thread] },
      commands,
      placements,
    )();
    assert.deepEqual(
      readings,
      [false, true],
      "a commit that seats the same threads moves nothing",
    );
    prepareSurfaces(readAtom, { phase: "ready", threads: [] }, commands, placements)();
    assert.deepEqual(
      readings,
      [false, true, false],
      "releasing the thread is followed too",
    );
    // Disconnecting the owner cleans up its registration on the next commit.
    prepareSurfaces(
      readAtom,
      { phase: "ready", threads: [thread] },
      commands,
      placements,
    )();
    assert.deepEqual(readings, [false, true, false, true]);
    owner.remove();
    prepareSurfaces(
      readAtom,
      { phase: "ready", threads: [thread] },
      commands,
      placements,
    )();
    assert.deepEqual(
      readings,
      [false, true, false, true, false],
      "disconnecting the owner releases its claimed threads",
    );
  } finally {
    stop();
    seat.unregister();
    owner.remove();
  }
});

test("composeThread opens on an addressed owner or datum and declines unaddressed ones", () => {
  const unaddressed = document.createElement("section");
  const owner = document.createElement("section");
  owner.id = "addressed-owner";
  const row = document.createElement("div");
  row.setAttribute("data-lf-datum", "case-1");
  row.setAttribute("data-lf-projection", owner.id);
  owner.append(row);
  document.body.append(unaddressed, owner);
  /** @type {unknown[]} */
  const opened = [];
  const commands = surfaceCommands({
    open: (target) => void opened.push(target),
  });
  try {
    assert.equal(composeThread(unaddressed, undefined, commands), false);
    assert.equal(composeThread(owner, "missing-datum", commands), false);
    assert.equal(composeThread(owner, undefined, commands), true);
    assert.equal(opened.length, 1);
    assert.equal(composeThread(owner, "case-1", commands), true);
    assert.equal(opened.length, 2);
  } finally {
    unaddressed.remove();
    owner.remove();
  }
});

test("when duplicate seats exist for one datum, a visible outlet is preferred over a hidden one", () => {
  const owner = document.createElement("section");
  owner.id = "dup-owner";
  const thread = threadAbout("dup-thread", owner.id);
  const hiddenOutlet = document.createElement("div");
  const visibleOutlet = document.createElement("div");
  // Simulate Chromium geometry: hidden outlet has 0 client rects, visible outlet has 1.
  hiddenOutlet.getClientRects = () => /** @type {any} */ ([]);
  visibleOutlet.getClientRects = () => /** @type {any} */ ([{ width: 200, height: 0 }]);
  owner.append(hiddenOutlet, visibleOutlet);
  document.body.append(owner);
  const commands = surfaceCommands();
  const s1 = registerThreadSeat(
    owner,
    { outlet: hiddenOutlet, datum: null, hold: null },
    commands,
  );
  const s2 = registerThreadSeat(
    owner,
    { outlet: visibleOutlet, datum: null, hold: null },
    commands,
  );
  try {
    prepareSurfaces(readAtom, { phase: "ready", threads: [thread] }, commands, {
      placedAtWith: (_get, id) =>
        id === thread.id
          ? { status: "exact", kind: "element", element: owner, place: owner }
          : null,
      pendingAtWith: () => null,
    })();
    assert.equal(hiddenOutlet.childElementCount, 0);
    assert.equal(visibleOutlet.querySelectorAll(".lf-page-thread").length, 1);
  } finally {
    s1.unregister();
    s2.unregister();
    owner.remove();
  }
});
