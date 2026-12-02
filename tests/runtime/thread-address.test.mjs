/* Effect-native thread address (`records/thread/address.ts`) and scoped Preact-signal
   adapter (`base/signal-atom.ts`): synchronous history rename on panel/card/index
   transitions, reader-handoff preservation, immediate post-close naming, cross-graph
   tracking isolation, and independent subscription cleanup on stop or runtime close. */
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { Atom } from "/vendor/effect-ui.js";
import { computed, effect, signal } from "/vendor/signals-core.js";
import { createDocumentRuntime } from "/runtime/base/effect-runtime.js";
import { atomFromSignal } from "/runtime/base/signal-atom.js";
import { mountHistory } from "/runtime/records/history.js";
import { createThreadAddress } from "/runtime/records/thread/address.js";

function installHistoryHarness(t) {
  const originalNavigation = Object.getOwnPropertyDescriptor(window, "navigation");
  const originalReplaceState = Object.getOwnPropertyDescriptor(history, "replaceState");
  const originalHref = location.href;
  const nativeReplaceState = history.replaceState.bind(history);
  const baseUrl = new URL("https://leaf.test/page");
  nativeReplaceState(null, "", baseUrl.href);

  const renames = [];
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: {
      transition: null,
      currentEntry: { key: "entry-1" },
      addEventListener() {},
      removeEventListener() {},
    },
  });
  history.replaceState = (state, unused, url) => {
    const href = new URL(String(url ?? location.href), location.href).href;
    renames.push(href);
    return nativeReplaceState(state, unused, href);
  };

  t.after(() => {
    if (originalReplaceState)
      Object.defineProperty(history, "replaceState", originalReplaceState);
    else delete history.replaceState;
    history.replaceState(null, "", originalHref);
    if (originalNavigation)
      Object.defineProperty(window, "navigation", originalNavigation);
    else delete window.navigation;
  });

  return { renames, baseUrl };
}

test("atomFromSignal propagates Preact updates synchronously, isolates both graphs, and cleans up", async (t) => {
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());
  const source = signal("initial");
  const unrelated = signal("u0");
  let reads = 0;
  const adapted = atomFromSignal(() => {
    reads += 1;
    return source.value;
  });

  // Reading a cold adapted Atom inside a Preact computed must not subscribe that computed
  // to the underlying Preact signal.
  let outerRuns = 0;
  const outer = computed(() => {
    outerRuns += 1;
    return runtime.registry.get(adapted);
  });
  const stopOuter = effect(() => {
    void outer.value;
  });
  t.after(stopOuter);
  assert.equal(outerRuns, 1);

  // Reading an unrelated Preact signal inside a synchronous Atom subscriber must not
  // subscribe `atomFromSignal`'s internal Preact effect to that unrelated signal.
  const seen = [];
  const stop = runtime.registry.subscribe(
    adapted,
    (value) => {
      void unrelated.value;
      seen.push(value);
    },
    { immediate: true },
  );
  assert.deepEqual(seen, ["initial"]);

  source.value = "next";
  assert.deepEqual(seen, ["initial", "next"]);
  assert.equal(outerRuns, 1);

  const readsBeforeUnrelated = reads;
  unrelated.value = "u1";
  assert.equal(reads, readsBeforeUnrelated);

  // Unsubscribing alone disposes the Preact effect after AtomRegistry's idle sweep.
  stop();
  await setImmediate();
  const readsAfterUnsubscribe = reads;
  source.value = "while-unsubscribed";
  assert.equal(reads, readsAfterUnsubscribe);
  assert.deepEqual(seen, ["initial", "next"]);

  // `runtime.close()` disposes an actively subscribed adapted Atom synchronously.
  const activeSeen = [];
  runtime.registry.subscribe(adapted, (value) => activeSeen.push(value), {
    immediate: true,
  });
  assert.deepEqual(activeSeen, ["while-unsubscribed"]);
  runtime.close();
  const readsAfterClose = reads;
  source.value = "after-close";
  assert.equal(reads, readsAfterClose);
  assert.deepEqual(activeSeen, ["while-unsubscribed"]);

  // An initial throw during `read()` must not leak a live Preact subscription.
  const runtime2 = createDocumentRuntime();
  t.after(() => runtime2.close());
  const failing = signal(true);
  let failingReads = 0;
  const failingAtom = atomFromSignal(() => {
    failingReads += 1;
    if (failing.value) throw new Error("boom");
    return "ok";
  });
  assert.throws(() => runtime2.registry.get(failingAtom), /boom/);
  assert.equal(failingReads, 1);
  failing.value = false;
  assert.equal(failingReads, 1);
});

test("createThreadAddress follows panel, card, and canonical-ID changes synchronously without spurious renames", async (t) => {
  const { renames, baseUrl } = installHistoryHarness(t);
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());

  const panelTrailAtom = Atom.make([]).pipe(Atom.keepAlive);
  const threadIndexSignal = signal(new Map([["k1", "m-local-1"]]));
  const cardSignal = signal(null);

  const threadIndexAtom = atomFromSignal(() => threadIndexSignal.value);
  const cardAtom = atomFromSignal(() => cardSignal.value);
  const panelShownAtom = Atom.make((get) => {
    const key = get(panelTrailAtom).at(-1)?.thread;
    if (!key) return null;
    return get(threadIndexAtom).get(key) ?? null;
  });
  const openThreadAtom = Atom.make((get) => {
    const panel = get(panelShownAtom);
    if (panel) return { id: panel, reader: "primary" };
    const card = get(cardAtom);
    return card ? { id: card, reader: "card" } : null;
  });

  const putAwayCalls = [];
  const address = createThreadAddress({
    shown: openThreadAtom,
    registry: runtime.registry,
    putAway: (list, from) => {
      putAwayCalls.push({ list, from });
    },
    openPageThread: () => Promise.resolve(true),
  });

  mountHistory({
    followFragment: () => null,
    returnToFragment: () => null,
    view: () => null,
    thread: {
      claim: address.claim,
      open: () => runtime.registry.get(openThreadAtom),
      focusTarget: () => null,
      name: address.name,
    },
    list: () => null,
    draft: () => Promise.resolve(false),
  });

  // Initial subscribe must not rename the current entry.
  const stop = address.followOpenThread();
  t.after(stop);
  assert.deepEqual(renames, []);

  // Card-only open, switch, and close rename synchronously.
  cardSignal.value = "m-card-1";
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-card-1");
  assert.equal(address.name(baseUrl).href, "https://leaf.test/page?thread=m-card-1");

  // Panel thread takes precedence over an open card.
  runtime.registry.set(panelTrailAtom, [{ view: "thread", thread: "k1" }]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-local-1");

  // Canonical server ID replacing the pending local ID renames synchronously.
  threadIndexSignal.value = new Map([["k1", "m-server-1"]]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-server-1");

  // Same-ID reader handoff (`primary` -> `card`) keeps the entry's URL unchanged
  // (no spurious rename), while `claim` still distinguishes `record.thread.reader`.
  const renamesBeforeHandoff = renames.length;
  cardSignal.value = "m-server-1";
  runtime.registry.set(panelTrailAtom, []);
  assert.equal(renames.length, renamesBeforeHandoff);
  assert.deepEqual(runtime.registry.get(openThreadAtom), {
    id: "m-server-1",
    reader: "card",
  });
  const handoffClaim = address.claim(
    new URL("https://leaf.test/page?thread=m-server-1"),
    { thread: { reader: "primary" } },
    () => true,
  );
  assert.equal(typeof handoffClaim, "function");
  const sameReaderClaim = address.claim(
    new URL("https://leaf.test/page?thread=m-server-1"),
    { thread: { reader: "card" } },
    () => true,
  );
  assert.equal(sameReaderClaim, null);

  // Claiming a URL with no `?thread=` while a view is open invokes `putAway` with its id.
  const closeClaim = address.claim(
    new URL("https://leaf.test/page"),
    { list: { view: "threads", tab: null, row: null, rowTop: null, scroll: 0 } },
    () => true,
  );
  assert.equal(typeof closeClaim, "function");
  await closeClaim();
  assert.equal(putAwayCalls.length, 1);
  assert.equal(putAwayCalls[0].from, "m-server-1");
  assert.equal(putAwayCalls[0].list.view, "threads");

  // Removing a panel-held thread from the index strips `?thread=` when no card is open.
  cardSignal.value = null;
  assert.equal(renames.at(-1), "https://leaf.test/page");
  runtime.registry.set(panelTrailAtom, [{ view: "thread", thread: "k1" }]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-server-1");
  threadIndexSignal.value = new Map();
  assert.equal(renames.at(-1), "https://leaf.test/page");

  // Closing immediately before naming a pushed destination URL leaves the destination clean
  // in the same synchronous task.
  cardSignal.value = "m-card-2";
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-card-2");
  cardSignal.value = null;
  assert.equal(renames.at(-1), "https://leaf.test/page");
  assert.equal(
    address.name(new URL("https://leaf.test/page#section-2")).href,
    "https://leaf.test/page#section-2",
  );

  // Stopping `followOpenThread` stops further renames.
  stop();
  const renamesAfterStop = renames.length;
  cardSignal.value = "m-card-3";
  assert.equal(renames.length, renamesAfterStop);
});
