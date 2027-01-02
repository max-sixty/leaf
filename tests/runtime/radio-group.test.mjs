/* Leaf's segmented radio group (shared/controls.ts) passes over an item the user can't
 * pick. */
import assert from "node:assert/strict";
import test from "node:test";
import { Atom, Html, Schema } from "/vendor/effect-ui.js";
import { radioGroup } from "/runtime/lib/controls.js";
import { mountChrome } from "./chrome-root.mjs";

test("the arrows step over a disabled item, which a click can't pick", async (t) => {
  const picks = [];
  const Sizes = Html.component({
    name: "Sizes",
    props: Schema.Struct({}),
    model: Schema.Struct({ size: Schema.String }),
    message: { Picked: { size: Schema.String } },
  }).make({
    init: () => ({ size: "Small" }),
    update: {
      Picked: ($, { size }) => {
        picks.push(size);
        return $.evolve({ size });
      },
    },
    view: (h, model) =>
      radioGroup(h, {
        label: "Size",
        items: ["Small", "Medium", "Large"],
        value: (size) => size,
        checked: (size) => size === model.size,
        disabled: (size) => size === "Medium",
        onPick: (size) => ({ _tag: "Picked", size }),
        render: (button, size) => button.children(size),
      }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = mountChrome(Sizes, host, Atom.make({}));
  t.after(() => {
    root.close();
    host.remove();
  });
  const [small, medium, large] = host.querySelectorAll("button");
  assert.equal(medium.disabled, true);
  medium.click();
  small.focus();
  small.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    }),
  );
  await new Promise((resolve) => setTimeout(resolve));
  assert.deepEqual(picks, ["Large"]);
  assert.equal(large.getAttribute("aria-checked"), "true");
});
