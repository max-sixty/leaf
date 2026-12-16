/* Document-scoped Effect runtime: fault reporting through the window, and the shared
   `AtomRegistry` wired into `mountChrome` (`UiAtom.share`). */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Context,
  Effect,
  Exit,
  FiberSet,
  Html,
  Layer,
  Queue,
  Scheduler,
  Schema,
  Scope,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime, documentRuntimeFor } from "/runtime/base/effect-runtime.js";
import {
  completeReadingReturn,
  readingReturn,
} from "/runtime/base/reading-continuity.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import {
  PAGE_CONTROL_RANK,
  readPageControls,
  registerPageControl,
} from "/runtime/base/page-controls.js";
import { createFloatingPanel } from "/runtime/panel/floating-panel.js";
import { FloatingPanel } from "/runtime/panel/panel-host.js";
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
import { chromeRest, preference, tabValue } from "/runtime/state/storage.js";
import { servedState } from "../served.mjs";
import "./boot.mjs";
import {
  documentStage,
  applicationRegionsPresented,
  applicationState,
  presentDocument,
} from "/runtime/state/semantic-state.js";

test("an Effect UI instance that fails is offered to the document's faults, which a blank child would otherwise hide", async (t) => {
  const doc = document.implementation.createHTMLDocument("failing");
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
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(box.querySelector("span"), null);
  const faults = Effect.runSync(Queue.takeAll(documentRuntimeFor(doc).faults));
  assert.ok(
    faults.some(({ reason }) => reason === thrown),
    `reported: ${faults.map(({ label }) => label).join("; ")}`,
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
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());

  const state = createStateAtom(
    { label: "idle", count: 0 },
    {
      equals: (a, b) => a.label === b.label && a.count === b.count,
      registry: registry,
    },
  );
  assert.equal(Atom.isWritable(state.atom), false);

  const seen = [];
  let shouldThrow = false;
  const stop = registry.subscribe(state.atom, (next) => {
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

  // Resetting the registry resets the backing atom to its initial value.
  registry.reset();
  assert.deepEqual(state.peek(), { label: "idle", count: 0 });
});

test("createStateAtom.dispose releases its nodes", async (t) => {
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());

  const before = registry.getNodes().size;
  const state = createStateAtom("open", { registry: registry });
  assert.equal(state.peek(), "open");
  // The read-only atom stays mounted, and the value it reads with it.
  assert.equal(registry.getNodes().size, before + 2);

  state.set("updated");
  assert.equal(state.peek(), "updated");

  const removed = Promise.withResolvers();
  registry.onNodeRemoved = () => removed.resolve();
  state.dispose();
  await removed.promise;
  assert.equal(registry.getNodes().size, before);
});

// A script that presents the document several times, as the mounts of a page of widgets
// do, has each region owed at once, and each region paints once the script ends.
test("presentDocument claims every presenter at once and each paints once the script ends", async (t) => {
  let painted = 0;
  let active = true;
  const region = "test:present-document-order";
  const presenter = documentStage({
    region,
    reading: () => (active ? {} : null),
    paint: () => {
      painted += 1;
    },
  });
  t.after(() => {
    active = false;
    presenter.disconnect();
  });

  const passes = [presentDocument(), presentDocument(), presentDocument()];
  assert.equal(applicationRegionsPresented([region]), false);
  assert.equal(painted, 0);
  await Promise.all(passes);
  assert.equal(applicationRegionsPresented([region]), true);
  assert.equal(painted, 1);
});

test("floating panel tracks dynamic registered page-control rows backed by createStateAtom without explicit repaint", async (t) => {
  const priorLayout = document.documentElement.getAttribute("data-lf-layout");
  document.documentElement.setAttribute("data-lf-layout", "column");
  localStorage.removeItem("lf-chrome-rest");
  window.dispatchEvent(new window.StorageEvent("storage", { key: "lf-chrome-rest" }));
  const liveCount = createStateAtom("initial-row-value");
  registerPageControl({
    key: "test:dynamic-atom-row",
    rank: PAGE_CONTROL_RANK.commands,
    label: "Dynamic atom row",
    value: (get) => get(liveCount.atom),
    group: "page",
    press: () => {},
  });

  // The document's root draws the panel (panel-host.js); a chrome root stands for it here.
  const container = document.createElement("div");
  document.body.append(container);
  const view = mountChrome(FloatingPanel, container, Atom.make({}));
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
    onMe: {
      arrivesAtWith: () => false,
      lists: () => [],
      step: () => false,
      advance: () => false,
    },
    openThreadSubject: () => Promise.resolve(false),
    showsOnPage: () => false,
    // No thread stands open.
    threadOpening: {
      drawn: () => null,
      handedOn: () => null,
      primaryOwner: () => null,
      record: () => {},
      leave: () => {},
    },
    resumeDraft: () => Promise.resolve(),
    commentOnTarget: () => {},
    // No thread's message is drawn or settled here.
    messageCommands: {},
  });
  t.after(() => {
    view.close();
    container.remove();
    if (priorLayout === null)
      document.documentElement.removeAttribute("data-lf-layout");
    else document.documentElement.setAttribute("data-lf-layout", priorLayout);
    localStorage.removeItem("lf-chrome-rest");
    window.dispatchEvent(new window.StorageEvent("storage", { key: "lf-chrome-rest" }));
  });

  panel.mount();
  await new Promise((resolve) => setTimeout(resolve));
  panel.host.querySelector(".lf-fp-leaf")?.click();
  await new Promise((resolve) => setTimeout(resolve));
  assert.match(panel.host.textContent ?? "", /initial-row-value/);

  // Updating only the row's createStateAtom must repaint the open menu automatically.
  liveCount.set("updated-row-value");
  await new Promise((resolve) => setTimeout(resolve));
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

// A preference the user arranges, under its own key so no other test's write reaches it.
const testPreference = (t, key) => {
  t.after(() => localStorage.removeItem(key));
  return preference({
    key,
    schema: Schema.Literals(["list", "summary"]),
    defaultValue: () => "list",
  });
};

test("a preference follows its own writes and another document's", (t) => {
  const key = "lf-test-preference";
  const choice = testPreference(t, key);
  const seen = [];
  t.after(
    documentRuntime.registry.subscribe(choice, (value) => seen.push(value), {
      immediate: true,
    }),
  );
  assert.deepEqual(seen, ["list"]);

  documentRuntime.registry.set(choice, "summary");
  assert.deepEqual(seen, ["list", "summary"]);
  assert.equal(localStorage.getItem(key), JSON.stringify("summary"));

  // The browser tells this document of another document's write with `storage`, here
  // one back to the value this document read before its own write.
  localStorage.setItem(key, JSON.stringify("list"));
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  assert.deepEqual(seen, ["list", "summary", "list"]);

  // A value the preference can't read stands for no choice, after a choice too.
  localStorage.setItem(key, JSON.stringify("summary"));
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  localStorage.setItem(key, "summary");
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  assert.equal(readAtom(choice), "list");

  // A clear names no key.
  localStorage.setItem(key, JSON.stringify("summary"));
  window.dispatchEvent(new window.StorageEvent("storage", { key }));
  localStorage.removeItem(key);
  window.dispatchEvent(new window.StorageEvent("storage", { key: null }));
  assert.equal(readAtom(choice), "list");
});

// A press that leaves the preference as it reads, such as unfolding a panel that stands
// unfolded by default, keeps the default as the default rather than storing it.
test("a write of the value a preference reads stores nothing", (t) => {
  const key = "lf-test-preference-unchanged";
  const choice = testPreference(t, key);
  documentRuntime.registry.set(choice, "list");
  assert.equal(localStorage.getItem(key), null);
  assert.equal(readAtom(choice), "list");
});

// The panel folds in one batch that also moves its view, which reads the fold.
test("a write shows at once to a reader in the same batch", (t) => {
  const key = "lf-test-preference-batched";
  const choice = testPreference(t, key);
  t.after(documentRuntime.registry.mount(choice));
  Atom.batch(() => {
    documentRuntime.registry.set(choice, "summary");
    assert.equal(readAtom(choice), "summary");
  });
  assert.equal(localStorage.getItem(key), JSON.stringify("summary"));
});

test("chromeRest defaults to row only for column-only layouts and mark otherwise", (t) => {
  const priorLayout = document.documentElement.getAttribute("data-lf-layout");
  t.after(() => {
    if (priorLayout === null)
      document.documentElement.removeAttribute("data-lf-layout");
    else document.documentElement.setAttribute("data-lf-layout", priorLayout);
    localStorage.removeItem("lf-chrome-rest");
    window.dispatchEvent(new window.StorageEvent("storage", { key: "lf-chrome-rest" }));
  });
  const readDefault = (layout) => {
    localStorage.removeItem("lf-chrome-rest");
    if (layout === null) document.documentElement.removeAttribute("data-lf-layout");
    else document.documentElement.setAttribute("data-lf-layout", layout);
    window.dispatchEvent(new window.StorageEvent("storage", { key: "lf-chrome-rest" }));
    return readAtom(chromeRest);
  };
  assert.equal(readDefault("column"), "row");
  assert.equal(readDefault("workspace"), "mark");
  assert.equal(readDefault("column workspace"), "mark");
  assert.equal(readDefault("workspace column"), "mark");
  assert.equal(readDefault(null), "mark");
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
  const handedOn = tabValue("lf-seen-handoff");
  documentRuntime.registry.set(handedOn, undefined);
  t.after(() => {
    documentRuntime.registry.set(handedOn, undefined);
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
  assert.equal(documentRuntime.registry.get(handedOn), undefined);

  // A blur whose focus stays outside the page records `leave()` after the yield.
  windowFocused = false;
  window.dispatchEvent(new window.Event("blur"));
  await setImmediate();
  assert.deepEqual(seenMarks, [1]);
  assert.equal(documentRuntime.registry.get(handedOn).revision, 1);
});
