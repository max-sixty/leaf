/* A browser that refuses a site's cookies can refuse its `BroadcastChannel` too, as
   Firefox does. A leaf.page document still opens there, and only its tabs go without
   hearing of each other (`ServerClient`, transport/server-client.js). */
import assert from "node:assert/strict";
import test from "node:test";
import "../served.mjs";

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
window.BroadcastChannel = class {
  constructor() {
    throw new DOMException("The operation is insecure.", "SecurityError");
  }
};
const { openLayer } = await import("./open-layer.mjs");
const { coreServicesLayer } = await import("/runtime/document-root.js");
const { ServerClient } = await import("/runtime/transport/server-client.js");

test("a page opens where the browser refuses it a channel", (t) => {
  const services = openLayer(coreServicesLayer);
  t.after(services.close);
  assert.equal(services.get(ServerClient).keyRefused(), false);
});
