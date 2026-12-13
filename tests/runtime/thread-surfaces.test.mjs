import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { mountSeat, serveThreads, turns } from "./seated-threads.mjs";

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";
import { composeThread, releaseOutlet } from "/runtime/records/thread/surfaces.js";
import { reveal } from "/runtime/dom/widget-elements.js";
import {
  composerOutlet,
  widgetOutletsAtom,
  seatedIn,
} from "/runtime/records/thread/outlets.js";
import { placeThreads } from "/runtime/records/thread/anchor-placement.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { readThreadRecords } from "/runtime/state/thread/model.js";
import { beginReplyAt, dismissReply } from "/runtime/records/thread/replies.js";
import { showHeld } from "/runtime/records/thread/held-news.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { Presence } from "/runtime/state/presence.js";
import { getService } from "/runtime/base/document-context.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";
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
// An outlet drawn in `owner` and offered for the threads about it, or about `datum`, as
// `ThreadCards` draws and offers one: the element, its offer, and what withdraws it.
let outlets = 0;
function offeredOutlet(owner, { datum = null, hold = null } = {}) {
  const outlet = document.createElement("div");
  outlet.id = `outlet-${++outlets}`;
  outlet.toggleAttribute("data-lf-thread-surface", true);
  owner.append(outlet);
  const offer = { outlet: outlet.id, datum, hold };
  const seat = `seat-${outlet.id}`;
  const offers = (offers) =>
    documentRuntime.registry.set(widgetOutletsAtom(owner.id), { seat, offers });
  offers([offer]);
  return { outlet, offer, withdraw: () => offers([]) };
}
// Place `threads` and the comment box on `draft` as the page stands.
const placeOnPage = (threads, draft = { open: false, anchor: null }) => {
  setAnchoringReady(true);
  placeThreads({ threads, draft, actionAnchor: null, saved: [] });
};

test("the outlet a widget offers for a target draws the threads on it, and the comment box with its hold", () => {
  const owner = document.createElement("section");
  owner.id = "offering-owner";
  owner.innerHTML = '<p data-lf-projection data-lf-datum="row">Row</p>';
  document.body.append(owner);
  const own = threadAbout("on-owner", owner.id);
  const mine = offeredOutlet(owner, { hold: "Send & pause" });
  try {
    placeOnPage([own]);
    assert.equal(seatedIn(readAtom, own), mine.offer, "the widget's outlet seats it");
    const box = { anchor: { section: owner.id }, about: null };
    placeOnPage([own], { open: true, anchor: box.anchor });
    assert.equal(composerOutlet(readAtom, box)?.hold, "Send & pause");
    assert.equal(
      composerOutlet(readAtom, { ...box, about: own.id }),
      null,
      "a box about a thread stands in no outlet",
    );
    mine.withdraw();
    assert.equal(seatedIn(readAtom, own), null, "an outlet withdrawn seats nothing");
    // An outlet offering a datum seats no thread on the widget itself.
    const row = offeredOutlet(owner, { datum: "row" });
    assert.equal(seatedIn(readAtom, own), null);
    row.withdraw();
  } finally {
    owner.remove();
  }
});

test("an outlet that leaves sends the comment box standing in it home", () => {
  const outlet = document.createElement("div");
  document.body.append(outlet);
  let restores = 0;
  const composition = surfaceCommands({
    outlet: () => outlet,
    restore: () => void restores++,
  }).composition;
  try {
    releaseOutlet(outlet, composition);
    assert.equal(restores, 1);
    releaseOutlet(document.createElement("div"), composition);
    assert.equal(restores, 1, "a box standing elsewhere stays");
  } finally {
    outlet.remove();
  }
});

test("the thread the user is at follows the seat drawn beside them after they land", async () => {
  // A reading of the thread the user is at through `get` (records/thread/destination.js,
  // `threadHere`) follows which outlet draws each thread and each card it draws: an
  // outlet drawing the thread beside the element the user stands on after focus landed
  // there, and the outlet taken down, while focus stays where it was.
  const seat = await mountSeat("seated-after-landing", surfaceCommands());
  const owner = seat.owner;
  // Where the user stands, beside the widget's thread.
  const spot = document.createElement("button");
  document.body.append(spot);
  const destinations = createThreadDestinations({
    threadIdsAt: (_get, node) => (node === spot ? [thread?.id] : []),
  });
  let thread;
  let here;
  let id;
  const stops = [];
  try {
    spot.focus();
    [thread] = serveThreads(owner.id, [
      { messages: [said("seated-after-landing", owner.id)] },
    ]);
    stops.push(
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
    );
    await turns();
    const drawn = owner.querySelector(".lf-page-thread");
    assert.ok(drawn);
    assert.equal(here, drawn);
    assert.equal(id, thread.id);
    seat.end();
    await turns();
    assert.equal(here, null, "an outlet taken down draws the thread nowhere");
  } finally {
    for (const stop of stops) stop();
    seat.end();
    spot.remove();
    applicationState.adopt(servedState());
  }
});

// An anchor names an id of the page, so a widget on the page takes a comment on itself
// or a row of its own, whatever a message drawn before it holds under the same ids, and
// a widget in a message takes none.
test("composeThread opens on the page widget that asks, or on the one row it draws for a datum, and on nothing else", () => {
  adoptRegistry({
    "lf-owner": { inputs: { rows: { contract: "rows", source: "source" } } },
  });
  const row = (/** @type {string} */ key) =>
    `<p data-lf-projection data-lf-datum="${key}">${key}</p>`;
  document.body.innerHTML =
    `<div class="lf-chrome"><div class="lf-msg-body"><div data-lf-drawing="1">
      <lf-owner id="owner">${row("a")}${row("b")}</lf-owner></div></div></div>` +
    `<main><lf-owner id="owner">${row("a")}${row("twice")}${row("twice")}</lf-owner></main>`;
  const page = document.querySelector("main lf-owner");
  /** @type {any[]} */
  const opened = [];
  const commands = surfaceCommands({
    open: (target) => void opened.push(target),
  });
  const asked = (
    /** @type {string | undefined} */ datum,
    /** @type {any} */ caller = {},
  ) => {
    opened.length = 0;
    const took = composeThread(
      { id: "owner", tag: "lf-owner", scope: { kind: "page" }, ...caller },
      datum,
      commands,
    );
    assert.equal(took, opened.length === 1);
    return opened[0]?.element ?? null;
  };
  try {
    assert.equal(asked(undefined), page);
    assert.equal(asked("a"), page?.querySelector("p"));
    // A datum only the message's copy draws, one drawn twice, a widget with no id, and
    // the message's copy itself.
    const scope = { kind: "message", thread: "t", message: "m", drawing: "1" };
    for (const [datum, caller] of /** @type {const} */ ([
      ["b", {}],
      ["twice", {}],
      [undefined, { id: "" }],
      [undefined, { scope }],
      ["a", { scope }],
    ]))
      assert.equal(asked(datum, caller), null);
  } finally {
    document.body.replaceChildren();
  }
});

// A thread resolved while its reply is being written stays out of the seat's Resolved
// disclosure until the reply is put away, and folds into it then.
test("a resolved thread in a widget's seat folds once its reply is put away", async () => {
  const seat = await mountSeat("fold-owner", surfaceCommands());
  const owner = seat.owner;
  const folded = () =>
    Boolean(owner.querySelector('[data-lf-thread="t1"]')?.closest("details"));
  applicationState.setPhase("ready");
  const [open] = serveThreads(owner.id, [{ messages: [said("t1", owner.id)] }]);
  try {
    await turns();
    beginReplyAt(owner.querySelector("leaf-text"));
    serveThreads(owner.id, [{ messages: [said("t1", owner.id)], resolved: true }]);
    await turns();
    assert.equal(folded(), false, "the reply being written keeps it out");
    dismissReply(open.key);
    await turns();
    assert.equal(folded(), true);
  } finally {
    seat.end();
  }
});

// A route to a resolved thread a widget seats opens the seat's Resolved disclosure to
// show it: the node the seat draws for the thread stands in the closed disclosure, the
// route's reveal opens it (dom/widget-elements.js, `reveal`), and the seat's next draw
// leaves it open.
test("a seat's Resolved disclosure opens for a resolved thread", async () => {
  const seat = await mountSeat("resolved-route-owner", surfaceCommands());
  const owner = seat.owner;
  applicationState.setPhase("ready");
  const [resolved] = serveThreads(owner.id, [
    { messages: [said("t1", owner.id)], resolved: true },
  ]);
  try {
    await turns();
    const fold = owner.querySelector(".lf-resolved-threads");
    assert.ok(fold, "the seat gathers the resolved thread under its disclosure");
    assert.equal(fold.open, false);
    const target = fold.querySelector(`[data-lf-thread="${resolved.id}"]`);
    assert.ok(target, "the thread's node stands in it");
    reveal(target, () => true);
    await turns();
    serveThreads(owner.id, [
      { messages: [said("t1", owner.id, { text: "Seat me again" })], resolved: true },
    ]);
    await turns();
    assert.equal(owner.querySelector(".lf-resolved-threads")?.open, true);
  } finally {
    seat.end();
  }
});

// Held news waits where its growth would be seen, which needs boxes on screen.
const boxesOnScreen = () => {
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  return () => {
    Element.prototype.getBoundingClientRect = realBox;
  };
};

// A thread the seat shows resolved while its reply is being written stays out of the
// Resolved disclosure while the seat holds its reopening back, since the seat, not the
// log, says it stands resolved.
test("a thread a reply is being written in stays open while the seat holds its reopening", async () => {
  const restoreBoxes = boxesOnScreen();
  const seat = await mountSeat("held-fold-owner", surfaceCommands());
  const owner = seat.owner;
  const folded = () =>
    Boolean(owner.querySelector('[data-lf-thread="t1"]')?.closest("details"));
  applicationState.setPhase("ready");
  const [open] = serveThreads(owner.id, [{ messages: [said("t1", owner.id)] }]);
  try {
    await turns();
    beginReplyAt(owner.querySelector("leaf-text"));
    serveThreads(owner.id, [{ messages: [said("t1", owner.id)], resolved: true }]);
    await turns();
    showHeld(open.id);
    await turns();
    assert.equal(folded(), false, "the reply being written keeps it out");
    serveThreads(owner.id, [{ messages: [said("t1", owner.id)] }]);
    await turns();
    assert.ok(owner.querySelector(".lf-thread-news"), "the seat holds the reopening");
    assert.equal(folded(), false, "the thread it shows resolved stays out");
  } finally {
    dismissReply(open.key);
    seat.end();
    restoreBoxes();
  }
});

// A focus Leaf merely restores into a thread, as a closing layer's hand-back or a redraw
// carrying the user back, is no arrival: the news the seat holds stays held until a move
// of the user's brings them there.
test("held news survives an incidental focus return, and shows on an arrival", async () => {
  const restoreBoxes = boxesOnScreen();
  const seat = await mountSeat("held-return-owner", surfaceCommands());
  const owner = seat.owner;
  const first = said("m1", owner.id);
  applicationState.setPhase("ready");
  serveThreads(owner.id, [{ messages: [first] }]);
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  const reply = () => owner.querySelector('[data-lf-message="m2"]');
  try {
    await turns();
    focusDestination(elsewhere, "move");
    serveThreads(owner.id, [
      { messages: [first, said("m2", owner.id, { author: "agent", seq: 2 })] },
    ]);
    await turns();
    assert.equal(reply(), null, "the seat holds the reply back");
    const thread = owner.querySelector(".lf-page-thread");
    focusDestination(thread, "return");
    await turns();
    assert.equal(reply(), null, "a focus Leaf restores shows nothing held");
    assert.ok(
      owner.querySelector(".lf-thread-news"),
      "the notice still says news waits",
    );
    focusDestination(elsewhere, "move");
    focusDestination(thread, "move");
    await turns();
    assert.ok(reply(), "arriving at the thread shows what it held");
  } finally {
    elsewhere.remove();
    seat.end();
    restoreBoxes();
  }
});

// A held reply that shows says how long ago it was said, and keeps saying so as the
// clock moves.
test("a held reply a seat shows says its age as time passes", async () => {
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  const restoreBoxes = boxesOnScreen();
  const seat = await mountSeat("held-owner", surfaceCommands());
  const owner = seat.owner;
  const first = said("m1", owner.id, {
    ts: new Date(now - 3 * 3600_000).toISOString(),
  });
  applicationState.setPhase("ready");
  serveThreads(owner.id, [{ messages: [first] }]);
  const time = () =>
    owner.querySelector('[data-lf-message="m2"] .lf-msg-meta time')?.textContent ??
    null;
  try {
    await turns();
    const reply = said("m2", owner.id, {
      author: "agent",
      seq: 2,
      ts: new Date(now).toISOString(),
    });
    serveThreads(owner.id, [{ messages: [first, reply] }]);
    await turns();
    assert.equal(time(), null, "the seat holds the reply back");
    showHeld(first.id);
    await turns();
    assert.equal(time(), "just now");
    now += 2 * 60_000;
    await getService(Presence).tickClock((message) => {
      throw new Error(message);
    });
    await turns();
    assert.equal(time(), "2m ago");
  } finally {
    seat.end();
    Date.now = realNow;
    restoreBoxes();
  }
});

// What a seat held and then shows is the thread as it stands then, not as it was held.
test("a held reply shown after its words changed shows them as they now stand", async () => {
  const restoreBoxes = boxesOnScreen();
  const seat = await mountSeat("held-change-owner", surfaceCommands());
  const owner = seat.owner;
  const first = said("m1", owner.id);
  const reply = (text) =>
    said("m3", owner.id, { author: "agent", seq: 2, ts: first.ts, text });
  applicationState.setPhase("ready");
  serveThreads(owner.id, [{ messages: [first] }]);
  const words = () =>
    owner.querySelector('[data-lf-message="m3"] .lf-msg-text')?.textContent.trim() ??
    null;
  const notice = () => owner.querySelector(".lf-thread-news");
  try {
    await turns();
    serveThreads(owner.id, [{ messages: [first, reply("Old text")] }]);
    await turns();
    assert.equal(words(), null, "the seat holds the reply back");
    assert.ok(notice(), "its notice says news waits");
    serveThreads(owner.id, [{ messages: [first, reply("New text")] }]);
    showHeld(first.id);
    await turns();
    assert.equal(words(), "New text");
    assert.equal(notice(), null, "nothing stays held");
  } finally {
    seat.end();
    restoreBoxes();
  }
});
