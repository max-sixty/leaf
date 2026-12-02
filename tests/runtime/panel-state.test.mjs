/* Pure state machine and document-scoped Effect Atom store for the floating panel
   (`panel/panel-state.ts`): push/replace/Back/Close/ClearRow/SetRest/ReplaceErrors
   transitions, route identity & openingId invariants, search/unfold/expand lifecycles,
   and single-mirror trail notifications. */
import assert from "node:assert/strict";
import test from "node:test";
import { effect } from "/vendor/signals-core.js";
import { documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import {
  INITIAL_PANEL_STATE,
  createPanelStore,
  reducePanel,
} from "/runtime/panel/panel-state.js";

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

test("createPanelStore backs state in documentRuntime.registry and only notifies trail mirror on trail changes", () => {
  const doc = document.implementation.createHTMLDocument("panel-store");
  const runtime = documentRuntimeFor(doc);
  const store = createPanelStore(doc);
  let trailRuns = 0;
  let atomRuns = 0;
  let trailAtomRuns = 0;
  const stopMirror = effect(() => {
    void store.trail.value;
    trailRuns += 1;
  });
  const stopAtom = runtime.registry.subscribe(store.atom, () => {
    atomRuns += 1;
  });
  const stopTrailAtom = runtime.registry.subscribe(store.trailAtom, () => {
    trailAtomRuns += 1;
  });
  try {
    assert.equal(trailRuns, 1);
    assert.equal(atomRuns, 0);
    assert.equal(trailAtomRuns, 0);

    // Non-trail writes (query, expand, queueTab, unfold) update the Atom without waking trail mirror or trailAtom.
    assert.equal(store.dispatch({ _tag: "SetQuery", query: "find" }).changed, true);
    assert.equal(store.dispatch({ _tag: "SetQuery", query: "find" }).changed, false);
    store.dispatch({ _tag: "ToggleExpand" });
    store.dispatch({ _tag: "SelectQueueTab", tab: "agent" });
    store.dispatch({ _tag: "UnfoldGroup", key: "resolved" });
    assert.equal(trailRuns, 1);
    assert.equal(trailAtomRuns, 0);
    assert.equal(atomRuns, 4);
    assert.equal(runtime.registry.get(store.atom).query, "find");
    assert.equal(runtime.registry.get(store.atom).queueTab, "agent");

    // Opening a route updates Atom, trailAtom, and trail mirror synchronously.
    store.dispatch({ _tag: "Open", route: { view: "threads" } });
    assert.equal(trailRuns, 2);
    assert.equal(trailAtomRuns, 1);
    assert.equal(runtime.registry.get(store.trailAtom).length, 1);
    assert.equal(store.trail.value.length, 1);

    // Closing twice only notifies trail mirror and trailAtom once (empty trail identity preserved).
    store.dispatch({ _tag: "Close" });
    assert.equal(trailRuns, 3);
    assert.equal(trailAtomRuns, 2);
    assert.equal(store.dispatch({ _tag: "Close" }).changed, false);
    assert.equal(trailRuns, 3);
    assert.equal(trailAtomRuns, 2);

    // documentRuntime.close() resets the Atom back to INITIAL_PANEL_STATE.
    store.dispatch({ _tag: "Open", route: { view: "menu" } });
    assert.equal(store.read().trail.length, 1);
    runtime.close();
    assert.equal(store.read(), INITIAL_PANEL_STATE);
  } finally {
    stopMirror();
    stopAtom();
    stopTrailAtom();
    runtime.close();
  }
});
