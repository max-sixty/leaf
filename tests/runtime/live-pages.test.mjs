/* The machine's other live pages, as a reader of `readLivePages` follows them
   (runtime/host/live-pages.js): one `/api/pages?after=` request out while a reactive
   reader subscribes and the tab shows, each naming the reading of the list it holds.
   The server here holds each request until the test answers it, as `pages_route`
   holds it until the list changes. */
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { readAtom } from "/runtime/base/state-atom.js";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/";
document.head.append(canonical);
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { Atom } = await import("/vendor/effect-ui.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { readLivePages } = await import("/runtime/widget-api.js");
const { provideDocumentLayer } = await import("/runtime/base/document-context.js");
provideDocumentLayer(document, coreServicesLayer);

const neighbour = (title) => ({
  page_key: title.toLowerCase(),
  url: "http://127.0.0.1:9/",
  title,
  session_cwd: null,
  agent: "Claude",
  activity: {},
  on_user_items: [],
  threads: { open: 0, unread: 0 },
  unread_threads: [],
});
const titles = () => readLivePages(readAtom)?.map((row) => row.title) ?? null;
const settle = async () => {
  for (let step = 0; step < 4; step += 1) await setImmediate();
};

// Each request for the list, held until the test answers it or the page ends it; the
// rest of what the runtime sends is taken.
let asked = [];
globalThis.fetch = async (url, init) => {
  const address = new URL(url);
  if (address.pathname !== "/api/pages") return new Response(null, { status: 204 });
  const request = {
    after: address.searchParams.get("after"),
    signal: init.signal,
    ...Promise.withResolvers(),
  };
  init.signal.addEventListener("abort", () => request.reject(init.signal.reason));
  asked.push(request);
  return request.promise;
};
// A reactive reader of the list, which a test lets go before it ends.
const follow = () => {
  const stop = documentRuntime.registry.subscribe(
    Atom.make((get) => readLivePages(get)),
    () => {},
  );
  return async () => {
    stop();
    await settle();
  };
};
const visibility = (t) => {
  let visible = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visible,
  });
  t.after(() => delete document.visibilityState);
  return (value) => {
    visible = value;
    document.dispatchEvent(new Event("visibilitychange"));
  };
};

test("a reader's list follows each answer, and each request names the reading held", async (t) => {
  asked = [];
  const retries = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    if (delay === 2000) retries.push(callback);
    return 1;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});

  // A one-shot read starts no request, and before any answer there is no list.
  assert.equal(titles(), null);
  await settle();
  assert.equal(asked.length, 0);

  // The first request names no reading, so the server answers it at once.
  const stop = follow();
  await settle();
  assert.deepEqual(
    asked.map((request) => request.after),
    [""],
  );
  asked[0].resolve(Response.json({ reading: "one", pages: [neighbour("Arrived")] }));
  await settle();
  assert.deepEqual(titles(), ["Arrived"]);
  assert.equal(asked[1].after, "one");

  // An answer naming the reading held, as one that waited its whole bound is, keeps
  // the list the reader has.
  const before = readLivePages(readAtom);
  asked[1].resolve(Response.json({ reading: "one", pages: [neighbour("Arrived")] }));
  await settle();
  assert.equal(readLivePages(readAtom), before);
  assert.equal(asked[2].after, "one");

  // A failed request leaves the list standing and asks again after a pause.
  asked[2].resolve(new Response(null, { status: 500 }));
  await settle();
  assert.equal(asked.length, 3);
  assert.deepEqual(titles(), ["Arrived"]);
  retries.at(-1)();
  await settle();
  assert.equal(asked[3].after, "one");
  asked[3].resolve(Response.json({ reading: "two", pages: [neighbour("Working")] }));
  await settle();
  assert.deepEqual(titles(), ["Working"]);
  assert.equal(asked[4].after, "two");
  await stop();
});

test("a hidden tab or the last reader leaving ends the request out", async (t) => {
  asked = [];
  const show = visibility(t);
  const stop = follow();
  await settle();
  asked[0].resolve(Response.json({ reading: "one", pages: [neighbour("Arrived")] }));
  await settle();
  assert.equal(asked.length, 2);

  // Hidden, the tab ends its request and keeps its list; shown, it asks after it.
  show("hidden");
  await settle();
  assert.ok(asked[1].signal.aborted, "a hidden tab kept its request out");
  assert.equal(asked.length, 2);
  assert.deepEqual(titles(), ["Arrived"]);
  show("visible");
  await settle();
  assert.equal(asked[2].after, "one");

  // The last reader leaving ends the request and drops the list, so the next reader
  // is answered at once.
  await stop();
  assert.ok(asked[2].signal.aborted, "unsubscribing left the request out");
  assert.equal(titles(), null);
  const again = follow();
  await settle();
  assert.equal(asked[3].after, "");
  // An answer naming no page is a list, unlike the none a reader gets before it.
  asked[3].resolve(Response.json({ reading: "none", pages: [] }));
  await settle();
  assert.deepEqual(titles(), []);
  await again();
});
