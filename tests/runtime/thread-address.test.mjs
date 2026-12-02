/* Effect-native thread address (`records/thread/address.ts`): synchronous history rename
   on panel/card/index transitions, reader-handoff preservation, immediate post-close
   naming, and cleanup on stop. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom } from "/vendor/effect-ui.js";
import { createDocumentRuntime } from "/runtime/base/effect-runtime.js";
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

test("createThreadAddress follows panel, card, and canonical-ID changes synchronously without spurious renames", async (t) => {
  const { renames, baseUrl } = installHistoryHarness(t);
  const runtime = createDocumentRuntime();
  t.after(() => runtime.close());

  const panelTrailAtom = Atom.make([]).pipe(Atom.keepAlive);
  const threadIndexAtom = Atom.make(new Map([["k1", "m-local-1"]])).pipe(
    Atom.keepAlive,
  );
  const cardAtom = Atom.make(null).pipe(Atom.keepAlive);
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
  runtime.registry.set(cardAtom, "m-card-1");
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-card-1");
  assert.equal(address.name(baseUrl).href, "https://leaf.test/page?thread=m-card-1");

  // Panel thread takes precedence over an open card.
  runtime.registry.set(panelTrailAtom, [{ view: "thread", thread: "k1" }]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-local-1");

  // Canonical server ID replacing the pending local ID renames synchronously.
  runtime.registry.set(threadIndexAtom, new Map([["k1", "m-server-1"]]));
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-server-1");

  // Same-ID reader handoff (`primary` -> `card`) keeps the entry's URL unchanged
  // (no spurious rename), while `claim` still distinguishes `record.thread.reader`.
  const renamesBeforeHandoff = renames.length;
  runtime.registry.set(cardAtom, "m-server-1");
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
  runtime.registry.set(cardAtom, null);
  assert.equal(renames.at(-1), "https://leaf.test/page");
  runtime.registry.set(panelTrailAtom, [{ view: "thread", thread: "k1" }]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-server-1");
  runtime.registry.set(threadIndexAtom, new Map());
  assert.equal(renames.at(-1), "https://leaf.test/page");

  // Closing immediately before naming a pushed destination URL leaves the destination clean
  // in the same synchronous task.
  runtime.registry.set(cardAtom, "m-card-2");
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-card-2");
  runtime.registry.set(cardAtom, null);
  assert.equal(renames.at(-1), "https://leaf.test/page");
  assert.equal(
    address.name(new URL("https://leaf.test/page#section-2")).href,
    "https://leaf.test/page#section-2",
  );

  // Stopping `followOpenThread` stops further renames.
  stop();
  const renamesAfterStop = renames.length;
  runtime.registry.set(cardAtom, "m-card-3");
  assert.equal(renames.length, renamesAfterStop);
});
