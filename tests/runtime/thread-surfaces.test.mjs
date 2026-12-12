import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";
import {
  claimedThreadsAtom,
  composeThread,
  registerThreadSeat,
  releaseThreadSeats,
  seatHold,
  seatThreads,
} from "/runtime/records/thread/surfaces.js";
import { surfaceContext } from "/runtime/records/thread/inline.js";
import { readThreadRecords } from "/runtime/state/thread/model.js";
import {
  beginReplyAt,
  dismissReply,
  replySessionsAtom,
} from "/runtime/records/thread/replies.js";
import { showHeld } from "/runtime/records/thread/held-news.js";
import { Presence } from "/runtime/state/presence.js";
import { getService } from "/runtime/base/document-context.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import {
  applicationState,
  documentStage,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { servedThread } from "../served.mjs";
import { adoptRegistry } from "/runtime/state/registry.js";

// Every card draws its reply box; this stands in for the box's input wiring, which
// composing-input.test.mjs covers.
const wireInput = () =>
  Object.assign(() => {}, {
    value: () => "",
    button: () => null,
    load() {},
    closed: () => false,
    cancelDictation() {},
    writingAtom: Atom.make(false),
  });

// The threads of `messages` about the element `section` names, as the publisher reads
// them, the first resolved by the user where `resolved`.
const threadsAbout = (section, messages, { resolved = false } = {}) =>
  readThreadRecords(
    [
      servedThread(messages, {
        anchor: { section },
        seat: section,
        ...(resolved
          ? { resolved: { id: "closed", kind: "resolve", author: "user" } }
          : {}),
      }),
    ],
    { registry: {}, descriptors: new Map(), messageBodies: new Map() },
    new Map(),
    [],
  );
const said = (
  id,
  section,
  { author = "user", seq = 1, ts = "2026-03-01T12:00:00Z", text = "Seat me" } = {},
) => ({
  id,
  kind: author === "user" ? "comment" : "reply",
  author,
  text,
  ...(seq === 1 ? { anchor: { section } } : {}),
  seq,
  ts,
});
// A thread of one comment about the element `section` names, as the publisher reads it.
const threadAbout = (id, section, options) =>
  threadsAbout(section, [said(id, section)], options)[0];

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
  repaint: () => Promise.resolve(),
  reveal() {},
});
// What the seats draw their threads by: a page that has read the log, with no gesture
// in flight and no reply being written.
const context = {
  agent: "the agent",
  ready: true,
  gestured: [],
  editing: new Set(),
};
// Placement putting every thread `on` the element it names, and the comment box nowhere.
const placedOn = (owner, only = null) => ({
  placedAt: (id) =>
    only === null || id === only
      ? { status: "exact", kind: "element", element: owner, place: owner }
      : null,
  pending: null,
});
const seatAll = (threads, placements, commands) =>
  seatThreads({ threads }, placements, null, context, commands);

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
    seatAll([thread], placedOn(owner, thread.id), commands);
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

test("a reading follows the threads a declarative seat claims and releases", async () => {
  // The margin lists a thread no seat draws (`features/annotation-inventory.js`), so its
  // reading reads the threads seats claim. Nothing else tells it a commit seated or
  // released a thread: the thread pass paints no region but its own, and the margin's
  // presenter repaints when its reading moves.
  const owner = document.createElement("section");
  owner.id = "rail";
  const thread = threadAbout("seated", owner.id);
  const outlet = document.createElement("div");
  owner.append(outlet);
  document.body.append(owner);
  const commands = surfaceCommands();
  const seat = registerThreadSeat(owner, { outlet, datum: null, hold: null }, commands);
  const placements = placedOn(owner, thread.id);
  const readings = [];
  const stop = documentRuntime.registry.subscribe(
    claimedThreadsAtom,
    (ids) => readings.push(ids.has(thread.id)),
    { immediate: true },
  );
  try {
    assert.deepEqual(readings, [false]);
    seatAll([thread], placements, commands);
    assert.deepEqual(
      readings,
      [false, true],
      "the commit that seats the thread is followed",
    );
    seatAll([thread], placements, commands);
    assert.deepEqual(
      readings,
      [false, true],
      "a commit that seats the same threads moves nothing",
    );
    seatAll([], placements, commands);
    assert.deepEqual(
      readings,
      [false, true, false],
      "releasing the thread is followed too",
    );
    // Disconnecting the owner cleans up its registration on the next commit.
    seatAll([thread], placements, commands);
    assert.deepEqual(readings, [false, true, false, true]);
    owner.remove();
    seatAll([thread], placements, commands);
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

test("the thread the user is at follows each seat drawn beside them after they land", () => {
  // A reading of the thread the user is at through `get` (records/thread/destination.js,
  // `threadHere`) follows the node each seat draws for a thread (`claimedThreadsAtom`):
  // a seat drawn beside the element the user stands on after focus landed there, the
  // thread drawn again in another outlet, and a seat taken down and the same outlet
  // mounted again each move it, while focus stays where it was. A seat taken down draws
  // its thread nowhere until a commit draws it again, so no route lands on its old node.
  const owner = document.createElement("section");
  owner.id = "seated-after-landing";
  owner.tabIndex = 0;
  const thread = threadAbout("seated-after-landing", owner.id);
  const outlet = document.createElement("div");
  const other = document.createElement("div");
  owner.append(outlet, other);
  document.body.append(owner);
  const commands = surfaceCommands();
  const placements = placedOn(owner, thread.id);
  const seat = (at) =>
    registerThreadSeat(owner, { outlet: at, datum: null, hold: null }, commands);
  const seats = [seat(outlet)];
  const destinations = createThreadDestinations({
    threadIdsAt: (_get, node) => (node === owner ? [thread.id] : []),
  });
  let here;
  let id;
  const stops = [
    documentRuntime.registry.subscribe(
      Atom.make((get) => destinations.threadHere(get)),
      (drawn) => (here = drawn),
      { immediate: true },
    ),
    documentRuntime.registry.subscribe(
      Atom.make((get) => destinations.threadAtCurrentLocation(get)),
      (named) => (id = named),
      { immediate: true },
    ),
  ];
  const drawnIn = (at) => at.querySelector(".lf-page-thread");
  try {
    owner.focus();
    assert.equal(here, null);
    assert.equal(id, thread.id);
    seatAll([thread], placements, commands);
    assert.ok(drawnIn(outlet));
    assert.equal(here, drawnIn(outlet));
    seats[0].unregister();
    seats.push(seat(other));
    seatAll([thread], placements, commands);
    assert.ok(drawnIn(other));
    assert.equal(here, drawnIn(other));
    const before = here;
    seats[1].unregister();
    assert.equal(
      here,
      null,
      "a seat taken down draws the thread nowhere until redrawn",
    );
    seats.push(seat(other));
    seatAll([thread], placements, commands);
    assert.ok(drawnIn(other)?.isConnected);
    assert.equal(here, drawnIn(other));
    assert.notEqual(drawnIn(other), before, "the remount draws the thread anew");
  } finally {
    for (const stop of stops) stop();
    for (const each of seats) each.unregister();
    owner.remove();
  }
});

test("composeThread opens on an addressed owner or datum and declines unaddressed ones", () => {
  // A widget whose tag declares bound data, and a datum it draws.
  adoptRegistry({
    "lf-owner": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const unaddressed = document.createElement("section");
  const owner = document.createElement("lf-owner");
  owner.id = "addressed-owner";
  const row = document.createElement("div");
  row.setAttribute("data-lf-datum", "case-1");
  row.setAttribute("data-lf-projection", "");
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
    seatAll([thread], placedOn(owner, thread.id), commands);
    assert.equal(hiddenOutlet.childElementCount, 0);
    assert.equal(visibleOutlet.querySelectorAll(".lf-page-thread").length, 1);
  } finally {
    s1.unregister();
    s2.unregister();
    owner.remove();
  }
});

// A region that seats `collection`'s threads in the outlets of `owner`, the threads
// placed on it, as the thread presenter does, through a presenter of its own, which a
// seat asks to draw again as it shows the news it holds. Its reading holds what the
// seats draw by (`surfaceContext`) and the replies being written (`replySessionsAtom`).
// A change to `collection` claims the region, as a publication would.
function seatingRegion(name, owner, collection) {
  const commands = {
    ...surfaceCommands({ finishPlacement() {} }),
    repaint: () => region.present(),
  };
  const outlet = document.createElement("div");
  owner.append(outlet);
  document.body.append(owner);
  const seat = registerThreadSeat(owner, { outlet, datum: null, hold: null }, commands);
  const placements = placedOn(owner);
  const region = documentStage({
    region: name,
    reading: (get) => ({
      collection: get(collection.atom),
      ...surfaceContext(get),
      editing: get(replySessionsAtom),
    }),
    // The seats take their threads after the paint waits, as the thread presenter's
    // do after its primary reader's preparation (records/thread/presentation.js).
    paint: async ({ collection: { threads }, agent, ready, gestured, editing }) => {
      await null;
      seatThreads(
        { threads },
        placements,
        null,
        { agent, ready, gestured, editing },
        commands,
      );
    },
  });
  return {
    region,
    end() {
      region.disconnect();
      seat.unregister();
      owner.remove();
    },
  };
}
const turns = async (count = 10) => {
  for (let turn = 0; turn < count; turn++)
    await new Promise((resolve) => globalThis.setImmediate(resolve));
};

// A thread resolved while its reply is being written stays out of the seat's Resolved
// disclosure until the reply is put away, and folds into it then.
test("a resolved thread in a widget's seat folds once its reply is put away", async () => {
  const owner = document.createElement("section");
  owner.id = "fold-owner";
  const open = threadAbout("t1", owner.id);
  const collection = createStateAtom({ phase: "ready", threads: [open] });
  const { region, end } = seatingRegion("probe-seat-fold", owner, collection);
  const folded = () =>
    Boolean(owner.querySelector('[data-lf-thread="t1"]')?.closest("details"));
  try {
    await region.present();
    await whenApplicationPresented();
    beginReplyAt(owner.querySelector("leaf-text"));
    collection.set({
      phase: "ready",
      threads: [threadAbout("t1", owner.id, { resolved: true })],
    });
    await region.present();
    await whenApplicationPresented();
    await turns();
    assert.equal(folded(), false, "the reply being written keeps it out");
    dismissReply(open.key);
    await turns();
    await whenApplicationPresented();
    assert.equal(folded(), true);
  } finally {
    end();
  }
});

// A thread the seat shows resolved while its reply is being written stays out of the
// Resolved disclosure while the seat holds its reopening back, since the seat, not the
// log, says it stands resolved.
test("a thread a reply is being written in stays open while the seat holds its reopening", async () => {
  // Held news waits where its growth would be seen, which needs boxes on screen.
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  const owner = document.createElement("section");
  owner.id = "held-fold-owner";
  const open = threadAbout("t1", owner.id);
  applicationState.setPhase("ready");
  const collection = createStateAtom({ phase: "ready", threads: [open] });
  const { region, end } = seatingRegion("probe-held-fold", owner, collection);
  const folded = () =>
    Boolean(owner.querySelector('[data-lf-thread="t1"]')?.closest("details"));
  const settle = async () => {
    await whenApplicationPresented();
    await turns();
    await whenApplicationPresented();
  };
  try {
    await region.present();
    await settle();
    beginReplyAt(owner.querySelector("leaf-text"));
    collection.set({
      phase: "ready",
      threads: [threadAbout("t1", owner.id, { resolved: true })],
    });
    await settle();
    showHeld(open.id);
    await settle();
    assert.equal(folded(), false, "the reply being written keeps it out");
    collection.set({ phase: "ready", threads: [threadAbout("t1", owner.id)] });
    await settle();
    assert.ok(owner.querySelector(".lf-thread-news"), "the seat holds the reopening");
    assert.equal(folded(), false, "the thread it shows resolved stays out");
  } finally {
    dismissReply(open.key);
    end();
    Element.prototype.getBoundingClientRect = realBox;
  }
});

// A reply a seat holds back, shown by the user, says how long ago it was said as time
// passes, as the replies the seat drew from the start do.
test("a held reply a seat shows says its age as time passes", async () => {
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  // Held news waits where its growth would be seen, which needs boxes on screen.
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  const owner = document.createElement("section");
  owner.id = "held-owner";
  const first = said("m1", owner.id, {
    ts: new Date(now - 3 * 3600_000).toISOString(),
  });
  applicationState.setPhase("ready");
  const collection = createStateAtom({
    phase: "ready",
    threads: threadsAbout(owner.id, [first]),
  });
  const { region, end } = seatingRegion("probe-held-age", owner, collection);
  const time = () =>
    owner.querySelector('[data-lf-message="m2"] .lf-msg-meta time')?.textContent ??
    null;
  try {
    await region.present();
    await whenApplicationPresented();
    const reply = said("m2", owner.id, {
      author: "agent",
      seq: 2,
      ts: new Date(now).toISOString(),
    });
    collection.set({ phase: "ready", threads: threadsAbout(owner.id, [first, reply]) });
    await region.present();
    await whenApplicationPresented();
    await turns();
    assert.equal(time(), null, "the seat holds the reply back");
    const shown = showHeld(first.id);
    // The release draws through the region's presenter, so the reply's node stands
    // once that pass has drawn, which is what `showHeld` gives.
    assert.equal(time(), null);
    await shown;
    assert.equal(time(), "just now");
    // The keyboard's preview of the message stands at its time, in its head.
    const message = owner.querySelector('[data-lf-message="m2"]');
    assert.equal(
      message?.lfPreview("focus")?.at,
      message?.querySelector(":scope > .lf-msg-head > .lf-msg-meta > time"),
    );
    now += 2 * 60_000;
    await getService(Presence).tickClock((message) => {
      throw new Error(message);
    });
    await turns();
    await whenApplicationPresented();
    assert.equal(time(), "2m ago");
  } finally {
    end();
    Date.now = realNow;
    Element.prototype.getBoundingClientRect = realBox;
  }
});

// A held reply whose words change before the seat draws again, shown by the user,
// shows the words it now has, and nothing stays held behind a new notice.
test("a held reply shown after its words changed shows them as they now stand", async () => {
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  const owner = document.createElement("section");
  owner.id = "held-change-owner";
  const first = said("m1", owner.id);
  const reply = (text) =>
    said("m3", owner.id, { author: "agent", seq: 2, ts: first.ts, text });
  applicationState.setPhase("ready");
  const collection = createStateAtom({
    phase: "ready",
    threads: threadsAbout(owner.id, [first]),
  });
  const { region, end } = seatingRegion("probe-held-change", owner, collection);
  const words = () =>
    owner.querySelector('[data-lf-message="m3"] .lf-msg-text')?.textContent.trim() ??
    null;
  const notice = () => owner.querySelector(".lf-thread-news");
  try {
    await region.present();
    await whenApplicationPresented();
    collection.set({
      phase: "ready",
      threads: threadsAbout(owner.id, [first, reply("Old text")]),
    });
    await whenApplicationPresented();
    await turns();
    assert.equal(words(), null, "the seat holds the reply back");
    assert.ok(notice(), "its notice says news waits");
    // The words change, and the user shows the reply before the region draws again.
    collection.set({
      phase: "ready",
      threads: threadsAbout(owner.id, [first, reply("New text")]),
    });
    assert.ok(showHeld(first.id));
    await turns();
    await whenApplicationPresented();
    await turns();
    assert.equal(words(), "New text");
    assert.equal(notice(), null, "nothing stays held");
  } finally {
    end();
    Element.prototype.getBoundingClientRect = realBox;
  }
});
