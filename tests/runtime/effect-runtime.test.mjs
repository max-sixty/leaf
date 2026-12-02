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
import { createStateAtom } from "/runtime/base/state-atom.js";
import {
  pageControlsChanged,
  pageControlsRevisionAtom,
} from "/runtime/base/page-controls.js";
import {
  ANNOTATIONS_TOGGLE,
  annotationsHiddenAtom,
} from "/runtime/annotations/annotation-layer.js";
import { keyboardFocusAtom, syncKeyboardFocus } from "/runtime/dom/focus-targets.js";
import {
  paintStatusContext,
  statusContextAtom,
} from "/runtime/panel/page-keys/status-context.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import {
  EMPTY_PAGE_SEARCH,
  PageSearch,
  publishPageSearch,
} from "/runtime/state/page-search.js";
import { dismissErrors, errorsAtom, raiseError } from "/runtime/transport/errors.js";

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

test("runtime chrome and transport producers publish read-only Effect Atoms in documentRuntime", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const atom of [
    errorsAtom,
    statusContextAtom,
    keyboardFocusAtom,
    pageControlsRevisionAtom,
    annotationsHiddenAtom,
  ])
    assert.equal(Atom.isWritable(atom), false);

  // errorsAtom notifies on raise and dismiss.
  const seenErrors = [];
  const stopErrors = documentRuntime.registry.subscribe(errorsAtom, (list) => {
    seenErrors.push(list.map((entry) => entry.message));
  });
  t.after(() => {
    stopErrors();
    dismissErrors();
  });
  raiseError("Save failed", { announce: false });
  dismissErrors();
  assert.deepEqual(seenErrors, [["Save failed"], []]);

  // statusContextAtom deduplicates equal updates and notifies on change.
  const seenStatus = [];
  const stopStatus = documentRuntime.registry.subscribe(statusContextAtom, (next) => {
    seenStatus.push(next.goTo);
  });
  t.after(() => {
    stopStatus();
    paintStatusContext(() => null);
  });
  paintStatusContext(() => "Go to");
  paintStatusContext(() => "Go to");
  paintStatusContext(() => null);
  assert.deepEqual(seenStatus, ["Go to", null]);

  // pageControlsRevisionAtom ticks after script flush.
  const seenControls = [];
  const stopControls = documentRuntime.registry.subscribe(
    pageControlsRevisionAtom,
    (rev) => {
      seenControls.push(rev);
    },
  );
  t.after(stopControls);
  const startRev = documentRuntime.registry.get(pageControlsRevisionAtom);
  pageControlsChanged();
  await Promise.resolve();
  assert.deepEqual(seenControls, [startRev + 1]);

  // keyboardFocusAtom tracks document.hasFocus changes.
  const originalHasFocus = document.hasFocus;
  let focused = true;
  document.hasFocus = () => focused;
  syncKeyboardFocus();
  const seenFocus = [];
  const stopFocus = documentRuntime.registry.subscribe(keyboardFocusAtom, (next) => {
    seenFocus.push(next);
  });
  t.after(() => {
    stopFocus();
    document.hasFocus = originalHasFocus;
    syncKeyboardFocus();
  });
  focused = false;
  syncKeyboardFocus();
  focused = true;
  syncKeyboardFocus();
  assert.deepEqual(seenFocus, [false, true]);

  // annotationsHiddenAtom toggles synchronously through ANNOTATIONS_TOGGLE.
  const seenHidden = [];
  const stopHidden = documentRuntime.registry.subscribe(
    annotationsHiddenAtom,
    (hidden) => seenHidden.push(hidden),
  );
  t.after(() => {
    stopHidden();
    if (documentRuntime.registry.get(annotationsHiddenAtom)) ANNOTATIONS_TOGGLE.run();
  });
  ANNOTATIONS_TOGGLE.run();
  ANNOTATIONS_TOGGLE.run();
  assert.deepEqual(seenHidden, [true, false]);
});
