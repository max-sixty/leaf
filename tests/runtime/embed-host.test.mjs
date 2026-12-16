/* Embedded host postMessage bridge (`base/embed-host.ts`) and `PageKeys` floor Escape
   return (`panel/page-keys/page.ts`). */
import assert from "node:assert/strict";
import test from "node:test";
import { embedParentOrigin, notifyParent } from "/runtime/base/embed-host.js";
import { PageKeys } from "/runtime/panel/page-keys/page.js";
import { hostKeyboard, settled } from "./keyboard-host.mjs";

function mockEmbed(t, { url, parent, ancestorOrigins }) {
  const originalUrl = location.href;
  const originalParent = Object.getOwnPropertyDescriptor(window, "parent");
  const originalAncestors = Object.getOwnPropertyDescriptor(location, "ancestorOrigins");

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

test("embedParentOrigin and notifyParent accept same-host and loopback parents and reject untrusted origins", (t) => {
  // Top-level document has no embedding parent.
  assert.equal(embedParentOrigin(), null);

  const posted = [];
  const fakeParent = {
    postMessage(message, targetOrigin) {
      posted.push({ message, targetOrigin });
    },
  };

  // Same-host different port via ancestorOrigins.
  mockEmbed(t, {
    url: "https://leaf.test:4001/page",
    parent: fakeParent,
    ancestorOrigins: ["https://leaf.test:4000"],
  });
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
    assert.equal(embedParentOrigin(), parentOrigin);
  }

  // Rejects opaque "null", empty/missing ancestorOrigins, and untrusted foreign hosts.
  window.happyDOM.setURL("http://127.0.0.1:4001/page");
  for (const ancestorOrigins of [
    ["null"],
    [],
    undefined,
    ["https://evil.example"],
    ["http://localhost.evil.example:4000"],
  ]) {
    Object.defineProperty(location, "ancestorOrigins", {
      configurable: true,
      value: ancestorOrigins,
    });
    assert.equal(embedParentOrigin(), null);
    const before = posted.length;
    notifyParent({ type: "leaf-embed", kind: "on-me", reason: "empty", dir: 1 });
    assert.equal(posted.length, before);
  }
});

test("PageKeys binds floor Escape to navigation.return when framed by a trusted host", async (t) => {
  const posted = [];
  mockEmbed(t, {
    url: "http://127.0.0.1:4001/page",
    parent: {
      postMessage(message, targetOrigin) {
        posted.push({ message, targetOrigin });
      },
    },
    ancestorOrigins: ["http://127.0.0.1:4000"],
  });

  const reading = await hostKeyboard(t, PageKeys);
  const escapeBinding = () =>
    reading()?.bindings.find(({ binding }) => binding === "Escape")?.to.command ?? null;

  assert.equal(escapeBinding(), "navigation.return");
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await settled();
  await settled();
  assert.deepEqual(posted, [
    {
      message: { type: "leaf-embed", kind: "return" },
      targetOrigin: "http://127.0.0.1:4000",
    },
  ]);
});
