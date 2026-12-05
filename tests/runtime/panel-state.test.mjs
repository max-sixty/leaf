/* Pure state machine and document-scoped Effect Atom store for the floating panel
   (`panel/panel-state.ts`, `panel/panel-thread-controller.ts`): route transitions,
   openingId invariants, nomination keys, trailAtom selectivity, and synchronous
   presentation superseding. */
import assert from "node:assert/strict";
import test from "node:test";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { createBoxMotionController } from "/runtime/panel/box-motion-controller.js";
import { createOpening } from "/runtime/panel/panel-routes.js";
import {
  INITIAL_PANEL_STATE,
  createPanelStore,
  panelNominationKey,
  panelNominationStamp,
  reducePanel,
} from "/runtime/panel/panel-state.js";
import { createPanelThreadController } from "/runtime/panel/panel-thread-controller.js";
import { FloatingPanelView } from "/runtime/panel/panel-view.js";
import { mountChrome } from "/runtime/readings/effect-root.js";

const err = (id) => ({
  id,
  message: `Error ${id}`,
  at: 1000,
  revision: 1,
  stack: "",
});

test("Open pushes over allowed parents preserving parent identity, or uses pathToRoute", () => {
  const menu = { view: "menu" };
  const s1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "Open", route: menu });
  assert.deepEqual(s1.trail, [menu]);
  assert.equal(s1.openingId, 2);

  // Versions opens over menu, preserving the exact `menu` route reference for `places.get(parent)`.
  const versions = { view: "versions" };
  const s2 = reducePanel(s1, { _tag: "Open", route: versions });
  assert.equal(s2.trail.length, 2);
  assert.equal(s2.trail[0], menu);
  assert.equal(s2.trail[1], versions);
  assert.equal(s2.openingId, 3);

  // Opening a thread from Versions (which is not in thread's `over`) builds `pathToRoute(thread)` -> [threads, thread].
  const thread = { view: "thread", thread: "t-1" };
  const s3 = reducePanel(s2, { _tag: "Open", route: thread });
  assert.deepEqual(s3.trail, [{ view: "threads" }, thread]);
  assert.equal(s3.openingId, 4);

  // Opening another thread from queue preserves the exact queue parent route.
  const queue = { view: "queue" };
  const q1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "Open", route: queue });
  const q2 = reducePanel(q1, { _tag: "Open", route: thread });
  assert.equal(q2.trail[0], queue);
  assert.equal(q2.trail[1], thread);
});

test("Open with replace swaps top route, preserves parent, and normalizes single-level nested routes", () => {
  const threads = { view: "threads" };
  const s1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "Open", route: threads });
  const s2 = reducePanel(s1, {
    _tag: "Open",
    route: { view: "thread", thread: "t-1" },
  });
  // Replacing thread t-1 with t-2 keeps the exact `threads` parent and advances openingId.
  const t2 = { view: "thread", thread: "t-2" };
  const s3 = reducePanel(s2, { _tag: "Open", route: t2, replace: true });
  assert.equal(s3.trail[0], threads);
  assert.equal(s3.trail[1], t2);
  assert.equal(s3.openingId, s2.openingId + 1);

  // Replacing single-level menu with versions still applies `pathToRoute(versions)` -> [menu, versions].
  const m1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "menu" },
  });
  const m2 = reducePanel(m1, {
    _tag: "Open",
    route: { view: "versions" },
    replace: true,
  });
  assert.deepEqual(m2.trail, [{ view: "menu" }, { view: "versions" }]);

  // Replacing top with the same route key does not advance openingId.
  const q1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "queue" },
  });
  const q2 = reducePanel(q1, { _tag: "Open", route: { view: "queue" }, replace: true });
  assert.equal(q2.openingId, q1.openingId);
});

test("ReplaceErrors updates open errors list in place without advancing openingId or changing parent", () => {
  const menu = { view: "menu" };
  const s1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "Open", route: menu });
  const s2 = reducePanel(s1, {
    _tag: "Open",
    route: { view: "errors", errors: [err(1), err(2)] },
  });
  const s3 = reducePanel(s2, { _tag: "ReplaceErrors", id: 1 });
  assert.equal(s3.trail[0], menu);
  assert.equal(s3.openingId, s2.openingId);
  assert.deepEqual(s3.trail[1].errors, [err(2)]);

  const s4 = reducePanel(s3, { _tag: "ReplaceErrors", id: null });
  assert.equal(s4.openingId, s2.openingId);
  assert.deepEqual(s4.trail[1].errors, []);

  // No-op when errors is not on top.
  assert.equal(reducePanel(s1, { _tag: "ReplaceErrors", id: 1 }), s1);
});

test("Back, Close, ClearRow, and SetRest enforce searching, expand, unfolded, and empty-trail identity invariants", () => {
  const threads = { view: "threads" };
  let s = reducePanel(INITIAL_PANEL_STATE, { _tag: "Open", route: threads });
  s = reducePanel(s, { _tag: "OpenThreadsSearch" });
  s = reducePanel(s, { _tag: "SetQuery", query: "hello" });
  s = reducePanel(s, { _tag: "ToggleFoldGroup", key: "resolved" });
  s = reducePanel(s, { _tag: "Open", route: { view: "thread", thread: "t-1" } });
  s = reducePanel(s, { _tag: "ToggleExpand" });
  assert.equal(s.searching, true);
  assert.equal(s.threadExpanded, true);
  assert.equal(s.unfolded.has("resolved"), true);

  // Back from thread over Threads keeps searching and parent identity.
  const backToThreads = reducePanel(s, { _tag: "Back" });
  assert.equal(backToThreads.trail[0], threads);
  assert.equal(backToThreads.searching, true);
  assert.equal(backToThreads.threadExpanded, true);

  // Back from Threads empties trail and clears searching and threadExpanded.
  const backEmpty = reducePanel(backToThreads, { _tag: "Back" });
  assert.equal(backEmpty.trail.length, 0);
  assert.equal(backEmpty.searching, false);
  assert.equal(backEmpty.threadExpanded, false);

  // No-op Back/Close/ClearRow on an already-empty trail preserves the exact trail reference.
  assert.equal(reducePanel(backEmpty, { _tag: "Back" }), backEmpty);
  const closedAgain = reducePanel(backEmpty, { _tag: "Close" });
  assert.equal(closedAgain.trail, backEmpty.trail);
  assert.equal(closedAgain.unfolded.size, 0);
  assert.equal(closedAgain.openingId, backEmpty.openingId);
  assert.equal(reducePanel(closedAgain, { _tag: "Close" }), closedAgain);
  assert.equal(reducePanel(closedAgain, { _tag: "ClearRow" }), closedAgain);

  // ClearRow preserves unfolded, while Close clears unfolded.
  let openState = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "queue" },
  });
  openState = reducePanel(openState, { _tag: "UnfoldGroup", key: "done:you" });
  const cleared = reducePanel(openState, { _tag: "ClearRow" });
  assert.equal(cleared.trail.length, 0);
  assert.equal(cleared.unfolded.has("done:you"), true);

  // Opening a non-threads view clears searching; group routes distinguish groups in openingId.
  const leavingThreads = reducePanel(s, { _tag: "Open", route: { view: "menu" } });
  assert.equal(leavingThreads.searching, false);
  const gNav = reducePanel(leavingThreads, {
    _tag: "Open",
    route: { view: "group", group: { name: "navigate", label: "Navigate" } },
  });
  const gAnn = reducePanel(gNav, {
    _tag: "Open",
    route: { view: "group", group: { name: "annotate", label: "Annotations" } },
    replace: true,
  });
  assert.equal(gAnn.openingId, gNav.openingId + 1);

  // SetRest empties a non-empty trail, clears searching/threadExpanded, keeps unfolded,
  // clears fieldExpanded only for "mark", and preserves empty-trail identity.
  let openExpanded = reducePanel(s, { _tag: "ToggleExpand" });
  openExpanded = reducePanel(openExpanded, { _tag: "SetRest", rest: "row" });
  assert.equal(openExpanded.trail.length, 0);
  assert.equal(openExpanded.searching, false);
  assert.equal(openExpanded.threadExpanded, false);
  assert.equal(openExpanded.unfolded.has("resolved"), true);
  assert.equal(
    reducePanel(openExpanded, { _tag: "SetRest", rest: "row" }).trail,
    openExpanded.trail,
  );

  const expandedField = reducePanel(INITIAL_PANEL_STATE, { _tag: "ToggleExpand" });
  assert.equal(expandedField.fieldExpanded, true);
  assert.equal(
    reducePanel(expandedField, { _tag: "SetRest", rest: "row" }).fieldExpanded,
    true,
  );
  assert.equal(
    reducePanel(expandedField, { _tag: "SetRest", rest: "mark" }).fieldExpanded,
    false,
  );
  const clearedField = reducePanel(expandedField, { _tag: "ClearFieldExpanded" });
  assert.equal(clearedField.fieldExpanded, false);
  assert.equal(reducePanel(clearedField, { _tag: "ClearFieldExpanded" }), clearedField);
});

test("unfolded allocates a fresh Set on change and UnfoldGroup / SelectQueueTab / OpenThreadsSearch are idempotent", () => {
  const s1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "UnfoldGroup", key: "resolved" });
  assert.notEqual(s1.unfolded, INITIAL_PANEL_STATE.unfolded);
  assert.equal(s1.unfolded.has("resolved"), true);
  assert.equal(reducePanel(s1, { _tag: "UnfoldGroup", key: "resolved" }), s1);

  const s2 = reducePanel(s1, { _tag: "ToggleFoldGroup", key: "resolved" });
  assert.notEqual(s2.unfolded, s1.unfolded);
  assert.equal(s2.unfolded.has("resolved"), false);

  const q1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "SelectQueueTab", tab: "agent" });
  assert.equal(q1.queueTab, "agent");
  assert.equal(reducePanel(q1, { _tag: "SelectQueueTab", tab: "agent" }), q1);

  const t1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "OpenThreadsSearch" });
  const t2 = reducePanel(t1, { _tag: "SetQuery", query: "abc" });
  // Re-opening threads search while already searching keeps existing query.
  assert.equal(reducePanel(t2, { _tag: "OpenThreadsSearch" }), t2);
  const t3 = reducePanel(t2, { _tag: "CloseThreadsSearch" });
  assert.equal(t3.searching, false);
  assert.equal(t3.query, "");
  assert.equal(reducePanel(t3, { _tag: "CloseThreadsSearch" }), t3);
});

test("queryEdit advances on each change to the query, including a change back to earlier words", () => {
  assert.equal(INITIAL_PANEL_STATE.queryEdit, 0);
  const opened = reducePanel(INITIAL_PANEL_STATE, { _tag: "OpenThreadsSearch" });
  // Opening search over an empty query changes no words, so the count holds.
  assert.equal(opened.queryEdit, 0);
  const typed = reducePanel(opened, { _tag: "SetQuery", query: "room" });
  assert.equal(typed.queryEdit, 1);
  assert.equal(reducePanel(typed, { _tag: "SetQuery", query: "room" }), typed);
  const longer = reducePanel(typed, { _tag: "SetQuery", query: "rooms" });
  const back = reducePanel(longer, { _tag: "SetQuery", query: "room" });
  assert.equal(back.query, typed.query);
  assert.equal(back.queryEdit, 3);
  const closed = reducePanel(back, { _tag: "CloseThreadsSearch" });
  assert.equal(closed.query, "");
  assert.equal(closed.queryEdit, 4);
  // Opening search over words left in the query clears them, which counts as a change.
  const menuQuery = reducePanel(INITIAL_PANEL_STATE, { _tag: "SetQuery", query: "go" });
  assert.equal(reducePanel(menuQuery, { _tag: "OpenThreadsSearch" }).queryEdit, 2);
});

test("opening-scoped threadHead, menuLines, and openItem stay guarded and reset on opening or queue-tab transitions", () => {
  // SetThreadHead ignores stale openingId, shares structurally equal readings, and resets on route change.
  const t1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "thread", thread: "t-1" },
  });
  const head = { resolved: false, news: 0, settlement: null, unread: 1 };
  assert.equal(
    reducePanel(t1, { _tag: "SetThreadHead", openingId: t1.openingId - 1, head }),
    t1,
  );
  const t2 = reducePanel(t1, { _tag: "SetThreadHead", openingId: t1.openingId, head });
  assert.deepEqual(t2.threadHead, head);
  assert.equal(
    reducePanel(t2, {
      _tag: "SetThreadHead",
      openingId: t2.openingId,
      head: { ...head },
    }),
    t2,
  );
  assert.equal(
    reducePanel(t2, { _tag: "SetThreadHead", openingId: t2.openingId, head: null })
      .threadHead,
    null,
  );
  const tNext = reducePanel(t2, {
    _tag: "Open",
    route: { view: "thread", thread: "t-2" },
    replace: true,
  });
  assert.equal(tNext.threadHead, null);

  // HoldMenuLines only latches once while menu is on top, and resets when leaving menu.
  assert.equal(reducePanel(t1, { _tag: "HoldMenuLines", summary: 2, explain: 1 }), t1);
  const m1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "menu" },
  });
  const m2 = reducePanel(m1, { _tag: "HoldMenuLines", summary: 2, explain: 1 });
  assert.deepEqual(m2.menuLines, { summary: 2, explain: 1 });
  assert.equal(reducePanel(m2, { _tag: "HoldMenuLines", summary: 4, explain: 3 }), m2);
  assert.equal(reducePanel(m2, { _tag: "Close" }).menuLines, null);

  // openItem only writes while queue is on top, toggles/sets idempotently, clears on
  // queue tab switch, and resets when openingId advances.
  assert.equal(reducePanel(m1, { _tag: "ToggleOpenItem", key: "item-1" }), m1);
  assert.equal(reducePanel(m1, { _tag: "SetOpenItem", key: "item-1" }), m1);
  const q1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "queue" },
  });
  const q2 = reducePanel(q1, { _tag: "ToggleOpenItem", key: "item-1" });
  assert.equal(q2.openItem, "item-1");
  assert.equal(reducePanel(q2, { _tag: "SetOpenItem", key: "item-1" }), q2);
  assert.equal(
    reducePanel(q2, { _tag: "ToggleOpenItem", key: "item-1" }).openItem,
    null,
  );
  assert.equal(
    reducePanel(q2, { _tag: "SelectQueueTab", tab: "agent" }).openItem,
    null,
  );
  assert.equal(reducePanel(q2, { _tag: "Close" }).openItem, null);
});

test("createPanelStore backs state in documentRuntime.registry and keeps trailAtom selective", () => {
  const doc = document.implementation.createHTMLDocument("panel-store");
  const runtime = documentRuntimeFor(doc);
  const store = createPanelStore(doc);
  let atomRuns = 0;
  let trailAtomRuns = 0;
  const stopAtom = runtime.registry.subscribe(store.atom, () => {
    atomRuns += 1;
  });
  const stopTrailAtom = runtime.registry.subscribe(store.trailAtom, () => {
    trailAtomRuns += 1;
  });
  try {
    assert.equal(atomRuns, 0);
    assert.equal(trailAtomRuns, 0);
    assert.equal("trail" in store, false);

    // Non-trail writes (query, expand, queueTab, unfold) update the Atom without waking trailAtom.
    assert.equal(store.dispatch({ _tag: "SetQuery", query: "find" }).changed, true);
    assert.equal(store.dispatch({ _tag: "SetQuery", query: "find" }).changed, false);
    store.dispatch({ _tag: "ToggleExpand" });
    store.dispatch({ _tag: "SelectQueueTab", tab: "agent" });
    store.dispatch({ _tag: "UnfoldGroup", key: "resolved" });
    assert.equal(trailAtomRuns, 0);
    assert.equal(atomRuns, 4);
    assert.equal(runtime.registry.get(store.atom).query, "find");
    assert.equal(runtime.registry.get(store.atom).queueTab, "agent");

    // Opening a route updates Atom and trailAtom synchronously.
    store.dispatch({ _tag: "Open", route: { view: "threads" } });
    assert.equal(trailAtomRuns, 1);
    assert.equal(runtime.registry.get(store.trailAtom).length, 1);

    // Closing twice only notifies trailAtom once (empty trail identity preserved).
    store.dispatch({ _tag: "Close" });
    assert.equal(trailAtomRuns, 2);
    assert.equal(store.dispatch({ _tag: "Close" }).changed, false);
    assert.equal(trailAtomRuns, 2);

    // documentRuntime.close() resets the Atom back to INITIAL_PANEL_STATE.
    store.dispatch({ _tag: "Open", route: { view: "menu" } });
    assert.equal(store.peek().trail.length, 1);
    runtime.close();
    assert.equal(store.peek(), INITIAL_PANEL_STATE);
  } finally {
    stopAtom();
    stopTrailAtom();
    runtime.close();
  }
});

test("panelNominationKey and panelNominationStamp track nominating routes and tabs", () => {
  assert.equal(panelNominationKey(INITIAL_PANEL_STATE), null);
  assert.equal(panelNominationStamp(INITIAL_PANEL_STATE), null);
  const menu = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "menu" },
  });
  assert.equal(panelNominationKey(menu), null);
  assert.equal(panelNominationStamp(menu), null);
  const threadA = reducePanel(menu, {
    _tag: "Open",
    route: { view: "thread", thread: "tA" },
  });
  assert.equal(panelNominationKey(threadA), "thread:tA");
  assert.equal(panelNominationStamp(threadA), `${threadA.openingId}:thread:tA`);
  assert.equal(
    panelNominationStamp(reducePanel(threadA, { _tag: "SetQuery", query: "abc" })),
    `${threadA.openingId}:thread:tA`,
  );
  assert.equal(
    panelNominationStamp(reducePanel(threadA, { _tag: "ToggleExpand" })),
    `${threadA.openingId}:thread:tA`,
  );
  const queueYou = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "queue" },
  });
  assert.equal(panelNominationKey(queueYou), "queue:you");
  assert.equal(panelNominationStamp(queueYou), `${queueYou.openingId}:queue:you`);
  const queueAgent = reducePanel(queueYou, { _tag: "SelectQueueTab", tab: "agent" });
  assert.equal(panelNominationKey(queueAgent), "queue:agent");
  assert.equal(panelNominationStamp(queueAgent), `${queueYou.openingId}:queue:agent`);
});

test("leaving a nominating route or queue tab synchronously supersedes suspended prep and guards stale DOM", async (t) => {
  const doc = document.implementation.createHTMLDocument("panel-supersede");
  const runtime = documentRuntimeFor(doc);
  t.after(() => runtime.close());
  const store = createPanelStore(doc);

  const host = doc.createElement("div");
  const head = doc.createElement("div");
  const stage = doc.createElement("div");
  const field = doc.createElement("div");
  const replyOutlet = doc.createElement("div");
  host.append(head, stage, field, replyOutlet);

  const collection = {
    phase: "live",
    threads: [
      { key: "tA", id: "id-A", msgs: [{ key: "mA", id: "id-A" }] },
      { key: "tB", id: "id-B", msgs: [{ key: "mB", id: "id-B" }] },
    ],
  };

  let activeAbort = null;
  let updateCalls = 0;
  const nominated = [];
  const installedSeats = [];

  const controller = createPanelThreadController({
    host,
    head,
    stage,
    field,
    replyOutlet,
    threadActions: {},
    registerChromeThreadPresentation: (_owner, spec) => ({
      primary: true,
      update: () => {
        updateCalls += 1;
        activeAbort?.abort();
        const abort = new AbortController();
        activeAbort = abort;
        spec.render(collection, {
          signal: abort.signal,
          thread: (key, outlet) => nominated.push({ kind: "thread", key, outlet }),
          message: (key, msg, outlet) =>
            nominated.push({ kind: "message", key, msg, outlet }),
          reply: () => {},
        });
        return Promise.resolve();
      },
      unregister: () => {},
    }),
    replyInput: () => null,
    replyOptionsFor: () => ({}),
    fieldInput: () => null,
    holdThread: () => false,
    holdRoom: () => false,
    refit: () => {},
    observeThreadView: () => () => {},
    getTrail: () => store.peek().trail,
    getOpening: () => ({ id: store.peek().openingId }),
    setThreadHead: (openingId, head) => {
      store.dispatch({ _tag: "SetThreadHead", openingId, head });
    },
    getNomination: () => panelNominationStamp(store.peek()),
    viewOf: (route) => {
      if (route.view === "thread")
        return {
          nominate: (current, col, parts) =>
            controller.nominateThread(current, col, parts),
        };
      if (route.view === "queue")
        return {
          nominate: (_current, col, parts) => controller.nominateAsked(col, parts),
        };
      return {};
    },
    open: () => {},
    back: () => {},
    close: () => {},
    clearQuery: () => {},
    paint: () => Promise.resolve(),
    whenCommitted: () => Promise.resolve(),
  });
  controller.mount();

  let observed = store.peek();
  const stopSub = runtime.registry.subscribe(store.atom, (next) => {
    const prev = observed;
    observed = next;
    const prevNom = panelNominationKey(prev);
    const nextNom = panelNominationKey(next);
    if (prevNom !== null && nextNom !== prevNom) controller.supersede();
  });
  t.after(stopSub);

  const commitThreadDom = (state, threadId) => {
    stage.innerHTML = "";
    const view = doc.createElement("div");
    view.className = "lf-fp-view";
    view.dataset.lfNomination = panelNominationStamp(state);
    view.dataset.lfRoute = "thread";
    view.dataset.lfThread = threadId;
    view.dataset.lfThreadView = "";
    const outlet = doc.createElement("div");
    outlet.className = "lf-fp-outlet";
    view.append(outlet);
    stage.append(view);
    return outlet;
  };

  const commitQueueDom = (stamp) => {
    stage.innerHTML = "";
    const qView = doc.createElement("div");
    qView.className = "lf-fp-view";
    qView.dataset.lfNomination = stamp;
    const asked = doc.createElement("div");
    asked.className = "lf-fp-asked";
    asked.dataset.lfThread = "tA";
    asked.dataset.lfMessage = "mA";
    qView.append(asked);
    stage.append(qView);
    return asked;
  };

  // Open thread A, commit its DOM, and start a suspended async preparation for A.
  const { next: sA } = store.dispatch({
    _tag: "Open",
    route: { view: "thread", thread: "tA" },
  });
  const outletA = commitThreadDom(sA, "id-A");
  await controller.present({ release: true });
  assert.equal(nominated.length, 1);
  assert.equal(nominated[0].key, "tA");
  assert.equal(nominated[0].outlet, outletA);

  const prepA = Promise.withResolvers();
  const signalA = activeAbort.signal;
  const prepADone = prepA.promise.then(() => {
    if (!signalA.aborted) installedSeats.push("tA");
  });

  // Typing query while reading thread A must NOT supersede or abort thread A's prep.
  const updatesBeforeQuery = updateCalls;
  store.dispatch({ _tag: "SetQuery", query: "hello" });
  assert.equal(signalA.aborted, false);
  assert.equal(updateCalls, updatesBeforeQuery);

  // Opening thread B synchronously aborts thread A's prep and ignores A's stale DOM stamp.
  const nominatedBeforeB = nominated.length;
  const { next: sB } = store.dispatch({
    _tag: "Open",
    route: { view: "thread", thread: "tB" },
  });
  assert.equal(signalA.aborted, true);
  assert.equal(nominated.length, nominatedBeforeB);

  // Releasing thread A's suspended promise after switching to B installs nothing for A.
  prepA.resolve();
  await prepADone;
  assert.deepEqual(installedSeats, []);

  // Once thread B's DOM commits with B's nomination stamp, present() nominates B cleanly.
  const outletB = commitThreadDom(sB, "id-B");
  await controller.present({ release: true });
  assert.equal(nominated.at(-1).key, "tB");
  assert.equal(nominated.at(-1).outlet, outletB);

  // Opening On Me with a stale nomination stamp on `.lf-fp-view` must skip `.lf-fp-asked`.
  const { next: sQ } = store.dispatch({ _tag: "Open", route: { view: "queue" } });
  commitQueueDom("stale:queue:you");
  const nominatedBeforeStaleQ = nominated.length;
  await controller.present({ release: true });
  assert.equal(nominated.length, nominatedBeforeStaleQ);

  // Once On Me commits its matching stamp, present() nominates its `.lf-fp-asked` outlet.
  const askedYou = commitQueueDom(panelNominationStamp(sQ));
  await controller.present({ release: true });
  assert.equal(nominated.length, nominatedBeforeStaleQ + 1);
  assert.deepEqual(nominated.at(-1), {
    kind: "message",
    key: "tA",
    msg: "mA",
    outlet: askedYou,
  });

  // Switching `queue:you` -> `queue:agent` while `"you"`'s `.lf-fp-asked` DOM is still
  // mounted synchronously aborts `"you"`'s prep and must NOT re-nominate `"you"`'s outlets.
  const signalYou = activeAbort.signal;
  const nominatedBeforeTabSwitch = nominated.length;
  store.dispatch({ _tag: "SelectQueueTab", tab: "agent" });
  assert.equal(signalYou.aborted, true);
  assert.equal(nominated.length, nominatedBeforeTabSwitch);

  // Closing from On Agent synchronously supersedes its pass without nominating anything.
  const signalAgent = activeAbort.signal;
  store.dispatch({ _tag: "Close" });
  assert.equal(signalAgent.aborted, true);
  assert.equal(nominated.length, nominatedBeforeTabSwitch);
});

test("FloatingPanelView stamps data-lf-nomination on .lf-fp-view matching panelNominationStamp", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = mountChrome(FloatingPanelView, host);
  t.after(() => {
    view.close();
    host.remove();
  });

  const stamp = "7:thread:tA";
  await view.draw({
    resolved: false,
    head: null,
    joinedNotice: null,
    stage: {
      openingKey: "7",
      nomination: stamp,
      route: "thread",
      threadId: "id-A",
      rises: true,
      body: { kind: "thread", threadKey: "tA" },
    },
    controls: null,
    expanded: false,
    activeEditor: null,
    searchMode: "",
    searchPrompt: "",
    query: "",
    queryEdit: 0,
    pageSearchInput: null,
    searchControls: [],
    mode: null,
    modePreview: null,
    exit: null,
    leaf: { name: "Leaf", tone: "", expanded: null },
    badges: { unseen: false, news: 0, newsOnUser: false, kept: 0, onUser: 0 },
    peek: null,
    callbacks: null,
  });

  const stageView = host.querySelector(".lf-fp-view");
  assert.ok(stageView);
  assert.equal(stageView.dataset.lfNomination, stamp);
});

test("box-motion-controller syncRoom clears held height on refit and re-locks the new natural height", async (t) => {
  const host = document.createElement("div");
  const card = document.createElement("div");
  const head = document.createElement("div");
  const stage = document.createElement("div");
  const view = document.createElement("div");
  stage.append(view);
  card.append(head, stage);
  host.append(card);
  document.body.append(host);
  t.after(() => host.remove());

  let naturalHeight = 240;
  view.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    width: 320,
    height: view.style.height ? Number.parseFloat(view.style.height) : naturalHeight,
    right: 320,
    bottom: view.style.height ? Number.parseFloat(view.style.height) : naturalHeight,
  });

  const opening = createOpening(1);
  opening.drawn = true;
  let roomHeldCalls = 0;
  const controller = createBoxMotionController({
    restBox: host,
    host,
    card,
    head,
    stage,
    getTop: () => ({ view: "menu" }),
    getOpening: () => opening,
    openView: () => null,
    shownView: () => view,
    readCorner: () => {},
    onNewsPress: () => {},
    onRefit: () => {},
    onRoomHeld: () => {
      roomHeldCalls += 1;
    },
  });

  // Initial hold locks the list's natural height without needing a follow-up paint.
  assert.equal(controller.holdRoom({ fit: false }), true);
  assert.equal(opening.room, 240);
  assert.equal(view.style.height, "240px");
  assert.equal(roomHeldCalls, 0);

  // Refitting clears opening.room; syncRoom() clears the inline height so the view
  // measures at its new natural height on the next frame and invokes onRoomHeld.
  naturalHeight = 140;
  controller.refit({ instant: true });
  assert.equal(opening.room, null);
  controller.syncRoom();
  assert.equal(view.style.height, "");

  // Wait for nextRender's animation frame to re-lock the new natural height.
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  assert.equal(opening.room, 140);
  assert.equal(view.style.height, "140px");
  assert.equal(roomHeldCalls, 1);
});
