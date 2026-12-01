/* PresentCopy Mount wiring and beforeCopy ordering on native copy buttons
 * (transport/copy-control.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import { actionPress } from "/runtime/lib/controls.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { PresentCopy } from "/runtime/transport/copy-control.js";

test("PresentCopy reads beforeCopy at click time and swaps its symbol on copy", async (t) => {
  let currentUrl = "https://leaf.page/#m1";
  const written = [];
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text) => {
        written.push(text);
      },
    },
  });
  t.after(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  const CopyHarness = Html.component({
    name: "CopyHarness",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) =>
      actionPress(h, "symbol", "lf-msg-control lf-msg-link", "Copy link", {
        action: "copy-link",
      }).onMount(
        PresentCopy({
          success: "Link copied",
          error: "Unable to copy",
          action: "copy-link",
          beforeCopy: () => currentUrl,
        }),
      ),
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(CopyHarness, host);
  t.after(() => {
    root.close();
    host.remove();
  });

  await root.draw({});

  const button = /** @type {HTMLButtonElement | null} */ (host.querySelector("button"));
  assert.ok(button);
  assert.equal(button.getAttribute("aria-label"), "Copy link");
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-icon"),
    "link",
  );

  button.value = "stale";
  button.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, ["https://leaf.page/#m1"]);
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-icon"),
    "check",
  );

  currentUrl = "https://leaf.page/#m2";
  button.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, ["https://leaf.page/#m1", "https://leaf.page/#m2"]);
});
