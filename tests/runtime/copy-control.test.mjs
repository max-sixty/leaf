/* PresentCopy Mount wiring and beforeCopy ordering on native copy buttons
 * (transport/copy-control.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import "./boot.mjs";
import { Atom, Html, Schema } from "/vendor/effect-ui.js";
import { actionPress } from "/runtime/lib/controls.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import {
  copyControl,
  PresentCopy,
  WatchCopy,
} from "/runtime/transport/copy-control.js";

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
              success: "Link copied",
              error: "Unable to copy",
              action: "copy-link",
              beforeCopy: () => currentUrl,
            }),
          ),
      ),
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(CopyHarness, host, Atom.make({}));
  t.after(() => {
    root.close();
    host.remove();
  });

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
              success: "Copied",
              error: "Failed",
              action: "copy",
            }),
            (outcome) => ({ _tag: "Done", outcome }),
          ),
      ),
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(Harness, host, Atom.make({}));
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
    button.querySelector(":scope > svg")?.getAttribute("data-lf-icon"),
    "copy",
  );
  assert.deepEqual(outcomes, []);
  assert.equal(copyEvents, 0);
});

test("detached cached copyControl resets its icon alongside status and label after feedback", async (t) => {
  const originalClipboard = navigator.clipboard;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  /** @type {Map<number, () => void>} */
  const timers = new Map();
  let nextTimerId = 1;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async () => undefined },
  });
  // Intercept only the 1000 ms feedback reset timer.
  globalThis.setTimeout = /** @type {typeof setTimeout} */ (
    (fn, ms, ...args) => {
      if (ms === 1000) {
        const id = nextTimerId++;
        timers.set(id, () => /** @type {(...a: unknown[]) => void} */ (fn)(...args));
        return /** @type {any} */ (id);
      }
      return originalSetTimeout(fn, ms, ...args);
    }
  );
  globalThis.clearTimeout = /** @type {typeof clearTimeout} */ (
    (id) => {
      if (timers.delete(Number(id))) return;
      originalClearTimeout(id);
    }
  );
  t.after(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: originalClipboard,
    });
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  });

  const button = copyControl("lf-code-copy", {
    role: "mark",
    label: "Copy code",
    success: "Code copied",
    error: "Unable to copy code",
  });
  button.value = "const x = 1;";
  document.body.append(button);
  t.after(() => button.remove());

  button.click();
  await new Promise((r) => originalSetTimeout(r, 0));
  assert.equal(button.getAttribute("data-lf-copy-status"), "success");
  assert.equal(button.getAttribute("aria-label"), "Code copied");
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-icon"),
    "check",
  );

  // Detach while the feedback window is active (as a cached code-copy button leaves).
  button.remove();
  assert.equal(timers.size, 1);
  for (const run of timers.values()) run();
  timers.clear();

  assert.equal(button.getAttribute("data-lf-copy-status"), null);
  assert.equal(button.getAttribute("aria-label"), "Copy code");
  assert.equal(
    button.querySelector(":scope > svg")?.getAttribute("data-lf-icon"),
    "copy",
  );
});

test("PresentCopy resolves `from` inside the button's shadow root before document", async (t) => {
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

  const docSource = document.createElement("pre");
  docSource.id = "shared-copy-source";
  docSource.textContent = "from document";
  document.body.append(docSource);

  const shadowHost = document.createElement("div");
  const shadow = shadowHost.attachShadow({ mode: "open" });
  const shadowSource = document.createElement("pre");
  shadowSource.id = "shared-copy-source";
  shadowSource.textContent = "from shadow";
  const mountTarget = document.createElement("div");
  shadow.append(shadowSource, mountTarget);
  document.body.append(shadowHost);

  const Harness = Html.component({
    name: "CopyFromShadowHarness",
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
        "lf-copy-shadow",
        "Copy text",
        { action: "copy" },
        (press) =>
          press.onMount(
            PresentCopy({
              from: "shared-copy-source",
              success: "Copied",
              error: "Failed",
              action: "copy",
            }),
          ),
      ),
  });

  const root = mountChrome(Harness, mountTarget, Atom.make({}));
  t.after(() => {
    root.close();
    shadowHost.remove();
    docSource.remove();
  });

  const button = /** @type {HTMLButtonElement | null} */ (
    mountTarget.querySelector("button")
  );
  assert.ok(button);
  button.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, ["from shadow"]);
});
