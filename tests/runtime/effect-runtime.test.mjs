/* Document-scoped Effect runtime: active fiber cancellation, central defect reporting,
   and shared `AtomRegistry` wiring into `mountChrome` (`UiAtom.share`). */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Effect, Html, Schema, UiAtom } from "/vendor/effect-ui.js";
import { computed, effect, signal } from "/vendor/signals-core.js";
import {
  createDocumentRuntime,
  documentRuntime,
} from "/runtime/base/effect-runtime.js";
import {
  createStateAtom,
  following,
  invalidate,
  invalidation,
} from "/runtime/base/state-atom.js";
import {
  PAGE_CONTROL_RANK,
  readPageControls,
  registerPageControl,
} from "/runtime/base/page-controls.js";
import { createFloatingPanel } from "/runtime/panel/floating-panel.js";
import { statusEntryAtom } from "/runtime/panel/page-status.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import {
  EMPTY_PAGE_SEARCH,
  PageSearch,
  publishPageSearch,
} from "/runtime/state/page-search.js";
import { tickClock } from "/runtime/state/presence.js";
import { userChoice, userStore } from "/runtime/state/storage.js";
import {
  applicationPresenter,
  applicationRegionsPresented,
  applicationState,
  documentChanged,
  documentChangesAtom,
  presentDocument,
} from "/runtime/state/semantic-state.js";

test("createDocumentRuntime starts fibers synchronously, routes defects centrally, and cancels all fibers on close", async () => {
  const runtime = createDocumentRuntime();
  const defects = [];
  runtime.setDefectReporter((error, label) => defects.push({ error, label }));

  const order = [];
  let aborted = false;
  const stop = runtime.fork(
    Effect.gen(function* () {
      order.push("started");
      yield* Effect.tryPromise(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => {
              aborted = true;
              reject(signal.reason);
            });
          }),
      );
    }),
    "watcher",
  );
  order.push("after-fork");

  assert.deepEqual(order, ["started", "after-fork"]);
  assert.equal(aborted, false);

  // Interrupting via the returned cancel handle aborts synchronously and reports no defect.
  stop();
  assert.equal(aborted, true);
  assert.deepEqual(defects, []);

  // A fiber that dies with a defect routes to the central reporter with its label.
  const boom = new Error("unexpected boom");
  runtime.fork(Effect.die(boom), "broken loop");
  assert.equal(defects.length, 1);
  assert.equal(defects[0].error, boom);
  assert.equal(defects[0].label, "broken loop");

  // close() synchronously cancels every remaining active fiber without reporting defects.
  let closedCount = 0;
  for (let i = 0; i < 2; i++) {
    runtime.fork(
      Effect.tryPromise(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => {
              closedCount += 1;
              reject(signal.reason);
            });
          }),
      ),
      `worker-${i}`,
    );
  }
  runtime.close();
  assert.equal(closedCount, 2);
  assert.equal(defects.length, 1);

  // close() resets AtomRegistry resources and aborts fibers that call close() synchronously during startup.
  let resourceFinalized = false;
  const resource = Atom.make(
    Effect.acquireRelease(
      Effect.sync(() => "acquired"),
      () =>
        Effect.sync(() => {
          resourceFinalized = true;
        }),
    ),
  ).pipe(Atom.keepAlive);
  runtime.registry.get(resource);
  let reentrantAborted = false;
  runtime.fork(
    Effect.gen(function* () {
      runtime.close();
      yield* Effect.tryPromise(
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener("abort", () => {
              reentrantAborted = true;
              reject(signal.reason);
            });
          }),
      );
    }),
    "reentrant",
  );
  assert.equal(resourceFinalized, true);
  assert.equal(reentrantAborted, true);
});

test("mountChrome provides the document AtomRegistry so UiAtom.share readers follow updates", async (t) => {
  const countAtom = Atom.make(1).pipe(Atom.keepAlive);
  const Count = UiAtom.share(countAtom, { name: "Count", schema: Schema.Number });
  const CounterView = Html.component({
    name: "TestAtomCounter",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
    reads: { count: Count },
  }).make({
    init: () => null,
    update: ($) => $,
    view: (h) => h.span.children(String(h.reads.count)),
  });

  const host = document.createElement("div");
  document.body.append(host);
  const view = mountChrome(CounterView, host);
  t.after(() => {
    view.close();
    host.remove();
  });

  await view.draw({});
  assert.equal(host.textContent, "1");

  documentRuntime.registry.set(countAtom, 42);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(host.textContent, "42");
});

test("PageSearch is a read-only UiAtom that publishes match ranges per document without DOM equality walks", async (t) => {
  assert.equal(Atom.isWritable(PageSearch.atom), false);
  assert.equal("set" in PageSearch, false);

  const Reader = Html.component({
    name: "TestSearchReader",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
    reads: { search: PageSearch },
  }).make({
    init: () => null,
    update: ($) => $,
    view: (h) => {
      const { open, query, active, matches } = h.reads.search;
      return h.span.children(
        open ? `${query}:${active + 1}/${matches.length}` : "closed",
      );
    },
  });

  const host = document.createElement("div");
  const p = document.createElement("p");
  p.textContent = "alpha beta";
  document.body.append(host, p);
  const view = mountChrome(Reader, host);
  t.after(() => {
    publishPageSearch(EMPTY_PAGE_SEARCH);
    view.close();
    host.remove();
    p.remove();
  });

  await view.draw({});
  assert.equal(host.textContent, "closed");

  const text = /** @type {Text} */ (p.firstChild);
  const range = {
    startContainer: text,
    startOffset: 0,
    endContainer: text,
    endOffset: 5,
    collapsed: false,
  };
  publishPageSearch({
    open: true,
    query: "alpha",
    finding: false,
    active: 0,
    matches: /** @type {any} */ ([range]),
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(host.textContent, "alpha:1/1");

  // Publishing into an isolated document leaves this document's registry untouched.
  const other = document.implementation.createHTMLDocument("other");
  publishPageSearch(
    {
      open: true,
      query: "other",
      finding: false,
      active: 0,
      matches: /** @type {any} */ ([range]),
    },
    other,
  );
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(host.textContent, "alpha:1/1");

  publishPageSearch(EMPTY_PAGE_SEARCH);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(host.textContent, "closed");
});

test("createStateAtom exposes a read-only Effect Atom synchronized with Preact readers", (t) => {
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());

  const state = createStateAtom(
    { label: "idle", count: 0 },
    {
      equals: (a, b) => a.label === b.label && a.count === b.count,
      registry: runtime.registry,
    },
  );
  assert.equal(Atom.isWritable(state.atom), false);

  const preactComputed = computed(() => `${state.read().label}:${state.read().count}`);
  const effectSeen = [];
  const computedInsideEffect = [];
  const preactSeen = [];
  let shouldThrow = false;

  const stopEffect = runtime.registry.subscribe(state.atom, (next) => {
    effectSeen.push(next.label);
    computedInsideEffect.push(preactComputed.value);
    if (shouldThrow) throw new Error("subscriber failed");
  });
  const stopPreact = effect(() => {
    preactSeen.push(preactComputed.value);
  });
  t.after(() => {
    stopEffect();
    stopPreact();
  });

  // Equal write notifies neither graph.
  assert.equal(state.set({ label: "idle", count: 0 }), false);
  assert.deepEqual(effectSeen, []);
  assert.deepEqual(preactSeen, ["idle:0"]);

  // Changed write updates Preact computed before Effect subscriber runs.
  assert.equal(state.set({ label: "active", count: 1 }), true);
  assert.deepEqual(effectSeen, ["active"]);
  assert.deepEqual(computedInsideEffect, ["active:1"]);
  assert.deepEqual(preactSeen, ["idle:0", "active:1"]);

  // Throwing Effect subscriber must not strand Preact effects.
  shouldThrow = true;
  assert.throws(() => state.set({ label: "recovered", count: 2 }), /subscriber failed/);
  assert.deepEqual(preactSeen, ["idle:0", "active:1", "recovered:2"]);
  shouldThrow = false;

  // Calling state.set() inside a Preact effect must not leak Preact signals read by
  // Effect subscribers into the enclosing Preact effect's dependency set.
  const trigger = signal(0);
  const unrelated = signal("u0");
  let outerRuns = 0;
  const stopLeakWatcher = runtime.registry.subscribe(state.atom, () => {
    void unrelated.value;
  });
  const stopOuter = effect(() => {
    const n = trigger.value;
    outerRuns += 1;
    state.set({ label: `tick-${n}`, count: n });
  });
  t.after(() => {
    stopLeakWatcher();
    stopOuter();
  });
  assert.equal(outerRuns, 1);
  unrelated.value = "u1";
  assert.equal(outerRuns, 1);

  // Closing the DocumentRuntime resets the backing atom to its initial value.
  runtime.close();
  assert.deepEqual(state.peek(), { label: "idle", count: 0 });
});

test("createStateAtom.dispose releases its nodes and set survives runtime.close()", async (t) => {
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());

  const before = runtime.registry.getNodes().size;
  const state = createStateAtom("open", { registry: runtime.registry });
  assert.equal(state.peek(), "open");
  // The read-only atom stays mounted, and the value it reads with it.
  assert.equal(runtime.registry.getNodes().size, before + 2);

  state.set("updated");
  assert.equal(state.peek(), "updated");

  // Writes after runtime.close() (registry.reset()) must re-mount and survive idle ticks.
  runtime.close();
  assert.equal(state.peek(), "open");
  state.set("after-close");
  const probe = createStateAtom("probe", { registry: runtime.registry });
  const probeRemoved = Promise.withResolvers();
  runtime.registry.onNodeRemoved = () => probeRemoved.resolve();
  probe.dispose();
  await probeRemoved.promise;
  assert.equal(state.peek(), "after-close");

  const removed = Promise.withResolvers();
  runtime.registry.onNodeRemoved = () => removed.resolve();
  state.dispose();
  await removed.promise;
  assert.equal(runtime.registry.getNodes().size, before);
});

test("an invalidation moved inside a Preact effect subscribes it to no signal its readings read", (t) => {
  const moved = invalidation();
  const unrelated = signal(0);
  const reading = Atom.make((get) => {
    get(moved);
    return unrelated.value;
  });
  const follow = following(null, reading, () => {});
  const trigger = signal(0);
  let outerRuns = 0;
  const stop = effect(() => {
    void trigger.value;
    outerRuns += 1;
    invalidate(moved);
  });
  t.after(() => {
    stop();
    follow.stop();
  });
  unrelated.value = 1;
  assert.equal(outerRuns, 1);
});

test("a subscription is followed again once a reset of its registry took it away", (t) => {
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());
  const source = Atom.make(0);
  const heard = [];
  const listen = (value) => heard.push(value);
  let held = following(null, source, listen, runtime.registry);
  assert.equal(following(held, source, listen, runtime.registry), held);
  runtime.registry.set(source, 1);
  runtime.close();
  held = following(held, source, listen, runtime.registry);
  runtime.registry.set(source, 2);
  assert.deepEqual(heard, [1, 2]);
  held.stop();
});

// A script that presents the document several times, as the mounts of a page of widgets
// do, has each region owed at once and the readers of the document hear it once.
test("presentDocument claims every presenter at once and tells documentChanges subscribers once the script ends", async (t) => {
  const order = [];
  let active = true;
  const region = "test:present-document-order";
  const presenter = applicationPresenter({
    region,
    reading: () => {
      if (!active) return null;
      order.push("presenter-reading");
      return true;
    },
    paint: () => {},
  });
  const stopEffect = documentRuntime.registry.subscribe(documentChangesAtom, () => {
    order.push("effect-subscriber");
  });
  let firstPreact = true;
  const stopPreact = effect(() => {
    void documentChanged();
    if (firstPreact) firstPreact = false;
    else order.push("preact-subscriber");
  });
  t.after(() => {
    active = false;
    stopEffect();
    stopPreact();
    presenter.disconnect();
  });

  order.length = 0;
  const before = documentRuntime.registry.get(documentChangesAtom);
  const passes = [presentDocument(), presentDocument(), presentDocument()];
  assert.equal(applicationRegionsPresented([region]), false);
  assert.equal(documentRuntime.registry.get(documentChangesAtom), before);
  await Promise.all(passes);

  assert.equal(documentRuntime.registry.get(documentChangesAtom), before + 1);
  assert.deepEqual(order, [
    "presenter-reading",
    "presenter-reading",
    "presenter-reading",
    "effect-subscriber",
    "preact-subscriber",
  ]);
});

test("floating panel tracks dynamic registered page-control rows backed by createStateAtom without explicit repaint", async (t) => {
  const originalChrome = window.lfChrome;
  window.lfChrome = {
    rest: "row",
    setRest(next) {
      this.rest = next;
    },
  };
  const liveCount = createStateAtom("initial-row-value");
  registerPageControl({
    key: "test:dynamic-atom-row",
    rank: PAGE_CONTROL_RANK.commands,
    label: "Dynamic atom row",
    value: (get) => get(liveCount.atom),
    group: "page",
    press: () => {},
  });

  const panel = createFloatingPanel({
    pageSearchOpen: () => false,
    searchPageText: () => {},
    threadActions: {},
    registerChromeThreadPresentation: () => () => {},
    queueActions: { open: () => Promise.resolve(false) },
    withdraw: () => Promise.resolve(false),
    read: {
      firstUnread: () => Promise.resolve(false),
      observeFeedback: () => () => {},
    },
    obligations: { choicesOf: () => [] },
    onMe: {
      arrivesAtWith: () => false,
      lists: () => [],
      step: () => false,
      advance: () => false,
    },
    openThreadSubject: () => Promise.resolve(false),
    showsOnPage: () => false,
    resumeDraft: () => Promise.resolve(),
  });
  const container = document.createElement("div");
  document.body.append(container);
  t.after(() => {
    panel.host.remove();
    container.remove();
    window.lfChrome = originalChrome;
  });

  panel.mount(container);
  await new Promise((resolve) => setTimeout(resolve, 20));
  panel.host.querySelector(".lf-fp-leaf")?.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(panel.host.textContent ?? "", /initial-row-value/);

  // Updating only the row's createStateAtom must repaint the open menu automatically.
  liveCount.set("updated-row-value");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(panel.host.textContent ?? "", /updated-row-value/);
});

test("statusEntryAtom deduplicates unchanged clock ticks from the first tick onward", async (t) => {
  applicationState.setReach({ reach: "unreachable" });
  t.after(() => applicationState.setReach({ reach: "waiting" }));
  let notifications = 0;
  const stop = documentRuntime.registry.subscribe(statusEntryAtom, () => {
    notifications += 1;
  });
  t.after(stop);

  const initial = documentRuntime.registry.get(statusEntryAtom);
  assert.ok(initial !== null);
  await tickClock(() => {});
  await tickClock(() => {});
  assert.equal(notifications, 0);
});

test("readPageControls gates group evaluation and exitOnly filtering", () => {
  let groupReads = 0;
  let valueReads = 0;
  registerPageControl({
    key: "test:gated-control",
    rank: PAGE_CONTROL_RANK.commands,
    label: "Gated control",
    value: () => {
      valueReads += 1;
      return "v";
    },
    group: () => {
      groupReads += 1;
      return "page";
    },
    press: () => {},
  });

  const derivedExit = Atom.make((get) => readPageControls(get, { exitOnly: true }));
  documentRuntime.registry.get(derivedExit);
  assert.equal(groupReads, 0);
  assert.equal(valueReads, 0);

  const derivedNoGroup = Atom.make((get) => readPageControls(get));
  documentRuntime.registry.get(derivedNoGroup);
  assert.equal(groupReads, 0);
  assert.equal(valueReads, 1);

  const derivedWithGroup = Atom.make((get) =>
    readPageControls(get, { includeGroup: true }),
  );
  documentRuntime.registry.get(derivedWithGroup);
  assert.equal(groupReads, 1);
  assert.equal(valueReads, 2);
});

test("userChoice notifies Effect subscribers via readWith on writes and storage events", (t) => {
  const key = "lf-test-user-choice";
  t.after(() => userStore.set(key, null));
  const choice = userChoice(key, ["list", "summary"]);
  const derived = Atom.make((get) => choice.readWith(get) ?? "list");
  const seen = [];
  const stop = documentRuntime.registry.subscribe(
    derived,
    (value) => seen.push(value),
    {
      immediate: true,
    },
  );
  t.after(stop);
  assert.deepEqual(seen, ["list"]);

  choice.write("summary");
  assert.deepEqual(seen, ["list", "summary"]);

  userStore.set(key, "list");
  window.dispatchEvent(new Event("storage"));
  assert.deepEqual(seen, ["list", "summary", "list"]);
});

// A write in this document goes through the store, which hears no `"storage"` event of
// its own, from whatever code makes it.
test("userChoice follows a write to the store from elsewhere in the same document", (t) => {
  const key = "lf-test-user-choice-here";
  t.after(() => userStore.set(key, null));
  const choice = userChoice(key, ["list", "summary"]);
  const derived = Atom.make((get) => choice.readWith(get));
  const seen = [];
  const stop = documentRuntime.registry.subscribe(
    derived,
    (value) => seen.push(value),
    {
      immediate: true,
    },
  );
  t.after(stop);
  userStore.set(key, "summary");
  assert.equal(choice.read(), "summary");
  assert.deepEqual(seen, [null, "summary"]);
});

// A write to another key, or to another store, leaves a choice unread.
test("userChoice reads the store again only for a write to its own key", (t) => {
  const key = "lf-test-user-choice-own";
  t.after(() => userStore.set(key, null));
  userChoice(key, ["list", "summary"]);
  const { get } = userStore;
  const asked = [];
  userStore.get = (name) => {
    asked.push(name);
    return get.call(userStore, name);
  };
  t.after(() => {
    userStore.get = get;
  });
  userStore.set("lf-test-user-choice-other", "list");
  window.lfStorage.tabStore.set(key, "list");
  assert.deepEqual(asked, []);
  window.lfStorage.tabStore.set(key, null);
  userStore.set("lf-test-user-choice-other", null);
  userStore.set(key, "list");
  assert.deepEqual(asked, [key]);
});
