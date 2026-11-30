/* PresentCopy Mount lifecycle, capture-phase ordering, and dynamic updates on
 * WaCopyButton (transport/copy-control.ts). */
import assert from "node:assert/strict";
import test from "node:test";
import { Html, Schema } from "/vendor/effect-ui.js";
import { mountChrome } from "/runtime/readings/effect-root.js";
import { PresentCopy, WaCopyButton } from "/runtime/transport/copy-control.js";

const CopyHarness = Html.component({
  name: "CopyHarness",
  props: Schema.Struct({
    label: Schema.String,
    success: Schema.String,
    error: Schema.String,
    action: Schema.optional(Schema.String),
    dynamicUrl: Schema.String,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    WaCopyButton(h).onMount(
      PresentCopy({
        className: "lf-msg-control lf-msg-link",
        label: h.props.label,
        success: h.props.success,
        error: h.props.error,
        action: h.props.action,
        trigger: false,
        beforeCopy: () => h.props.dynamicUrl,
      }),
    ),
});

test("PresentCopy dresses once, runs beforeCopy ahead of capture fallbacks, updates across redraws, and detaches on close", async (t) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(CopyHarness, host);
  t.after(() => {
    root.close();
    host.remove();
  });

  await root.draw({
    label: "Copy link",
    success: "Link copied",
    error: "Unable to copy",
    action: "copy-link",
    dynamicUrl: "https://leaf.page/#m1",
  });

  const button = /** @type {any} */ (host.querySelector("wa-copy-button"));
  assert.ok(button);
  assert.equal(
    button
      .querySelector(":scope > svg[slot='copy-icon']")
      ?.getAttribute("data-lf-icon"),
    "link",
  );
  assert.equal(button.copyLabel, "Copy link");
  assert.equal(button.querySelectorAll(":scope > svg").length, 3);

  // Flush microtasks so copyControl's selection-fallback capture listener registers,
  // then attach a capture observer after it to verify what a downstream capture reader sees.
  await Promise.resolve();
  let seenInDownstreamCapture = "";
  button.addEventListener(
    "click",
    () => {
      seenInDownstreamCapture = button.value;
    },
    { capture: true },
  );

  // Click an inner icon child so capture runs before target and before downstream listeners.
  const icon = /** @type {Element} */ (button.querySelector(":scope > svg"));
  button.value = "stale";
  icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  assert.equal(seenInDownstreamCapture, "https://leaf.page/#m1");

  // Redrawing updates labels and beforeCopy without re-appending icons.
  await root.draw({
    label: "Copy revised link",
    success: "Revised link copied",
    error: "Still unable",
    action: "copy-link",
    dynamicUrl: "https://leaf.page/#m2",
  });
  assert.equal(button.copyLabel, "Copy revised link");
  assert.equal(button.successLabel, "Revised link copied");
  assert.equal(button.errorLabel, "Still unable");
  assert.equal(button.querySelectorAll(":scope > svg").length, 3);
  icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  assert.equal(seenInDownstreamCapture, "https://leaf.page/#m2");

  // Closing the root detaches the capture listener.
  root.close();
  button.value = "after-close";
  icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  assert.equal(button.value, "after-close");
});
