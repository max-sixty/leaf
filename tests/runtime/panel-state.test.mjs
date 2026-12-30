/* Pure state machine and document-scoped Effect Atom store for the floating panel
   (`panel/panel-state.ts`): route transitions, openingId invariants, trail
   identity, and the thread the reading puts over the panel's lists. */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntime, documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import { standView } from "/runtime/panel/panel-nodes.js";
import {
  INITIAL_PANEL_STATE,
  composed,
  createPanelStore,
  actsOn,
} from "/runtime/panel/panel-state.js";
import {
  panelBox,
  panelNav,
  panelStore,
  standingBox,
  standingPanel,
} from "./panel-fixtures.mjs";
import { drawnNow, record } from "/runtime/records/thread/destination.js";

// No thread is drawn.
const NO_READING = { drawn: null, handedOn: null, primary: true };
// The reading of the thread `key` drawn at `at`, and the panel as the primary thread view.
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

/** `state` after one act.
 *  @param {import("/runtime/panel/panel-state.js").PanelUiState} state
 *  @param {(acts: ReturnType<typeof actsOn>) => unknown} act */
const after = (state, act) => {
  let now = state;
  act(actsOn((turn) => (now = turn(now))));
  return now;
};

test("Open pushes over allowed parents preserving parent identity, or uses pathToRoute", () => {
  const menu = { view: "menu" };
  const s1 = after(INITIAL_PANEL_STATE, (acts) => acts.pushRoute(menu));
  assert.deepEqual(s1.trail, [menu]);
  assert.equal(s1.openingId, 2);

  // Versions opens over menu, preserving the exact `menu` route reference for `places.get(parent)`.
  const versions = { view: "versions" };
  const s2 = after(s1, (acts) => acts.pushRoute(versions));
  assert.equal(s2.trail.length, 2);
  assert.equal(s2.trail[0], menu);
  assert.equal(s2.trail[1], versions);
  assert.equal(s2.openingId, 3);

  // Opening a thread from Versions (which is not in thread's `over`) builds `pathToRoute(thread)` -> [threads, thread].
  const thread = { view: "thread", thread: "t-1" };
  const s3 = after(s2, (acts) => acts.pushRoute(thread));
  assert.deepEqual(s3.trail, [{ view: "threads" }, thread]);
  assert.equal(s3.openingId, 4);

  // Opening another thread from Questions preserves the exact Work-list parent route.
  const workList = { view: "work-list" };
  const q1 = after(INITIAL_PANEL_STATE, (acts) => acts.pushRoute(workList));
  const q2 = after(q1, (acts) => acts.pushRoute(thread));
  assert.equal(q2.trail[0], workList);
  assert.equal(q2.trail[1], thread);
});

test("Open with replace swaps top route, preserves parent, and normalizes single-level nested routes", () => {
  const threads = { view: "threads" };
  const s1 = after(INITIAL_PANEL_STATE, (acts) => acts.pushRoute(threads));
  const s2 = after(s1, (acts) => acts.pushRoute({ view: "thread", thread: "t-1" }));
  // Replacing thread t-1 with t-2 keeps the exact `threads` parent and advances openingId.
  const t2 = { view: "thread", thread: "t-2" };
  const s3 = after(s2, (acts) => acts.pushRoute(t2, { replace: true }));
  assert.equal(s3.trail[0], threads);
  assert.equal(s3.trail[1], t2);
  assert.equal(s3.openingId, s2.openingId + 1);

  // Replacing single-level menu with versions still applies `pathToRoute(versions)` -> [menu, versions].
  const m1 = after(INITIAL_PANEL_STATE, (acts) => acts.pushRoute({ view: "menu" }));
  const m2 = after(m1, (acts) =>
    acts.pushRoute({ view: "versions" }, { replace: true }),
  );
  assert.deepEqual(m2.trail, [{ view: "menu" }, { view: "versions" }]);

  // Replacing top with the same route key does not advance openingId.
  const q1 = after(INITIAL_PANEL_STATE, (acts) =>
    acts.pushRoute({ view: "work-list" }),
  );
  const q2 = after(q1, (acts) =>
    acts.pushRoute({ view: "work-list" }, { replace: true }),
  );
  assert.equal(q2.openingId, q1.openingId);
});

test("ReplaceErrors updates open errors list in place without advancing openingId or changing parent", () => {
  const menu = { view: "menu" };
  const s1 = after(INITIAL_PANEL_STATE, (acts) => acts.pushRoute(menu));
  const s2 = after(s1, (acts) =>
    acts.pushRoute({ view: "errors", errors: [err(1), err(2)] }),
  );
  const s3 = after(s2, (acts) => acts.dropErrors(1));
  assert.equal(s3.trail[0], menu);
  assert.equal(s3.openingId, s2.openingId);
  assert.deepEqual(s3.trail[1].errors, [err(2)]);

  const s4 = after(s3, (acts) => acts.dropErrors(null));
  assert.equal(s4.openingId, s2.openingId);
  assert.deepEqual(s4.trail[1].errors, []);

  // No-op when errors is not on top.
  assert.equal(
    after(s1, (acts) => acts.dropErrors(1)),
    s1,
  );
});

test("Writing stands the row until it is done, and a fold on this page stays through views", () => {
  const menu = (acts) => acts.pushRoute({ view: "menu" });
  const writing = after(INITIAL_PANEL_STATE, (acts) => acts.standRow());
  assert.equal(writing.restHere, "row");
  for (const done of [menu, (acts) => acts.closeRoutes(), (acts) => acts.doneWriting()])
    assert.equal(after(writing, done).restHere, null);

  let aside = after(writing, (acts) => acts.restRoutes("mark", "mark"));
  for (const act of [
    menu,
    (acts) => acts.closeRoutes(),
    (acts) => acts.doneWriting(),
  ]) {
    aside = after(aside, act);
    assert.equal(aside.restHere, "mark");
  }
  assert.equal(after(aside, (acts) => acts.standRow()).restHere, "row");
});

test("Back, Close, ClearRow, and SetRest enforce searching, expand, unfolded, and empty-trail identity invariants", () => {
  const threads = { view: "threads" };
  let s = after(INITIAL_PANEL_STATE, (acts) => acts.pushRoute(threads));
  s = after(s, (acts) => acts.openThreadsSearch());
  s = after(s, (acts) => acts.setQuery("hello"));
  s = after(s, (acts) => acts.toggleUnfolded("resolved"));
  s = after(s, (acts) => acts.pushRoute({ view: "thread", thread: "t-1" }));
  s = after(s, (acts) => acts.toggleExpand());
  assert.equal(s.searching, true);
  assert.equal(s.threadExpanded, true);
  assert.equal(s.unfolded.has("resolved"), true);

  // Back from thread over Threads keeps searching and parent identity.
  const backToThreads = after(s, (acts) => acts.popRoute());
  assert.equal(backToThreads.trail[0], threads);
  assert.equal(backToThreads.searching, true);
  assert.equal(backToThreads.threadExpanded, true);

  // Back from Threads empties trail and clears searching and threadExpanded.
  const backEmpty = after(backToThreads, (acts) => acts.popRoute());
  assert.equal(backEmpty.trail.length, 0);
  assert.equal(backEmpty.searching, false);
  assert.equal(backEmpty.threadExpanded, false);

  // No-op Back/Close/ClearRow on an already-empty trail preserves the exact trail reference.
  assert.equal(
    after(backEmpty, (acts) => acts.popRoute()),
    backEmpty,
  );
  const closedAgain = after(backEmpty, (acts) => acts.closeRoutes());
  assert.equal(closedAgain.trail, backEmpty.trail);
  assert.equal(closedAgain.unfolded.size, 0);
  assert.equal(closedAgain.openingId, backEmpty.openingId);
  assert.equal(
    after(closedAgain, (acts) => acts.closeRoutes()),
    closedAgain,
  );

  // ClearRow preserves unfolded, while Close clears unfolded.
  let openState = after(INITIAL_PANEL_STATE, (acts) =>
    acts.pushRoute({ view: "work-list" }),
  );
  openState = after(openState, (acts) => acts.toggleUnfolded("done:you"));
  const cleared = after(openState, (acts) => acts.standRow());
  assert.equal(cleared.trail.length, 0);
  assert.equal(cleared.unfolded.has("done:you"), true);

  // Opening a non-threads view clears searching.
  const leavingThreads = after(s, (acts) => acts.pushRoute({ view: "menu" }));
  assert.equal(leavingThreads.searching, false);

  // SetRest empties a non-empty trail, clears searching/threadExpanded, keeps unfolded,
  // clears fieldExpanded only for "mark", and preserves empty-trail identity.
  let openExpanded = after(s, (acts) => acts.toggleExpand());
  openExpanded = after(openExpanded, (acts) => acts.restRoutes("row", null));
  assert.equal(openExpanded.trail.length, 0);
  assert.equal(openExpanded.searching, false);
  assert.equal(openExpanded.threadExpanded, false);
  assert.equal(openExpanded.unfolded.has("resolved"), true);
  assert.equal(
    after(openExpanded, (acts) => acts.restRoutes("row", null)).trail,
    openExpanded.trail,
  );

  const expandedField = after(INITIAL_PANEL_STATE, (acts) => acts.toggleExpand());
  assert.equal(expandedField.fieldExpanded, true);
  assert.equal(
    after(expandedField, (acts) => acts.restRoutes("row")).fieldExpanded,
    true,
  );
  assert.equal(
    after(expandedField, (acts) => acts.restRoutes("mark")).fieldExpanded,
    false,
  );
  const clearedField = after(expandedField, (acts) => acts.clearFieldExpanded());
  assert.equal(clearedField.fieldExpanded, false);
  assert.equal(
    after(clearedField, (acts) => acts.clearFieldExpanded()),
    clearedField,
  );
});

test("unfolded allocates a fresh Set on change and SelectWorkListTab / OpenThreadsSearch behave cleanly", () => {
  const s1 = after(INITIAL_PANEL_STATE, (acts) => acts.toggleUnfolded("resolved"));
  assert.notEqual(s1.unfolded, INITIAL_PANEL_STATE.unfolded);
  assert.equal(s1.unfolded.has("resolved"), true);

  const s2 = after(s1, (acts) => acts.toggleUnfolded("resolved"));
  assert.notEqual(s2.unfolded, s1.unfolded);
  assert.equal(s2.unfolded.has("resolved"), false);

  const q1 = after(INITIAL_PANEL_STATE, (acts) => acts.selectWorkListTab("agent"));
  assert.equal(q1.workListTab, "agent");
  assert.equal(
    after(q1, (acts) => acts.selectWorkListTab("agent")),
    q1,
  );

  const t1 = after(INITIAL_PANEL_STATE, (acts) => acts.openThreadsSearch());
  const t2 = after(t1, (acts) => acts.setQuery("abc"));
  // Re-opening threads search while already searching keeps existing query.
  assert.equal(
    after(t2, (acts) => acts.openThreadsSearch()),
    t2,
  );
  const t3 = after(t2, (acts) => acts.closeThreadsSearch());
  assert.equal(t3.searching, false);
  assert.equal(t3.query, "");
  assert.equal(
    after(t3, (acts) => acts.closeThreadsSearch()),
    t3,
  );
});

test("queryEdit advances on each change to the query, including a change back to earlier words", () => {
  assert.equal(INITIAL_PANEL_STATE.queryEdit, 0);
  const opened = after(INITIAL_PANEL_STATE, (acts) => acts.openThreadsSearch());
  // Opening search over an empty query changes no words, so the count holds.
  assert.equal(opened.queryEdit, 0);
  const typed = after(opened, (acts) => acts.setQuery("room"));
  assert.equal(typed.queryEdit, 1);
  assert.equal(
    after(typed, (acts) => acts.setQuery("room")),
    typed,
  );
  const longer = after(typed, (acts) => acts.setQuery("rooms"));
  const back = after(longer, (acts) => acts.setQuery("room"));
  assert.equal(back.query, typed.query);
  assert.equal(back.queryEdit, 3);
  const closed = after(back, (acts) => acts.closeThreadsSearch());
  assert.equal(closed.query, "");
  assert.equal(closed.queryEdit, 4);
  // Opening search over words left in the query clears them, which counts as a change.
  const menuQuery = after(INITIAL_PANEL_STATE, (acts) => acts.setQuery("go"));
  assert.equal(after(menuQuery, (acts) => acts.openThreadsSearch()).queryEdit, 2);
});

test("opening-scoped unreadSeat and openItems stay guarded and reset on opening or Work-list tab transitions", () => {
  // Next unread holds once offered, and resets as the view's
  // opening changes, a thread the reading puts there included.
  const t1 = composed(INITIAL_PANEL_STATE, primaryReading("t-1"));
  assert.equal(t1.unreadSeat, false);
  const t2 = after(t1, (acts) => acts.offerUnread());
  assert.equal(t2.unreadSeat, true);
  assert.equal(
    after(t2, (acts) => acts.offerUnread()),
    t2,
  );
  assert.equal(composed(t2, primaryReading("t-1")).unreadSeat, true);
  const tNext = composed(t2, primaryReading("t-2"));
  assert.equal(tNext.unreadSeat, false);

  // openItems is null until the user opens or folds a line, is written only while the
  // Work-list view is on top, and resets as the user turns tabs or openingId advances.
  assert.equal(
    after(t1, (acts) => acts.setOpenItems(["item-1"])),
    t1,
  );
  const q1 = after(INITIAL_PANEL_STATE, (acts) =>
    acts.pushRoute({ view: "work-list" }),
  );
  assert.equal(q1.openItems, null);
  const q2 = after(q1, (acts) => acts.setOpenItems(["item-1", "item-2"]));
  assert.deepEqual(q2.openItems, ["item-1", "item-2"]);
  assert.equal(after(q2, (acts) => acts.selectWorkListTab("agent")).openItems, null);
  assert.equal(after(q2, (acts) => acts.closeRoutes()).openItems, null);
});

test("createPanelStore backs state in documentRuntime.registry and keeps its trail through what leaves the views standing", () => {
  const doc = document.implementation.createHTMLDocument("panel-store");
  const runtime = documentRuntimeFor(doc);
  const store = createPanelStore(runtime.registry, {
    reading: () => NO_READING,
    letGo: () => {},
  });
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
    assert.equal(store.setQuery("find"), true);
    assert.equal(store.setQuery("find"), false);
    store.toggleExpand();
    store.selectWorkListTab("agent");
    store.toggleUnfolded("resolved");
    assert.equal(trail(), none);
    assert.equal(atomRuns, 4);
    assert.equal(runtime.registry.get(store.atom).query, "find");
    assert.equal(runtime.registry.get(store.atom).workListTab, "agent");

    // Opening a route updates the trail synchronously.
    store.pushRoute({ view: "threads" });
    assert.equal(trail().length, 1);

    // Closing twice changes the trail once.
    store.closeRoutes();
    const closed = trail();
    assert.equal(closed.length, 0);
    assert.equal(store.closeRoutes(), false);
    assert.equal(trail(), closed);

    // Resetting the registry resets the Atom back to INITIAL_PANEL_STATE.
    store.pushRoute({ view: "menu" });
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
  const store = createPanelStore(runtime.registry, {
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
    assert.equal(store.popRoute(), true);
    assert.deepEqual(trail(), ["threads"]);
    assert.deepEqual(heard, [["threads"]]);
    assert.deepEqual(let_go, ["t-1"]);
    assert.notEqual(store.peek().opening, first);

    // Opened from Questions, it stands over Questions, keeping the list's route; an act
    // that leaves the trail as it was keeps the thread.
    store.pushRoute({ view: "work-list" });
    const workList = store.peek().trail[0];
    opens("t-2");
    assert.deepEqual(trail(), ["work-list", "t-2"]);
    assert.equal(store.peek().trail[0], workList);
    store.toggleExpand();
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
    store.selectWorkListTab("agent");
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
    store.offerUnread();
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
      store.setQuery("");
      store.selectWorkListTab("user");
      store.pushRoute({ view: "work-list" });
      assert.deepEqual(trail(), ["work-list"]);
    });
    assert.deepEqual(trail(), ["work-list"]);
    assert.deepEqual(heard, [["work-list"]]);
    assert.deepEqual(let_go, ["t-1", "t-4"]);

    // The way back from a thread moved to the page lets the move finish, leaving the
    // thread open there, and returns to the list.
    store.pushRoute({ view: "threads" });
    opens("t-6");
    movesToPage("t-6");
    const going = runtime.registry.get(reading).drawn;
    store.popRoute();
    assert.deepEqual(trail(), ["threads"]);
    assert.equal(runtime.registry.get(reading).drawn, going);

    // A route carrying what its view shows keeps its own, as Errors does its errors.
    store.pushRoute({ view: "errors", errors: [{ id: 1 }, { id: 2 }] });
    store.dropErrors(1);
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
  const panel = panelStore();
  const nav = panelNav();
  await standingPanel();
  const heard = [];
  const stop = documentRuntime.registry.subscribe(panel.atom, () =>
    heard.push(panel.top()?.view ?? null),
  );
  try {
    Atom.batch(() => {
      nav.openPanel({ view: "menu" }, { focus: false });
      assert.equal(panel.top()?.view, "menu");
      Atom.batch(() => {
        nav.openPanel({ view: "versions" }, { focus: false });
        assert.equal(panel.shows("versions"), true);
        assert.equal(panel.trail().length, 2);
        nav.goBack();
        assert.equal(panel.shows("menu"), true);
      });
      panel.setQuery("words");
      assert.equal(panel.peek().query, "words");
      nav.closePanel();
      assert.equal(panel.top(), undefined);
      nav.openPanel({ view: "threads" }, { focus: false });
      assert.equal(panel.shows("threads"), true);
    });
    // One change, to where the last act left it.
    assert.deepEqual(heard, ["threads"]);
  } finally {
    stop();
    await standingPanel();
  }
});

test("a door that takes the view from a thread, inside a batch, lets go of it once and reads its own view", async (t) => {
  const panel = panelStore();
  const nav = panelNav();
  await standingPanel({ thread: "t" });
  await standingBox(t);
  t.after(() => standingPanel());
  const stop = documentRuntime.registry.subscribe(panel.atom, () => {});
  t.after(stop);
  assert.equal(panel.top()?.thread, "t");
  Atom.batch(() => {
    panel.setQuery("");
    Atom.batch(() => {
      nav.openPanel({ view: "threads" }, { focus: false });
      assert.deepEqual(panel.top(), { view: "threads" });
    });
    assert.equal(panel.top()?.thread, undefined);
    nav.closePanel();
    assert.equal(panel.top(), undefined);
  });
  // The view let go of the thread, which closed (destination.js, `leave`).
  assert.equal(drawnNow(), null);
  assert.equal(panel.top(), undefined);
  // The thread opened anew is a thread the view shows again.
  record("t", "primary");
  assert.equal(panel.top()?.thread, "t");
});

// What waits on a view the panel shows waits on the view's own mount
// (panel-nodes.js, `standView`): its arrival completes once the view of its opening
// stands, at once where it stands already, and as false once a newer opening replaces
// it first (panel-nav.js, `viewArrival`).
test("a view's arrival completes as its view stands, and as false once another opening replaces it", async (t) => {
  const panel = panelStore();
  const nav = panelNav();
  await standingPanel();
  t.after(() => standingPanel());
  panel.pushRoute({ view: "menu" });
  const menu = nav.viewArrival();
  const unstand = standView(panel.peek().opening, "menu");
  t.after(unstand);
  assert.equal(await menu, true);
  assert.equal(await nav.viewArrival(), true);
  panel.pushRoute({ view: "versions" });
  const versions = nav.viewArrival();
  nav.closePanel();
  assert.equal(await versions, false);
});

// The box holds a list at the height it fits once the draw that shows it commits, and
// lets go of it as the user narrows what it shows, holding what it fits next a frame on
// (box-motion.js, `held`, `refit`).
test("a list holds the height it fits as it is drawn, and the height it fits next once its search narrows it", async (t) => {
  const panel = panelStore();
  const boxService = panelBox();
  await standingPanel();
  t.after(() => standingPanel());
  const view = document.createElement("div");
  let fits = 240;
  view.getBoundingClientRect = () =>
    new DOMRect(0, 0, 320, boxService.heldHeight() ?? fits);
  panel.pushRoute({ view: "menu" });
  t.after(standView(panel.peek().opening, "menu"));
  const { box } = await standingBox(t, view);

  box.before();
  box.after(true);
  assert.equal(boxService.heldHeight(), 240);

  fits = 140;
  panel.setQuery("words");
  assert.equal(boxService.heldHeight(), null);
  box.before();
  box.after(true);
  assert.equal(boxService.heldHeight(), null);
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  assert.equal(boxService.heldHeight(), 140);
});

// An overflowing list holds its uncapped content height so CSS max-height lets it expand
// when the viewport grows (such as leaving split-screen or closing the keyboard), without
// releasing the hold on height-only resizes; a resize that changes its width refits it.
test("a clamped list holds its content height across height-only resizes and refits when its width changes", async (t) => {
  const panel = panelStore();
  const boxService = panelBox();
  await standingPanel();
  t.after(() => standingPanel());
  const view = document.createElement("div");
  let width = 320;
  let cap = 131;
  let content = 480;
  view.getBoundingClientRect = () =>
    new DOMRect(0, 0, width, Math.min(boxService.heldHeight() ?? content, cap));
  Object.defineProperties(view, {
    clientHeight: { get: () => Math.min(boxService.heldHeight() ?? content, cap) },
    offsetHeight: { get: () => Math.min(boxService.heldHeight() ?? content, cap) },
    scrollHeight: { get: () => content },
  });
  panel.pushRoute({ view: "menu" });
  t.after(standView(panel.peek().opening, "menu"));
  const { box } = await standingBox(t, view);

  box.before();
  box.after(true);
  assert.equal(boxService.heldHeight(), 480);

  // Height-only resize (keyboard rise/dismiss, split-screen exit): keep the hold.
  cap = 468;
  window.dispatchEvent(new Event("resize"));
  assert.equal(boxService.heldHeight(), 480);

  // Resize while hidden (zero width): keep the hold rather than locking 0px.
  width = 0;
  window.dispatchEvent(new Event("resize"));
  assert.equal(boxService.heldHeight(), 480);

  // Width-changing resize (phone rotation, window narrow/widen): release and refit.
  width = 540;
  content = 320;
  window.dispatchEvent(new Event("resize"));
  assert.equal(boxService.heldHeight(), null);
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  assert.equal(boxService.heldHeight(), 320);
});

// A press in a thread's view is judged as the draw it causes commits, which the box
// runs after each draw (box-motion.js, `judgePress`): where what it grows
// stands below the press, the view holds the height it stood at. A press whose task
// ends having drawn nothing is judged by no later draw, as news arriving.
test("a press in a thread's view is judged by the draw it causes, and one that drew nothing by no later draw", async (t) => {
  const boxService = panelBox();
  await standingPanel({ thread: "t" });
  t.after(() => standingPanel());
  const view = document.createElement("div");
  view.dataset.lfThreadView = "";
  const pressed = document.createElement("p");
  const below = document.createElement("div");
  view.append(pressed, below);
  let grown = 0;
  view.getBoundingClientRect = () =>
    new DOMRect(0, 0, 320, boxService.heldHeight() ?? 200);
  pressed.getBoundingClientRect = () => new DOMRect(0, 10, 320, 20);
  below.getBoundingClientRect = () => new DOMRect(0, 40, 320, 100 + grown);
  const { box } = await standingBox(t, view);

  pressed.click();
  grown = 50;
  box.after(false);
  assert.equal(boxService.heldHeight(), 200);

  boxService.letGoHeight();
  pressed.click();
  await new Promise((resolve) => setTimeout(resolve));
  grown = 120;
  box.after(false);
  assert.equal(boxService.heldHeight(), null);
});

test("exhaustive state-space exploration: PanelStore actsOn and composed preserve trail, search, openingId, queryEdit, and unreadSeat invariants", () => {
  const actions = [
    ["pushMenu", (a) => a.pushRoute({ view: "menu" })],
    ["pushThreads", (a) => a.pushRoute({ view: "threads" })],
    ["pushWorkList", (a) => a.pushRoute({ view: "work-list" })],
    ["pushVersions", (a) => a.pushRoute({ view: "versions" })],
    ["pushThread", (a) => a.pushRoute({ view: "thread", thread: "t-1" })],
    ["pop", (a) => a.popRoute()],
    ["close", (a) => a.closeRoutes()],
    ["standRow", (a) => a.standRow()],
    ["doneWriting", (a) => a.doneWriting()],
    ["restMark", (a) => a.restRoutes("mark", "mark")],
    ["openSearch", (a) => a.openThreadsSearch()],
    ["closeSearch", (a) => a.closeThreadsSearch()],
    ["setQuery", (a) => a.setQuery("find")],
    ["tabAgent", (a) => a.selectWorkListTab("agent")],
    ["tabUser", (a) => a.selectWorkListTab("user")],
    ["toggleExpand", (a) => a.toggleExpand()],
    ["toggleResolved", (a) => a.toggleUnfolded("resolved")],
    ["offerUnread", (a) => a.offerUnread()],
    ["setOpenItems", (a) => a.setOpenItems(["q-1"])],
  ];
  const readings = [
    NO_READING,
    primaryReading("t-1"),
    { ...primaryReading("t-1"), primary: false },
    { drawn: drawnAt("t-1", "card"), handedOn: null, primary: true },
  ];
  // Key ignores openingId/queryEdit growth so BFS explores every distinct structural state.
  const structuralKey = (s) =>
    JSON.stringify([
      s.trail.map((r) => r.thread ?? r.view),
      s.query,
      s.searching,
      s.workListTab,
      s.threadExpanded,
      s.fieldExpanded,
      [...s.unfolded].sort(),
      s.openItems,
      s.restHere,
      s.unreadSeat,
    ]);

  const seen = new Set([structuralKey(INITIAL_PANEL_STATE)]);
  const queue = [INITIAL_PANEL_STATE];
  let transitions = 0;

  while (queue.length > 0 && seen.size < 2500) {
    const state = queue.shift();
    for (const [name, fn] of actions) {
      const next = after(state, fn);
      transitions += 1;

      assert.ok(next.openingId >= state.openingId, `${name}: openingId monotonic`);
      assert.ok(next.queryEdit >= state.queryEdit, `${name}: queryEdit monotonic`);
      if (next.query !== state.query) {
        assert.equal(
          next.queryEdit,
          state.queryEdit + 1,
          `${name}: queryEdit advances on change`,
        );
      }
      if (next.trail.length === 0) {
        assert.equal(
          next.threadExpanded,
          false,
          `${name}: empty trail clears threadExpanded`,
        );
      }
      if (next.openItems !== null) {
        assert.ok(
          next.trail.some((r) => r.view === "work-list"),
          `${name}: openItems only stands while work-list is in trail`,
        );
      }
      if (name === "close") {
        assert.deepEqual(next.trail, []);
        assert.equal(next.searching, false);
        assert.equal(next.threadExpanded, false);
        assert.equal(next.unfolded.size, 0);
      }
      if (name === "restMark") {
        assert.equal(next.fieldExpanded, false);
      }

      // Check composed() across every primary/card reading for this state.
      for (const reading of readings) {
        const view = composed(next, reading);
        assert.equal(view.unreadSeat, view.unreadSeatAt === view.opening);
        if (!reading.primary) {
          assert.equal(
            view.trail.at(-1)?.view === "thread",
            next.trail.at(-1)?.view === "thread",
            "non-primary reading never injects a thread into trail",
          );
        }
        if (reading.primary && reading.drawn?.at === "primary") {
          assert.equal(view.trail.at(-1)?.thread, reading.drawn.key);
        }
      }

      const key = structuralKey(next);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(next);
      }
    }
  }
  assert.ok(
    seen.size > 500,
    `explored ${seen.size} structural panel states (${transitions} transitions)`,
  );
});

test("panel tabs toggle open/closed and icon face names parked page drafts as unsent", async (t) => {
  const { createIcon } = await import("/runtime/panel/icon-press.js");
  const { clearDraft, latestSavedPageDraft, loadDraft, PAGE_DRAFT, saveDraft } =
    await import("/runtime/records/drafts.js");
  const { parkPageDraft } = await import("/runtime/records/draft-resume.js");
  const { Effect } = await import("/vendor/effect-ui.js");

  await standingPanel();
  const panel = panelStore();
  const nav = panelNav();
  const fieldStub = /** @type {any} */ ({
    said: Atom.make(null),
    passing: () => null,
  });
  const icon = Effect.runSync(
    createIcon(fieldStub).pipe(
      Effect.provideService(
        (await import("/runtime/panel/panel-state.js")).PanelStore,
        panel,
      ),
      Effect.provideService(
        (await import("/runtime/panel/panel-nav.js")).PanelNav,
        nav,
      ),
    ),
  );
  const parked = [];
  t.after(() => {
    panel.closeRoutes();
    clearDraft(PAGE_DRAFT);
    for (const ctx of parked) clearDraft(ctx);
  });

  // 1. Opening Threads and Questions/Tasks doors routes cleanly and closePanel puts them away.
  nav.openDoor("threads");
  assert.equal(panel.top()?.view, "threads");
  nav.closePanel();
  assert.equal(panel.top(), undefined);
  nav.openDoor("user");
  assert.equal(panel.top()?.view, "work-list");
  assert.equal(panel.peek().workListTab, "user");
  nav.openDoor("agent");
  assert.equal(panel.top()?.view, "work-list");
  assert.equal(panel.peek().workListTab, "agent");
  nav.closePanel();
  assert.equal(panel.top(), undefined);

  // 2. Parking two page drafts puts "2 drafts unsent" on the Leaf icon face, and
  //    latestSavedPageDraft returns the most recently parked draft.
  saveDraft(PAGE_DRAFT, "First parked comment");
  const p1 = parkPageDraft([5, 5]);
  assert.ok(p1);
  parked.push(p1);
  saveDraft(PAGE_DRAFT, "Second parked comment");
  const p2 = parkPageDraft([6, 6]);
  assert.ok(p2);
  parked.push(p2);
  assert.equal(loadDraft(PAGE_DRAFT), null);
  assert.equal(latestSavedPageDraft(), p2);
  const face = documentRuntime.registry.get(Atom.make((get) => icon.face(get)));
  assert.match(face.name, /2 drafts unsent/);
  assert.equal(face.says?.dot, "2 drafts unsent");
});
