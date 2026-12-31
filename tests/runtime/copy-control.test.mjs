/* PresentCopy Mount wiring and beforeCopy ordering on native copy buttons
 * (transport/copy-control.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Html, Schema } from "/vendor/effect-ui.js";
import { actionPress } from "/runtime/lib/controls.js";
import { mountChrome } from "./chrome-root.mjs";
import { PresentCopy, WatchCopy } from "/runtime/transport/copy-control.js";
import { Notifications } from "/runtime/transport/notifications.js";

const copyLayer = Notifications.layer(() => false);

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
      actionPress(
        h,
        "symbol",
        "lf-msg-control lf-msg-link",
        "Copy link",
        { action: "copy-link" },
        (press) =>
          press.onMount(
            PresentCopy({
              noun: "link",
              action: "copy-link",
              beforeCopy: () => currentUrl,
            }),
          ),
      ),
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(CopyHarness, host, Atom.make({}), { layer: copyLayer });
  t.after(() => {
    root.close();
    host.remove();
  });

  const button = /** @type {HTMLButtonElement | null} */ (host.querySelector("button"));
  assert.ok(button);
  assert.equal(button.getAttribute("aria-label"), "Copy link");
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-symbol"),
    "link",
  );

  button.value = "stale";
  button.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, ["https://leaf.page/#m1"]);
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-symbol"),
    "check",
  );

  currentUrl = "https://leaf.page/#m2";
  button.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, ["https://leaf.page/#m1", "https://leaf.page/#m2"]);
});

test("unmounting while clipboard write is in-flight skips feedback and outcome emission", async (t) => {
  /** @type {(() => void) | undefined} */
  let finishWrite;
  const originalClipboard = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(undefined);
        }),
    },
  });
  t.after(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
  });

  const outcomes = [];
  const Harness = Html.component({
    name: "CopyRaceHarness",
    props: Schema.Struct({}),
    model: Schema.Struct({}),
    message: Schema.Struct({
      _tag: Schema.Literal("Done"),
      outcome: Schema.Literals(["copied", "error"]),
    }),
  }).make({
    init: () => ({}),
    update: {
      Done: ($, { outcome }) => {
        outcomes.push(outcome);
        return $;
      },
    },
    view: (h) =>
      actionPress(
        h,
        "symbol",
        "lf-copy-race",
        "Copy value",
        { action: "copy" },
        (press) =>
          press.onMount(
            WatchCopy({
              value: "payload",
              noun: "value",
              action: "copy",
            }),
            (outcome) => ({ _tag: "Done", outcome }),
          ),
      ),
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(Harness, host, Atom.make({}), { layer: copyLayer });
  t.after(() => {
    root.close();
    host.remove();
  });

  const button = /** @type {HTMLButtonElement | null} */ (host.querySelector("button"));
  assert.ok(button);
  let copyEvents = 0;
  button.addEventListener("lf-copy", () => {
    copyEvents += 1;
  });

  button.click();
  assert.ok(finishWrite);
  root.close();
  finishWrite();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(button.getAttribute("data-lf-copy-status"), null);
  assert.equal(button.getAttribute("aria-label"), "Copy value");
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-symbol"),
    "copy",
  );
  assert.deepEqual(outcomes, []);
  assert.equal(copyEvents, 0);
});
