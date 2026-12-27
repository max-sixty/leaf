/* Returning catches up before protecting the resumed reading.

   Transport answers and the application the feed hands them to are controlled, while
   the real semantic publisher and continuity owner supply their readings.
   Holding preparation or painting makes request interleavings deterministic. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { applicationState, stateApplying } from "/runtime/state/semantic-state.js";
import { servedState } from "../served.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { Context, Effect, Layer, Stream } = await import("/vendor/effect-ui.js");
const { documentContextFor, getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);
const { StateApplication } = await import("/runtime/host/state-application.js");
const {
  StateFeed,
  documentRead,
  readState,
  requestRead,
  releaseReadSlot,
  observeNews,
  nextTickAction,
} = await import("/runtime/host/state-feed.js");
const { readingIsContinuous, readingReturn, completeReadingReturn } =
  await import("/runtime/base/reading-continuity.js");
const { Atom } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { readLivePages } = await import("/runtime/widget-api.js");
const { readAtom } = await import("/runtime/base/state-atom.js");
const { DocumentConfig, runtime } = await import("/runtime/state/context.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
const { Versions } = await import("/runtime/features/version.js");
// No newer revision to admit; `rereads` asks for a read as a waiting one's hold ends.
// When `app` is null, wires the real `StateApplication.layer` over `prepareActivation`.
const startFeed = (
  t,
  app,
  firstRead,
  rereads = Stream.empty,
  prepareActivation = () => Effect.succeed(null),
) => {
  const revisions = Layer.succeed(
    Versions,
    /** @type {any} */ ({ prepareActivation, rereads }),
  );
  const core = coreServicesLayer;
  const appLayer = (
    app
      ? Layer.succeed(StateApplication, {
          stateInHand: app.stateInHand,
          receiveState: app.receiveState,
          settle: (commit) => Effect.sync(commit),
        })
      : StateApplication.layer({ accountPending: () => {} })
  ).pipe(Layer.provideMerge(revisions), Layer.provideMerge(core));
  const feedLayer = StateFeed.layer.pipe(Layer.provideMerge(appLayer));
  t.after(provideDocumentLayer(document, feedLayer));
  Effect.runFork(getService(StateFeed).startFeed(firstRead));
};
const read = () =>
  Effect.runPromise(
    readState.pipe(Effect.provideContext(documentContextFor(document))),
  );
// What a page takes for its first answer: the reading its document carries under
// `headers`, or the one it asks its server for. `load` is how the browser says the
// document came, and `release` the one the document names.
async function firstReading(t, { load = {}, headers = {}, release = undefined }) {
  const carried = document.createElement("script");
  carried.type = "application/json";
  carried.dataset.lfRuntime = "";
  carried.dataset.lfFirstAnswer = "";
  carried.textContent = JSON.stringify({
    status: 200,
    headers,
    body: servedState({ reading: "carried" }),
  });
  document.head.append(carried);
  t.mock.method(performance, "getEntriesByType", () => [load]);
  serve(t, async () => Response.json(servedState({ reading: "asked" })));
  const context = documentContextFor(document);
  const config = Context.get(context, DocumentConfig);
  const { state } = await Effect.runPromise(
    documentRead.pipe(
      Effect.provideService(DocumentConfig, {
        ...config,
        delivery: { ...config.delivery, release },
      }),
      Effect.provideContext(context),
    ),
  );
  assert.equal(carried.isConnected, false);
  return state.reading;
}

test("a page asks for its state where the browser stored the document it opened", async (t) => {
  for (const [load, reading] of [
    [{ deliveryType: "", transferSize: 9000 }, "carried"],
    // WebKit counts nothing for a sandboxed sample's fresh document.
    [{ deliveryType: "", transferSize: 0 }, "carried"],
    [{ deliveryType: "cache", transferSize: 0 }, "asked"],
    // The server said the stored document hasn't changed.
    [{ deliveryType: "cache", transferSize: 300 }, "asked"],
    // A browser that doesn't say how the document came.
    [{ transferSize: 9000 }, "carried"],
    [{ transferSize: 0 }, "asked"],
  ])
    assert.equal(await firstReading(t, { load }), reading, JSON.stringify(load));
});

test("a page asks for its state where a release's document carries an answer no edge named", async (t) => {
  const release = "a".repeat(64);
  assert.equal(await firstReading(t, { release }), "asked");
  const headers = { "leaf-release": release };
  assert.equal(await firstReading(t, { release, headers }), "carried");
});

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
// The user's drafts, which no news here moves: a store that holds none.
const DRAFTS = { store: "drafts-store", version: 0 };

// The page's news as its server holds it (`server/serving/sse.ts`): each `/api/news`
// request opens a stream that says `current()` at once and stays open; `say` sends the
// newest stream a reading, `sayPages` the other live pages, and `drop` loses its
// connection.
function newsServer(current) {
  const encoder = new window.TextEncoder();
  const streams = [];
  const event = (name, data) =>
    encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  const news = (reading) => event("news", { reading, drafts: DRAFTS });
  return {
    streams,
    open(url, init) {
      const stream = {
        pages: new URL(url).searchParams.has("pages"),
        signal: init?.signal,
        controller: null,
      };
      streams.push(stream);
      const body = new globalThis.ReadableStream({
        start(controller) {
          stream.controller = controller;
          controller.enqueue(news(current()));
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    },
    say: (reading) => streams.at(-1).controller.enqueue(news(reading)),
    sayPages: (reading, pages) =>
      streams.at(-1).controller.enqueue(event("pages", { reading, pages })),
    drop: () =>
      streams.at(-1).controller.error(new TypeError("network connection lost")),
  };
}

// Answers the page's requests with `answer`. The interaction log posts on a clock of its
// own, so its batches are taken here: one refused would set a timer among the feed's.
function serve(t, answer) {
  t.mock.method(globalThis, "fetch", async (url, init) =>
    new URL(url).pathname === "/api/interaction"
      ? new Response(null, { status: 204 })
      : answer(url, init),
  );
}

// Each timer the feed sets, which a test runs by hand: the latest set for at most
// `delay` and more than a second less.
function heldTimers(t) {
  const timers = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    timers.push({ callback, delay });
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});
  return (delay) => {
    const index = timers.findLastIndex(
      (timer) => timer.delay <= delay && timer.delay > delay - 1000,
    );
    if (index >= 0) timers.splice(index, 1)[0].callback();
  };
}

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
      heldTimers(t);
      t.mock.method(console, "error", () => {});

      let news = "initial";
      const server = newsServer(() => news);
      let reads = 0;
      serve(t, async (url, init) => {
        const path = new URL(url).pathname;
        if (path === "/api/news") return server.open(url, init);
        // The diagnostic stream may flush while this reading is held. Its POST,
        // and a reported presentation fault, are not state reads.
        if (path === "/api/event") return Response.json({ ok: true });
        assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
        reads += 1;
        if (mode === "offline" && reads === 2) throw new Error("network absent");
        return Response.json(state(reads === 1 ? "first" : "second"));
      });

      const preparation = Promise.withResolvers();
      const paint = Promise.withResolvers();
      const painted = [];
      const receiveState = (answer) =>
        Effect.tryPromise({
          try: async () => {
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
            stateApplying.now = true;
            applicationState.adopt(answer);
            await paint.promise;
            painted.push(readingIsContinuous());
            stateApplying.now = false;
          },
          catch: (error) => error,
        });
      startFeed(
        t,
        {
          stateInHand: () => runtime.state,
          receiveState,
        },
        { state: state("initial"), fault: null },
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
      if (mode !== "painting") server.say((news = "second"));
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

test("a return the news found current while a read was out closes on the clock", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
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
  const run = heldTimers(t);
  let news = "initial";
  const server = newsServer(() => news);
  const answer = Promise.withResolvers();
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    return answer.promise;
  });
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      receiveState: (answer) => Effect.sync(() => applicationState.adopt(answer)),
    },
    { state: state("initial"), fault: null },
  );
  await setImmediate();
  // A read goes out for news the page hears, and the reader looks away and back
  // while it is out; the stream that opens on their return names the same reading.
  server.say((news = "moved"));
  await setImmediate();
  visibility("hidden");
  visibility("visible");
  await setImmediate();
  answer.resolve(Response.json(state("moved")));
  await setImmediate();
  await setImmediate();
  assert.equal(runtime.reading, "moved");
  assert.equal(readingIsContinuous(), false);
  run(2000);
  await setImmediate();
  await setImmediate();
  assert.equal(readingIsContinuous(), true);
});

test("a hidden page asks for state every half minute, and a shown one leaves that to its news", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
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
  const listeners = [];
  const add = document.addEventListener.bind(document);
  t.mock.method(document, "addEventListener", (name, listener, options) => {
    listeners.push([name, listener, options]);
    add(name, listener, options);
  });
  t.after(() => {
    for (const args of listeners) document.removeEventListener(...args);
  });
  const run = heldTimers(t);
  let news = "initial";
  const server = newsServer(() => news);
  let reads = 0;
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    reads += 1;
    return Response.json(state(news));
  });
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      receiveState: (answer) => Effect.sync(() => applicationState.adopt(answer)),
    },
    { state: state("initial"), fault: null },
  );
  await setImmediate();
  const halfMinute = async () => {
    run(30_000);
    await setImmediate();
    await setImmediate();
  };
  await halfMinute();
  assert.equal(reads, 0);
  visibility("hidden");
  await setImmediate();
  assert.equal(server.streams.at(-1).signal.aborted, true);
  news = "asked";
  await halfMinute();
  assert.equal(reads, 1);
  assert.equal(runtime.reading, "asked");
  visibility("visible");
  await setImmediate();
  assert.equal(readingIsContinuous(), true);
  await halfMinute();
  assert.equal(reads, 1);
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
  const run = heldTimers(t);
  const clock = () => run(2000);
  let news = "initial";
  const server = newsServer(() => news);
  // The news says `news` again, as a stream does whenever it connects.
  const look = () => server.say(news);
  const answers = [];
  let answering = null;
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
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
  const receiveState = (answer) =>
    Effect.promise(async () => {
      inHand = answer;
      await preparing.get(answer.reading)?.promise;
      applicationState.adopt(answer);
      if (inHand === answer) inHand = null;
    });
  const prepare = (reading) => {
    preparing.set(reading, Promise.withResolvers());
    return () => preparing.get(reading).resolve();
  };
  startFeed(
    t,
    {
      stateInHand: () => inHand ?? runtime.state,
      receiveState,
    },
    { state: state("initial"), fault: null },
  );
  await setImmediate();
  assert.equal(reads(), 0);

  // A saved revision: the news asks once, and neither the clock nor the news said
  // again asks again while its answer is prepared.
  const revised = prepare("revised");
  news = "revised";
  answers.push("revised");
  look();
  await setImmediate();
  assert.equal(reads(), 1);
  clock();
  look();
  await setImmediate();
  assert.equal(reads(), 1, "the page asked again for the revision being prepared");
  revised();
  await setImmediate();

  // A gesture's POST answer arrives outside the feed, and the news names it.
  const posted = prepare("posted");
  const applying = Effect.runPromise(receiveState(state("posted")));
  news = "posted";
  clock();
  look();
  await setImmediate();
  clock();
  await setImmediate();
  assert.equal(reads(), 1, "the page asked again for the gesture's own answer");
  posted();
  await applying;

  // A read that crossed a short-lived lease named a reading the news never did.
  answers.push("crossed", "leased");
  news = "leased";
  look();
  await setImmediate();
  assert.equal(reads(), 2);
  look();
  await setImmediate();
  clock();
  await setImmediate();
  assert.equal(reads(), 3, "the clock left a crossed reading standing");

  // A read still out when the next save lands can wait out its activation and answer
  // with the newer revision, which the news named meanwhile.
  answering = Promise.withResolvers();
  answers.push("saved again");
  news = "saved";
  look();
  await setImmediate();
  assert.equal(reads(), 4);
  news = "saved again";
  look();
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
  look();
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

test("a read and a send wait while the news stream stands and end when the stream fails", async (t) => {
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
  heldTimers(t);
  const server = newsServer(() => "initial");
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    assert.match(path, /^\/api\/(state|event)$/, `unexpected feed request: ${url}`);
    // A server still working on the answer, which only the page can end.
    return new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason)),
    );
  });
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      receiveState: (answer) => Effect.sync(() => applicationState.adopt(answer)),
    },
    { state: state("initial"), fault: null },
  );
  await setImmediate();
  const serverClient = getService(ServerClient);
  let ended = false;
  const sent = Effect.runPromise(
    serverClient.postEventEffect({
      kind: "comment",
      text: "sent",
      attempt: "attempt-sent",
    }),
  ).catch(() => {
    ended = true;
  });
  server.say("moved");
  await setImmediate();
  await setImmediate();
  assert.equal(applicationState.peek().reach.reach, "reached");
  assert.equal(ended, false);
  server.drop();
  await sent;
  await setImmediate();
  assert.equal(applicationState.peek().reach.reach, "unreachable");
  assert.equal(ended, true);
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
  const response = Promise.withResolvers();
  const earlier = state("initial-response");
  serve(t, async (url, init) => {
    assert.equal(new Headers(init.headers).get("Leaf-Data-Version"), "initial");
    return response.promise;
  });
  const reading = read();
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
  serve(t, async (url, init) => {
    assert.equal(new URL(url).pathname, "/api/state");
    assert.equal(new Headers(init.headers).get("Leaf-Data-Version"), "v1");
    return Response.json({ ...state("unmoved"), data: { version: "v1" } });
  });
  const { state: answer } = await read();
  assert.deepEqual(answer.data, held);
});

test("a live server's error is its fault, while a gateway with nothing behind it is no answer", async (t) => {
  let answer;
  serve(t, async () => answer);
  answer = Response.json({ error: "projection failed" }, { status: 500 });
  assert.deepEqual(await read(), {
    state: null,
    fault: "projection failed",
  });
  answer = new Response("<h1>oops</h1>", { status: 500 });
  assert.deepEqual(await read(), {
    state: null,
    fault: "HTTP 500",
  });
  for (const status of [401, 502, 503, 504]) {
    answer = new Response("", { status });
    assert.deepEqual(await read(), { state: null, fault: null }, `HTTP ${status}`);
  }
});

test("a state body lost in transit is no answer, while malformed JSON remains a fault", async (t) => {
  let answer = new Response(
    new globalThis.ReadableStream({
      start(controller) {
        controller.error(new TypeError("Failed to fetch"));
      },
    }),
  );
  serve(t, async () => answer);
  assert.deepEqual(await read(), {
    state: null,
    fault: null,
  });
  answer = new Response("{");
  await assert.rejects(read(), SyntaxError);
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
  // Crossed reading still in hand triggers a read when idle, the clock's tick when
  // in-flight.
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
    "tick",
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
    "tick",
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

test("a stalled state body aborts on cancellation and frees the read slot, and a silent stream connects again", async (t) => {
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
  const run = heldTimers(t);

  const stalledBody = () =>
    new globalThis.ReadableStream({
      start(controller) {
        controller.enqueue(new window.TextEncoder().encode('{"partial":'));
      },
    });
  /** @type {AbortSignal[]} */
  const stateSignals = [];
  let stallState = true;
  const server = newsServer(() => "initial");
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    assert.equal(path, "/api/state", `unexpected feed request: ${url}`);
    stateSignals.push(init.signal);
    if (stallState) return new Response(stalledBody(), { status: 200 });
    return Response.json(state("recovered"));
  });

  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      receiveState: (answer) => Effect.sync(() => applicationState.adopt(answer)),
    },
    { state: state("initial"), fault: null },
  );
  await setImmediate();

  // Trigger a state read whose headers arrive immediately but body stalls.
  server.say("moved");
  await setImmediate();
  await setImmediate();
  assert.equal(stateSignals.length, 1);
  assert.equal(stateSignals[0].aborted, false);

  // Its bound coming due after headers arrived must abort the wire request signal and free the slot.
  run(120_000);
  await setImmediate();
  await setImmediate();
  assert.equal(
    stateSignals[0].aborted,
    true,
    "state body read aborted its wire signal",
  );

  // Because the read slot was freed, the next news starts another state read and recovers.
  stallState = false;
  server.say("recovered");
  await setImmediate();
  await setImmediate();
  assert.equal(stateSignals.length, 2);
  assert.equal(runtime.reading, "recovered");

  // A stream that says nothing for its silence bound ends its request, and the page
  // connects again a tick later.
  const silent = server.streams.at(-1);
  assert.equal(silent.signal.aborted, false);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 10_000);
  run(10_000);
  await setImmediate();
  await setImmediate();
  assert.equal(
    silent.signal.aborted,
    true,
    "the silent stream aborted its wire signal",
  );
  run(2000);
  await setImmediate();
  await setImmediate();
  assert.equal(server.streams.length, 2);
  assert.equal(applicationState.peek().reach.reach, "reached");
});

test("a hold's end reads the page at once, in place of a read still out", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  /** @type {AbortSignal[]} */
  const reads = [];
  const server = newsServer(() => "initial");
  serve(t, async (url, init) => {
    if (new URL(url).pathname === "/api/news") return server.open(url, init);
    reads.push(init.signal);
    if (reads.length > 1) return Response.json(state("latest"));
    return new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason)),
    );
  });
  let endHold = () => {};
  const holdEnds = new Promise((resolve) => (endHold = () => resolve(undefined)));
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      receiveState: (answer) => Effect.sync(() => applicationState.adopt(answer)),
    },
    { state: state("initial"), fault: null },
    Stream.fromEffect(Effect.promise(() => holdEnds)),
  );
  await setImmediate();
  server.say("moved");
  await setImmediate();
  await setImmediate();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].aborted, false);

  endHold();
  await setImmediate();
  await setImmediate();
  assert.equal(reads[0].aborted, true);
  assert.equal(reads.length, 2);
  assert.equal(runtime.reading, "latest");

  // The read it replaced gives back no slot of the newer one's: news reads again.
  server.say("later");
  await setImmediate();
  await setImmediate();
  assert.equal(reads.length, 3);
});

test("a reader of the other live pages follows them on the page's news stream", async (t) => {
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
  let visible = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visible,
  });
  t.after(() => delete document.visibilityState);
  const show = (value) => {
    visible = value;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  heldTimers(t);
  const server = newsServer(() => "initial");
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    // The read a lost stream asks for.
    if (path === "/api/state") return Response.json(state("initial"));
    return new Response(null, { status: 204 });
  });
  const neighbour = (title) => ({
    page_key: title.toLowerCase(),
    url: "http://127.0.0.1:9/",
    title,
    claim_session: null,
    session_cwd: null,
    agent: "Claude",
    activity: {},
    questions: [],
    threads: { open: 0, unread: 0 },
    unread_threads: [],
  });
  const titles = () => readLivePages(readAtom)?.map((row) => row.title) ?? null;
  const settle = async () => {
    for (let step = 0; step < 4; step += 1) await setImmediate();
  };
  startFeed(
    t,
    {
      stateInHand: () => runtime.state,
      receiveState: (answer) => Effect.sync(() => applicationState.adopt(answer)),
    },
    { state: state("initial"), fault: null },
  );
  await settle();

  // A one-shot read asks for nothing, and before any list there is none.
  assert.equal(titles(), null);
  await settle();
  assert.deepEqual(
    server.streams.map((stream) => stream.pages),
    [false],
  );

  // A reactive reader has the page follow its news on a stream that asks for the list.
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => readLivePages(get)),
    () => {},
  );
  await settle();
  assert.ok(
    server.streams[0].signal.aborted,
    "the stream without the list stayed open",
  );
  assert.equal(server.streams[1].pages, true);
  server.sayPages("one", [neighbour("Arrived")]);
  await settle();
  assert.deepEqual(titles(), ["Arrived"]);

  // The list said again as it stands, as a stream that connects again says it, keeps
  // the list the reader has, and a lost stream leaves it standing.
  const before = readLivePages(readAtom);
  server.sayPages("one", [neighbour("Arrived")]);
  await settle();
  assert.equal(readLivePages(readAtom), before);
  server.drop();
  await settle();
  assert.equal(readLivePages(readAtom), before);

  // Hidden, the tab ends its stream and keeps its list; shown, it follows again.
  show("hidden");
  await settle();
  assert.ok(server.streams.at(-1).signal.aborted, "a hidden tab kept its stream");
  assert.deepEqual(titles(), ["Arrived"]);
  const streams = server.streams.length;
  show("visible");
  await settle();
  assert.equal(server.streams.length, streams + 1);
  assert.equal(server.streams.at(-1).pages, true);
  server.sayPages("two", [neighbour("Working")]);
  await settle();
  assert.deepEqual(titles(), ["Working"]);

  // The last reader leaving drops the list, and the stream stops asking for it.
  stop();
  await settle();
  assert.equal(titles(), null);
  assert.ok(
    server.streams.at(-2).signal.aborted,
    "unsubscribing left the list's stream",
  );
  assert.equal(server.streams.at(-1).pages, false);
});

test("a reread during an in-flight state application does not cancel the application", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  heldTimers(t);
  const localState = (reading) => {
    const answer = state(reading);
    answer.layer.identity = undefined;
    return answer;
  };
  const drawGate = Promise.withResolvers();
  const rereadGate = Promise.withResolvers();
  const steps = [];
  /** @type {AbortSignal[]} */
  const fetchSignals = [];
  const server = newsServer(() => "initial");
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    if (path === "/api/event") return Response.json({ ok: true });
    assert.equal(path, "/api/state");
    fetchSignals.push(init.signal);
    if (fetchSignals.length === 1) return Response.json(localState("first"));
    if (fetchSignals.length === 2)
      return new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(init.signal.reason)),
      );
    return Response.json(localState("latest"));
  });

  startFeed(
    t,
    null,
    { state: localState("initial"), fault: null },
    Stream.fromEffect(Effect.promise(() => rereadGate.promise)),
    (candidate) =>
      Effect.succeed(
        candidate.reading === "first"
          ? () => ({
              revision: candidate.active.revision,
              install: Effect.sync(() => {
                steps.push("install");
                return {
                  document: applicationState.peek().document,
                  draw: Effect.promise(() => drawGate.promise).pipe(
                    Effect.andThen(Effect.sync(() => steps.push("draw"))),
                  ),
                  land: Effect.sync(() => steps.push("land")),
                };
              }),
            })
          : null,
      ),
  );
  const settle = async () => {
    for (let step = 0; step < 5; step++) await setImmediate();
  };
  await settle();

  // First state enters draw and pauses while a second state read hangs on the network.
  server.say("first");
  await settle();
  assert.deepEqual(steps, ["install"]);
  assert.equal(runtime.reading, "first");

  server.say("second");
  await settle();
  assert.equal(fetchSignals.length, 2);
  assert.equal(fetchSignals[1].aborted, false);

  // Reread replaces the read loop and aborts the hung fetch, without cancelling "first".
  rereadGate.resolve();
  await settle();
  assert.equal(fetchSignals[1].aborted, true);
  assert.equal(fetchSignals.length, 3);
  assert.deepEqual(steps, ["install"]);

  // Completing the paused draw finishes landing "first", then adopts the reread's "latest".
  drawGate.resolve();
  await settle();
  assert.deepEqual(steps, ["install", "draw", "land"]);
  assert.equal(runtime.reading, "latest");
  assert.equal(applicationState.peek().reach.reach, "reached");
});

test("a throw inside adopt marks reach broken and removes the state from inHand", async (t) => {
  t.after(() => window.happyDOM.cancelAsync());
  t.mock.method(console, "error", () => {});
  heldTimers(t);
  const localState = (reading) => {
    const answer = state(reading);
    answer.layer.identity = undefined;
    return answer;
  };
  const server = newsServer(() => "initial");
  let reads = 0;
  serve(t, async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/api/news") return server.open(url, init);
    if (path === "/api/event") return Response.json({ ok: true });
    assert.equal(path, "/api/state");
    reads += 1;
    // `events: null` passes preparation and `canAdopt`, then throws synchronously inside
    // `applicationState.adopt` (a defect that `Effect.catch` alone would miss).
    return Response.json(
      reads === 1
        ? { ...localState("exploding"), events: null }
        : localState("recovered"),
    );
  });

  startFeed(t, null, { state: localState("initial"), fault: null });
  const settle = async () => {
    for (let step = 0; step < 5; step++) await setImmediate();
  };
  await settle();
  assert.equal(runtime.reading, "initial");

  server.say("exploding");
  await settle();
  assert.equal(applicationState.peek().reach.reach, "broken");
  assert.equal(getService(StateApplication).stateInHand()?.reading, "initial");
  assert.equal(stateApplying.now, false);

  // The admission permit was released on the defect, so a later reading adopts cleanly.
  server.say("recovered");
  await settle();
  assert.equal(runtime.reading, "recovered");
  assert.equal(applicationState.peek().reach.reach, "reached");
});
