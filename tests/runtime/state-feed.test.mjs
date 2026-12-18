/* Returning catches up before protecting the resumed reading.

   Transport answers and the feed's injected presentation boundary are controlled,
   while the real semantic publisher and continuity owner supply their readings.
   Holding preparation or painting makes request interleavings deterministic. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { readAtom } from "/runtime/base/state-atom.js";
import { applicationState, stateApplying } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { Atom, Layer } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { readLivePages } = await import("/runtime/widget-api.js");
const { documentContextFor, getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
const { StateApplication } = await import("/runtime/host/state-application.js");
const {
  StateFeed,
  beginRead,
  requestRead,
  releaseReadSlot,
  observeNews,
  nextTickAction,
} = await import("/runtime/host/state-feed.js");
const { readingIsContinuous, readingReturn, completeReadingReturn } =
  await import("/runtime/base/reading-continuity.js");
const { runtime } = await import("/runtime/state/context.js");
const startFeed = (t, options, present, initialRead) => {
  const core = coreServicesLayer;
  const appLayer = StateApplication.layer({
    prepareActivation: options.prepareActivation ?? (async () => null),
    accountPending: () => {},
  }).pipe(Layer.provideMerge(core));
  const feedLayer = StateFeed.layer(options).pipe(Layer.provideMerge(appLayer));
  t.after(provideDocumentLayer(document, feedLayer));
  getService(StateFeed).startFeed(present, initialRead);
};
const watchLivePages = (t) => {
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => readLivePages(get)),
    () => {},
  );
  const release = async () => {
    stop();
    await setImmediate();
  };
  t.after(release);
  return release;
};
// The feed's answers are adopted into one identified document.
applicationState.identify(1);
applicationState.captureDocument({
  ...applicationState.peek().document,
  registry: {},
  authored: new Map(),
  descriptors: new Map(),
});

let taken = 0;
const state = (reading) => servedState({ taken: ++taken, reading });
// The user's drafts, which no look here moves: a store that holds none.
const DRAFTS = { store: "drafts-store", version: 0 };

test("an earlier return cannot close a later absence", (t) => {
  let visible = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visible,
  });
  t.after(() => delete document.visibilityState);
  const visibility = (value) => {
    visible = value;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  completeReadingReturn(readingReturn());
  visibility("hidden");
  const earlier = readingReturn();
  visibility("visible");
  visibility("hidden");
  const current = readingReturn();
  completeReadingReturn(current);
  assert.equal(readingIsContinuous(), false);
  visibility("visible");
  completeReadingReturn(earlier);
  assert.equal(readingIsContinuous(), false);
  completeReadingReturn(current);
  assert.equal(readingIsContinuous(), true);
});

test("a return stays interrupted until its refreshed reading is actually presented", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  for (const mode of ["painting", "overtaken", "offline", "rejected"]) {
    await t.test(mode, async (t) => {
      let visible = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visible,
      });
      t.after(() => delete document.visibilityState);
      const visibility = (value) => {
        visible = value;
        document.dispatchEvent(new Event("visibilitychange"));
      };
      completeReadingReturn(readingReturn());
      const listeners = [];
      const add = document.addEventListener.bind(document);
      t.mock.method(document, "addEventListener", (name, listener, options) => {
        listeners.push([name, listener, options]);
        add(name, listener, options);
      });
      t.after(() => {
        for (const args of listeners) document.removeEventListener(...args);
      });
      const looks = [];
      t.mock.method(globalThis, "setTimeout", (callback, delay) => {
        if (delay === 250) looks.push(callback);
        return 1;
      });
      t.mock.method(globalThis, "clearTimeout", () => {});
      t.mock.method(console, "error", () => {});

      let news = "initial";
      let reads = 0;
      t.mock.method(globalThis, "fetch", async (url) => {
        const path = new URL(url).pathname;
        if (path === "/api/news")
          return Response.json({ reading: news, pages: null, drafts: DRAFTS });
        // The diagnostic stream may flush while this reading is held. Its POST,
        // and a reported presentation fault, are not state reads.
        if (path === "/api/interaction") return new Response(null, { status: 204 });
        if (path === "/api/event") return Response.json({ ok: true });
        assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
        reads += 1;
        if (mode === "offline" && reads === 2) throw new Error("network absent");
        return Response.json(state(reads === 1 ? "first" : "second"));
      });

      const preparation = Promise.withResolvers();
      const paint = Promise.withResolvers();
      const painted = [];
      const receiveState = async (answer) => {
        if (answer.reading === "initial") {
          applicationState.adopt(answer);
          return;
        }
        if (mode === "rejected") throw new Error("state presentation failed");
        if (mode === "overtaken" && answer.reading === "first") {
          await preparation.promise;
          assert.equal(applicationState.overtaken(answer), true);
          return;
        }
        applicationState.adopt(answer);
        stateApplying.set(true);
        await paint.promise;
        painted.push(readingIsContinuous());
        stateApplying.set(false);
      };
      startFeed(
        t,
        {
          stateInHand: () => runtime.state,
          invalidateDom: async () => {},
          receiveState,
          prepareActivation: async () => null,
        },
        async () => {},
        Promise.resolve({ state: state("initial") }),
      );
      await setImmediate();
      visibility("hidden");
      news = "first";
      visibility("visible");
      await setImmediate();
      assert.equal(reads, 1);
      assert.equal(readingIsContinuous(), false);

      if (mode === "rejected") {
        assert.equal(applicationState.peek().reach.reach, "broken");
        return;
      }
      if (mode !== "painting") news = "second";
      looks.at(-1)();
      await setImmediate();
      assert.equal(reads, mode === "painting" ? 1 : 2);
      // A read that brings nothing says so to whatever reads the server's reach.
      if (mode === "offline")
        assert.equal(applicationState.peek().reach.reach, "unreachable");
      if (mode === "overtaken") {
        preparation.resolve();
        await setImmediate();
      }
      assert.equal(readingIsContinuous(), false);
      paint.resolve();
      await setImmediate();
      assert.deepEqual(painted, [false]);
      assert.equal(readingIsContinuous(), true);
    });
  }
});

test("the page asks for no reading it already has in hand", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  const listeners = [];
  const add = document.addEventListener.bind(document);
  t.mock.method(document, "addEventListener", (name, listener, options) => {
    listeners.push([name, listener, options]);
    add(name, listener, options);
  });
  t.after(() => {
    for (const args of listeners) document.removeEventListener(...args);
  });
  const looks = [];
  const clocks = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 250) looks.push(callback);
    else if (delay === 2000) clocks.push(callback);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});
  const clock = () => clocks.pop()();
  let news = "initial";
  const answers = [];
  let answering = null;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/news")
      return Response.json({ reading: news, pages: null, drafts: DRAFTS });
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    await answering?.promise;
    return Response.json(state(answers.shift()));
  });
  const reads = () =>
    globalThis.fetch.mock.calls.filter(
      (call) => new URL(call.arguments[0]).pathname === "/api/state",
    ).length;
  // An answer is prepared before the page adopts it, which is when `runtime.reading`
  // names it; until then the answer is in hand, as `host/state-application.js` keeps it.
  const preparing = new Map();
  let inHand = null;
  const receiveState = async (answer) => {
    inHand = answer;
    await preparing.get(answer.reading)?.promise;
    applicationState.adopt(answer);
    if (inHand === answer) inHand = null;
  };
  const prepare = (reading) => {
    preparing.set(reading, Promise.withResolvers());
    return () => preparing.get(reading).resolve();
  };
  startFeed(
    t,
    {
      stateInHand: () => inHand ?? runtime.state,
      invalidateDom: async () => {},
      receiveState,
      prepareActivation: async () => null,
    },
    async () => {},
    Promise.resolve({ state: state("initial") }),
  );
  await setImmediate();
  assert.equal(reads(), 0);

  // A saved revision: the look asks once, and neither the clock nor the next look
  // asks again while its answer is prepared.
  const revised = prepare("revised");
  news = "revised";
  answers.push("revised");
  looks.at(-1)();
  await setImmediate();
  assert.equal(reads(), 1);
  clock();
  looks.at(-1)();
  await setImmediate();
  assert.equal(reads(), 1, "the page asked again for the revision being prepared");
  revised();
  await setImmediate();

  // A gesture's POST answer arrives outside the feed, and the news names it.
  const posted = prepare("posted");
  const applying = receiveState(state("posted"));
  news = "posted";
  clock();
  looks.at(-1)();
  await setImmediate();
  clock();
  await setImmediate();
  assert.equal(reads(), 1, "the page asked again for the gesture's own answer");
  posted();
  await applying;

  // A read that crossed a short-lived lease named a reading the news never did.
  answers.push("crossed", "leased");
  news = "leased";
  looks.at(-1)();
  await setImmediate();
  assert.equal(reads(), 2);
  looks.at(-1)();
  await setImmediate();
  clock();
  await setImmediate();
  assert.equal(reads(), 3, "the clock left a crossed reading standing");

  // A read still out when the next save lands can wait out its activation and answer
  // with the newer revision, which the look heard of meanwhile.
  answering = Promise.withResolvers();
  answers.push("saved again");
  news = "saved";
  looks.at(-1)();
  await setImmediate();
  assert.equal(reads(), 4);
  news = "saved again";
  looks.at(-1)();
  await setImmediate();
  answering.resolve();
  await setImmediate();
  await setImmediate();
  assert.equal(
    reads(),
    4,
    "the page read again for the revision its read answered with",
  );

  // An activity transition that comes due asks once, and the answer in hand settles it.
  const due = new Date(Date.now() - 60_000).toISOString();
  applicationState.adopt(
    servedState({
      taken: ++taken,
      reading: "due",
      activity: { next_transition_at: due },
    }),
  );
  news = "due";
  looks.at(-1)();
  await setImmediate();
  const aged = prepare("aged");
  answers.push("aged");
  clock();
  await setImmediate();
  assert.equal(reads(), 5);
  clock();
  await setImmediate();
  assert.equal(reads(), 5, "the clock read again for a transition its answer settles");
  aged();
  await setImmediate();
});

test("a read waits while the news answers and ends when a look does not", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  const listeners = [];
  const add = document.addEventListener.bind(document);
  t.mock.method(document, "addEventListener", (name, listener, options) => {
    listeners.push([name, listener, options]);
    add(name, listener, options);
  });
  t.after(() => {
    for (const args of listeners) document.removeEventListener(...args);
  });
  // Only the looks end a read here: no bound comes due on its own.
  t.mock.method(globalThis.AbortSignal, "timeout", () => new AbortController().signal);
  const looks = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 250 || delay === 2000) looks.push(callback);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});
  let news = "initial";
  let answering = true;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") {
      if (!answering) throw new TypeError("Failed to fetch");
      return Response.json({ reading: news, pages: null, drafts: DRAFTS });
    }
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    // A server still working on the answer, which only the page can end.
    return new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason)),
    );
  });
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      invalidateDom: async () => {},
      receiveState: async (answer) => applicationState.adopt(answer),
      prepareActivation: async () => null,
    },
    async () => {},
    Promise.resolve({ state: state("initial") }),
  );
  await setImmediate();
  news = "moved";
  looks.at(-1)();
  await setImmediate();
  looks.at(-1)();
  await setImmediate();
  assert.equal(applicationState.peek().reach.reach, "reached");
  answering = false;
  looks.at(-1)();
  await setImmediate();
  assert.equal(applicationState.peek().reach.reach, "unreachable");
});

test("another page's change reads the list of pages only while subscribed, never this page's state", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  const listeners = [];
  const add = document.addEventListener.bind(document);
  t.mock.method(document, "addEventListener", (name, listener, options) => {
    listeners.push([name, listener, options]);
    add(name, listener, options);
  });
  t.after(() => {
    for (const args of listeners) document.removeEventListener(...args);
  });
  const looks = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 250 || delay === 2000) looks.push(callback);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});
  const neighbour = (title) => ({
    page_key: "other",
    url: "http://127.0.0.1:9/",
    title,
    session_cwd: null,
    agent: "Claude",
    activity: state("neighbour").activity,
    on_user_items: [],
    threads: { open: 0, unread: 0 },
    unread_threads: [],
  });
  let pages = null;
  let listed = [];
  let failPages = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/news")
      return Response.json({ reading: "initial", pages, drafts: DRAFTS });
    if (path === "/api/pages") {
      if (failPages) return new Response(null, { status: 500 });
      return Response.json(listed);
    }
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    return Response.json(state("initial"));
  });
  const asked = (route) =>
    globalThis.fetch.mock.calls.filter(
      (call) => new URL(call.arguments[0]).pathname === route,
    ).length;
  const titles = () => readLivePages(readAtom).map((row) => row.title);
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      invalidateDom: async () => {},
      receiveState: async (answer) => applicationState.adopt(answer),
      prepareActivation: async () => null,
    },
    async () => {},
    Promise.resolve({ state: state("initial") }),
  );
  await setImmediate();
  looks.at(-1)();
  await setImmediate();
  assert.equal(asked("/api/pages"), 0, "a page alone on the machine asked for a list");

  // With no reactive reader subscribed, neighbour changes and one-shot reads fetch
  // nothing, while the latest reading is kept for the first subscriber.
  for (const [reading, title] of [
    ["one", "Arrived"],
    ["two", "Working"],
  ]) {
    pages = reading;
    listed = [neighbour(title)];
    looks.at(-1)();
    await setImmediate();
    assert.deepEqual(titles(), []);
  }
  assert.equal(asked("/api/pages"), 0, "an unsubscribed page fetched /api/pages");

  // Subscribing fetches the retained reading at once without waiting for another look.
  const stop = watchLivePages(t);
  await setImmediate();
  assert.equal(asked("/api/pages"), 1);
  assert.deepEqual(titles(), ["Working"]);

  // A new reading fetches again; a failed read retries on the next look even when the
  // token is unchanged.
  pages = "three";
  listed = [neighbour("Retried")];
  failPages = true;
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  assert.equal(asked("/api/pages"), 2);
  assert.deepEqual(titles(), ["Working"]);
  failPages = false;
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  assert.equal(asked("/api/pages"), 3);
  assert.deepEqual(titles(), ["Retried"]);

  // A look naming the reading it already read asks for nothing.
  looks.at(-1)();
  await setImmediate();
  assert.equal(asked("/api/pages"), 3);

  // Unsubscribing clears the held list and skips further fetches until a subscriber
  // returns, which reads the retained reading immediately without waiting for a look.
  await stop();
  assert.deepEqual(titles(), []);
  pages = "four";
  listed = [neighbour("Returned")];
  looks.at(-1)();
  await setImmediate();
  assert.equal(asked("/api/pages"), 3);
  watchLivePages(t);
  await setImmediate();
  assert.equal(asked("/api/pages"), 4);
  assert.deepEqual(titles(), ["Returned"]);

  // The last neighbour gone empties the list without a read.
  pages = null;
  looks.at(-1)();
  await setImmediate();
  assert.deepEqual(readLivePages(readAtom), []);
  assert.equal(asked("/api/pages"), 4);
  assert.equal(asked("/api/state"), 0, "another page's change read this page's state");
});

test("a read of the list still out ends when the news names another or hears nothing", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  const listeners = [];
  const add = document.addEventListener.bind(document);
  t.mock.method(document, "addEventListener", (name, listener, options) => {
    listeners.push([name, listener, options]);
    add(name, listener, options);
  });
  t.after(() => {
    for (const args of listeners) document.removeEventListener(...args);
  });
  const looks = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 250 || delay === 2000) looks.push(callback);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});
  const neighbour = (title) => ({
    page_key: "other",
    url: "http://127.0.0.1:9/",
    title,
    session_cwd: null,
    agent: "Claude",
    activity: state("neighbour").activity,
    on_user_items: [],
    threads: { open: 0, unread: 0 },
    unread_threads: [],
  });
  const stop = watchLivePages(t);
  let pages = null;
  let hearing = true;
  // Each read of the list, held until the test answers it or the page ends it.
  const held = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") {
      if (!hearing) throw new TypeError("Failed to fetch");
      return Response.json({ reading: "initial", pages, drafts: DRAFTS });
    }
    if (path === "/api/pages") {
      const read = { signal: init.signal, ...Promise.withResolvers() };
      init.signal.addEventListener("abort", () => read.reject(init.signal.reason));
      held.push(read);
      return read.promise;
    }
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    return Response.json(state("initial"));
  });
  const titles = () => readLivePages(readAtom).map((row) => row.title);
  const look = async () => {
    looks.at(-1)();
    await setImmediate();
    await setImmediate();
  };
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      invalidateDom: async () => {},
      receiveState: async (answer) => applicationState.adopt(answer),
      prepareActivation: async () => null,
    },
    async () => {},
    Promise.resolve({ state: state("initial") }),
  );
  await setImmediate();

  // A read the server never answers holds no later reading back.
  pages = "stalled";
  await look();
  assert.equal(held.length, 1);
  pages = "next";
  await look();
  assert.equal(held.length, 2);
  assert.ok(held[0].signal.aborted, "the stalled read stood beside the next one");
  held[1].resolve(Response.json([neighbour("Next")]));
  await setImmediate();
  assert.deepEqual(titles(), ["Next"]);

  // A look that hears nothing ends the read still out, and the list stands until a
  // look names its reading again.
  pages = "after";
  await look();
  hearing = false;
  await look();
  assert.ok(held[2].signal.aborted, "a failed look left the list's read standing");
  assert.deepEqual(titles(), ["Next"]);
  hearing = true;
  await look();
  assert.equal(held.length, 4);
  held[3].resolve(Response.json([neighbour("After")]));
  await setImmediate();
  assert.deepEqual(titles(), ["After"]);

  // None live while a read is out empties the list, and the read's late answer is
  // dropped.
  pages = "late";
  await look();
  pages = null;
  await look();
  assert.ok(held[4].signal.aborted);
  assert.deepEqual(titles(), []);

  // Unsubscribing while a read is out aborts it, clears the list, and lets a later
  // subscriber ask for the same token again.
  pages = "departing";
  await look();
  assert.equal(held.length, 6);
  await stop();
  assert.ok(held[5].signal.aborted, "unsubscribing left the list's read standing");
  assert.deepEqual(titles(), []);
  watchLivePages(t);
  assert.equal(held.length, 7);
});

test("a matching response completes from its held data after a newer admission", async (t) => {
  const held = {
    version: "initial",
    sources: { builds: { contract: "c", value: "old" } },
  };
  const newer = {
    version: "new",
    sources: { builds: { contract: "c", value: "new" } },
  };
  const { acceptData } = await import("/runtime/host/data.js");
  applicationState.acceptData(held, ++taken);
  t.mock.method(globalThis.AbortSignal, "timeout", () => new AbortController().signal);
  const response = Promise.withResolvers();
  const earlier = state("initial-response");
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new Headers(init.headers).get("Leaf-Data-Version"), "initial");
    return response.promise;
  });
  const reading = beginRead(documentContextFor(document));
  acceptData(newer, ++taken);
  response.resolve(Response.json({ ...earlier, data: { version: "initial" } }));
  const { state: answer } = await reading;
  assert.deepEqual(answer.data, held);
  assert.equal(acceptData(answer.data, answer.taken), false);
  assert.deepEqual(runtime.data, newer);
});

test("a read keeps the data it named when the answer leaves its sources out", async (t) => {
  const held = {
    version: "v1",
    sources: { builds: { contract: "c", value: "green" } },
  };
  applicationState.acceptData(held, ++taken);
  // The read's bound would otherwise hold the test open for two minutes.
  t.mock.method(globalThis.AbortSignal, "timeout", () => new AbortController().signal);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).pathname, "/api/state");
    assert.equal(new Headers(init.headers).get("Leaf-Data-Version"), "v1");
    return Response.json({ ...state("unmoved"), data: { version: "v1" } });
  });
  const { state: answer } = await beginRead(documentContextFor(document));
  assert.deepEqual(answer.data, held);
});

test("a live server's error is its fault, while a gateway with nothing behind it is no answer", async (t) => {
  t.mock.method(globalThis.AbortSignal, "timeout", () => new AbortController().signal);
  let answer;
  t.mock.method(globalThis, "fetch", async () => answer);
  answer = Response.json({ error: "projection failed" }, { status: 500 });
  assert.deepEqual(await beginRead(documentContextFor(document)), {
    state: null,
    fault: "projection failed",
  });
  answer = new Response("<h1>oops</h1>", { status: 500 });
  assert.deepEqual(await beginRead(documentContextFor(document)), {
    state: null,
    fault: "HTTP 500",
  });
  for (const status of [401, 502, 503, 504]) {
    answer = new Response("", { status });
    assert.deepEqual(
      await beginRead(documentContextFor(document)),
      { state: null, fault: null },
      `HTTP ${status}`,
    );
  }
});

test("a state body lost in transit is no answer, while malformed JSON remains a fault", async (t) => {
  t.mock.method(globalThis.AbortSignal, "timeout", () => new AbortController().signal);
  let answer = new Response(
    new globalThis.ReadableStream({
      start(controller) {
        controller.error(new TypeError("Failed to fetch"));
      },
    }),
  );
  t.mock.method(globalThis, "fetch", async () => answer);
  assert.deepEqual(await beginRead(documentContextFor(document)), {
    state: null,
    fault: null,
  });
  answer = new Response("{");
  const result = await beginRead(documentContextFor(document));
  assert.ok(result.error instanceof SyntaxError);
});

test("read slot coalesces token and unconditional requests and skips settled tokens", () => {
  const idle = { phase: "idle" };
  const started = requestRead(idle, "r1");
  assert.deepEqual(started, {
    slot: { phase: "in-flight", queued: null },
    startRead: true,
  });

  // Token-specific requests keep the newest token; unconditional dominates both ways.
  const q1 = requestRead(started.slot, "r2");
  assert.deepEqual(q1, {
    slot: { phase: "in-flight", queued: { kind: "reading", token: "r2" } },
    startRead: false,
  });
  const q2 = requestRead(q1.slot, "r3");
  assert.deepEqual(q2.slot, {
    phase: "in-flight",
    queued: { kind: "reading", token: "r3" },
  });
  // Releasing when r3 is already in hand drops the trailing read.
  assert.deepEqual(releaseReadSlot(q2.slot, "r3"), {
    slot: { phase: "idle" },
    startRead: false,
  });
  // Releasing when another token is in hand starts a trailing read in-flight.
  assert.deepEqual(releaseReadSlot(q2.slot, "r1"), {
    slot: { phase: "in-flight", queued: null },
    startRead: true,
  });

  // An unconditional request dominates earlier and later token-specific requests,
  // and always runs on release even when the page holds a token.
  const qAny = requestRead(q2.slot, null);
  assert.deepEqual(qAny.slot, { phase: "in-flight", queued: { kind: "any" } });
  const qAfterAny = requestRead(qAny.slot, "r4");
  assert.deepEqual(qAfterAny.slot, { phase: "in-flight", queued: { kind: "any" } });
  assert.deepEqual(releaseReadSlot(qAfterAny.slot, "r4"), {
    slot: { phase: "in-flight", queued: null },
    startRead: true,
  });
  // Releasing an idle or unqueued in-flight slot stays idle.
  assert.deepEqual(releaseReadSlot(started.slot, "r1"), {
    slot: { phase: "idle" },
    startRead: false,
  });
  assert.deepEqual(releaseReadSlot(idle, "r1"), {
    slot: { phase: "idle" },
    startRead: false,
  });
});

test("freshness transitions and tick action decisions stay pure across states", () => {
  const initial = { token: null, crossed: null };
  // Matching what is already held requests no read and clears crossed.
  const same = observeNews(initial, "r1", "r1");
  assert.deepEqual(same, {
    freshness: { token: "r1", crossed: null },
    shouldRead: false,
  });
  // A new token not in hand triggers a read and records the crossed held token.
  const moved = observeNews(same.freshness, "r2", "r1");
  assert.deepEqual(moved, {
    freshness: { token: "r2", crossed: { held: "r1" } },
    shouldRead: true,
  });
  // Repeating the same unseen token does not re-trigger via news, leaving crossed for the clock.
  const repeat = observeNews(moved.freshness, "r2", "r1");
  assert.deepEqual(repeat, {
    freshness: { token: "r2", crossed: { held: "r1" } },
    shouldRead: false,
  });

  const idle = { phase: "idle" };
  const busy = { phase: "in-flight", queued: null };
  // Crossed reading still in hand triggers a read when idle, heartbeat when in-flight.
  assert.equal(
    nextTickAction({
      readAnswered: true,
      sessionActive: true,
      activityDue: false,
      crossed: repeat.freshness.crossed,
      readingInHand: "r1",
      slot: idle,
    }),
    "read",
  );
  assert.equal(
    nextTickAction({
      readAnswered: true,
      sessionActive: true,
      activityDue: false,
      crossed: repeat.freshness.crossed,
      readingInHand: "r1",
      slot: busy,
    }),
    "heartbeat",
  );
  // Once a newer reading arrives in hand, crossed no longer triggers a read.
  assert.equal(
    nextTickAction({
      readAnswered: true,
      sessionActive: true,
      activityDue: false,
      crossed: repeat.freshness.crossed,
      readingInHand: "r2",
      slot: idle,
    }),
    "heartbeat",
  );
  // Unanswered read while in-flight takes no action.
  assert.equal(
    nextTickAction({
      readAnswered: false,
      sessionActive: true,
      activityDue: false,
      crossed: null,
      readingInHand: null,
      slot: busy,
    }),
    "none",
  );
});

test("stalled state and news response bodies abort on cancellation and free the read slot", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  const listeners = [];
  const add = document.addEventListener.bind(document);
  t.mock.method(document, "addEventListener", (name, listener, options) => {
    listeners.push([name, listener, options]);
    add(name, listener, options);
  });
  t.after(() => {
    for (const args of listeners) document.removeEventListener(...args);
  });
  /** @type {AbortController[]} */
  const timeouts = [];
  t.mock.method(globalThis.AbortSignal, "timeout", () => {
    const controller = new AbortController();
    timeouts.push(controller);
    return controller.signal;
  });
  const looks = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 250 || delay === 2000) looks.push(callback);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});

  const stalledBody = () =>
    new globalThis.ReadableStream({
      start(controller) {
        controller.enqueue(new window.TextEncoder().encode('{"partial":'));
      },
    });
  /** @type {AbortSignal[]} */
  const stateSignals = [];
  /** @type {AbortSignal[]} */
  const newsSignals = [];
  let stallState = true;
  let stallNews = false;
  let newsReading = "initial";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") {
      newsSignals.push(init.signal);
      if (stallNews) return new Response(stalledBody(), { status: 200 });
      return Response.json({ reading: newsReading, pages: null, drafts: DRAFTS });
    }
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    stateSignals.push(init.signal);
    if (stallState) return new Response(stalledBody(), { status: 200 });
    return Response.json(state("recovered"));
  });

  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      invalidateDom: async () => {},
      receiveState: async (answer) => applicationState.adopt(answer),
      prepareActivation: async () => null,
    },
    async () => {},
    Promise.resolve({ state: state("initial") }),
  );
  await setImmediate();

  // Trigger a state read whose headers arrive immediately but body stalls.
  newsReading = "moved";
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  assert.equal(stateSignals.length, 1);
  assert.equal(stateSignals[0].aborted, false);

  // Aborting its timeout after headers arrived must abort the wire request signal and free the slot.
  timeouts.at(-1).abort(new DOMException("Timed out", "TimeoutError"));
  await setImmediate();
  await setImmediate();
  assert.equal(
    stateSignals[0].aborted,
    true,
    "state body read aborted its wire signal",
  );

  // Because the read slot was freed, a follow-up look starts another state read and recovers.
  stallState = false;
  newsReading = "recovered";
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  assert.equal(stateSignals.length, 2);
  assert.equal(runtime.reading, "recovered");

  // Same for /api/news: a stalled body must abort its wire signal so later looks run.
  stallNews = true;
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  const stalledNewsSignal = newsSignals.at(-1);
  assert.equal(stalledNewsSignal.aborted, false);
  timeouts.at(-1).abort(new DOMException("Timed out", "TimeoutError"));
  await setImmediate();
  await setImmediate();
  assert.equal(
    stalledNewsSignal.aborted,
    true,
    "news body read aborted its wire signal",
  );

  stallNews = false;
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  assert.equal(applicationState.peek().reach.reach, "reached");
});

test("stalled /api/pages response body aborts when superseded or closed", async (t) => {
  let pages = "first";
  const pageSignals = [];
  let stallPages = true;
  const neighbour = (title) => ({
    page_key: "other",
    url: "http://127.0.0.1:9/",
    title,
    session_cwd: null,
    activity: state("neighbour").activity,
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news")
      return Response.json({ reading: "initial", pages, drafts: DRAFTS });
    if (path === "/api/pages") {
      pageSignals.push(init.signal);
      if (stallPages) {
        return new Response(
          new globalThis.ReadableStream({
            start() {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return Response.json([neighbour("Recovered")]);
    }
    assert.equal(path, "/api/state");
    return Response.json(state("initial"));
  });

  watchLivePages(t);
  const { looks } = (() => {
    const callbacks = [];
    t.mock.method(globalThis, "setTimeout", (cb, delay) => {
      if (delay === 250 || delay === 2000) callbacks.push(cb);
      return 1;
    });
    t.mock.method(globalThis, "clearTimeout", () => {});
    return { looks: callbacks };
  })();

  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      invalidateDom: async () => {},
      receiveState: async (answer) => applicationState.adopt(answer),
      prepareActivation: async () => null,
    },
    async () => {},
    Promise.resolve({ state: state("initial") }),
  );
  await setImmediate();

  // First /api/pages request gets headers, then stalls on its body stream.
  assert.equal(pageSignals.length, 1);
  assert.equal(pageSignals[0].aborted, false);

  // Superseding with a newer pages token must abort the stalled body stream's signal.
  pages = "second";
  stallPages = false;
  looks.at(-1)();
  await setImmediate();
  await setImmediate();
  await setImmediate();
  assert.equal(
    pageSignals[0].aborted,
    true,
    "superseded pages read aborted body signal",
  );
  assert.deepEqual(
    readLivePages(readAtom).map((row) => row.title),
    ["Recovered"],
  );
});
