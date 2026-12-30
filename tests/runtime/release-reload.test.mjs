/* A leaf.page document reloads on the first answer from another release
   (`admitResponse`, transport/server-client.js), whatever layer that answer names: only the edge
   names a release, so the edge has moved on and has a newer document to give. A
   revision asset the browser cached under the previous release is no such answer. A page
   whose package was installed anew hears what became of a send or a pasted image from
   the answer that names the new layer, and reloads onto it. */
import assert from "node:assert/strict";
import test from "node:test";
import * as TestClock from "effect/testing/TestClock";
import { servedState } from "../served.mjs";
import { effectTest, provideDocumentTestLayer } from "./effect-test.mjs";

const canonical = document.createElement("link");
canonical.rel = "canonical";
canonical.dataset.lfRuntime = "";
canonical.href = "https://leaf.test/examples/triage-board/";
document.head.append(canonical);
const script = document.createElement("script");
Object.assign(script.dataset, {
  lfRuntime: "",
  lfServer: "",
  lfLayer: "layer-1",
  lfRelease: "release-1",
  lfProbe: "/_leaf-release/release-1/registry.json",
});
document.head.append(script);
// A website page shares its session across tabs on a channel, which would otherwise
// hold this process open after the test.
window.BroadcastChannel = class extends window.BroadcastChannel {
  /** @param {string} name */
  constructor(name) {
    super(name);
    this.unref();
  }
};
// The previous release's assets are gone once the edge has moved on.
globalThis.fetch = async (url) =>
  new Response(null, { status: String(url) === location.href ? 200 : 404 });
const { Effect } = await import("/vendor/effect-ui.js");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { documentContextFor, getService, provideDocumentLayer } =
  await import("/runtime/base/document-context.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");
let serverClient;
test.beforeEach((t) => {
  t.after(provideDocumentLayer(document, coreServicesLayer));
  serverClient = getService(ServerClient);
});

const NEW_LAYER = { "Leaf-Release": "release-1", "Leaf-Layer": "layer-2" };

// The registry's path is named by its bytes, so after a deploy that leaves them alone
// the browser answers it from its cache, with the headers the previous release sent.
// Reloading on those would load the same document and cached registry again, forever.
test("a cached registry from the previous release doesn't reload the page", async (t) => {
  const reload = t.mock.method(location, "reload", () => {});
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(JSON.stringify({ $layer: { identity: "layer-1" } }), {
        headers: { "Leaf-Release": "release-0", "Leaf-Layer": "layer-1" },
      }),
  );
  const { prepareDocument } = await import("/runtime/records/widget-loader.js");
  const { Effect } = await import("/vendor/effect-ui.js");
  // A document with no authored root stops preparation just past the registry.
  await assert.rejects(
    Effect.runPromise(
      prepareDocument({ source: null }).pipe(
        Effect.provideContext(documentContextFor(document)),
      ),
    ),
    /no authored root/,
  );
  assert.equal(reload.mock.callCount(), 0);
});

test("an answer from a new release with a new layer reloads the page", async (t) => {
  const reloaded = Promise.withResolvers();
  const reload = t.mock.method(location, "reload", () => reloaded.resolve());
  const answer = {
    status: 200,
    headers: { "leaf-release": "release-2", "leaf-layer": "layer-2" },
  };
  assert.equal(serverClient.admitResponse(answer), false);
  await reloaded.promise;
  assert.equal(reload.mock.callCount(), 1);
});

// Both versions of leaf.page answer while it moves on, so the page can meet the other one
// after each reload.
for (const [ends, end] of [
  ["its ten seconds are up", () => TestClock.adjust(1)],
  [
    "the user takes it",
    () => Effect.sync(() => assert.equal(getService(ServerClient).takeReload(), true)),
  ],
])
  effectTest(
    `a page that has just reloaded waits for another release until ${ends}`,
    (t) =>
      Effect.gen(function* () {
        yield* provideDocumentTestLayer(coreServicesLayer);
        const client = getService(ServerClient);
        const reloaded = Promise.withResolvers();
        const reload = t.mock.method(location, "reload", () => reloaded.resolve());
        t.mock.method(performance, "getEntriesByType", () => [{ type: "reload" }]);
        t.mock.method(performance, "now", () => 9_900);
        const answer = {
          status: 200,
          headers: { "leaf-release": "release-2", "leaf-layer": "layer-1" },
        };
        assert.equal(client.admitResponse(answer), false);
        yield* TestClock.adjust(99);
        assert.equal(reload.mock.callCount(), 0);
        yield* end();
        yield* Effect.promise(() => reloaded.promise);
        assert.equal(reload.mock.callCount(), 1);
      }),
  );

test("a refusal that names another layer reloads the page and its state goes unread", async (t) => {
  const reloaded = Promise.withResolvers();
  t.mock.method(location, "reload", () => reloaded.resolve());
  const state = servedState({ taken: 1, reading: "r-1" });
  const refused = { ok: false, error: "Not now", final: true, state };
  t.mock.method(globalThis, "fetch", async (url) =>
    String(url).endsWith("/api/event")
      ? Response.json(refused, { status: 400, headers: NEW_LAYER })
      : Response.json({}, { headers: NEW_LAYER }),
  );
  const event = { kind: "comment", text: "kept", attempt: "attempt-older" };
  assert.deepEqual(await Effect.runPromise(serverClient.postEvent(event)), {
    answer: refused,
    state: null,
  });
  await reloaded.promise;
});

test("an answer that names another layer still gives a pasted image's path", async (t) => {
  t.mock.method(location, "reload", () => {});
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ path: "/media/a.png" }, { headers: NEW_LAYER }),
  );
  const image = new window.Blob(["pixels"], { type: "image/png" });
  assert.equal(
    await Effect.runPromise(serverClient.uploadMedia(image)),
    "/media/a.png",
  );
});
