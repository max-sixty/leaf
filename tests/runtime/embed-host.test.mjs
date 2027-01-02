/* Embedded host postMessage bridge (`base/embed-host.ts`) and `PageKeys` floor Escape
   return (`panel/page-keys/page.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
import { embedParentOrigin, notifyParent } from "/runtime/base/embed-host.js";
import { frameVisibility } from "/runtime/base/frame-visibility.js";
import { Layer } from "/vendor/effect-ui.js";
import { PageKeys } from "/runtime/panel/page-keys/page.js";
import { PanelNav } from "/runtime/panel/panel-nav.js";
import { hostKeyboard } from "./keyboard-host.mjs";
import { settled } from "./timing.mjs";

function mockEmbed(t, { url, parent, ancestorOrigins }) {
  const originalUrl = location.href;
  const originalParent = Object.getOwnPropertyDescriptor(window, "parent");
  const originalAncestors = Object.getOwnPropertyDescriptor(
    location,
    "ancestorOrigins",
  );

  if (url) window.happyDOM.setURL(url);
  if (parent !== undefined)
    Object.defineProperty(window, "parent", { configurable: true, value: parent });
  Object.defineProperty(location, "ancestorOrigins", {
    configurable: true,
    value: ancestorOrigins,
  });

  t.after(() => {
    if (originalAncestors)
      Object.defineProperty(location, "ancestorOrigins", originalAncestors);
    else delete location.ancestorOrigins;
    if (originalParent) Object.defineProperty(window, "parent", originalParent);
    else delete window.parent;
    window.happyDOM.setURL(originalUrl);
  });
}

function sendHello({ origin, source, data = { type: "leaf-embed", kind: "hello" } }) {
  const event = new Event("message");
  Object.defineProperties(event, {
    data: { value: data },
    origin: { value: origin },
    source: { value: source },
  });
  window.dispatchEvent(event);
}

test("embedParentOrigin and notifyParent require a trusted hello handshake and reject untrusted origins", (t) => {
  // Top-level document has no embedding parent.
  assert.equal(embedParentOrigin(), null);

  const posted = [];
  const fakeParent = {
    postMessage(message, targetOrigin) {
      posted.push({ message, targetOrigin });
    },
  };

  // Same-host different port stays silent until the parent sends `hello`.
  mockEmbed(t, {
    url: "https://leaf.test:4001/page",
    parent: fakeParent,
    ancestorOrigins: ["https://leaf.test:4000"],
  });
  assert.equal(embedParentOrigin(), null);
  notifyParent({ type: "leaf-embed", kind: "return" });
  assert.deepEqual(posted, []);

  // Forged `hello` from wrong source, mismatched origin, or wrong kind is ignored.
  sendHello({ origin: "https://leaf.test:4000", source: {} });
  sendHello({ origin: "https://evil.example", source: fakeParent });
  sendHello({
    origin: "https://leaf.test:4000",
    source: fakeParent,
    data: { type: "leaf-embed", kind: "other" },
  });
  assert.equal(embedParentOrigin(), null);

  // Valid `hello` connects the parent and enables exact-origin `postMessage`.
  sendHello({ origin: "https://leaf.test:4000", source: fakeParent });
  assert.equal(embedParentOrigin(), "https://leaf.test:4000");
  notifyParent({ type: "leaf-embed", kind: "return" });
  assert.deepEqual(posted, [
    {
      message: { type: "leaf-embed", kind: "return" },
      targetOrigin: "https://leaf.test:4000",
    },
  ]);

  // Loopback <-> loopback across localhost, 127.0.0.1, and [::1].
  for (const [childUrl, parentOrigin] of [
    ["http://127.0.0.1:4001/page", "http://localhost:4000"],
    ["http://[::1]:4001/page", "http://127.0.0.1:4000"],
  ]) {
    window.happyDOM.setURL(childUrl);
    Object.defineProperty(location, "ancestorOrigins", {
      configurable: true,
      value: [parentOrigin],
    });
    assert.equal(embedParentOrigin(), null);
    sendHello({ origin: parentOrigin, source: fakeParent });
    assert.equal(embedParentOrigin(), parentOrigin);
  }

  // Rejects opaque "null", empty/missing ancestorOrigins, and foreign hosts even after hello.
  window.happyDOM.setURL("http://127.0.0.1:4001/page");
  for (const [ancestorOrigins, helloOrigin] of [
    [["null"], "null"],
    [[], "http://127.0.0.1:4000"],
    [undefined, "http://127.0.0.1:4000"],
    [["https://evil.example"], "https://evil.example"],
    [["http://localhost.evil.example:4000"], "http://localhost.evil.example:4000"],
  ]) {
    Object.defineProperty(location, "ancestorOrigins", {
      configurable: true,
      value: ancestorOrigins,
    });
    sendHello({ origin: helloOrigin, source: fakeParent });
    assert.equal(embedParentOrigin(), null);
    const before = posted.length;
    notifyParent({ type: "leaf-embed", kind: "return" });
    assert.equal(posted.length, before);
  }
});

test("a page reads and wears whether its connected host shows it", (t) => {
  const parent = { postMessage() {} };
  const origin = "https://leaf.test:4000";
  mockEmbed(t, {
    url: "https://leaf.test:4001/page",
    parent,
    ancestorOrigins: [origin],
  });
  const root = document.documentElement;
  const say = (shown, from = origin) =>
    sendHello({
      origin: from,
      source: parent,
      data: { type: "leaf-embed", kind: "shown", shown },
    });
  sendHello({ origin, source: parent });
  say(false, "https://evil.example");
  assert.equal(frameVisibility(), null);
  for (const shown of [false, true]) {
    say(shown);
    assert.deepEqual(frameVisibility(), { visible: shown });
    assert.equal(root.hasAttribute("data-lf-unshown"), !shown);
  }
});

test("PageKeys binds floor Escape to navigation.return only after parent hello", async (t) => {
  const posted = [];
  const fakeParent = {
    postMessage(message, targetOrigin) {
      posted.push({ message, targetOrigin });
    },
  };
  mockEmbed(t, {
    url: "http://127.0.0.1:4001/page",
    parent: fakeParent,
    ancestorOrigins: ["http://127.0.0.1:4002"],
  });

  const reading = await hostKeyboard(
    t,
    PageKeys,
    Layer.succeed(PanelNav, /** @type {any} */ ({})),
  );
  const escapeBinding = () =>
    reading()?.bindings.find(({ binding }) => binding === "Escape")?.to.command ?? null;

  // Before `hello`, Escape at floor is unbound and posts nothing.
  assert.equal(escapeBinding(), null);
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await settled();
  assert.deepEqual(posted, []);

  // Once the parent posts `hello`, `PageKeys` reactively binds Escape and notifies parent.
  sendHello({ origin: "http://127.0.0.1:4002", source: fakeParent });
  await settled();
  assert.equal(escapeBinding(), "navigation.return");
  // Android's back takes no step here, since it would move only focus.
  assert.equal(reading()?.closes, null);
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await settled();
  await settled();
  assert.deepEqual(posted, [
    {
      message: { type: "leaf-embed", kind: "return" },
      targetOrigin: "http://127.0.0.1:4002",
    },
  ]);
});
