/* Effect-native thread address (`records/thread/address.ts`): synchronous history rename
   on panel/card/index transitions, `#thread=` hash parsing and embedded naming,
   reader-handoff preservation, immediate post-close naming, `follow`, and cleanup. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Exit,
  Layer,
  Scope,
} from "/vendor/effect-ui.js";
import { History } from "/runtime/records/history.js";
import { Errors } from "/runtime/transport/errors.js";
import { ServerClient } from "/runtime/transport/server-client.js";
import { createThreadAddress, urlThreadId } from "/runtime/records/thread/address.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import { applicationState } from "/runtime/state/semantic-state.js";
import { markPagePresented } from "/runtime/readings/presentation.js";
import { servedMessage, servedState, servedThread } from "../served.mjs";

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
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());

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

  const scope = Scope.makeUnsafe();
  t.after(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  const errors = { raiseError() {} };
  const serverClient = { reloadDocument() {} };
  const services = Layer.mergeAll(
    History.layer,
    Layer.succeed(Errors, errors),
    Layer.succeed(AtomRegistry.AtomRegistry, registry),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(AtomRegistry.AtomRegistry, registry),
        Layer.succeed(ServerClient, serverClient),
      ),
    ),
  );
  const ctx = Effect.runSync(Layer.buildWithScope(services, scope));
  const historyService = Context.get(ctx, History);

  const putAwayCalls = [];
  const address = Effect.runSync(
    createThreadAddress({
      shown: openThreadAtom,
      putAway: (list, from) => {
        putAwayCalls.push({ list, from });
      },
      openPageThread: () => Promise.resolve(true),
    }).pipe(Effect.provideContext(ctx)),
  );

  Effect.runSync(
    historyService
      .attach({
        followFragment: () => null,
        returnUnder: (_intent, work) => work(),
        thread: {
          claim: address.claim,
          open: () => registry.get(openThreadAtom),
          focusTarget: () => null,
          name: address.name,
        },
        list: () => null,
        draft: () => Promise.resolve(false),
        place: () => ({ page: null }),
        controls: () => [],
      })
      .pipe(Scope.provide(scope)),
  );

  // Initial subscribe must not rename the current entry.
  const followScope = Scope.makeUnsafe();
  Effect.runSync(address.followOpenThread.pipe(Scope.provide(followScope)));
  const stop = () => Effect.runSync(Scope.close(followScope, Exit.void));
  t.after(stop);
  assert.deepEqual(renames, []);

  // Card-only open, switch, and close rename synchronously.
  registry.set(cardAtom, "m-card-1");
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-card-1");
  assert.equal(address.name(baseUrl).href, "https://leaf.test/page?thread=m-card-1");

  // Panel thread takes precedence over an open card.
  registry.set(panelTrailAtom, [{ view: "thread", thread: "k1" }]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-local-1");

  // Canonical server ID replacing the pending local ID renames synchronously.
  registry.set(threadIndexAtom, new Map([["k1", "m-server-1"]]));
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-server-1");

  // Same-ID reader handoff (`primary` -> `card`) keeps the entry's URL unchanged
  // (no spurious rename), while `claim` still distinguishes `record.thread.reader`.
  const renamesBeforeHandoff = renames.length;
  registry.set(cardAtom, "m-server-1");
  registry.set(panelTrailAtom, []);
  assert.equal(renames.length, renamesBeforeHandoff);
  assert.deepEqual(registry.get(openThreadAtom), {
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
  registry.set(cardAtom, null);
  assert.equal(renames.at(-1), "https://leaf.test/page");
  registry.set(panelTrailAtom, [{ view: "thread", thread: "k1" }]);
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-server-1");
  registry.set(threadIndexAtom, new Map());
  assert.equal(renames.at(-1), "https://leaf.test/page");

  // Closing immediately before naming a pushed destination URL leaves the destination clean
  // in the same synchronous task.
  registry.set(cardAtom, "m-card-2");
  assert.equal(renames.at(-1), "https://leaf.test/page?thread=m-card-2");
  registry.set(cardAtom, null);
  assert.equal(renames.at(-1), "https://leaf.test/page");
  assert.equal(
    address.name(new URL("https://leaf.test/page#section-2")).href,
    "https://leaf.test/page#section-2",
  );

  // Stopping `followOpenThread` stops further renames.
  stop();
  const renamesAfterStop = renames.length;
  registry.set(cardAtom, "m-card-3");
  assert.equal(renames.length, renamesAfterStop);
});

test("urlThreadId parses #thread= with precedence over ?thread=", () => {
  assert.equal(urlThreadId(new URL("https://leaf.test/page#thread=h1")), "h1");
  assert.equal(
    urlThreadId(new URL("https://leaf.test/page#thread=a%2Fb%20c")),
    "a/b c",
  );
  assert.equal(
    urlThreadId(new URL("https://leaf.test/page#thread=%E0%A4%A")),
    "%E0%A4%A",
  );
  assert.equal(urlThreadId(new URL("https://leaf.test/page?thread=q1")), "q1");
  assert.equal(
    urlThreadId(new URL("https://leaf.test/page?thread=q1#thread=h1")),
    "h1",
  );
  assert.equal(
    urlThreadId(new URL("https://leaf.test/page?thread=q1#section-1")),
    "q1",
  );
  assert.equal(urlThreadId(new URL("https://leaf.test/page#thread=")), null);
  assert.equal(urlThreadId(new URL("https://leaf.test/page?thread=")), null);
  assert.equal(urlThreadId(new URL("https://leaf.test/page#section-1")), null);
  assert.equal(urlThreadId(new URL("https://leaf.test/page")), null);
});

test("name(url) strips stale #thread= top-level and keeps searchParams untouched when embedded", (t) => {
  const registry = AtomRegistry.make();
  t.after(() => registry.reset());
  const openAtom = Atom.make(null).pipe(Atom.keepAlive);
  const address = Effect.runSync(
    createThreadAddress({
      shown: openAtom,
      putAway: () => {},
      openPageThread: () => Promise.resolve(true),
    }).pipe(
      Effect.provideService(AtomRegistry.AtomRegistry, registry),
      Effect.provideService(Errors, { raiseError() {} }),
      Effect.provideService(History, { replaceEntry() {} }),
    ),
  );

  // Top-level strips stale `#thread=` on close and on switch to `?thread=`.
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#thread=t1")).href,
    "https://leaf.test/page?key=k",
  );
  registry.set(openAtom, { id: "t2", reader: "card" });
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#thread=t1")).href,
    "https://leaf.test/page?key=k&thread=t2",
  );
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#section-2")).href,
    "https://leaf.test/page?key=k&thread=t2#section-2",
  );

  // Embedded (`window.parent !== window`) clears `?thread=` without touching other
  // query parameters and writes `#thread=` so reloads and host jumps stay consistent.
  const originalParent = Object.getOwnPropertyDescriptor(window, "parent");
  Object.defineProperty(window, "parent", { configurable: true, value: {} });
  t.after(() => {
    if (originalParent) Object.defineProperty(window, "parent", originalParent);
    else delete window.parent;
  });

  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k")).href,
    "https://leaf.test/page?key=k#thread=t2",
  );
  // Opening a thread after following a `#section` fragment records `#thread=`.
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#section-2")).href,
    "https://leaf.test/page?key=k#thread=t2",
  );
  registry.set(openAtom, { id: "t/3", reader: "card" });
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#thread=t2")).href,
    "https://leaf.test/page?key=k#thread=t%2F3",
  );
  // Switching away from an initial `?thread=` arrival clears `?thread=` and writes `#thread=`.
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k&thread=t1")).href,
    "https://leaf.test/page?key=k#thread=t%2F3",
  );
  // Closing strips `#thread=` or stale `?thread=` while keeping other params and `#section`.
  registry.set(openAtom, null);
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#thread=t%2F3")).href,
    "https://leaf.test/page?key=k",
  );
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k&thread=t1")).href,
    "https://leaf.test/page?key=k",
  );
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k&thread=t1#section-2")).href,
    "https://leaf.test/page?key=k#section-2",
  );
  assert.equal(
    address.name(new URL("https://leaf.test/page?key=k#section-2")).href,
    "https://leaf.test/page?key=k#section-2",
  );
});

test("follow(url) handles #thread= root and reply ids, awaits presentation, and supersedes stale calls", async () => {
  const openAtom = Atom.make(null).pipe(Atom.keepAlive);

  applicationState.identify(1);
  applicationState.adopt(
    servedState({
      taken: 1,
      browser: {
        views: {
          1: {
            thread: {
              threads: [
                servedThread([
                  servedMessage("t1", {
                    kind: "comment",
                    author: "user",
                    text: "Root",
                  }),
                  servedMessage("r1", { text: "Reply" }),
                ]),
              ],
            },
          },
        },
      },
    }),
  );

  const opened = [];
  const address = Effect.runSync(
    createThreadAddress({
      shown: openAtom,
      putAway: () => {},
      openPageThread: (id, options) => {
        opened.push({ id, options });
        return Promise.resolve(true);
      },
    }).pipe(
      Effect.provideService(AtomRegistry.AtomRegistry, documentRuntime.registry),
      Effect.provideService(Errors, { raiseError() {} }),
      Effect.provideService(History, { replaceEntry() {} }),
    ),
  );

  // Non-thread and empty fragments are not claimed.
  assert.equal(address.follow(new URL("https://leaf.test/page#section-1")), null);
  assert.equal(address.follow(new URL("https://leaf.test/page#thread=")), null);

  // Before presentation, a newer `#thread=` supersedes an earlier waiting call.
  const staleHandler = address.follow(new URL("https://leaf.test/page#thread=t1"));
  const freshHandler = address.follow(new URL("https://leaf.test/page#thread=r1"));
  assert.equal(typeof staleHandler, "function");
  assert.equal(typeof freshHandler, "function");
  const staleRun = staleHandler();
  const freshRun = freshHandler();
  await Promise.resolve();
  assert.equal(opened.length, 0);
  markPagePresented();
  await Promise.all([staleRun, freshRun]);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].id, "r1");
  assert.equal(opened[0].options.part, "message");
  assert.equal(opened[0].options.history, false);
  assert.equal(opened[0].options.focus, true);
  assert.equal(opened[0].options.travel, true);

  // After presentation, a root id opens with `part: "thread"`, and a subsequent
  // non-thread fragment supersedes a pending `#thread=` handler before it runs.
  const rootHandler = address.follow(new URL("https://leaf.test/page#thread=t1"));
  await rootHandler();
  assert.equal(opened.length, 2);
  assert.equal(opened[1].id, "t1");
  assert.equal(opened[1].options.part, "thread");

  const cancelledHandler = address.follow(new URL("https://leaf.test/page#thread=t1"));
  assert.equal(address.follow(new URL("https://leaf.test/page#section-1")), null);
  await cancelledHandler();
  assert.equal(opened.length, 2);
});
