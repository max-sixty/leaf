import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import {
  boxesOnScreen,
  mountSeat,
  said,
  servedThreadAbout,
  turns,
} from "./seated-threads.mjs";

import { readAtom } from "/runtime/base/state-atom.js";
import { pageScriptsRan } from "/runtime/state/page-source.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { createThreadDestinations } from "/runtime/records/thread/destination.js";
import { threadRouter } from "./thread-router.mjs";
import { createThreadPresentation } from "/runtime/records/thread/presentation.js";
import { beginReplyAt, dismissReply } from "/runtime/records/thread/replies.js";
import { threadNamed, threadStateAtom } from "/runtime/records/thread/state.js";
import {
  clearDraft,
  commentContext,
  replyContext,
  saveDraft,
} from "/runtime/records/drafts.js";
import { servedState } from "../served.mjs";
import {
  placedThread,
  savedDraftPlace,
} from "/runtime/records/thread/anchor-placement.js";

applicationState.identify(1);
pageScriptsRan.set(true);

// Each reading the server sends is newer than the last.
let taken = 0;
const serve = (threads) =>
  applicationState.adopt(
    servedState({ taken: ++taken, browser: { views: { 1: { thread: { threads } } } } }),
  );

// What a view of a thread asks of the page, as the runtime hands it.
const surfaceView = {
  composition: {
    active: () => null,
    outlet: () => null,
    open: () => {},
  },
  read: {
    observeMessage: () => () => {},
    observeFeedback: () => () => {},
    observeSummary: () => () => {},
  },
  reply: {},
  reaction: {},
  placedAt: () => null,
  invalidate() {},
  reveal() {},
};

// The page's thread presenter with every capability standing still.
// A presenter whose readers take the primary's place in a thread opening of their own.
function threadPresenter() {
  const { attachPrimary } = createThreadDestinations({ threadIdsAt: () => [] });
  return { presenter: createThreadPresentation({ surfaceView, attachPrimary }) };
}

// A page widget `id` whose view draws an outlet for the threads about it
// (`ThreadCards`), mounted on the page once it offers that outlet.
const seatOn = async (id) => {
  const seat = await mountSeat(id, surfaceView);
  await turns();
  return seat;
};
// A seat reads the replies being written itself (inline.js), so a thread resolved while
// its reply is written stays open there, and folds as the reply is put away.
test("a thread resolved while its reply is written in a seat stays open, and folds as the reply is put away", async (t) => {
  applicationState.setPhase("ready");
  const page = await seatOn("session-seat");
  const root = said("ss1", page.owner.id);
  serve([servedThreadAbout(page.owner.id, [root])]);
  const { key } = threadNamed(root.id, readAtom(threadStateAtom));
  const folded = () =>
    Boolean(page.owner.querySelector('[data-lf-thread="ss1"]')?.closest("details"));
  const begin = () => beginReplyAt(page.owner.querySelector("leaf-text"));
  t.after(() => {
    dismissReply(key);
    page.end();
  });
  await turns();
  begin();
  await turns();
  dismissReply(key);
  await turns();
  begin();
  await turns();
  serve([servedThreadAbout(page.owner.id, [root], { resolved: true })]);
  await turns();
  assert.equal(folded(), false, "the reply being written keeps it open");
  dismissReply(key);
  await turns();
  assert.equal(folded(), true);
});

// Placement places the saved comment drafts, so a reply's words, which are about no
// place, place nothing again as they start being saved, and a comment's on a passage
// places it, in the task that saved it, as one from another tab does. Each placement
// stands each anchor anew, so a placement standing as it was is one nothing placed again.
test("a reply's saved words place nothing again, a comment draft's are placed, and its drawing places nothing", async (t) => {
  applicationState.setPhase("ready");
  const page = await seatOn("saved-words-seat");
  const root = said("sv1", page.owner.id);
  serve([servedThreadAbout(page.owner.id, [root])]);
  const { key } = threadNamed(root.id, readAtom(threadStateAtom));
  const reply = replyContext(key);
  const comment = commentContext("saved-words");
  t.after(() => {
    clearDraft(reply);
    clearDraft(comment);
    page.end();
  });
  await turns();
  const thread = placedThread(readAtom, root.id);
  assert.ok(thread, "the thread is placed");
  saveDraft(reply, "A reply being written");
  await turns();
  assert.equal(placedThread(readAtom, root.id), thread, "a reply's words");
  const anchor = { element: page.owner.id };
  saveDraft(comment, "A comment being written", { anchor });
  await Promise.resolve();
  const saved = savedDraftPlace(readAtom, comment);
  assert.equal(saved?.place, page.owner, "a comment's words on a passage");
  // The page's ink follows the comment's drawing itself (drawing-ink.js), so another
  // tab's stroke on it, or its removal, moves nothing placement reads.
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
  assert.equal(savedDraftPlace(readAtom, comment), saved, "a stroke on the comment");
  saveDraft(comment, "A comment being written", { anchor, drawing: null });
  await turns();
  assert.equal(savedDraftPlace(readAtom, comment), saved, "the stroke taken off");
});

// A route to a message a seat holds back waits for the seat to draw it.
test("a route to a held message lands once the seat draws it", async (t) => {
  boxesOnScreen(t);
  applicationState.setPhase("ready");
  const page = await seatOn("route-seat");
  const first = said("rt1", page.owner.id);
  serve([servedThreadAbout(page.owner.id, [first])]);
  const destinations = threadRouter(
    { placedAt: () => null },
    {
      scrollToThread: async () => true,
      revealThread: async () => true,
      arrive: async () => true,
    },
  );
  t.after(() => destinations.end());
  t.after(() => page.end());
  await turns();
  const reply = said("rt2", page.owner.id, { author: "agent", seq: 2 });
  serve([servedThreadAbout(page.owner.id, [first, reply])]);
  await turns();
  assert.equal(page.owner.querySelector('[data-lf-message="rt2"]'), null);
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
  const destinations = threadRouter(
    { placedAt: () => ({ place: host }) },
    {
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
    },
  );
  t.after(() => destinations.end());
  destinations.supplyCard({
    open: () => {
      order.push("open");
      return { presented: Promise.resolve(true) };
    },
    focusTarget: () => host,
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
  serve([servedThreadAbout(host.id, [said("s1", host.id)])]);
  let live = true;
  const intent = Object.assign(() => live, {
    available: () => live,
    handoff: (move) => {
      if (!live) return false;
      move();
      return true;
    },
  });
  // A primary that takes no thread about a passage by its own choice, as the floating
  // panel under the cards choice.
  const primaryRequests = [];
  const primary = {
    owner: panel,
    takes: () => false,
    open: (key) => {
      primaryRequests.push(key);
    },
    reader: {
      update: () => Promise.resolve(),
      destination: () => null,
      ownsDestination: () => false,
    },
  };
  let travelled = 0;
  const destinations = threadRouter(
    { placedAt: () => ({ place: host }) },
    {
      scrollToThread: async () => {
      travelled += 1;
      // Simulate a later gesture superseding the walk before `open` runs.
      live = false;
      return false;
    },
      revealThread: async () => true,
      arrive: async () => true,
    },
  );
  t.after(() => destinations.end());
  destinations.attachPrimary(primary);
  destinations.supplyCard({
    open: () => ({ presented: Promise.resolve(true) }),
    focusTarget: () => host,
  });
  const landed = await destinations.openPageThread("s1", {
    history: false,
    intent,
  });
  assert.equal(landed, null);
  assert.equal(travelled, 1);
  assert.deepEqual(primaryRequests, []);
});

// A package's reader replaced in one script, as a revision replaces its owner, hands the
// place to the next with the chrome's reader never drawing between; one that leaves with
// no replacement gives the place back to the chrome's once that script ends.
test("a package's reader replaced in one script keeps the chrome's from drawing between", async (t) => {
  const { presenter } = threadPresenter();
  const panel = document.createElement("aside");
  document.body.append(panel);
  const spec = { parts: () => [], reveal: () => false };
  const chrome = presenter.registerChromeThreadPresentation(panel, {
    reveal: () => false,
    yielded: () => null,
  });
  const first = presenter.registerThreadPresentation(
    document.createElement("div"),
    spec,
  );
  t.after(() => {
    chrome.unregister();
    panel.remove();
  });
  assert.equal(chrome.primary, false);
  first.unregister();
  const second = presenter.registerThreadPresentation(
    document.createElement("div"),
    spec,
  );
  assert.equal(chrome.primary, false, "the chrome's reader stands in no gap");
  await turns();
  assert.equal(chrome.primary, false);
  assert.equal(second.primary, true);
  second.unregister();
  assert.equal(
    chrome.primary,
    false,
    "the chrome's reader waits for the script to end",
  );
  await turns();
  assert.equal(chrome.primary, true, "then takes the place back");
});
