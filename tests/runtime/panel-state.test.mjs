/* Pure state machine and document-scoped Effect Atom store for the floating panel
   (`panel/panel-state.ts`): route transitions, openingId invariants, trail
   identity, and the thread the reading puts over the panel's lists. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime, documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { heldHeight, letGoHeight } from "/runtime/panel/box-motion.js";
import {
  closePanel,
  goBack,
  openPanel,
  viewArrival,
} from "/runtime/panel/panel-nav.js";
import { standView } from "/runtime/panel/panel-nodes.js";
import {
  INITIAL_PANEL_STATE,
  composed,
  createPanelStore,
  pushRoute,
  setQuery,
  panelAtom,
  panelNow,
  panelShows,
  panelTop,
  panelTrail,
  reducePanel,
} from "/runtime/panel/panel-state.js";
import { standingBox, standingPanel } from "./panel-fixtures.mjs";
import { drawnNow, record } from "/runtime/records/thread/destination.js";

// No thread is drawn.
const NO_READING = { drawn: null, handedOn: null, primary: true };
// The reading of the thread `key` drawn at `at`, and the panel as the primary reader.
const drawnAt = (key, at = "primary") => ({ key, id: key, at, placed: false });
const primaryReading = (key) => ({
  drawn: drawnAt(key),
  handedOn: null,
  primary: true,
});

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

  // Opening another thread from Questions preserves the exact Work-list parent route.
  const workList = { view: "work-list" };
  const q1 = reducePanel(INITIAL_PANEL_STATE, { _tag: "Open", route: workList });
  const q2 = reducePanel(q1, { _tag: "Open", route: thread });
  assert.equal(q2.trail[0], workList);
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
    route: { view: "work-list" },
  });
  const q2 = reducePanel(q1, {
    _tag: "Open",
    route: { view: "work-list" },
    replace: true,
  });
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
    route: { view: "work-list" },
  });
  openState = reducePanel(openState, { _tag: "ToggleFoldGroup", key: "done:you" });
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

test("unfolded allocates a fresh Set on change and SelectWorkListTab / OpenThreadsSearch behave cleanly", () => {
  const s1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "ToggleFoldGroup",
    key: "resolved",
  });
  assert.notEqual(s1.unfolded, INITIAL_PANEL_STATE.unfolded);
  assert.equal(s1.unfolded.has("resolved"), true);

  const s2 = reducePanel(s1, { _tag: "ToggleFoldGroup", key: "resolved" });
  assert.notEqual(s2.unfolded, s1.unfolded);
  assert.equal(s2.unfolded.has("resolved"), false);

  const q1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "SelectWorkListTab",
    tab: "agent",
  });
  assert.equal(q1.workListTab, "agent");
  assert.equal(reducePanel(q1, { _tag: "SelectWorkListTab", tab: "agent" }), q1);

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

test("opening-scoped unreadSeat and openItem stay guarded and reset on opening or Work-list tab transitions", () => {
  // OfferUnread ignores a stale opening, holds once offered, and resets as the view's
  // opening changes, a thread the reading puts there included.
  const t1 = composed(INITIAL_PANEL_STATE, primaryReading("t-1"));
  assert.equal(t1.unreadSeat, false);
  assert.equal(reducePanel(t1, { _tag: "OfferUnread", opening: "0:t-1" }), t1);
  const t2 = reducePanel(t1, { _tag: "OfferUnread", opening: t1.opening });
  assert.equal(t2.unreadSeat, true);
  assert.equal(reducePanel(t2, { _tag: "OfferUnread", opening: t2.opening }), t2);
  assert.equal(composed(t2, primaryReading("t-1")).unreadSeat, true);
  const tNext = composed(t2, primaryReading("t-2"));
  assert.equal(tNext.unreadSeat, false);
  assert.equal(
    reducePanel(tNext, { _tag: "OfferUnread", opening: t2.opening }),
    tNext,
    "an offer for the opening left behind is ignored",
  );

  // openItem only writes while the Work-list view is on top, toggles/sets idempotently,
  // clears on Work-list tab switch, and resets when openingId advances.
  assert.equal(reducePanel(t1, { _tag: "ToggleOpenItem", key: "item-1" }), t1);
  assert.equal(reducePanel(t1, { _tag: "SetOpenItem", key: "item-1" }), t1);
  const q1 = reducePanel(INITIAL_PANEL_STATE, {
    _tag: "Open",
    route: { view: "work-list" },
  });
  const q2 = reducePanel(q1, { _tag: "ToggleOpenItem", key: "item-1" });
  assert.equal(q2.openItem, "item-1");
  assert.equal(reducePanel(q2, { _tag: "SetOpenItem", key: "item-1" }), q2);
  assert.equal(
    reducePanel(q2, { _tag: "ToggleOpenItem", key: "item-1" }).openItem,
    null,
  );
  assert.equal(
    reducePanel(q2, { _tag: "SelectWorkListTab", tab: "agent" }).openItem,
    null,
  );
  assert.equal(reducePanel(q2, { _tag: "Close" }).openItem, null);
});

test("createPanelStore backs state in documentRuntime.registry and keeps its trail through what leaves the views standing", () => {
  const doc = document.implementation.createHTMLDocument("panel-store");
  const runtime = documentRuntimeFor(doc);
  const store = createPanelStore(doc, { reading: () => NO_READING, letGo: () => {} });
  let atomRuns = 0;
  const stopAtom = runtime.registry.subscribe(store.atom, () => {
    atomRuns += 1;
  });
  const trail = () => runtime.registry.get(store.atom).trail;
  try {
    assert.equal(atomRuns, 0);
    const none = trail();
    assert.equal("trail" in store, false);

    // Non-trail writes (query, expand, workListTab, unfold) update the Atom and keep
    // the trail itself.
    assert.equal(store.dispatch({ _tag: "SetQuery", query: "find" }).changed, true);
    assert.equal(store.dispatch({ _tag: "SetQuery", query: "find" }).changed, false);
    store.dispatch({ _tag: "ToggleExpand" });
    store.dispatch({ _tag: "SelectWorkListTab", tab: "agent" });
    store.dispatch({ _tag: "ToggleFoldGroup", key: "resolved" });
    assert.equal(trail(), none);
    assert.equal(atomRuns, 4);
    assert.equal(runtime.registry.get(store.atom).query, "find");
    assert.equal(runtime.registry.get(store.atom).workListTab, "agent");

    // Opening a route updates the trail synchronously.
    store.dispatch({ _tag: "Open", route: { view: "threads" } });
    assert.equal(trail().length, 1);

    // Closing twice changes the trail once.
    store.dispatch({ _tag: "Close" });
    const closed = trail();
    assert.equal(closed.length, 0);
    assert.equal(store.dispatch({ _tag: "Close" }).changed, false);
    assert.equal(trail(), closed);

    // Resetting the registry resets the Atom back to INITIAL_PANEL_STATE.
    store.dispatch({ _tag: "Open", route: { view: "menu" } });
    assert.equal(store.peek().trail.length, 1);
    runtime.registry.reset();
    assert.deepEqual(store.peek(), INITIAL_PANEL_STATE);
  } finally {
    stopAtom();
    runtime.registry.reset();
  }
});

// The panel's view of a thread is the thread the reading puts in the primary, which
// stands over the list it arrived over, or Threads; it takes the lists it stood over
// with it as the reading takes it elsewhere, and only the panel's way back returns to
// them, letting go of the thread. A thread the reading moves to the page stands in the
// view until the primary has handed it on.
test("the reading's thread stands over the panel's lists, and goes with them unless the way back keeps them", () => {
  const doc = document.implementation.createHTMLDocument("panel-thread");
  const runtime = documentRuntimeFor(doc);
  const reading = Atom.make(NO_READING).pipe(Atom.keepAlive);
  const let_go = [];
  const store = createPanelStore(doc, {
    reading: (get) => get(reading),
    // Letting go closes a thread the reading puts in the primary, and hands on one it
    // has moved to the page (destination.js, `leave`).
    letGo: (key) => {
      let_go.push(key);
      const { drawn } = runtime.registry.get(reading);
      if (drawn?.key !== key) return;
      runtime.registry.set(
        reading,
        drawn.at === "primary" ? NO_READING : { drawn, handedOn: drawn, primary: true },
      );
    },
  });
  // A route puts the thread `key` in the primary, and it arrives in the view, a
  // fresh visit of it, Expand standing where a view stood.
  const opens = (key) => {
    const open = store.peek().trail.length > 0;
    const { handedOn } = runtime.registry.get(reading);
    runtime.registry.set(reading, { ...primaryReading(key), handedOn });
    store.arrive(key, { open, again: false });
  };
  // The reading moves the thread `key` to the page, then the page takes the move on.
  const movesToPage = (key) => {
    const moved = drawnAt(key, "card");
    const { handedOn } = runtime.registry.get(reading);
    runtime.registry.set(reading, { drawn: moved, handedOn, primary: true });
    return () =>
      runtime.registry.set(reading, { drawn: moved, handedOn: moved, primary: true });
  };
  const trail = () => store.peek().trail.map((route) => route.thread ?? route.view);
  // Each trail a reader of the state hears.
  const heard = [];
  const stop = runtime.registry.subscribe(store.atom, (state) =>
    heard.push(state.trail.map((route) => route.thread ?? route.view)),
  );
  try {
    // A thread with no list open stands over Threads, so its way back opens Threads,
    // which a reader hears as one change.
    opens("t-1");
    assert.deepEqual(trail(), ["threads", "t-1"]);
    const first = store.peek().opening;
    heard.length = 0;
    assert.equal(store.dispatch({ _tag: "Back" }).changed, true);
    assert.deepEqual(trail(), ["threads"]);
    assert.deepEqual(heard, [["threads"]]);
    assert.deepEqual(let_go, ["t-1"]);
    assert.notEqual(store.peek().opening, first);

    // Opened from Questions, it stands over Questions, keeping the list's route; an act
    // that leaves the trail as it was keeps the thread.
    store.dispatch({ _tag: "Open", route: { view: "work-list" } });
    const workList = store.peek().trail[0];
    opens("t-2");
    assert.deepEqual(trail(), ["work-list", "t-2"]);
    assert.equal(store.peek().trail[0], workList);
    store.dispatch({ _tag: "ToggleExpand" });
    assert.equal(store.peek().threadExpanded, true);
    assert.deepEqual(trail(), ["work-list", "t-2"]);

    // Another thread the reading puts there stands over Threads, as one opened from a
    // thread does.
    opens("t-3");
    assert.deepEqual(trail(), ["threads", "t-3"]);
    assert.equal(store.peek().threadExpanded, true);
    const visit = store.peek();

    // Moved to the page, it stands until the primary hands it on, then goes with the
    // lists it stood over, as a close does.
    const handOn = movesToPage("t-3");
    assert.deepEqual(trail(), ["threads", "t-3"]);
    handOn();
    assert.deepEqual(trail(), []);
    assert.equal(store.peek().threadExpanded, false);
    // Given back to the panel by the reading alone, as a window narrowing past cards
    // does, or opened there again, it is a fresh visit: a new opening, over a fresh
    // Threads, unexpanded.
    const { handedOn: handed } = runtime.registry.get(reading);
    runtime.registry.set(reading, { ...primaryReading("t-3"), handedOn: handed });
    assert.deepEqual(trail(), ["threads", "t-3"]);
    assert.notEqual(store.peek().opening, visit.opening);
    assert.notEqual(store.peek().trail[0], visit.trail[0]);
    assert.equal(store.peek().threadExpanded, false);
    opens("t-3");
    assert.deepEqual(trail(), ["threads", "t-3"]);
    assert.equal(store.peek().threadExpanded, false);
    movesToPage("t-3")();
    // Its card closed and opened again on the page draws nothing in the panel.
    heard.length = 0;
    const { handedOn } = runtime.registry.get(reading);
    runtime.registry.set(reading, { drawn: null, handedOn, primary: true });
    runtime.registry.set(reading, {
      drawn: drawnAt("t-3", "card"),
      handedOn,
      primary: true,
    });
    assert.ok(heard.every((heardTrail) => !heardTrail.length));
    // An act that changes no list leaves it closed.
    store.dispatch({ _tag: "SelectWorkListTab", tab: "agent" });
    assert.deepEqual(trail(), []);
    // A thread drawn on the page that the view never showed doesn't open it.
    runtime.registry.set(reading, {
      drawn: drawnAt("t-5", "card"),
      handedOn: null,
      primary: true,
    });
    assert.deepEqual(trail(), []);
    // Nor does the primary's thread while the panel isn't the primary.
    runtime.registry.set(reading, { ...primaryReading("t-5"), primary: false });
    assert.deepEqual(trail(), []);

    // Next unread offered in one visit of a thread isn't offered in the next.
    opens("t-7");
    store.dispatch({ _tag: "OfferUnread", opening: store.peek().opening });
    assert.equal(store.peek().unreadSeat, true);
    opens("t-8");
    opens("t-7");
    assert.equal(store.peek().unreadSeat, false);

    // A door from a thread opens its list and lets go of the thread, even as the doors
    // that turn the tabbed view's tab and clear the search first do, in one batch whose
    // reading catches up only once it ends.
    opens("t-4");
    heard.length = 0;
    Atom.batch(() => {
      store.dispatch({ _tag: "SetQuery", query: "" });
      store.dispatch({ _tag: "SelectWorkListTab", tab: "user" });
      store.dispatch({ _tag: "Open", route: { view: "work-list" } });
      assert.deepEqual(trail(), ["work-list"]);
    });
    assert.deepEqual(trail(), ["work-list"]);
    assert.deepEqual(heard, [["work-list"]]);
    assert.deepEqual(let_go, ["t-1", "t-4"]);

    // The way back from a thread moved to the page lets the move finish, leaving the
    // thread open there, and returns to the list.
    store.dispatch({ _tag: "Open", route: { view: "threads" } });
    opens("t-6");
    movesToPage("t-6");
    const going = runtime.registry.get(reading).drawn;
    store.dispatch({ _tag: "Back" });
    assert.deepEqual(trail(), ["threads"]);
    assert.equal(runtime.registry.get(reading).drawn, going);

    // A route carrying what its view shows keeps its own, as Errors does its errors.
    store.dispatch({
      _tag: "Open",
      route: { view: "errors", errors: [{ id: 1 }, { id: 2 }] },
    });
    store.dispatch({ _tag: "ReplaceErrors", id: 1 });
    assert.deepEqual(
      store
        .peek()
        .trail.at(-1)
        .errors.map(({ id }) => id),
      [2],
    );
  } finally {
    stop();
    runtime.registry.reset();
  }
});

// Effect rebuilds a derived atom once a batch ends, but an atom's direct readers read its
// write at once, so an act inside a batch reads what the acts before it left
// (`createPanelStore`).
test("an act inside a batch, however deep, reads the view the last one left", async () => {
  await standingPanel();
  const heard = [];
  const stop = documentRuntime.registry.subscribe(panelAtom, () =>
    heard.push(panelTop()?.view ?? null),
  );
  try {
    Atom.batch(() => {
      openPanel({ view: "menu" }, { focus: false });
      assert.equal(panelTop()?.view, "menu");
      Atom.batch(() => {
        openPanel({ view: "versions" }, { focus: false });
        assert.equal(panelShows("versions"), true);
        assert.equal(panelTrail().length, 2);
        goBack();
        assert.equal(panelShows("menu"), true);
      });
      setQuery("words");
      assert.equal(panelNow().query, "words");
      closePanel();
      assert.equal(panelTop(), undefined);
      openPanel({ view: "threads" }, { focus: false });
      assert.equal(panelShows("threads"), true);
    });
    // One change, to where the last act left it.
    assert.deepEqual(heard, ["threads"]);
  } finally {
    stop();
    await standingPanel();
  }
});

test("a door that takes the view from a thread, inside a batch, lets go of it once and reads its own view", async (t) => {
  await standingPanel({ thread: "t" });
  await standingBox(t);
  t.after(() => standingPanel());
  const stop = documentRuntime.registry.subscribe(panelAtom, () => {});
  t.after(stop);
  assert.equal(panelTop()?.thread, "t");
  Atom.batch(() => {
    setQuery("");
    Atom.batch(() => {
      openPanel({ view: "threads" }, { focus: false });
      assert.deepEqual(panelTop(), { view: "threads" });
    });
    assert.equal(panelTop()?.thread, undefined);
    closePanel();
    assert.equal(panelTop(), undefined);
  });
  // The view let go of the thread, which closed (destination.js, `leave`).
  assert.equal(drawnNow(), null);
  assert.equal(panelTop(), undefined);
  // The thread opened anew is a thread the view shows again.
  record("t", "primary");
  assert.equal(panelTop()?.thread, "t");
});

// What waits on a view the panel shows waits on the view's own mount
// (panel-nodes.js, `standView`): its arrival completes once the view of its opening
// stands, at once where it stands already, and as false once a newer opening replaces
// it first (panel-nav.js, `viewArrival`).
test("a view's arrival completes as its view stands, and as false once another opening replaces it", async (t) => {
  await standingPanel();
  t.after(() => standingPanel());
  pushRoute({ view: "menu" });
  const menu = viewArrival();
  const unstand = standView(panelNow().opening, "menu");
  t.after(unstand);
  assert.equal(await menu, true);
  assert.equal(await viewArrival(), true);
  pushRoute({ view: "versions" });
  const versions = viewArrival();
  closePanel();
  assert.equal(await versions, false);
});

// The box holds a list at the height it fits once the draw that shows it commits, and
// lets go of it as the user narrows what it shows, holding what it fits next a frame on
// (box-motion.js, `held`, `refit`).
test("a list holds the height it fits as it is drawn, and the height it fits next once its search narrows it", async (t) => {
  await standingPanel();
  t.after(() => standingPanel());
  const view = document.createElement("div");
  let fits = 240;
  view.getBoundingClientRect = () => new DOMRect(0, 0, 320, heldHeight() ?? fits);
  pushRoute({ view: "menu" });
  t.after(standView(panelNow().opening, "menu"));
  const { box } = await standingBox(t, view);

  box.before();
  box.after(true);
  assert.equal(heldHeight(), 240);

  fits = 140;
  setQuery("words");
  assert.equal(heldHeight(), null);
  box.before();
  box.after(true);
  assert.equal(heldHeight(), null);
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  assert.equal(heldHeight(), 140);
});

// An overflowing list holds its uncapped content height so CSS max-height lets it expand
// when the viewport grows (such as leaving split-screen or closing the keyboard), without
// releasing the hold on height-only resizes; a resize that changes its width refits it.
test("a clamped list holds its content height across height-only resizes and refits when its width changes", async (t) => {
  await standingPanel();
  t.after(() => standingPanel());
  const view = document.createElement("div");
  let width = 320;
  let cap = 131;
  let content = 480;
  view.getBoundingClientRect = () =>
    new DOMRect(0, 0, width, Math.min(heldHeight() ?? content, cap));
  Object.defineProperties(view, {
    clientHeight: { get: () => Math.min(heldHeight() ?? content, cap) },
    offsetHeight: { get: () => Math.min(heldHeight() ?? content, cap) },
    scrollHeight: { get: () => content },
  });
  pushRoute({ view: "menu" });
  t.after(standView(panelNow().opening, "menu"));
  const { box } = await standingBox(t, view);

  box.before();
  box.after(true);
  assert.equal(heldHeight(), 480);

  // Height-only resize (keyboard rise/dismiss, split-screen exit): keep the hold.
  cap = 468;
  window.dispatchEvent(new Event("resize"));
  assert.equal(heldHeight(), 480);

  // Resize while hidden (zero width): keep the hold rather than locking 0px.
  width = 0;
  window.dispatchEvent(new Event("resize"));
  assert.equal(heldHeight(), 480);

  // Width-changing resize (phone rotation, window narrow/widen): release and refit.
  width = 540;
  content = 320;
  window.dispatchEvent(new Event("resize"));
  assert.equal(heldHeight(), null);
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  assert.equal(heldHeight(), 320);
});

// A press in a thread's view is judged as the draw it causes commits, which the box
// runs after each draw (box-motion.js, `judgePress`): where what it grows
// stands below the press, the view holds the height it stood at. A press whose task
// ends having drawn nothing is judged by no later draw, as news arriving.
test("a press in a thread's view is judged by the draw it causes, and one that drew nothing by no later draw", async (t) => {
  await standingPanel({ thread: "t" });
  t.after(() => standingPanel());
  const view = document.createElement("div");
  view.dataset.lfThreadView = "";
  const pressed = document.createElement("p");
  const below = document.createElement("div");
  view.append(pressed, below);
  let grown = 0;
  view.getBoundingClientRect = () => new DOMRect(0, 0, 320, heldHeight() ?? 200);
  pressed.getBoundingClientRect = () => new DOMRect(0, 10, 320, 20);
  below.getBoundingClientRect = () => new DOMRect(0, 40, 320, 100 + grown);
  const { box } = await standingBox(t, view);

  pressed.click();
  grown = 50;
  box.after(false);
  assert.equal(heldHeight(), 200);

  letGoHeight();
  pressed.click();
  await new Promise((resolve) => setTimeout(resolve));
  grown = 120;
  box.after(false);
  assert.equal(heldHeight(), null);
});
