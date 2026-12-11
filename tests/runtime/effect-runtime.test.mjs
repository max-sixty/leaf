/* Document-scoped Effect runtime: active fiber cancellation, central defect reporting,
   and shared `AtomRegistry` wiring into `mountChrome` (`UiAtom.share`). */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  Atom,
  Command,
  Component,
  Context,
  Effect,
  Exit,
  FiberSet,
  Html,
  Layer,
  Scheduler,
  Schema,
  Scope,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  createDocumentRuntime,
  documentRuntime,
  documentRuntimeFor,
} from "/runtime/base/effect-runtime.js";
import {
  completeReadingReturn,
  readingReturn,
  watchReadingContinuity,
} from "/runtime/base/reading-continuity.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import {
  PAGE_CONTROL_RANK,
  readPageControls,
  registerPageControl,
} from "/runtime/base/page-controls.js";
import { createFloatingPanel } from "/runtime/panel/floating-panel.js";
import { statusEntryAtom } from "/runtime/panel/page-status.js";
import { mountChrome, mountRoot } from "/runtime/readings/effect-root.js";
import {
  EMPTY_PAGE_SEARCH,
  PageSearch,
  publishPageSearch,
} from "/runtime/state/page-search.js";
import {
  documentContextFor,
  getService,
  provideDocumentLayer,
} from "/runtime/base/document-context.js";
import { sinceSeenLayer } from "/runtime/host/since-seen.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { Presence } from "/runtime/state/presence.js";
import { tabStore } from "/runtime/state/tab-store.js";
import { servedState } from "../served.mjs";
import "./boot.mjs";
import { userChoice, userStore } from "/runtime/state/storage.js";
import {
  documentStage,
  applicationRegionsPresented,
  applicationState,
  documentChangesAtom,
  presentDocument,
} from "/runtime/state/semantic-state.js";

test("createDocumentRuntime starts fibers synchronously, routes defects centrally, and cancels all fibers on close", async () => {
  const defects = [];
  const runtime = createDocumentRuntime();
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

test("createDocumentRuntime.makeHandle starts synchronously, uses async scheduler, routes defects, and interrupts on close", async () => {
  const defects = [];
  const runtime = createDocumentRuntime();
  runtime.setDefectReporter((error, label) => defects.push({ error, label }));

  const handle = runtime.makeHandle("slot");
  const order = [];
  let aborted = false;
  const afterYield = Promise.withResolvers();
  handle.run(
    Effect.gen(function* () {
      order.push("started");
      yield* Effect.yieldNow;
      order.push("after-yield");
      afterYield.resolve();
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
  );
  order.push("after-run");
  queueMicrotask(() => order.push("microtask"));
  await afterYield.promise;
  assert.deepEqual(order, ["started", "after-run", "microtask", "after-yield"]);

  // A fiber that dies with a defect routes to the central reporter with its label,
  // and the handle remains usable until the runtime closes.
  const boom = new Error("slot defect");
  handle.run(Effect.die(boom));
  assert.equal(aborted, true);
  assert.equal(defects.length, 1);
  assert.equal(defects[0].error, boom);
  assert.equal(defects[0].label, "slot");

  // close() interrupts an active handle fiber synchronously without reporting a defect.
  let closedAborted = false;
  handle.run(
    Effect.tryPromise(
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            closedAborted = true;
            reject(signal.reason);
          });
        }),
    ),
  );
  runtime.close();
  assert.equal(closedAborted, true);
  assert.equal(defects.length, 1);
});

test("documentRuntime.reportDefect routes errors cleanly and continuity subscribers stay isolated from sibling listeners", (t) => {
  const defects = [];
  t.after(
    documentRuntime.setDefectReporter((error, label) => defects.push({ error, label })),
  );
  const direct = new Error("direct defect");
  documentRuntime.reportDefect(direct, "Presentation failed");
  const seen = [];
  const boom = new Error("listener threw");
  const stopBad = watchReadingContinuity(() => {
    throw boom;
  });
  const stopGood = watchReadingContinuity((value) => seen.push(value));
  t.after(() => {
    stopBad();
    stopGood();
  });
  Object.defineProperty(document, "visibilityState", {
    value: "hidden",
    configurable: true,
  });
  document.dispatchEvent(new Event("visibilitychange"));
  Object.defineProperty(document, "visibilityState", {
    value: "visible",
    configurable: true,
  });
  document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(seen, [false]);
  assert.deepEqual(defects, [
    { error: direct, label: "Presentation failed" },
    { error: boom, label: "Reading continuity listener failed" },
  ]);
});

test("an Effect UI instance that fails reaches the document's defect reporter, which a blank child would otherwise hide", async (t) => {
  const doc = document.implementation.createHTMLDocument("failing");
  const defects = [];
  documentRuntimeFor(doc).setDefectReporter((error, label) =>
    defects.push({ error, label }),
  );
  const thrown = new Error("the subscription called what isn't there");
  const Broken = Html.component({
    name: "Broken",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    subscriptions: () => [
      Subscription.direct("broken", undefined, undefined, () => {
        throw thrown;
      }),
    ],
    view: (h) => h.span,
  });
  const Outer = Html.component({
    name: "Outer",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.children(Broken(h, { key: "broken", props: {} })),
  });
  const scope = Scope.makeUnsafe();
  t.after(() => void Effect.runFork(Scope.close(scope, Exit.void)));
  const box = doc.createElement("div");
  Effect.runSync(
    mountRoot(Outer, {}, box, { key: "outer" }).pipe(Scope.provide(scope)),
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(box.querySelector("span"), null);
  assert.ok(
    defects.some(({ error }) => error === thrown),
    `reported: ${defects.map(({ label }) => label).join("; ")}`,
  );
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
  const view = mountChrome(CounterView, host, Atom.make({}));
  t.after(() => {
    view.close();
    host.remove();
  });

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
  const view = mountChrome(Reader, host, Atom.make({}));
  t.after(() => {
    publishPageSearch(EMPTY_PAGE_SEARCH);
    view.close();
    host.remove();
    p.remove();
  });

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

test("createStateAtom exposes a read-only Effect Atom that an unchanged write leaves still", (t) => {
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

  const seen = [];
  let shouldThrow = false;
  const stop = runtime.registry.subscribe(state.atom, (next) => {
    seen.push(next.label);
    if (shouldThrow) throw new Error("subscriber failed");
  });
  t.after(stop);

  // An equal write notifies no one.
  assert.equal(state.set({ label: "idle", count: 0 }), false);
  assert.deepEqual(seen, []);

  assert.equal(state.set({ label: "active", count: 1 }), true);
  assert.deepEqual(seen, ["active"]);

  // A throwing subscriber leaves the value it threw at.
  shouldThrow = true;
  assert.throws(() => state.set({ label: "recovered", count: 2 }), /subscriber failed/);
  assert.deepEqual(state.peek(), { label: "recovered", count: 2 });
  shouldThrow = false;

  // Closing the DocumentRuntime resets the backing atom to its initial value.
  runtime.close();
  assert.deepEqual(state.peek(), { label: "idle", count: 0 });
});

test("createStateAtom.dispose releases its nodes", async (t) => {
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());

  const before = runtime.registry.getNodes().size;
  const state = createStateAtom("open", { registry: runtime.registry });
  assert.equal(state.peek(), "open");
  // The read-only atom stays mounted, and the value it reads with it.
  assert.equal(runtime.registry.getNodes().size, before + 2);

  state.set("updated");
  assert.equal(state.peek(), "updated");

  const removed = Promise.withResolvers();
  runtime.registry.onNodeRemoved = () => removed.resolve();
  state.dispose();
  await removed.promise;
  assert.equal(runtime.registry.getNodes().size, before);
});

// A script that presents the document several times, as the mounts of a page of widgets
// do, has each region owed at once and the readers of the document hear it once.
test("presentDocument claims every presenter at once and tells documentChangesAtom subscribers once the script ends", async (t) => {
  const order = [];
  let active = true;
  const region = "test:present-document-order";
  const presenter = documentStage({
    region,
    reading: () => {
      if (!active) return null;
      order.push("presenter-reading");
      return {};
    },
    paint: () => {},
  });
  const stopEffect = documentRuntime.registry.subscribe(documentChangesAtom, () => {
    order.push("effect-subscriber");
  });
  t.after(() => {
    active = false;
    stopEffect();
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
  await getService(Presence).tickClock(() => {});
  await getService(Presence).tickClock(() => {});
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

test("userChoice notifies Effect subscribers via read on writes and storage events", (t) => {
  const key = "lf-test-user-choice";
  t.after(() => userStore.set(key, null));
  const choice = userChoice(key, ["list", "summary"]);
  const derived = Atom.make((get) => choice.read(get) ?? "list");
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
  const derived = Atom.make((get) => choice.read(get));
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
  assert.equal(choice.read(readAtom), "summary");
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

test("background service layers use MixedScheduler('async') while mountRoot keeps MixedScheduler('sync')", async (t) => {
  const doc = document.implementation.createHTMLDocument("schedulers");
  class ProbeService extends Context.Service()("test/ProbeService") {}
  const events = [];
  let serviceMode = "";
  const probeLayer = Layer.effect(
    ProbeService,
    Effect.gen(function* () {
      serviceMode = (yield* Scheduler.Scheduler).executionMode;
      const runFork = yield* FiberSet.makeRuntime();
      return {
        run: () =>
          runFork(
            Effect.yieldNow.pipe(
              Effect.andThen(Effect.sync(() => events.push("service"))),
            ),
          ),
      };
    }),
  );
  t.after(provideDocumentLayer(doc, probeLayer));
  getService(ProbeService, doc).run();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(serviceMode, "async");
  assert.deepEqual(events, []);
  await setImmediate();
  assert.deepEqual(events, ["service"]);

  let uiMode = "";
  const UiSync = Command.make("UiSync", {}, () =>
    Effect.gen(function* () {
      uiMode = (yield* Scheduler.Scheduler).executionMode;
      yield* Effect.yieldNow;
      events.push("ui");
    }).pipe(Effect.as(Component.noop)),
  );
  const Msg = UiSchema.TaggedEnum({ Go: {} });
  const UiProbe = Html.component({
    name: "UiSchedulerProbe",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Msg,
  }).make({
    init: () => null,
    update: {
      Go: ($) => $.run(UiSync.make({})),
    },
    view: (h) => h.button.on("click", Msg.Go()).children("go"),
  });
  const scope = Scope.makeUnsafe();
  t.after(() => void Effect.runFork(Scope.close(scope, Exit.void)));
  const box = doc.createElement("div");
  await Effect.runPromise(
    mountRoot(UiProbe, {}, box, { key: "ui-probe" }).pipe(
      Effect.provideContext(documentContextFor(doc)),
      Scope.provide(scope),
    ),
  );
  box.querySelector("button").click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(uiMode, "sync");
  assert.deepEqual(events, ["service", "ui"]);
});

test("sinceSeenLayer ignores a window blur into a same-page frame before the next task", async (t) => {
  completeReadingReturn(readingReturn());
  let windowFocused = true;
  const priorHasFocus = Object.getOwnPropertyDescriptor(document, "hasFocus");
  document.hasFocus = () => windowFocused;
  tabStore.set("lf-seen-handoff", null);
  t.after(() => {
    tabStore.set("lf-seen-handoff", null);
    if (priorHasFocus) Object.defineProperty(document, "hasFocus", priorHasFocus);
    else delete (/** @type {any} */ (document).hasFocus);
  });

  const seenMarks = [];
  t.after(
    provideDocumentLayer(
      document,
      sinceSeenLayer({ markSeen: (rev) => seenMarks.push(rev) }).pipe(
        Layer.provide(
          Layer.succeed(DocumentConfig, {
            ...readDocumentConfig(document),
            liveRoot: true,
          }),
        ),
      ),
    ),
  );
  applicationState.identify(1);
  applicationState.captureDocument({
    ...applicationState.peek().document,
    revision: 1,
    registry: {},
    authored: new Map(),
    descriptors: new Map(),
  });
  applicationState.adopt(servedState({ taken: 1 }));

  // Blurring into an in-page frame leaves focus on this window after the blur microtask;
  // `runBlur` must yield a full task rather than calling `leave()` on a microtask.
  windowFocused = false;
  window.dispatchEvent(new window.Event("blur"));
  queueMicrotask(() => {
    windowFocused = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  await setImmediate();
  assert.deepEqual(seenMarks, []);
  assert.equal(tabStore.get("lf-seen-handoff"), null);

  // A blur whose focus stays outside the page records `leave()` after the yield.
  windowFocused = false;
  window.dispatchEvent(new window.Event("blur"));
  await setImmediate();
  assert.deepEqual(seenMarks, [1]);
  assert.equal(JSON.parse(tabStore.get("lf-seen-handoff")).revision, 1);
});
