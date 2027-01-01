/* Document-scoped Effect runtime: fault reporting through the window, and the shared
   `AtomRegistry` wired into `mountChrome` (`UiAtom.share`). */
import assert from "node:assert/strict";
import test from "node:test";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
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
import {
  documentRuntime,
  documentRuntimeFor,
  Faults,
} from "/runtime/base/effect-runtime.js";
import {
  completeReadingReturn,
  readingReturn,
} from "/runtime/base/reading-continuity.js";
import { createStateAtom, readAtom } from "/runtime/base/state-atom.js";
import { readPageControls, registerPageControl } from "/runtime/base/page-controls.js";
import { makeClearedAtom } from "/runtime/panel/icon-gestures.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { createPanel } from "/runtime/panel/panel.js";
import { answering } from "./acts.mjs";
import { FloatingPanel } from "/runtime/panel/panel-view.js";
import { statusEntryAtom } from "/runtime/panel/page-status.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { openLayer } from "./open-layer.mjs";
import { effectTest, storyTest } from "./effect-test.mjs";
import { handsBusy, userInputsLayer } from "/runtime/dom/user-inputs.js";
import { EMPTY_PAGE_SEARCH } from "/runtime/state/page-search.js";
import { PageSearch } from "/runtime/annotations/composing/page-search.js";
import { PanelActs, viewChannel } from "/runtime/panel/panel-events.js";
import { sinceSeenLayer } from "/runtime/host/since-seen.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { Versions } from "/runtime/features/version.js";
import { DocumentConfig, readDocumentConfig } from "/runtime/state/context.js";
import { ServerClock } from "/runtime/state/clock.js";
import { chromeRest, preference, tabValue } from "/runtime/state/storage.js";
import { servedState, servedThread } from "../served.mjs";
import { settled } from "./timing.mjs";
import { PanelStore } from "/runtime/panel/panel-state.js";
import { useBoot } from "./boot.mjs";
import { applicationState } from "/runtime/state/semantic-state.js";

const boot = useBoot();
const { mountChrome, mountTree } = boot;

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
    mountRoot(Outer, {}, box, { key: "outer" }).pipe(
      Effect.provideContext(documentRuntimeFor(doc).context),
      Scope.provide(scope),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve));
  assert.equal(box.querySelector("span"), null);
  const faults = Effect.runSync(
    Effect.gen(function* () {
      return yield* Queue.takeAll(yield* Faults);
    }).pipe(Effect.provide(documentRuntimeFor(doc).layer)),
  );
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

test("PageSearch is a read-only reading of the page's search, closed while no search stands", async (t) => {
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
  document.body.append(host);
  const view = mountChrome(Reader, host, Atom.make({}));
  t.after(() => {
    view.close();
    host.remove();
  });
  assert.equal(host.textContent, "closed");
  assert.equal(documentRuntime.registry.get(PageSearch.atom), EMPTY_PAGE_SEARCH);
});

test("createStateAtom's atom notifies no one of an unchanged write", (t) => {
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());

  const state = createStateAtom(
    { label: "idle", count: 0 },
    {
      equals: (a, b) => a.label === b.label && a.count === b.count,
      registry: registry,
    },
  );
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

test("a reading that gets a state atom reads a write made earlier in the same batch", (t) => {
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());

  const state = createStateAtom(1, { registry: registry });
  const doubled = Atom.make((get) => get(state.atom) * 2);
  // A view follows the reading, so its node stands before the write.
  t.after(registry.mount(doubled));
  assert.equal(registry.get(doubled), 2);

  let read;
  Atom.batch(() => {
    state.set(2);
    read = registry.get(doubled);
  });
  assert.equal(read, 4);
});

test("createStateAtom.dispose releases its nodes", async (t) => {
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());

  const before = registry.getNodes().size;
  const state = createStateAtom("open", { registry: registry });
  assert.equal(state.peek(), "open");
  // The atom stays mounted, and its value with it.
  assert.equal(registry.getNodes().size, before + 1);

  state.set("updated");
  assert.equal(state.peek(), "updated");

  const removed = Promise.withResolvers();
  registry.onNodeRemoved = () => removed.resolve();
  state.dispose();
  await removed.promise;
  assert.equal(registry.getNodes().size, before);
});

// The cookie a preference keeps under `key` (state/storage.ts), decoded, or undefined.
const keptCookie = (key) => {
  const kept = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(`${key}=`));
  return kept && decodeURIComponent(kept.slice(key.length + 1));
};
// Write `value` under `key` as another page of the host does, or remove the key.
const keepCookie = (key, value) => {
  document.cookie =
    value === undefined
      ? `${key}=; Path=/; Max-Age=0`
      : `${key}=${encodeURIComponent(value)}; Path=/`;
};
// What the browser fires as the reader comes back to the tab.
const comeBack = () => window.dispatchEvent(new window.Event("visibilitychange"));

const withLayoutRest = (t, layout) => {
  const prior = document.documentElement.getAttribute("data-lf-layout");
  const set = (next) => {
    keepCookie("lf-chrome-rest", undefined);
    if (next === null) document.documentElement.removeAttribute("data-lf-layout");
    else document.documentElement.setAttribute("data-lf-layout", next);
    comeBack();
    return readAtom(chromeRest);
  };
  t.after(() => void set(prior));
  if (layout !== undefined) set(layout);
  return set;
};

// A floating panel over a page with no thread, list or search of its own.
const floatingPanel = () =>
  answering(
    createPanel,
    {
      commentOn: () => {},
      showsOnPage: () => false,
      commands: {},
    },
    boot.context,
  );

// The panel as the document's root draws it: the panel's Feature (panel.js,
// `features`), in its slot.
const panelRoot = (panel) =>
  Html.component({
    name: "TestPanelRoot",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  })
    .make({
      init: () => null,
      update: ($) => $,
      view: (h) =>
        h.div.children(
          FloatingPanel.render(h, { key: "panel", props: {}, fallback: () => h.span }),
        ),
    })
    .pipe(
      Component.provide(
        // The channels the application provides the panel's view (application.js).
        panel.features.panel.pipe(Layer.provide(viewChannel(PanelActs))),
      ),
    );

test("floating panel tracks dynamic registered page-control rows backed by createStateAtom without explicit repaint", async (t) => {
  withLayoutRest(t, "column");
  const liveCount = createStateAtom("initial-row-value");
  registerPageControl({
    key: "test:dynamic-atom-row",
    label: "Dynamic atom row",
    value: (get) => get(liveCount.atom),
    press: () => {},
  });

  const panel = floatingPanel();
  // The document's root draws the panel (panel.js); a chrome root stands for it here.
  const container = document.createElement("div");
  document.body.append(container);
  const view = mountChrome(panelRoot(panel), container, Atom.make({}));
  t.after(() => {
    view.close();
    container.remove();
  });

  container.querySelector(".lf-fp-icon")?.click();
  await view.committed();
  container.querySelector('[data-lf-tab="menu"]')?.click();
  await view.committed();
  assert.match(container.textContent ?? "", /initial-row-value/);

  // Updating only the row's createStateAtom must repaint the open menu automatically.
  liveCount.set("updated-row-value");
  await view.committed();
  assert.match(container.textContent ?? "", /updated-row-value/);
});

// The panel's work on its box binds as the document's root draws the box and goes with
// it (panel.js, `PanelHost`): the panel stands as the page's primary thread
// presentation while its box stands, and a box drawn again binds again.
test("the floating panel's work on its box lives as long as the box", async (t) => {
  const panel = floatingPanel();
  const { primaryNow } = await import("/runtime/records/thread/destination.js");
  const container = document.createElement("div");
  document.body.append(container);
  t.after(() => container.remove());
  const draw = () => mountChrome(panelRoot(panel), container, Atom.make({}));
  const reads = () => container.contains(primaryNow()?.owner ?? null);
  const first = draw();
  assert.equal(reads(), true);
  first.close();
  await Promise.resolve();
  assert.equal(primaryNow(), null);
  const again = draw();
  t.after(() => again.close());
  assert.equal(reads(), true);
  assert.ok(container.querySelector("leaf-floating-panel"));
});

test("statusEntryAtom deduplicates unchanged clock ticks from the first tick onward", async (t) => {
  let notifications = 0;
  const stop = documentRuntime.registry.subscribe(statusEntryAtom, () => {
    notifications += 1;
  });
  t.after(stop);

  await boot.get(ServerClock).tickClock(() => {});
  await boot.get(ServerClock).tickClock(() => {});
  assert.equal(notifications, 0);
});

test("readPageControls reads no row's fields but an exit's under exitOnly", () => {
  let valueReads = 0;
  registerPageControl({
    key: "test:gated-control",
    label: "Gated control",
    value: () => {
      valueReads += 1;
      return "v";
    },
    press: () => {},
  });

  const exits = Atom.make((get) => readPageControls(get, { exitOnly: true }));
  documentRuntime.registry.get(exits);
  assert.equal(valueReads, 0);

  const every = Atom.make((get) => readPageControls(get));
  documentRuntime.registry.get(every);
  assert.equal(valueReads, 1);
});

// A preference the user arranges, under its own key so no other test's write reaches it.
const testPreference = (t, key) => {
  t.after(() => keepCookie(key, undefined));
  return preference({
    key,
    schema: Schema.Literals(["list", "summary"]),
    defaultValue: () => "list",
  });
};

test("a preference follows its own writes and, as the tab comes back, another page's", (t) => {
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
  assert.equal(keptCookie(key), JSON.stringify("summary"));

  // Coming back to a tab whose cookie no other page changed leaves the choice standing,
  // with no step through the default.
  comeBack();
  assert.deepEqual(seen, ["list", "summary"]);

  // No event tells this document of another page's write; it reads the cookie again as
  // the reader comes back to the tab, here one back to the value it read before its own.
  keepCookie(key, JSON.stringify("list"));
  comeBack();
  assert.deepEqual(seen, ["list", "summary", "list"]);

  // A value the preference can't read stands for no choice, after a choice too.
  keepCookie(key, JSON.stringify("summary"));
  comeBack();
  keepCookie(key, "summary");
  comeBack();
  assert.equal(readAtom(choice), "list");

  // So does a cookie another page removed.
  keepCookie(key, JSON.stringify("summary"));
  comeBack();
  keepCookie(key, undefined);
  comeBack();
  assert.equal(readAtom(choice), "list");
});

// A press that leaves the preference as it reads, such as unfolding a panel that stands
// unfolded by default, keeps the default as the default rather than storing it.
test("a write of the value a preference reads stores nothing", (t) => {
  const key = "lf-test-preference-unchanged";
  const choice = testPreference(t, key);
  documentRuntime.registry.set(choice, "list");
  assert.equal(keptCookie(key), undefined);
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
  assert.equal(keptCookie(key), JSON.stringify("summary"));
});

test("chromeRest defaults to row only for column-only layouts and mark otherwise", (t) => {
  const readDefault = withLayoutRest(t);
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
  const serviceRan = Promise.withResolvers();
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
              Effect.andThen(
                Effect.sync(() => {
                  events.push("service");
                  serviceRan.resolve();
                }),
              ),
            ),
          ),
      };
    }),
  );
  const probe = openLayer(probeLayer, documentRuntimeFor(doc).context);
  t.after(() => probe.close());
  probe.get(ProbeService).run();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(serviceMode, "async");
  assert.deepEqual(events, []);
  await serviceRan.promise;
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
      Effect.provideContext(documentRuntimeFor(doc).context),
      Scope.provide(scope),
    ),
  );
  box.querySelector("button").click();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(uiMode, "sync");
  assert.deepEqual(events, ["service", "ui"]);
});

effectTest(
  "sinceSeenLayer ignores a window blur into a same-page frame before the next task",
  (t) =>
    Effect.gen(function* () {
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
      yield* Layer.build(
        sinceSeenLayer({
          markSeen: (rev) => seenMarks.push(rev),
          versionsShown: () => false,
          announceSavedDraft: Effect.void,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(DocumentConfig, {
                ...readDocumentConfig(document),
                liveRoot: true,
              }),
              Layer.succeed(
                ServerClient,
                /** @type {any} */ ({
                  leafReloads: () => false,
                  sessionIsActive: () => true,
                  onSessionActive: () => () => {},
                }),
              ),
              Notifications.layer(() => false),
              Layer.succeed(Versions, /** @type {any} */ ({})),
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
      yield* Effect.yieldNow;
      assert.deepEqual(seenMarks, []);
      assert.equal(documentRuntime.registry.get(handedOn), undefined);

      // A blur whose focus stays outside the page records `leave()` after the yield.
      windowFocused = false;
      window.dispatchEvent(new window.Event("blur"));
      yield* Effect.yieldNow;
      assert.deepEqual(seenMarks, [1]);
      assert.equal(documentRuntime.registry.get(handedOn).revision, 1);
    }),
);

// The icon confirms that Questions emptied for its own time: a moment that says
// nothing of Questions neither ends that nor starts it over, and something new for the
// user ends it.
effectTest(
  "the check for an emptied Questions stands its own time through other moments",
  (t) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const clearedAtom = makeClearedAtom((ms) =>
        Effect.sleep(ms).pipe(Effect.provideService(Clock.Clock, clock)),
      );
      const say = boot.get(Notifications);
      const stop = documentRuntime.registry.subscribe(clearedAtom, () => {});
      t.after(stop);
      const cleared = () => readAtom(clearedAtom);
      assert.equal(cleared(), false);
      say.gesture("questions-empty");
      assert.equal(cleared(), true);
      yield* TestClock.adjust(1000);
      say.gesture("reply");
      assert.equal(cleared(), true);
      yield* TestClock.adjust(200);
      assert.equal(cleared(), false);
      say.gesture("walk");
      assert.equal(cleared(), false);
      say.gesture("questions-empty");
      yield* TestClock.adjust(1000);
      say.gesture("questions-empty");
      yield* TestClock.adjust(1000);
      assert.equal(cleared(), true);
      say.gesture("new-question");
      assert.equal(cleared(), false);
    }),
);

effectTest(
  "handsBusy clears on Effect TestClock after 2.5 seconds of quiet and on teardown",
  () =>
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const busy = Atom.make(handsBusy);
      const stop = registry.mount(busy);
      yield* Effect.addFinalizer(() => Effect.sync(stop));
      const field = document.createElement("leaf-text");
      document.body.append(field);
      yield* Effect.addFinalizer(() => Effect.sync(() => field.remove()));
      const scope = yield* Scope.make();
      yield* Layer.buildWithScope(userInputsLayer, scope);
      assert.equal(registry.get(busy), false);
      field.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
      assert.equal(registry.get(busy), true);
      yield* TestClock.adjust(2499);
      assert.equal(registry.get(busy), true);
      yield* TestClock.adjust(1);
      assert.equal(registry.get(busy), false);

      // Closing within 2.5 s of an input clears `handsBusy` so a remount starts quiet.
      field.dispatchEvent(new window.Event("input", { bubbles: true, composed: true }));
      assert.equal(registry.get(busy), true);
      yield* Scope.close(scope, Exit.void);
      assert.equal(registry.get(busy), false);
    }).pipe(Effect.provide(AtomRegistry.layer)),
);

test("storyTest refuses an unrun Effect or Promise body", () => {
  const Empty = Html.component({
    name: "Empty",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never,
  }).make({
    init: () => null,
    update: {},
    view: (h) => h.span,
  });
  assert.throws(() => storyTest(Empty, {}, () => Effect.void), /must be synchronous/);
  assert.throws(() => storyTest(Empty, {}, async () => {}), /must be synchronous/);
});

test("mountChrome and mountTree accept an optional layer merged over the document context", async (t) => {
  class LabelService extends Context.Service()("test/LabelService") {}
  const ReadLabel = Command.make("ReadLabel", {}, () =>
    Effect.gen(function* () {
      const { label } = yield* LabelService;
      return Msg.Got({ label });
    }),
  );
  const Msg = UiSchema.TaggedEnum({ Load: {}, Got: { label: Schema.String } });
  const LabelView = Html.component({
    name: "LabelView",
    props: Schema.Struct({}),
    model: Schema.Struct({ label: Schema.String }),
    message: Msg,
  }).make({
    init: () => ({ label: "" }),
    update: {
      Load: ($) => $.run(ReadLabel.make({})),
      Got: ($, { label }) => $.set({ label }),
    },
    view: (h, model) => h.span.children(model.label),
  });
  const host = document.createElement("div");
  document.body.append(host);
  const chrome = mountChrome(LabelView, host, Atom.make({}), {
    layer: Layer.succeed(LabelService, { label: "from-layer" }),
  });
  t.after(() => {
    chrome.close();
    host.remove();
  });
  await chrome.send(Msg.Load());
  await settled();
  assert.equal(host.textContent, "from-layer");

  // mountTree accepts `{ layer }`, uses its registry for `revise`, and closes it on `close`.
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());
  let layerClosed = false;
  const treeLayer = Layer.merge(
    Layer.succeed(AtomRegistry.AtomRegistry, registry),
    Layer.effectDiscard(
      Effect.addFinalizer(() => Effect.sync(() => (layerClosed = true))),
    ),
  );
  const treeHost = document.createElement("div");
  document.body.append(treeHost);
  const tree = mountTree(treeHost, [], { layer: treeLayer });
  t.after(() => {
    tree.close();
    treeHost.remove();
  });
  tree.revise(["from-tree-layer"]);
  await settled();
  assert.equal(treeHost.textContent, "from-tree-layer");
  assert.equal(layerClosed, false);
  tree.close();
  await settled();
  assert.equal(layerClosed, true);
});

// Threads holds back the rows news brings while it stands, and says so. A press of that
// notice settles the list through the panel's own host (panel.js, `SettleThreads`), and
// lands the user on the row it named, at one arrival after another.
test("each press of Threads' notice, as threads keep arriving, settles the list and lands on the row it named", async (t) => {
  const said = (id, seq) =>
    servedThread([
      {
        id,
        seq,
        ts: `2026-12-02T12:0${seq}:00+00:00`,
        author: "agent",
        revision: 1,
        kind: "comment",
        text: `Words of ${id}`,
        attention: true,
        content_version: id,
      },
    ]);
  const adopt = (...threads) =>
    applicationState.adopt(
      servedState({ browser: { views: { 1: { thread: { threads } } } } }),
    );
  applicationState.identify(1);
  adopt(said("one", 1));
  const container = document.createElement("div");
  document.body.append(container);
  const view = mountChrome(panelRoot(floatingPanel()), container, Atom.make({}));
  t.after(() => {
    boot.get(PanelStore).closeRoutes();
    view.close();
    container.remove();
    applicationState.adopt(servedState());
  });
  boot.get(PanelStore).pushRoute({ view: "threads" });
  await view.committed();
  const notice = () => container.querySelector(".lf-fp-joined .lf-thread-news");
  const row = (key) => container.querySelector(`[data-lf-walk-key="${key}"]`);
  assert.ok(row("one"));

  adopt(said("one", 1), said("two", 2));
  await view.committed();
  assert.equal(row("two"), null);
  notice().focus();
  await settled();
  notice().click();
  await settled();
  assert.equal(notice(), null);
  assert.equal(document.activeElement, row("two"));

  adopt(said("one", 1), said("two", 2), said("three", 3));
  await view.committed();
  assert.equal(row("three"), null);
  notice().click();
  await settled();
  assert.equal(notice(), null);
  assert.equal(document.activeElement, row("three"));
});

test("openDocumentLayer enforces a write-once boundary per document and allows reopening after close", async () => {
  const { captureDocumentBoundary, openDocumentLayer } =
    await import("/runtime/base/document-context.js");
  const doc = document.implementation.createHTMLDocument("write-once");
  const scopeA = Scope.makeUnsafe();
  const scopeB = Scope.makeUnsafe();
  const scopeC = Scope.makeUnsafe();
  const bind = (_ctx, scope) => Effect.succeed({ scope });
  try {
    Effect.runSync(
      openDocumentLayer(doc, Layer.empty, bind).pipe(Scope.provide(scopeA)),
    );
    const boundaryA = captureDocumentBoundary(doc);
    assert.ok(boundaryA);
    assert.throws(
      () =>
        Effect.runSync(
          openDocumentLayer(doc, Layer.empty, bind).pipe(Scope.provide(scopeB)),
        ),
      /already open/,
    );
    assert.equal(captureDocumentBoundary(doc), boundaryA);

    await Effect.runPromise(Scope.close(scopeA, Exit.void));
    assert.equal(captureDocumentBoundary(doc), null);

    Effect.runSync(
      openDocumentLayer(doc, Layer.empty, bind).pipe(Scope.provide(scopeC)),
    );
    const boundaryC = captureDocumentBoundary(doc);
    assert.ok(boundaryC);
    assert.notEqual(boundaryC, boundaryA);
  } finally {
    await Effect.runPromise(Scope.close(scopeC, Exit.void));
    await Effect.runPromise(Scope.close(scopeB, Exit.void));
    await Effect.runPromise(Scope.close(scopeA, Exit.void));
  }
});

effectTest(
  "makeClearedAtom instances with separate sleep bindings stay isolated across registries",
  (t) =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const regA = AtomRegistry.make();
      const regB = AtomRegistry.make();
      const notifA = openLayer(
        Notifications.layer(() => false),
        Context.make(AtomRegistry.AtomRegistry, regA),
      );
      const notifB = openLayer(
        Notifications.layer(() => false),
        Context.make(AtomRegistry.AtomRegistry, regB),
      );
      t.after(async () => {
        await notifA.close();
        await notifB.close();
        regA.reset();
        regB.reset();
      });
      const gate = Promise.withResolvers();
      t.after(() => gate.resolve());
      const atomA = makeClearedAtom((ms) =>
        Effect.sleep(ms).pipe(Effect.provideService(Clock.Clock, clock)),
      );
      const atomB = makeClearedAtom(() => Effect.promise(() => gate.promise));
      t.after(regA.subscribe(atomA, () => {}));
      t.after(regB.subscribe(atomB, () => {}));

      notifA.get(Notifications).gesture("questions-empty");
      assert.equal(regA.get(atomA), true);
      assert.equal(regB.get(atomB), false);

      notifB.get(Notifications).gesture("questions-empty");
      assert.equal(regB.get(atomB), true);

      yield* TestClock.adjust(1200);
      assert.equal(regA.get(atomA), false);
      assert.equal(regB.get(atomB), true);
    }),
);

test("readThreads lazy getters keep narrow dependencies so thread-only readers skip draft updates", async () => {
  const { readThreads } = await import("/runtime/annotations/thread-widgets.js");
  const { clearDraft, replyContext, saveDraft } =
    await import("/runtime/records/drafts.js");
  const reg = documentRuntime.registry;
  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      browser: {
        views: {
          1: {
            thread: {
              threads: [
                servedThread([
                  {
                    id: "narrow-t",
                    seq: 1,
                    ts: "2026-12-02T12:00:00+00:00",
                    author: "user",
                    revision: 1,
                    kind: "comment",
                    text: "Narrow dependency check",
                  },
                ]),
              ],
            },
          },
        },
      },
    }),
  );
  let threadOnlyRuns = 0;
  let draftRuns = 0;
  const threadOnly = Atom.make((get) => {
    threadOnlyRuns += 1;
    return readThreads(get).threads.length;
  });
  const draftedOnly = Atom.make((get) => {
    draftRuns += 1;
    return readThreads(get).drafted.get("narrow-t") ?? null;
  });
  const stopThreads = reg.mount(threadOnly);
  const stopDrafts = reg.mount(draftedOnly);
  const ctx = replyContext("narrow-t");
  try {
    assert.equal(reg.get(threadOnly), 1);
    assert.equal(reg.get(draftedOnly), null);
    const beforeThreadRuns = threadOnlyRuns;
    const beforeDraftRuns = draftRuns;

    saveDraft(ctx, "In progress reply");
    assert.equal(reg.get(draftedOnly), "In progress reply");
    assert.equal(draftRuns, beforeDraftRuns + 1);
    assert.equal(threadOnlyRuns, beforeThreadRuns);

    clearDraft(ctx);
    assert.equal(reg.get(draftedOnly), null);
    assert.equal(threadOnlyRuns, beforeThreadRuns);
  } finally {
    stopThreads();
    stopDrafts();
    clearDraft(ctx);
    applicationState.adopt(servedState());
  }
});
