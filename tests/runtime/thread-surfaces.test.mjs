import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";
import {
  composeThread,
  releaseOutlet,
  seatThreads,
} from "/runtime/records/thread/surfaces.js";
import { reveal } from "/runtime/dom/widget-elements.js";
import {
  composerOutlet,
  widgetOutletsAtom,
  seatedIn,
} from "/runtime/records/thread/outlets.js";
import { placeThreads } from "/runtime/records/thread/anchor-placement.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import { readAtom } from "/runtime/base/state-atom.js";
import { surfaceContext } from "/runtime/records/thread/inline.js";
import { readThreadRecords } from "/runtime/state/thread/model.js";
import {
  beginReplyAt,
  dismissReply,
  replySessionsAtom,
} from "/runtime/records/thread/replies.js";
import { showHeld } from "/runtime/records/thread/held-news.js";
import { focusDestination } from "/runtime/dom/focus.js";
import { Presence } from "/runtime/state/presence.js";
import { getService } from "/runtime/base/document-context.js";
import { createStateAtom } from "/runtime/base/state-atom.js";
import {
  applicationState,
  documentStage,
  whenApplicationPresented,
} from "/runtime/state/semantic-state.js";
import { servedState, servedThread } from "../served.mjs";
import { threadStateAtom } from "/runtime/records/thread/state.js";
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
// The thread of one comment about the element `section` names, as the server's reading
// holds it, which the page's reading of its threads then holds.
function publishThread(id, section) {
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: [
                servedThread([said(id, section)], {
                  anchor: { section },
                  seat: section,
                }),
              ],
            },
          },
        },
      },
    }),
  );
  return readAtom(threadStateAtom).collection.threads[0];
}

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
// Every thread drawn in the outlet `offer` names.
const seatedAt = (threads, offer) => new Map(threads.map(({ id }) => [id, offer]));
const seatAll = (threads, seated, commands) =>
  seatThreads({ threads }, seated, null, context, commands);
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

test("the thread the user is at follows each seat drawn beside them after they land", () => {
  // A reading of the thread the user is at through `get` (records/thread/destination.js,
  // `threadHere`) follows which outlet draws each thread and each draw of the outlets:
  // an outlet drawing the thread beside the element the user stands on after focus
  // landed there, the thread drawn again in another outlet, and an outlet taken down and
  // the same place drawn again each move it, while focus stays where it was. An outlet
  // taken down draws its thread nowhere until a draw draws it again, so no route lands
  // on its old node.
  const owner = document.createElement("section");
  owner.id = "seated-after-landing";
  owner.tabIndex = 0;
  document.body.append(owner);
  const thread = publishThread("seated-after-landing", owner.id);
  const commands = surfaceCommands();
  placeOnPage([thread]);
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
  const first = offeredOutlet(owner);
  let second;
  try {
    owner.focus();
    assert.equal(here, null);
    assert.equal(id, thread.id);
    seatAll([thread], seatedAt([thread], first.offer), commands);
    assert.ok(drawnIn(first.outlet));
    assert.equal(here, drawnIn(first.outlet));
    releaseOutlet(first.outlet, commands.composition);
    first.outlet.remove();
    first.withdraw();
    second = offeredOutlet(owner);
    seatAll([thread], seatedAt([thread], second.offer), commands);
    assert.ok(drawnIn(second.outlet));
    assert.equal(here, drawnIn(second.outlet));
    const before = here;
    releaseOutlet(second.outlet, commands.composition);
    assert.equal(
      here,
      null,
      "an outlet taken down draws the thread nowhere until drawn again",
    );
    seatAll([thread], seatedAt([thread], second.offer), commands);
    assert.ok(drawnIn(second.outlet)?.isConnected);
    assert.equal(here, drawnIn(second.outlet));
    assert.notEqual(drawnIn(second.outlet), before, "the draw draws the thread anew");
  } finally {
    for (const stop of stops) stop();
    first.withdraw();
    second?.withdraw();
    owner.remove();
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
  document.body.append(owner);
  const { offer, withdraw } = offeredOutlet(owner);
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
        seatedAt(threads, offer),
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
      withdraw();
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

// A route to a resolved thread a widget seats opens the seat's Resolved disclosure to
// show it: the node the seat draws for the thread stands in the closed disclosure, the
// route's reveal opens it (dom/widget-elements.js, `reveal`), and the seat's next draw
// leaves it open.
test("a seat's Resolved disclosure opens for a resolved thread", async () => {
  const owner = document.createElement("section");
  owner.id = "resolved-route-owner";
  const resolved = threadAbout("t1", owner.id, { resolved: true });
  const collection = createStateAtom({ phase: "ready", threads: [resolved] });
  const { region, end } = seatingRegion("probe-seat-resolved", owner, collection);
  try {
    await region.present();
    await whenApplicationPresented();
    const fold = owner.querySelector(".lf-resolved-threads");
    assert.ok(fold, "the seat gathers the resolved thread under its disclosure");
    assert.equal(fold.open, false);
    const target = fold.querySelector(`[data-lf-thread="${resolved.id}"]`);
    assert.ok(target, "the thread's node stands in it");
    reveal(target, () => true);
    await region.present();
    await whenApplicationPresented();
    assert.equal(owner.querySelector(".lf-resolved-threads")?.open, true);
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

// A focus Leaf merely restores into a thread, as a closing layer's hand-back or a redraw
// carrying the user back, is no arrival: the news the seat holds stays held until a move
// of the user's brings them there.
test("held news survives an incidental focus return, and shows on an arrival", async () => {
  // Held news waits where its growth would be seen, which needs boxes on screen.
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  const owner = document.createElement("section");
  owner.id = "held-return-owner";
  const first = said("m1", owner.id);
  applicationState.setPhase("ready");
  const collection = createStateAtom({
    phase: "ready",
    threads: threadsAbout(owner.id, [first]),
  });
  const { region, end } = seatingRegion("probe-held-return", owner, collection);
  const elsewhere = document.createElement("button");
  document.body.append(elsewhere);
  const reply = () => owner.querySelector('[data-lf-message="m2"]');
  try {
    await region.present();
    await whenApplicationPresented();
    focusDestination(elsewhere, "move");
    collection.set({
      phase: "ready",
      threads: threadsAbout(owner.id, [
        first,
        said("m2", owner.id, { author: "agent", seq: 2 }),
      ]),
    });
    await region.present();
    await whenApplicationPresented();
    await turns();
    assert.equal(reply(), null, "the seat holds the reply back");
    const thread = owner.querySelector(".lf-page-thread");
    focusDestination(thread, "return");
    await turns();
    await whenApplicationPresented();
    assert.equal(reply(), null, "a focus Leaf restores shows nothing held");
    assert.ok(
      owner.querySelector(".lf-thread-news"),
      "the notice still says news waits",
    );
    focusDestination(elsewhere, "move");
    focusDestination(thread, "move");
    await turns();
    await whenApplicationPresented();
    await turns();
    assert.ok(reply(), "arriving at the thread shows what it held");
  } finally {
    elsewhere.remove();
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
