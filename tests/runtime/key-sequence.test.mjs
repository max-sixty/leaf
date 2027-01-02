/* How an Effect UI view draws a key sequence (`KeySequence`, dom/keyboard/key-sequence.js):
   one group a listener hears by its words, each key a cap of its own, a step's
   alternatives apart, and the steps the user has pressed marked. How the caps look is
   chrome.css's, and a browser's. */
import assert from "node:assert/strict";
import test from "node:test";
import { Locator, Scene } from "effect/ui/testing";
import { Effect, Html, Schema } from "/vendor/effect-ui.js";
import { mountRoot } from "/runtime/readings/effect-root.js";
import { documentRuntime } from "/runtime/base/effect-runtime.js";
import {
  KeySequence,
  bindingStep,
  progressSteps,
} from "/runtime/dom/keyboard/key-sequence.js";
import { MAC } from "/runtime/lib/keys.js";

// How `z` or `Mod+z` is said, and `Mod+z`'s cap, on the platform the tests run on.
const SAID = `z or ${MAC ? "Command" : "Control"}+z`;
const MOD_Z = MAC ? "⌘z" : "Ctrl+z";

// Draws `steps`, and where `id` is set, adds what a surface chains onto the group: the
// id, and the class labeled keys wear.
const Keys = Html.component({
  name: "Keys",
  props: Schema.Struct({
    steps: Schema.Array(Schema.Any),
    id: Schema.optional(Schema.String),
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const keys = KeySequence(h, h.props.steps);
    return h.props.id === undefined ? keys : keys.class("lf-key-label").id(h.props.id);
  },
});

/** @param {object[]} steps */
const drawn = (steps) =>
  Effect.gen(function* () {
    const s = yield* Scene.make(Keys, { steps });
    const group = s.get(Locator.attr("role", "group"));
    return {
      group: group.attrs,
      caps: s
        .all(Locator.tag("kbd"))
        .map(({ attrs, children }) => [
          children?.map(({ text }) => text).join(""),
          attrs?.["data-lf-sequence-step-state"],
          attrs?.["data-lf-key-or"] !== undefined,
          attrs?.["aria-hidden"],
        ]),
    };
  }).pipe(Effect.scoped, Effect.runSync);

test("a sequence is one group named by its words, the steps pressed so far marked", () => {
  const { group, caps } = drawn(progressSteps(["g", "t", "a"], ["g", "t"]));
  assert.equal(group?.class, "lf-binding-sequence");
  assert.equal(group?.["aria-label"], "g then t then a");
  assert.deepEqual(caps, [
    ["g", "pressed", false, "true"],
    ["t", "pressed", false, "true"],
    ["a", "neutral", false, "true"],
  ]);
});

test("a mounted sequence carries its group label, key states, and chained id and class", () => {
  const steps = [...progressSteps(["g"], ["g"]), bindingStep(["z", "Mod+z"])];
  /** @param {{ id?: string }} options */
  const renderMounted = (options) =>
    Effect.gen(function* () {
      const host = document.createElement("div");
      yield* mountRoot(
        Keys,
        { steps, ...(options.id ? { id: options.id } : {}) },
        host,
        { key: "keys" },
      ).pipe(Effect.provideContext(documentRuntime.context));
      const group = host.querySelector(".lf-binding-sequence");
      assert.ok(group);
      return {
        id: group.getAttribute("id"),
        className: group.getAttribute("class"),
        role: group.getAttribute("role"),
        label: group.getAttribute("aria-label"),
        caps: [...group.querySelectorAll("kbd")].map((cap) => ({
          text: cap.textContent,
          state: cap.getAttribute("data-lf-sequence-step-state"),
          or: cap.hasAttribute("data-lf-key-or"),
          hidden: cap.getAttribute("aria-hidden"),
        })),
      };
    }).pipe(Effect.scoped, Effect.runSync);
  const plain = renderMounted({});
  assert.equal(plain.id, null);
  assert.equal(plain.className, "lf-binding-sequence");
  assert.equal(plain.role, "group");
  assert.equal(plain.label, `g then ${SAID}`);
  assert.deepEqual(plain.caps, [
    { text: "g", state: "pressed", or: false, hidden: "true" },
    { text: "z", state: "neutral", or: false, hidden: "true" },
    { text: MOD_Z, state: "neutral", or: true, hidden: "true" },
  ]);
  const labeled = renderMounted({ id: "keys" });
  assert.equal(labeled.id, "keys");
  assert.equal(labeled.className, "lf-binding-sequence lf-key-label");
});

test("a step's alternatives each take a cap, apart from the first, and are said with or", () => {
  const { group, caps } = drawn([bindingStep(["z", "Mod+z"])]);
  assert.equal(group?.["aria-label"], SAID);
  assert.deepEqual(caps, [
    ["z", "neutral", false, "true"],
    [MOD_Z, "neutral", true, "true"],
  ]);
});
