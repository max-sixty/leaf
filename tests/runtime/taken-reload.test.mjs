/* The user takes a reload onto an updated Leaf from the floating panel's field
   (`takeReload`, transport/server-client.js) while the caret is still in a text field:
   it stops waiting for their typing, and still waits for what they sent. A document
   reloads once, so the wait that typing ends is in deferred-reload.test.mjs. */
import assert from "node:assert/strict";
import test from "node:test";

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
// As Firefox does where the browser refuses the site's cookies: the page still opens, and
// only its tabs go without hearing of each other.
window.BroadcastChannel = class {
  constructor() {
    throw new DOMException("The operation is insecure.", "SecurityError");
  }
};
globalThis.fetch = async (url) =>
  new Response(null, { status: String(url) === location.href ? 200 : 404 });
const field = document.createElement("textarea");
document.body.append(field);
field.focus();

const { coreServicesLayer } = await import("/runtime/document-root.js");
const { openLayer } = await import("./open-layer.mjs");
const services = openLayer(coreServicesLayer);
const { ServerClient, reloadOwedAtom } =
  await import("/runtime/transport/server-client.js");
const { applicationState } = await import("/runtime/state/semantic-state.js");
const { documentRuntime } = await import("/runtime/base/effect-runtime.js");
const { Atom, AtomRegistry, Effect, Stream } = await import("/vendor/effect-ui.js");

test("a reload the user takes while typing still waits for what they sent", async (t) => {
  const reloaded = Promise.withResolvers();
  const reload = t.mock.method(location, "reload", () => reloaded.resolve());
  const serverClient = services.get(ServerClient);
  const owed = () => documentRuntime.registry.get(reloadOwedAtom);
  applicationState.enqueue(
    { kind: "comment", text: "words", attempt: "attempt-sent" },
    "2026-12-01T00:00:00Z",
  );

  // With nothing owed there is nothing to take.
  assert.equal(serverClient.takeReload(), false);
  assert.equal(owed(), false);
  serverClient.admitResponse({
    status: 200,
    headers: { "leaf-release": "release-2", "leaf-layer": "layer-2" },
  });
  assert.equal(owed(), true);
  assert.equal(serverClient.takeReload(), true);
  // A wait of the reload's own kind (`reloadDue`), ended by a later change, ends after a
  // reload that didn't wait for the send would have come.
  const { registry } = documentRuntime;
  const busy = Atom.make(true);
  const idle = Effect.runPromise(
    Atom.toStream(busy).pipe(
      Stream.filter((now) => !now),
      Stream.runHead,
      Effect.provideService(AtomRegistry.AtomRegistry, registry),
    ),
  );
  registry.set(busy, false);
  await idle;
  assert.equal(reload.mock.callCount(), 0);

  applicationState.accept("attempt-sent", { id: "ev-0", attempt: "attempt-sent" });
  await reloaded.promise;
  assert.equal(reload.mock.callCount(), 1);
  assert.equal(document.activeElement, field);
  assert.equal(owed(), false);
});
