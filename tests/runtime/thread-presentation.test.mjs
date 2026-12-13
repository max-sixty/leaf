import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";

import { Atom } from "/vendor/effect-ui.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { setAnchoringReady } from "/runtime/readings/anchor-resolution.js";
import {
  applicationState,
  attachApplicationPresentation,
  documentStage,
  whenApplicationPresented,
  widgetRegion,
} from "/runtime/state/semantic-state.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";
import { createThreadPresentation } from "/runtime/records/thread/presentation.js";
import { widgetOutletsAtom } from "/runtime/records/thread/outlets.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { showHeld } from "/runtime/records/thread/held-news.js";
import { beginReplyAt, dismissReply } from "/runtime/records/thread/replies.js";
import { threadNamed, threadStateAtom } from "/runtime/records/thread/state.js";
import {
  clearDraft,
  commentContext,
  replyContext,
  saveDraft,
} from "/runtime/records/drafts.js";
import { servedState, servedThread } from "../served.mjs";

// A widget in a thread's message, which a test draws where it needs one.
const SLOW = "slow-panel-widget";
applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {},
  authored: new Map(),
  descriptors: new Map([
    [
      SLOW,
      { id: SLOW, document: { kind: "thread", id: "elsewhere" }, declaration: {} },
    ],
  ]),
});
setAnchoringReady(true);

// Each reading the server sends is newer than the last.
let taken = 0;
const serve = (threads) =>
  applicationState.adopt(
    servedState({ taken: ++taken, browser: { views: { 1: { thread: { threads } } } } }),
  );

const said = (id, section, { author = "user", seq = 1, text = "Seat me" } = {}) => ({
  id,
  seq,
  kind: author === "user" ? "comment" : "reply",
  author,
  text,
  ts: "2026-03-01T12:00:00Z",
  ...(seq === 1 ? { anchor: { section } } : {}),
});
// The thread of `messages` about the element `section` names, which a seat there draws.
const threadOf = (section, messages, { resolved = false } = {}) =>
  servedThread(messages, {
    anchor: { section },
    seat: section,
    ...(resolved
      ? { resolved: { id: "closed", kind: "resolve", author: "user" } }
      : {}),
  });

const wireInput = () =>
  Object.assign(() => {}, {
    value: () => "",
    button: () => null,
    load() {},
    closed: () => false,
    cancelDictation() {},
    writingAtom: Atom.make(false),
  });
// What a view of a thread asks of the page, as the runtime hands it.
const surfaceView = {
  composition: {
    active: () => null,
    outlet: () => null,
    node: () => null,
    open: () => {},
    seat: () => false,
    restore() {},
    finishPlacement() {},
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
};

// The page's thread presenter with every capability but the ones a test watches
// standing still: `passes` counts the passes that began, and `returns` the times a
// pass, once drawn, asked the primary reader to give its last-resort threads back.
function threadPresenter({
  readDraft = () => CLOSED_DRAFT,
  finishPlacement,
  marginCommitted = () => Promise.resolve(),
} = {}) {
  const counts = { passes: 0, returns: 0 };
  const presenter = createThreadPresentation({
    surfaceView: {
      ...surfaceView,
      composition: {
        ...surfaceView.composition,
        ...(finishPlacement && { finishPlacement }),
      },
    },
    anchorPaint: { paint() {} },
    anchorControls: { render() {}, withholdVisualActions() {} },
    drawingPaint: { paint() {} },
    pageGeometry: { pageShifted() {} },
    readDraft,
    activeActionAnchor: () => null,
    openThread: async () => null,
    continueThread: async () => null,
    returnToPage: async () => {
      counts.returns++;
    },
    threadAt: () => null,
    travellingTo: () => false,
    marginCommitted,
    read: {
      begin() {
        counts.passes++;
      },
      present() {},
      abort() {},
    },
  });
  return { presenter, counts };
}
const CLOSED_DRAFT = Object.freeze({
  open: false,
  anchor: null,
  about: null,
  drawing: null,
});

// A widget's outlet for the threads about it, in an element the page holds, drawn and
// offered as `ThreadCards` draws and offers one.
function seatOn(id) {
  const owner = document.createElement("section");
  owner.id = id;
  const outlet = document.createElement("div");
  outlet.id = `${id}-outlet`;
  outlet.toggleAttribute("data-lf-thread-surface", true);
  owner.append(outlet);
  document.body.append(owner);
  const offers = (offers) =>
    documentRuntime.registry.set(widgetOutletsAtom(id), { seat: "seat", offers });
  offers([{ outlet: outlet.id, datum: null, hold: null }]);
  return {
    owner,
    end() {
      offers([]);
      owner.remove();
    },
  };
}
// Whether `promise` has settled once the tasks queued now have run.
const settledNow = async (promise) => {
  let settled = false;
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await turns();
  return settled;
};
const turns = async (count = 10) => {
  for (let turn = 0; turn < count; turn++)
    await new Promise((resolve) => globalThis.setImmediate(resolve));
};

// Held news waits where its growth would be seen, which needs boxes on screen.
function boxesOnScreen(t) {
  const real = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 100, width: 500, height: 200 });
  t.after(() => {
    Element.prototype.getBoundingClientRect = real;
  });
}

// What the user asks to see in a seat on the page shows once the seats have drawn it,
// while a widget of a message the primary reader draws is still being prepared: the
// presentation waits for that widget after every surface has drawn.
test("held news a page seat shows waits for no widget the primary reader holds", async (t) => {
  boxesOnScreen(t);
  applicationState.setPhase("ready");
  const page = seatOn("presentation-seat");
  const first = said("c3m1", page.owner.id);
  const elsewhere = threadOf("presentation-elsewhere", [said("elsewhere", "nowhere")]);
  serve([threadOf(page.owner.id, [first]), elsewhere]);
  const { presenter } = threadPresenter();
  // The primary reader draws another thread, whose message holds a widget.
  const panel = document.createElement("aside");
  const outlet = document.createElement("div");
  outlet.id = "presentation-panel-outlet";
  const widget = document.createElement("div");
  widget.id = SLOW;
  panel.append(outlet, widget);
  document.body.append(panel);
  const reader = presenter.registerChromeThreadPresentation(panel, {
    parts: (get) => {
      const shown = threadNamed("elsewhere", get(threadStateAtom));
      return shown
        ? [{ outlet: outlet.id, part: "thread", thread: shown.key, message: null }]
        : [];
    },
    reveal: () => false,
    yielded: () => null,
  });
  // The widget is prepared, then prepared again later.
  const preparing = attachApplicationPresentation(widgetRegion(SLOW));
  preparing.present().resolve();
  t.after(() => {
    preparing.disconnect();
    reader.unregister();
    panel.remove();
    page.end();
  });
  await presenter.present();
  assert.ok(page.owner.querySelector('[data-lf-message="c3m1"]'), "the seat draws");
  assert.ok(panel.querySelector('[data-lf-thread="elsewhere"]'), "the panel draws");
  // The widget is prepared again, which takes a while, as the agent replies in the
  // seat's thread.
  const preparation = preparing.present();
  t.after(() => preparation.resolve());
  const reply = said("c3m2", page.owner.id, { author: "agent", seq: 2 });
  serve([threadOf(page.owner.id, [first, reply]), elsewhere]);
  await turns();
  const drawn = () => Boolean(page.owner.querySelector('[data-lf-message="c3m2"]'));
  assert.ok(page.owner.querySelector(".lf-thread-news"), "the seat says news waits");
  assert.equal(drawn(), false, "the seat holds the reply back");
  const shown = showHeld(first.id);
  assert.ok(shown, "the seat holds news of the thread");
  await shown;
  assert.equal(drawn(), true);
  // The thread's presentation still stands until the widget is prepared.
  const presented = whenApplicationPresented();
  assert.equal(await settledNow(presented), false);
  preparation.resolve();
  assert.equal(await settledNow(presented), true);
});

// A seat reads the replies being written in the presenter's reading, and no draw writes
// anything that reading holds: a thread resolved while its reply is written in a seat
// stays open there in the one pass its settlement claims.
test("a thread resolved while its reply is written in a seat is drawn in one pass", async (t) => {
  applicationState.setPhase("ready");
  const page = seatOn("self-write-seat");
  const root = said("sw1", page.owner.id);
  serve([threadOf(page.owner.id, [root])]);
  const { key } = threadNamed(root.id, readAtom(threadStateAtom));
  const { presenter, counts } = threadPresenter();
  const folded = () =>
    Boolean(page.owner.querySelector('[data-lf-thread="sw1"]')?.closest("details"));
  t.after(() => {
    dismissReply(key);
    page.end();
  });
  await presenter.present();
  beginReplyAt(page.owner.querySelector("leaf-text"));
  await turns();
  const passes = counts.passes;
  serve([threadOf(page.owner.id, [root], { resolved: true })]);
  await turns();
  assert.equal(counts.passes - passes, 1);
  assert.equal(folded(), false, "the reply being written keeps it open");
});

// Only a seat showing a thread resolved reads the replies being written, so a reply
// begun or put away in an open thread claims no pass, and one put away in a resolved
// thread the seat keeps open claims one, which folds it.
test("a reply begun or put away claims a thread pass only in a resolved thread", async (t) => {
  applicationState.setPhase("ready");
  const page = seatOn("session-seat");
  const root = said("ss1", page.owner.id);
  serve([threadOf(page.owner.id, [root])]);
  const { key } = threadNamed(root.id, readAtom(threadStateAtom));
  const { presenter, counts } = threadPresenter();
  const folded = () =>
    Boolean(page.owner.querySelector('[data-lf-thread="ss1"]')?.closest("details"));
  const begin = () => beginReplyAt(page.owner.querySelector("leaf-text"));
  t.after(() => {
    dismissReply(key);
    page.end();
  });
  await presenter.present();
  await turns();
  const passes = counts.passes;
  begin();
  await turns();
  assert.equal(counts.passes - passes, 0, "a reply begun in an open thread");
  dismissReply(key);
  await turns();
  assert.equal(counts.passes - passes, 0, "a reply put away in an open thread");
  begin();
  await turns();
  serve([threadOf(page.owner.id, [root], { resolved: true })]);
  await turns();
  assert.equal(counts.passes - passes, 1);
  assert.equal(folded(), false, "the reply being written keeps it open");
  dismissReply(key);
  await turns();
  assert.equal(counts.passes - passes, 2);
  assert.equal(folded(), true);
});

// Placement places the saved comment drafts, so a reply's words, which are about no
// place, claim no pass as they start being saved, and a comment's on a passage does.
test("a reply's saved words claim no thread pass, and a comment draft's do", async (t) => {
  applicationState.setPhase("ready");
  const page = seatOn("saved-words-seat");
  const root = said("sv1", page.owner.id);
  serve([threadOf(page.owner.id, [root])]);
  const { key } = threadNamed(root.id, readAtom(threadStateAtom));
  const { presenter, counts } = threadPresenter();
  const reply = replyContext(key);
  const comment = commentContext("saved-words");
  t.after(() => {
    clearDraft(reply);
    clearDraft(comment);
    page.end();
  });
  await presenter.present();
  await turns();
  const passes = counts.passes;
  saveDraft(reply, "A reply being written");
  await turns();
  assert.equal(counts.passes - passes, 0);
  const anchor = { section: page.owner.id };
  saveDraft(comment, "A comment being written", { anchor });
  await turns();
  assert.equal(counts.passes - passes, 1);
  // The page's ink draws the comment's drawing, so another tab's stroke on it, or its
  // removal, claims a pass too.
  const stroke = (x) => ({
    target: "element",
    strokes: [
      [
        [x, 0],
        [x, 1],
      ],
    ],
  });
  saveDraft(comment, "A comment being written", { anchor, drawing: stroke(0) });
  await turns();
  assert.equal(counts.passes - passes, 2);
  saveDraft(comment, "A comment being written", { anchor, drawing: null });
  await turns();
  assert.equal(counts.passes - passes, 3);
});

// Continuity and the last-resort return follow the pass that drew last: a pass that a
// write in its own commit superseded leaves both to the pass that supersedes it.
test("a pass superseded by a write in its own commit leaves continuity to the next", async (t) => {
  applicationState.setPhase("ready");
  const page = seatOn("superseded-seat");
  serve([threadOf(page.owner.id, [said("ss1", page.owner.id)])]);
  const draft = createStateAtom(CLOSED_DRAFT);
  let written = false;
  const { presenter, counts } = threadPresenter({
    readDraft: (get) => get(draft.atom),
    // The first commit writes what the reading holds, as a draw's write would.
    finishPlacement() {
      if (written) return;
      written = true;
      draft.set({ ...CLOSED_DRAFT, about: "written in the commit" });
    },
  });
  t.after(() => page.end());
  await presenter.present();
  await turns();
  assert.deepEqual(counts, { passes: 2, returns: 1 });
});

// A pass superseded while it waits for the margin to commit what it moved ends there,
// and only the pass that supersedes it carries the user on and gives threads back.
test("a pass superseded while the margin commits leaves continuity to the next", async (t) => {
  applicationState.setPhase("ready");
  const page = seatOn("margin-wait-seat");
  serve([threadOf(page.owner.id, [said("mw1", page.owner.id)])]);
  const margins = [];
  let ended = false;
  const { presenter, counts } = threadPresenter({
    marginCommitted: () => {
      // The presenter outlives the test, and its later passes wait on nothing.
      if (ended) return Promise.resolve();
      const committed = Promise.withResolvers();
      margins.push(committed);
      return committed.promise;
    },
  });
  t.after(() => {
    ended = true;
    page.end();
  });
  void presenter.present();
  await turns();
  assert.equal(margins.length, 1);
  void presenter.present();
  await turns();
  assert.equal(margins.length, 2);
  for (const committed of margins) committed.resolve();
  await turns();
  assert.deepEqual(counts, { passes: 2, returns: 1 });
});

// A route to a message a seat holds back waits for the seat to draw it, which a failing
// stage elsewhere in the page's presentation neither delays nor fails.
test("a route to a held message lands though another stage fails meanwhile", async (t) => {
  boxesOnScreen(t);
  applicationState.setPhase("ready");
  const page = seatOn("route-seat");
  const first = said("rt1", page.owner.id);
  serve([threadOf(page.owner.id, [first])]);
  const { presenter } = threadPresenter();
  let failing = false;
  const sibling = documentStage({
    region: "probe-failing-sibling",
    reading: () => ({}),
    paint: () => {
      if (failing) throw new Error("another stage failed");
    },
  });
  const destinations = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => null,
    scrollToThread: async () => true,
    revealThread: async () => true,
    arrive: async () => true,
  });
  t.after(() => {
    sibling.disconnect();
    page.end();
  });
  await presenter.present();
  const reply = said("rt2", page.owner.id, { author: "agent", seq: 2 });
  serve([threadOf(page.owner.id, [first, reply])]);
  await turns();
  assert.equal(page.owner.querySelector('[data-lf-message="rt2"]'), null);
  failing = true;
  void sibling.present().catch(() => {});
  const landed = await destinations.openPageThread("rt2", {
    part: "message",
    focus: false,
    travel: false,
  });
  assert.equal(landed, page.owner.querySelector('[data-lf-message="rt2"]'));
  assert.ok(landed);
});

test("a navigation step to an undrawn thread target defers preview.open until scrollToThread reveals it", async (t) => {
  const host = document.createElement("div");
  host.style.display = "none";
  document.body.append(host);
  t.after(() => host.remove());
  const order = [];
  const destinations = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => ({ place: host }),
    preview: {
      open: () => {
        order.push("open");
        return { presented: Promise.resolve(true) };
      },
      focusTarget: () => host,
    },
    scrollToThread: async (_id, options) => {
      order.push("scrollToThread:before-open");
      host.style.display = "";
      const opened = options?.open?.();
      assert.ok(opened);
      order.push("scrollToThread:after-open");
      return true;
    },
    revealThread: async () => true,
    arrive: async () => true,
  });
  const landed = await destinations.openPageThread("t-hidden", {
    focus: false,
    history: false,
  });
  assert.equal(landed, host);
  assert.deepEqual(order, [
    "scrollToThread:before-open",
    "open",
    "scrollToThread:after-open",
  ]);
});

test("a superseded navigation step to an undrawn thread target does not fall back to the primary reader", async (t) => {
  const host = document.createElement("div");
  host.id = "superseded-host";
  host.style.display = "none";
  document.body.append(host);
  const panel = document.createElement("aside");
  document.body.append(panel);
  t.after(() => {
    host.remove();
    panel.remove();
  });
  serve([threadOf(host.id, [said("s1", host.id)])]);
  let live = true;
  const intent = Object.assign(() => live, {
    available: () => live,
    handoff: (move) => {
      if (!live) return false;
      move();
      return true;
    },
  });
  const primaryRequests = [];
  const primary = {
    owner: panel,
    open: (_key, request) => {
      primaryRequests.push(request.last);
      return false;
    },
    reader: {
      update: () => Promise.resolve(),
      destination: () => null,
      ownsDestination: () => false,
    },
  };
  let travelled = 0;
  const destinations = createThreadDestinations({
    threadIdsAt: () => [],
    placedAt: () => ({ place: host }),
    primaryPresentation: () => primary,
    preview: {
      open: () => ({ presented: Promise.resolve(true) }),
      focusTarget: () => host,
    },
    scrollToThread: async () => {
      travelled += 1;
      // Simulate a later gesture superseding the walk before `open` runs.
      live = false;
      return false;
    },
    revealThread: async () => true,
    arrive: async () => true,
  });
  const landed = await destinations.openPageThread("s1", {
    history: false,
    intent,
  });
  assert.equal(landed, null);
  assert.equal(travelled, 1);
  assert.deepEqual(primaryRequests, [false]);
});
